// The audit service against real PostgreSQL (plan revision 005 section 7.2, criteria 5 to 14): credentials, authentication, project
// boundaries, batch validation, replay, revisions, immutability, retrieval, logs and pg environment isolation. The service runs as
// `node service/bin/kordrun-audit.mjs serve` in a per-file schema. Without a server this file skips with the harness reason;
// KORDRUN_TEST_PG=require turns skips into failures.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requestSourceKey, sha256Raw, sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { fetchRetrySocket, setupPostgres, REPO_ROOT } from './pg-harness.mjs';
import { assertUsage, dispatch, events, requestRow, usageRequests } from './claude-usage-fixture.mjs';

const pg = await setupPostgres();
const skip = pg.skip ? pg.skip : false;
after(async () => { if (!pg.skip) await pg.teardown(); });

const json = text => { try { return JSON.parse(text); } catch { assert.fail('not JSON: ' + String(text).slice(0, 300)); } };
let service, creds = {};
const MACHINE = randomUUID();
const hex64 = () => randomBytes(32).toString('hex');

async function http(method, path, { token, body, raw, headers = {} } = {}) {
  const response = await fetchRetrySocket(service.url + path, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, headers: response.headers, bytes, body: /^application\/json/.test(type) ? json(bytes.toString('utf8')) : null, text: bytes.toString('utf8') };
}
const doc = (path, text, extra = {}) => {
  const content = Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8');
  return { path, content_base64: content.toString('base64'), size: content.length, sha256: sha256Raw(content), sha256_utf8_lf: sha256Utf8Lf(content), captured_at: '2026-01-02T03:04:06Z', ...extra };
};
const record = (sequence, event = { type: 'route' }, evidence = null, extra = {}) => doc('records/' + String(sequence).padStart(6, '0') + '.json',
  JSON.stringify({ schema_version: 1, sequence, recorded_at: '2026-01-02T03:04:05Z', event, evidence, ...extra }));
const taskOf = (slug, auditId = randomUUID()) => ({ audit_id: auditId, slug, workflow: 'feature', branch: 'feature/' + slug, tasks_root: 'docs/tasks', created_at: '2026-01-02T03:04:05Z' });
const batchOf = (task, documents, requests = [], extra = {}) => ({ schema_version: 1, idempotency_key: hex64(), machine_id: MACHINE, client: { runtime: 'kordrun-bootstrap-v1', version: 'test' }, task, documents, requests, ...extra });
const post = (project, token, batch) => http('POST', '/v1/projects/' + project + '/batches', { token, body: batch });
const ok = (response, status = 200) => { assert.equal(response.status, status, response.text.slice(0, 400)); return response.body; };
const refused = (response, status, code) => { assert.equal(response.status, status, response.text.slice(0, 400)); assert.equal(response.body.error, code); return response.body; };
const count = async (table, where = '', params = []) => (await pg.query('SELECT count(*)::int AS n FROM ' + pg.schema + '.' + table + ' ' + where, params)).rows[0].n;

function issue(project, label, scope = null) {
  const dir = join(pg.scratch, 'credentials');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, project + '-' + randomBytes(4).toString('hex') + '.json');
  const run = pg.cli(['credential', 'issue', '--project', project, '--label', label, '--out', out, ...(scope ? ['--scope', scope] : [])]);
  assert.equal(run.status, 0, run.stdout.slice(0, 300) + run.stderr.slice(0, 300));
  const info = json(run.stdout);
  const file = json(readFileSync(out, 'utf8'));
  return { token: file.credential, keyId: info.key_id, out, stdout: run.stdout, stderr: run.stderr, file };
}

test('setup: migrate, issue credentials for two projects and start the service', { skip }, async () => {
  const migrated = pg.migrate();
  assert.equal(migrated.status, 0, migrated.stderr.slice(0, 500));
  creds.a = issue('proj-a', 'first');
  creds.b = issue('proj-b', 'second');
  service = await pg.serve();
  const health = await http('GET', '/v1/health');
  assert.equal(health.status, 200);
});

// ---------------------------------------------------------------------------------------------------------------------
// Credentials (criterion 6)

test('review management: PostgreSQL enforces project, proof, client, scope and revocation', { skip }, async () => {
  const project = 'managed-example';
  const base = '/v1/projects/' + project + '/';
  const token = 'kordrun-ar1.manager.' + randomBytes(32).toString('base64url');
  const owner = (body, bearer = token, path = base) => http('POST', path + 'review-access', { token: bearer, body });
  const list = { action: 'list' };
  const sync = issue(project, 'upload');
  const legacy = issue(project, 'legacy', 'audit:read');
  refused(await owner(list), 403, 'manager-denied');
  // Exercise the extension directly, including on hosts with no private file storage.
  const source = readFileSync(join(REPO_ROOT, 'service', 'lib', 'review-access-v1.sql'), 'utf8');
  const role = '"' + pg.database.app_user.replaceAll('"', '""') + '"';
  await pg.query('BEGIN');
  try {
    await pg.query(source.replaceAll('{{schema}}', pg.schema).replaceAll('{{app_role}}', () => role));
    const hash = value => sha256Raw(Buffer.from(value));
    await pg.query('INSERT INTO ' + pg.schema + '.review_managers (project_id, verifier) SELECT id, $2 FROM ' +
      pg.schema + '.projects WHERE key = $1', [project, hash(hash('review-manager:' + token))]);
    await pg.query('COMMIT');
  } catch (e) { await pg.query('ROLLBACK'); throw e; }
  for (const table of ['managed_review_keys', 'review_managers']) {
    await assert.rejects(pg.query('SELECT * FROM ' + pg.schema + '.' + table, [], 'app'), { code: '42501' });
  }
  for (const table of ['api_credentials', 'api_credential_revocations']) {
    await assert.rejects(pg.query('INSERT INTO ' + pg.schema + '.' + table + ' DEFAULT VALUES', [], 'app'), { code: '42501' });
  }
  const denied = await pg.query('SELECT ' + pg.schema + '.manage_review_v1($1,$2,$3,$4,$5,$6) AS result',
    [project, hex64(), 'grant', 'codex', hex64().slice(0, 16), hex64()], 'app');
  assert.equal(denied.rows[0].result.error, 'manager-denied');
  for (const other of [null, sync.token, legacy.token, 'kordrun-ar1.manager.' + 'x'.repeat(43)]) {
    refused(await owner(list, other), 403, 'manager-denied');
  }
  refused(await owner(list, token, '/v1/projects/proj-a/'), 403, 'manager-denied');
  refused(await http('GET', base + 'review/doctor', { token }), 401, 'unauthenticated');
  refused(await http('POST', base + 'batches', { token, body: {} }), 401, 'unauthenticated');
  const secret = randomBytes(32).toString('base64url');
  const key_id = hex64().slice(0, 16);
  const grant = { action: 'grant', client: 'codex', key_id, secret_sha256: sha256Raw(Buffer.from('read:' + secret)) };
  const revoke = { action: 'revoke', client: 'codex', key_id };
  for (const invalid of [{ ...grant, scope: 'sync' }, { ...grant, client: '../x' }, { ...grant, secret_sha256: null }, { action: 'issue' }]) {
    refused(await owner(invalid), 400, 'invalid-request');
  }
  const pair = await Promise.all([owner(grant), owner(grant)]);
  assert.deepEqual(pair.map(response => ok(response).state).sort(), ['existing', 'granted']);
  const reader = 'kordrun-ar1.' + key_id + '.' + secret;
  assert.equal(ok(await http('GET', base + 'review/doctor', { token: reader })).scope, 'audit:read');
  refused(await http('POST', base + 'batches', { token: reader, body: {} }), 403, 'scope-denied');
  refused(await owner(list, reader), 403, 'manager-denied');
  assert.deepEqual(ok(await owner(list)).items.map(i => i.key_id), [key_id]);
  refused(await owner({ ...grant, secret_sha256: hex64() }), 409, 'grant-conflict');
  refused(await owner({ ...revoke, client: 'claude' }), 409, 'grant-mismatch');
  refused(await owner({ ...revoke, key_id: legacy.keyId }), 409, 'grant-mismatch');
  assert.equal(ok(await owner(revoke)).state, 'revoked');
  refused(await owner(grant), 409, 'key-unavailable');
  refused(await http('GET', base + 'review/doctor', { token: reader }), 401, 'credential-revoked');
  assert.deepEqual(ok(await owner(list)).items, []);
  assert.equal(pg.cli(['credential', 'disable-review', '--project', project]).status, 0);
  refused(await owner(list), 403, 'manager-denied');
  ok(await http('GET', base + 'review/doctor', { token: legacy.token }));
  const logs = JSON.stringify(service.logs());
  for (const value of [token.split('.')[2], secret, grant.secret_sha256]) assert.ok(!logs.includes(value));
});

test('review management: a private operator file bootstraps the client CLI without database settings', { skip }, async () => {
  const project = 'private-example';
  const client = 'codex';
  issue(project, 'upload');
  const dir = join(pg.scratch, 'review-clients');
  const ownerDir = join(pg.scratch, 'operator');
  const clientDir = join(dir, 'review', client);
  for (const path of [ownerDir, clientDir]) {
    if (process.platform !== 'win32') {
      mkdirSync(path, { mode: 0o700, recursive: true });
    } else {
      // Create with an owner-only ACL from the first instant, including on elevated Windows runners.
      const script = [
        "$ErrorActionPreference = 'Stop'",
        "$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User",
        "$owner = New-Object System.Security.AccessControl.DirectorySecurity",
        "$owner.SetOwner($sid)",
        "$owner.SetAccessRuleProtection($true, $false)",
        "$owner.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))",
        "[IO.Directory]::CreateDirectory($env:KEY_TEST_DIR, $owner) | Out-Null",
      ].join('\n');
      const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
        { env: { ...process.env, KEY_TEST_DIR: path }, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
    }
  }
  const owner = join(ownerDir, 'manager.json');
  const key = join(clientDir, project + '.json');
  const enable = (url, out) => pg.cli(['credential', 'enable-review', '--project', project, '--service-url', url, '--out', out]);
  assert.equal(json(enable('http://example.invalid/', owner).stdout).error, 'usage');
  assert.equal(existsSync(owner), false);
  const created = enable(service.url, owner);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  const manager = json(readFileSync(owner, 'utf8')).credential;
  assert.ok(!(created.stdout + created.stderr).includes(manager));
  assert.equal(json(enable(service.url, owner).stdout).error, 'out-exists');
  assert.equal(json(enable(service.url, owner + '.new').stdout).error, 'manager-exists');
  assert.equal(existsSync(owner + '.new'), false);
  const settings = join(dir, 'audit-central.json');
  const configure = url => writeFileSync(settings, JSON.stringify({ schema_version: 1, service_url: url, credential_dir: dir }));
  const cli = (action, extra = [], status = 0) => {
    const run = spawnSync(process.execPath, [join(REPO_ROOT, 'bin', 'kordrun.mjs'), 'audit', 'access', action,
      '--project', project, '--manager-file', owner, ...(action === 'list' ? [] : ['--client', client]), ...extra],
    { cwd: dir, env: pg.childEnv({ KORDRUN_AUDIT_CENTRAL_FILE: settings }), encoding: 'utf8', timeout: 60000 });
    assert.ok(!(run.stdout + run.stderr).includes(manager));
    if (existsSync(key)) assert.ok(!(run.stdout + run.stderr).includes(json(readFileSync(key, 'utf8')).credential));
    assert.equal(run.status, status, run.stdout + run.stderr);
    return json(run.stdout);
  };
  configure(service.url + '/untrusted');
  assert.equal(cli('grant', [], 1).error, 'manager-mismatch');
  assert.equal(existsSync(key), false);
  configure(service.url);
  assert.equal(cli('grant', ['--scope', 'sync'], 2).error, 'usage');
  assert.deepEqual(cli('list').items, []);
  const granted = cli('grant');
  assert.equal(granted.state, 'granted');
  const local = readFileSync(key, 'utf8');
  assert.ok(!local.includes(manager));
  const reader = json(local).credential;
  assert.equal(cli('grant').state, 'existing');
  assert.equal(readFileSync(key, 'utf8'), local);
  assert.deepEqual(cli('list').items, [{ client, key_id: granted.key_id }]);
  assert.equal(cli('revoke', ['--key-id', granted.key_id]).state, 'revoked');
  assert.equal(cli('grant', [], 1).error, 'key-unavailable');
  refused(await http('GET', '/v1/projects/' + project + '/review/doctor', { token: reader }), 401, 'credential-revoked');
  assert.equal(pg.cli(['credential', 'disable-review', '--project', project]).status, 0);
  assert.equal(cli('list', [], 1).error, 'manager-denied');
  assert.equal(readFileSync(key, 'utf8'), local);
});

test('review credentials cannot upload, export, change projects or survive revocation', { skip }, async () => {
  const key = issue('proj-a', 'reader', 'audit:read');
  const { token } = key;
  assert.equal(key.file.kind, 'kordrun-review-credential');
  assert.match(token, /^kordrun-ar1\./);
  const base = '/v1/projects/proj-a/';
  assert.equal(ok(await http('GET', base + 'review/doctor', { token })).scope, 'audit:read');
  for (const route of ['batches', 'tasks']) refused(await http('POST', base + route, { token, body: {} }), 403, 'scope-denied');
  refused(await http('GET', base + 'tasks/' + randomUUID() + '/export', { token }), 403, 'scope-denied');
  refused(await http('GET', base + 'review/doctor', { token: creds.a.token }), 403, 'scope-denied');
  refused(await http('GET', base + 'tasks', { token: token.replace('ar1.', 'ak1.') }), 401, 'unauthenticated');
  refused(await http('GET', '/v1/projects/proj-b/review/doctor', { token }), 403, 'project-mismatch');
  const foreign = taskOf('foreign');
  ok(await post('foreign', issue('foreign', 'upload').token, batchOf(foreign, [record(1)])));
  refused(await http('GET', base + 'review/summary?id=' + foreign.audit_id, { token }), 404, 'not-found');
  assert.equal(pg.cli(['credential', 'revoke', '--key-id', key.keyId, '--reason', 'fixture']).status, 0);
  refused(await http('GET', base + 'review/doctor', { token }), 401, 'credential-revoked');
});

test('Claude activity counts each synced request once across pages, resumes, replays and projects', { skip }, async () => {
  const token = issue('usage', 'reader', 'audit:read').token;
  const upload = issue('usage', 'sync').token;
  const send = batch => post('usage', upload, batch).then(response => ok(response));
  const read = (task, after = 0) => http('GET', '/v1/projects/usage/review/activity?id=' +
    task.audit_id + '&limit=1&after=' + after, { token }).then(response => ok(response));
  const task = taskOf('analytics');
  const batch = batchOf(task, events.map((e, i) => record(i + 1, e)), usageRequests());
  assert.deepEqual((await send(batch)).requests, { inserted: 6, existing: 0 });
  assert.equal((await send(batch)).status, 'replayed');
  assert.deepEqual((await send({ ...batch, idempotency_key: hex64() })).requests, { inserted: 0, existing: 6 });

  // Even identical session, source and runtime IDs in a different project cannot affect the task.
  const foreign = taskOf(task.slug);
  ok(await post('proj-a', creds.a.token, batchOf(foreign, [
    record(1, dispatch('D001', 'W-plan', 'plan-critic', 'private-plan')),
  ], usageRequests().slice(0, 2))));
  const route = '/v1/projects/usage/review/activity?id=';
  refused(await http('GET', route + foreign.audit_id, { token }), 404, 'not-found');
  refused(await http('GET', route + task.audit_id, { token: upload }), 403, 'scope-denied');
  refused(await http('GET', route + task.audit_id, { token: creds.b.token }), 403, 'project-mismatch');
  const first = await read(task);
  assert.equal(first.next_after, 1);
  assert.equal(first.items.length, 1);
  assertUsage(first, 'api');
  const last = await read(task, events.length - 1);
  assert.equal(last.next_after, null);
  assert.equal(last.items[0].sequence, events.length);
  assert.deepEqual(last.claude_usage, first.claude_usage);
  assert.deepEqual(last.requests, first.requests);
  assert.doesNotMatch(JSON.stringify(first), /private-|session_id|agent_id|runtime_id/);

  const conflict = taskOf('conflicting-evidence');
  const evidence = [
    dispatch('D001', 'W-one', 'planner', 'one'),
    { type: 'result', dispatch_id: 'D001', runtime_id: 'two' }, // each runtime otherwise unique
    dispatch('D002', 'W-two', 'plan-critic', 'shared'),
    dispatch('D003', 'W-three', 'planner', 'shared'),
    dispatch('D004', 'W-four', 'planner', 'linked'),
    dispatch('D005', 'W-five', 'plan-critic', 'other'),
    dispatch('D006', 'W-six', '<script>private-secret</script>', 'unsafe'),
    dispatch('D007', 'W-seven', 'planner', 'repeated'),
    dispatch('D007', 'W-seven', 'implementer', 'repeated'),
    dispatch('D008', 'W-eight', 'planner', 'role-mismatch'),
  ];
  const workers = ['one', 'two', 'shared', 'linked', 'unsafe', 'repeated', 'role-mismatch'].map(agent_id =>
    requestRow(agent_id, { agent_id, session_id: 'conflict' }));
  workers[3].dispatch_key = 'D005'; // explicit link contradicts runtime
  workers[6].agent_type = workers[6].raw.agent_type = 'kordrun:implementer';
  await send(batchOf(conflict, evidence.map((e, i) => record(i + 1, e)), workers));
  const ambiguous = await read(conflict);
  assert.deepEqual(ambiguous.claude_usage.by_role.map(r => [r.label, r.total]), [['unknown_worker', '7']]);
  assert.equal(ambiguous.claude_usage.by_scope[0].label, 'worker');

  const invalid = taskOf('binding-evidence');
  const mismatched = requestRow('mismatch', { session_id: 'valid-binding' });
  mismatched.raw.session_id = 'different';
  await send(batchOf(invalid, [], [
    requestRow('cross-task'), // private-session already belongs to task
    mismatched, requestRow('absent', { session_id: null }),
    requestRow('codex', { session_id: 'codex.synthetic' }),
    requestRow('bad-id', { session_id: 'valid-binding', agent_id: 17 }),
    requestRow('no-source', { session_id: 'valid-binding', query_source: null }),
    requestRow('bound', { session_id: 'valid-binding', query_source: 'repl_main_thread' }),
  ]));
  const scopes = (await read(invalid)).claude_usage.by_scope;
  assert.deepEqual(Object.fromEntries(scopes.map(r => [r.label, r.total])), { coordinator: '1', unattributed: '6' });
});

test('Claude activity preserves partial counters, zero totals, duration gaps and bounded safe labels', { skip }, async () => {
  const token = issue('counters', 'reader', 'audit:read').token;
  const upload = issue('counters', 'sync').token;
  async function measure(slug, rows) {
    const task = taskOf(slug);
    ok(await post('counters', upload, batchOf(task, [record(1)], rows)));
    return ok(await http('GET', '/v1/projects/counters/review/activity?id=' + task.audit_id, { token }));
  }
  const empty = await measure('empty', []);
  assert.equal(empty.requests.total, 0);
  assert.deepEqual(empty.claude_usage, { by_scope: [], by_role: [], by_model: [], by_effort: [] });
  const zero = await measure('zero', [requestRow('zero')]);
  for (const [r] of Object.values(zero.claude_usage)) {
    assert.equal(r.total_tokens, '0');
    assert.equal(r.share_percent, null);
  }
  const partial = await measure('partial', [
    requestRow('missing', { session_id: 'partial', counts: [null, 1, 0, null, 2] }),
    requestRow('known', { session_id: 'partial', counts: [2, 0, 3, null, 0] }),
    requestRow('complete', { session_id: 'partial', query_source: 'compact', counts: [1, 0, 0, 0, 0] }),
  ]);
  assert.equal(partial.requests.input_tokens, 3);
  assert.equal(partial.requests.input_tokens_unknown, 1);
  const c = partial.claude_usage.by_scope.find(r => r.label === 'coordinator');
  assert.deepEqual([c.input_tokens, c.input_tokens_unknown, c.cache_write_tokens, c.cache_write_tokens_unknown,
    c.total_tokens], ['2', '1', null, '2', null]);
  for (const rows of Object.values(partial.claude_usage)) {
    assert.ok(rows.every(r => r.share_percent === null));
    assert.equal(rows.reduce((sum, r) => sum + Number(r.cache_write_tokens_unknown), 0), 2);
    assert.equal(rows.reduce((sum, r) => sum + Number(r.input_tokens), 0), 3);
  }
  const unsafe = requestRow('unsafe', { session_id: 'duration', counts: [0, 4, 0, 0, null],
    observed_model: '<img src=x onerror=alert(1)>', observed_effort: 'private-secret' });
  const missing = requestRow('unobserved', { session_id: 'duration', counts: [0, 0, 0, 1, 0] });
  Object.assign(missing, { configured_model: 'opus', requested_model: 'sonnet', configured_effort: 'low', requested_effort: 'high' });
  const duration = await measure('duration', [unsafe, missing]);
  for (const rows of Object.values(duration.claude_usage)) {
    assert.equal(rows.length, 1);
    const [r] = rows;
    assert.deepEqual([r.duration_ms, r.duration_ms_unknown, r.total_tokens, r.share_percent], ['0', '1', '5', 100]);
  }
  assert.equal(duration.claude_usage.by_model[0].label, 'unknown');
  assert.equal(duration.claude_usage.by_effort[0].label, 'unknown');
  assert.doesNotMatch(JSON.stringify(duration), /onerror|private-|opus|sonnet/);

  const many = await measure('overflow', Array.from({ length: 100 }, (_, i) =>
    requestRow('model-' + i, { session_id: 'many', observed_model: 'claude-sonnet-4-' + i, counts: [1, 0, 0, 0, 0] })));
  const models = many.claude_usage.by_model;
  assert.ok(models.length <= 66 && models.some(r => r.label === 'other'));
  assert.equal(models.reduce((sum, r) => sum + Number(r.total_tokens), 0), 100);
  assert.equal(models.reduce((sum, r) => sum + Number(r.total), 0), 100);
  assert.ok(Buffer.byteLength(JSON.stringify(many)) < 2 * 1024 * 1024);
});

test('review resolves deliveries, reports ambiguity and gaps, pins evidence and redacts before paging', { skip }, async () => {
  const { token } = issue('proj-a', 'review', 'audit:read');
  const get = path => http('GET', '/v1/projects/proj-a/review/' + path, { token });
  const task = taskOf('review-example'), id = task.audit_id;
  const head = 'a'.repeat(40), other = 'b'.repeat(40);
  const delivery = { type: 'delivery', pr_url: 'https://github.com/Test/Example/pull/42', head_sha: head, state: 'published' };
  const text = 'x'.repeat(11996) + token + ' password=DO_NOT_OUTPUT';
  const path = 'evidence/check.md';
  const ref = { path, algorithm: 'sha256-utf8-lf-v1', sha256: sha256Utf8Lf(text) };
  ok(await post('proj-a', creds.a.token, batchOf(task, [
    doc('task.json', '{"id":"2026-01-02-review-example"}'), doc(path, text),
    doc('decisions/1.md', 'choice'), doc('follow-ups/F001/reviews/check.md', 'finding'),
    doc('config/1.json', 'hidden'), record(1, { type: 'checkpoint', stage: 'testing', summary: token }),
    record(3, delivery, ref),
  ])));
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc(path, 'new version')])));
  const match = ok(await get('find?repo=test/example&pr=42&head=' + other));
  assert.equal(match.items[0].audit_id, id);
  assert.equal(match.items[0].delivery_head, 'mismatch');
  for (const key of ['task=2026-01-02-review-example', 'id=' + id, 'commit=' + head, 'repo=test/example']) {
    assert.equal(ok(await get('find?' + key)).items[0].audit_id, id);
  }
  assert.deepEqual(ok(await get('find?repo=test/example&pr=43')).items, []);
  const summary = ok(await get('summary?id=' + id + '&head=' + head));
  assert.equal(summary.delivery_head, 'match');
  assert.equal(summary.task.missing_record_count, 1);
  assert.equal(summary.task.checkpoint.sequence, 1);
  assert.equal(summary.unsynced_work, 'unknown');
  assert.ok(!JSON.stringify(summary).includes(token));
  assert.equal(ok(await get('summary?id=' + id)).delivery_head, 'unknown');
  for (const op of ['decisions', 'findings', 'followups', 'verification', 'activity', 'documents', 'sync']) {
    const result = ok(await get(op + '?id=' + id));
    if (!['sync', 'activity'].includes(op)) assert.ok(result.items.length > 0, op);
    assert.ok(!JSON.stringify(result).includes('config/1.json'));
  }
  const first = ok(await get('records?id=' + id + '&limit=1'));
  const second = ok(await get('records?id=' + id + '&after=' + first.next_after));
  assert.equal(second.items[0].evidence_revision, 1);
  assert.equal(second.items[0].evidence_sha256, sha256Raw(text));
  const route = 'document?id=' + id + '&path=' + path;
  assert.equal(ok(await get(route)).text, 'new version');
  const initial = ok(await get(route + '&revision=1'));
  const rest = ok(await get(route + '&revision=1&after=' + initial.next_after));
  assert.ok((initial.text + rest.text) === 'x'.repeat(11996) + '[redacted] [redacted]', 'secrets removed before paging');
  assert.equal((await get(route + '&after=1')).status, 400);
  assert.equal((await get('document?id=' + id + '&path=config/1.json')).status, 404);
  assert.equal((await get('document?id=' + id + '&path=../data')).status, 400);
  ok(await post('proj-a', creds.a.token, batchOf(task, [
    record(4, { ...delivery, head_sha: other }), record(5, { ...delivery, pr_url: 'https://github.com/Test/Example/pull/43' }),
  ])));
  const previous = ok(await get('find?repo=test/example&pr=42&commit=' + head + '&head=' + head)).items[0];
  assert.equal(previous.delivery_head, 'mismatch');
  assert.equal(previous.recorded_head, other);
  assert.equal(previous.delivery.sequence, 4);
  assert.equal(ok(await get('find?repo=test/example&pr=43&commit=' + other)).items.length, 0);
  ok(await post('proj-a', creds.a.token, batchOf(taskOf('review-example'), [record(1, delivery)])));
  assert.equal(ok(await get('find?repo=test/example&pr=42&limit=1')).ambiguous, true);
  assert.equal(ok(await get('find?task=review-example')).ambiguous, true);
});

test('a fresh CLI and local MCP process retrieve the same PostgreSQL audit without a checkout or sync store', { skip }, async () => {
  const project = 'second-machine', task = taskOf('test-review');
  const dir = join(pg.scratch, 'no-cache');
  mkdirSync(join(dir, 'review', 'agent'), { recursive: true });
  const settings = join(dir, 'audit-central.json');
  writeFileSync(settings, JSON.stringify({ schema_version: 1, service_url: service.url, credential_dir: dir }));
  const issued = pg.cli(['credential', 'issue', '--project', project, '--label', 'agent', '--scope', 'audit:read',
    '--out', join(dir, 'review', 'agent', project + '.json')]);
  assert.equal(issued.status, 0);
  const head = 'd'.repeat(40);
  ok(await post(project, issue(project, 'upload').token, batchOf(task, [
    record(1, { type: 'delivery', pr_url: 'https://github.com/Test/Example/pull/42', head_sha: head }),
  ])));
  const run = (args, input) => {
    const child = spawnSync(process.execPath, [join(REPO_ROOT, 'bin', 'kordrun.mjs'), ...args, '--project', project, '--client', 'agent'],
      { input, cwd: dir, encoding: 'utf8', env: pg.childEnv({ KORDRUN_AUDIT_CENTRAL_FILE: settings }), timeout: 20000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, '');
    assert.ok(!child.stdout.includes('kordrun-ar1.') && !child.stdout.includes(service.url));
    return child.stdout.trim().split('\n').map(json);
  };
  const [result] = run(['audit', 'find', '--repo', 'test/example', '--pr', '42', '--head', head]);
  assert.equal(result.items[0].audit_id, task.audit_id);
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'get_task_summary', arguments: { id: task.audit_id, head } } },
  ].map(request => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n') + '\n';
  const responses = run(['mcp', 'serve'], input);
  assert.equal(responses.length, 3);
  assert.ok(responses[1].result.tools.every(t => t.annotations.readOnlyHint && !t.inputSchema.properties.project));
  const summary = json(responses[2].result.content[0].text);
  assert.equal(summary.delivery_head, 'match');
  assert.equal(summary.task.audit_id, task.audit_id);
  assert.equal(summary.source, 'server');
  assert.equal(pg.cli(['credential', 'revoke', '--key-id', json(issued.stdout).key_id, '--reason', 'fixture']).status, 0);
  const denial = run(['mcp', 'serve'], input)[2].result;
  assert.equal(denial.isError, true);
  assert.equal(json(denial.content[0].text).error, 'credential-revoked');
});

test('credential issue writes an exclusive 0600 file outside repositories and never prints the token', { skip }, () => {
  const { token, out, stdout, stderr, file } = creds.a;
  assert.match(token, /^kordrun-ak1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(Object.keys(file).sort(), ['credential', 'kind', 'project', 'schema_version']);
  assert.equal(file.kind, 'kordrun-audit-credential');
  assert.equal(file.project, 'proj-a');
  assert.ok(!(stdout + stderr).includes(token) && !(stdout + stderr).includes(token.split('.')[2]), 'the token is never printed');
  if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o077, 0, 'mode 0600');
  const again = pg.cli(['credential', 'issue', '--project', 'proj-a', '--label', 'x', '--out', out]);
  assert.notEqual(again.status, 0, 'an existing --out file is never overwritten');
  assert.equal(readFileSync(out, 'utf8'), JSON.stringify(file) + '\n');
});

test('credential issue refuses a relative path and a path inside a Git repository', { skip }, () => {
  assert.equal(pg.cli(['credential', 'issue', '--project', 'proj-a', '--label', 'x', '--out', 'relative.json']).status, 2);
  const inside = join(process.cwd(), 'kordrun-credential-refused.json');
  const run = pg.cli(['credential', 'issue', '--project', 'proj-a', '--label', 'x', '--out', inside]);
  assert.notEqual(run.status, 0);
  assert.equal(existsSync(inside), false);
});

test('only a hash of the secret is stored, and the app role cannot mint or alter credentials', { skip }, async () => {
  const secret = creds.a.token.split('.')[2];
  const rows = (await pg.query('SELECT * FROM ' + pg.schema + '.api_credentials')).rows;
  assert.ok(rows.length >= 2);
  assert.ok(!JSON.stringify(rows).includes(secret), 'the secret is not in the table');
  assert.ok(rows.some(row => row.secret_sha256 === sha256Raw(secret)));
  for (const sql of ['INSERT INTO ' + pg.schema + '.api_credential_revocations (credential_id, reason) SELECT id, \'x\' FROM ' + pg.schema + '.api_credentials LIMIT 1', 'UPDATE ' + pg.schema + '.api_credentials SET label = \'x\'']) {
    await assert.rejects(pg.query(sql, [], 'app'), error => error.code === '42501');
  }
});

test('credential list shows key IDs and labels, and revoke makes the credential fail with 401 credential-revoked', { skip }, async () => {
  const third = issue('proj-a', 'to-revoke');
  const route = '/v1/projects/proj-a/tasks?slug=nothing';
  assert.equal((await http('GET', route, { token: third.token })).status, 200);
  const listed = json(pg.cli(['credential', 'list', '--project', 'proj-a']).stdout);
  assert.ok(listed.credentials.some(item => item.key_id === third.keyId && item.label === 'to-revoke' && item.revoked === false));
  assert.ok(!JSON.stringify(listed).includes(third.token.split('.')[2]));
  const revoked = pg.cli(['credential', 'revoke', '--key-id', third.keyId, '--reason', 'test']);
  assert.equal(revoked.status, 0, revoked.stderr.slice(0, 300));
  refused(await http('GET', route, { token: third.token }), 401, 'credential-revoked');
  assert.equal(json(pg.cli(['credential', 'revoke', '--key-id', third.keyId, '--reason', 'again']).stdout).already_revoked, true);
  assert.equal(pg.cli(['credential', 'revoke', '--key-id', '0'.repeat(16), '--reason', 'none']).status, 1);
  assert.equal((await http('GET', route, { token: creds.a.token })).status, 200, 'other credentials are unaffected');
});

// ---------------------------------------------------------------------------------------------------------------------
// Authentication and project boundaries (criterion 10)

test('requests without a valid credential get 401 on every route and health stays open', { skip }, async () => {
  const wrongSecret = creds.a.token.replace(/\.[^.]+$/, '.' + 'A'.repeat(43));
  const unknownKey = 'kordrun-ak1.' + '0'.repeat(16) + '.' + 'A'.repeat(43);
  const id = randomUUID();
  const routes = [['GET', '/v1/projects/proj-a/tasks'], ['POST', '/v1/projects/proj-a/tasks'], ['POST', '/v1/projects/proj-a/batches'], ['GET', '/v1/projects/proj-a/tasks/' + id],
    ['GET', '/v1/projects/proj-a/tasks/' + id + '/records'], ['GET', '/v1/projects/proj-a/tasks/' + id + '/documents'], ['GET', '/v1/projects/proj-a/tasks/' + id + '/documents/task.json'],
    ['GET', '/v1/projects/proj-a/tasks/' + id + '/report'], ['GET', '/v1/projects/proj-a/tasks/' + id + '/export']];
  for (const [method, path] of routes) {
    for (const token of [null, 'garbage', wrongSecret, unknownKey]) {
      const response = await http(method, path, { token, body: method === 'POST' ? {} : undefined });
      assert.equal(response.status, 401, method + ' ' + path + ' ' + token?.slice(0, 12));
      assert.equal(response.body.error, 'unauthenticated');
      assert.ok(!response.text.includes(creds.a.token));
    }
  }
  const header = await http('GET', '/v1/projects/proj-a/tasks', { headers: { authorization: 'Basic ' + creds.a.token } });
  assert.equal(header.status, 401);
});

test('a credential works only for its own project: 403 project-mismatch on every route, 404 for another project\'s task', { skip }, async () => {
  const task = taskOf('boundary-task');
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('prompts/001.md', 'x\n'), record(1)])));
  const id = task.audit_id;
  const routes = [['GET', '/v1/projects/proj-b/tasks'], ['POST', '/v1/projects/proj-b/tasks'], ['POST', '/v1/projects/proj-b/batches'], ['GET', '/v1/projects/proj-b/tasks/' + id],
    ['GET', '/v1/projects/proj-b/tasks/' + id + '/records'], ['GET', '/v1/projects/proj-b/tasks/' + id + '/documents'], ['GET', '/v1/projects/proj-b/tasks/' + id + '/documents/prompts/001.md'],
    ['GET', '/v1/projects/proj-b/tasks/' + id + '/report'], ['GET', '/v1/projects/proj-b/tasks/' + id + '/export']];
  for (const [method, path] of routes) {
    refused(await http(method, path, { token: creds.a.token, body: method === 'POST' ? taskOf('x') : undefined }), 403, 'project-mismatch');
  }
  const own = ['', '/records', '/documents', '/documents/prompts/001.md', '/report', '/export'];
  for (const suffix of own) {
    const response = await http('GET', '/v1/projects/proj-b/tasks/' + id + suffix, { token: creds.b.token });
    assert.equal(response.status, 404, 'proj-b sees no task of proj-a' + suffix);
    assert.equal(response.body?.error, 'not-found');
  }
  assert.deepEqual(ok(await http('GET', '/v1/projects/proj-b/tasks', { token: creds.b.token })).tasks.length, 0);
  // A batch for proj-b naming proj-a's audit ID does not touch proj-a's task.
  const hijack = await post('proj-b', creds.b.token, batchOf(task, [doc('prompts/002.md', 'hijack\n')]));
  assert.ok([404, 409].includes(hijack.status), 'status ' + hijack.status);
  const documents = ok(await http('GET', '/v1/projects/proj-a/tasks/' + id + '/documents', { token: creds.a.token }));
  assert.ok(!JSON.stringify(documents).includes('prompts/002.md'));
});

test('unknown routes and wrong methods are refused', { skip }, async () => {
  assert.equal((await http('GET', '/v1/nothing', { token: creds.a.token })).status, 404);
  assert.equal((await http('GET', '/v1/projects/proj-a/search?q=x', { token: creds.a.token })).status, 404, 'there is no search route');
  assert.equal((await http('DELETE', '/v1/projects/proj-a/tasks', { token: creds.a.token })).status, 405);
  assert.equal((await http('PUT', '/v1/projects/proj-a/batches', { token: creds.a.token })).status, 405);
});

// ---------------------------------------------------------------------------------------------------------------------
// Registration

test('startup registration is idempotent, allows a reused slug, detects audit-id conflicts and validates the body', { skip }, async () => {
  const task = taskOf('register-me');
  const body = { ...task, machine_id: MACHINE };
  const created = ok(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body }), 201);
  assert.equal(created.status, 'created');
  assert.equal(created.task.audit_id, task.audit_id);
  assert.equal(ok(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body })).status, 'existing');
  // F4: the same slug under another audit ID (a task started on another date) is a second task, not a conflict.
  const later = { ...taskOf('register-me'), created_at: '2026-01-03T03:04:05Z' };
  const second = ok(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body: { ...later, machine_id: MACHINE } }), 201);
  assert.equal(second.status, 'created');
  assert.notEqual(second.task.audit_id, task.audit_id);
  // The same audit ID with another slug or workflow is still refused.
  refused(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body: { ...body, slug: 'other-slug' } }), 409, 'audit-id-conflict');
  refused(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body: { ...body, workflow: 'bug' } }), 409, 'audit-id-conflict');
  // A slug lookup returns every task with the slug, oldest first, and each is retrievable by its audit ID.
  const found = ok(await http('GET', '/v1/projects/proj-a/tasks?slug=register-me', { token: creds.a.token }));
  assert.deepEqual(found.tasks.map(item => item.audit_id), [task.audit_id, later.audit_id]);
  for (const item of [task, later]) assert.equal((await http('GET', '/v1/projects/proj-a/tasks/' + item.audit_id, { token: creds.a.token })).status, 200);
  // Equal creation times are ordered by audit ID.
  const tiedA = taskOf('tied-slug'), tiedB = taskOf('tied-slug');
  for (const item of [tiedA, tiedB]) ok(await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body: { ...item, machine_id: MACHINE } }), 201);
  assert.deepEqual(ok(await http('GET', '/v1/projects/proj-a/tasks?slug=tied-slug', { token: creds.a.token })).tasks.map(item => item.audit_id), [tiedA.audit_id, tiedB.audit_id].sort());
  // A batch for a reused slug is accepted and stored under its own audit ID.
  const third = { ...taskOf('register-me'), created_at: '2026-01-04T03:04:05Z' };
  ok(await post('proj-a', creds.a.token, batchOf(third, [doc('prompts/001.md', 'third\n')])));
  assert.equal(ok(await http('GET', '/v1/projects/proj-a/tasks?slug=register-me', { token: creds.a.token })).tasks.length, 3);
  assert.equal(ok(await http('GET', '/v1/projects/proj-b/tasks?slug=register-me', { token: creds.b.token })).tasks.length, 0, 'slugs are per project');
  ok(await http('POST', '/v1/projects/proj-b/tasks', { token: creds.b.token, body: { ...taskOf('register-me'), machine_id: MACHINE } }), 201);
  for (const bad of [{ ...body, audit_id: 'x' }, { ...body, workflow: 'other' }, { ...body, slug: 'Bad Slug' }, { ...body, extra: 1 }, []]) {
    const response = await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, body: bad });
    assert.ok([400, 422].includes(response.status), JSON.stringify(response.body));
    assert.equal(response.body.error, 'invalid-request');
  }
  assert.equal((await http('POST', '/v1/projects/proj-a/tasks', { token: creds.a.token, raw: '{not json', headers: { 'content-type': 'application/json' } })).status, 400);
});

// ---------------------------------------------------------------------------------------------------------------------
// Batches (criteria 7 to 9)

test('a batch stores documents, records and requests and reports revisions; the task is registered implicitly', { skip }, async () => {
  const task = taskOf('ingest-basic');
  const requests = [{ source_key: hex64(), session_id: 's1', event_time: '2026-01-02T03:04:05Z', agent_type: 'kordrun:planner', observed_model: 'm1', input_tokens: 10, output_tokens: 20, raw: { a: 1 } },
    { source_key: hex64(), session_id: 's1', event_time: '2026-01-02T03:04:06Z' }];
  const batch = batchOf(task, [doc('prompts/001.md', 'hello\r\nworld\n'), record(2, { type: 'dispatch' }), record(1)], requests);
  const response = ok(await post('proj-a', creds.a.token, batch));
  assert.equal(response.status, 'accepted');
  assert.match(response.batch_id, /./);
  const prompt = response.documents.find(item => item.path === 'prompts/001.md');
  assert.deepEqual([prompt.revision, prompt.new, prompt.sha256], [1, true, sha256Raw('hello\r\nworld\n')]);
  assert.deepEqual(response.records.map(item => item.sequence).sort(), [1, 2]);
  assert.deepEqual([response.requests.inserted, response.requests.existing], [2, 0]);
  const stored = (await pg.query('SELECT input_tokens, output_tokens, observed_model, observed_effort, cache_read_tokens FROM ' + pg.schema + '.requests WHERE source_key = $1', [requests[0].source_key])).rows[0];
  assert.deepEqual([Number(stored.input_tokens), Number(stored.output_tokens), stored.observed_model], [10, 20, 'm1']);
  assert.equal(stored.observed_effort, null);
  assert.equal(stored.cache_read_tokens, null, 'unknown token fields are NULL, not zero');
  const unknown = (await pg.query('SELECT input_tokens FROM ' + pg.schema + '.requests WHERE source_key = $1', [requests[1].source_key])).rows[0];
  assert.equal(unknown.input_tokens, null);
  // The exact raw bytes come back with their hashes.
  const raw = await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/documents/prompts/001.md', { token: creds.a.token });
  assert.equal(raw.status, 200);
  assert.equal(raw.text, 'hello\r\nworld\n');
  assert.equal(raw.headers.get('x-kordrun-sha256'), sha256Raw('hello\r\nworld\n'));
  assert.equal(raw.headers.get('x-kordrun-sha256-utf8-lf'), sha256Utf8Lf('hello\r\nworld\n'));
  assert.equal(raw.headers.get('x-kordrun-revision'), '1');
});

test('replay: the same key and body returns replayed with no new rows; the same key with another body is 409 idempotency-conflict', { skip }, async () => {
  const task = taskOf('ingest-replay');
  const batch = batchOf(task, [doc('prompts/001.md', 'x\n'), record(1)], [{ source_key: hex64() }]);
  const first = ok(await post('proj-a', creds.a.token, batch));
  const before = [await count('documents'), await count('document_revisions'), await count('records'), await count('requests'), await count('ingestion_batches')];
  const again = ok(await post('proj-a', creds.a.token, batch));
  assert.equal(again.status, 'replayed');
  assert.equal(again.batch_id, first.batch_id);
  assert.deepEqual(again.documents, first.documents);
  assert.deepEqual([await count('documents'), await count('document_revisions'), await count('records'), await count('requests'), await count('ingestion_batches')], before, 'no new rows');
  refused(await post('proj-a', creds.a.token, { ...batch, documents: [doc('prompts/001.md', 'different\n'), record(1)] }), 409, 'idempotency-conflict');
  // The same key in another project is a different batch.
  const other = await post('proj-b', creds.b.token, { ...batch, task: taskOf('ingest-replay') });
  assert.equal(other.status, 200);
  assert.equal(other.body.status, 'accepted');
});

test('documents gain revisions only on changed content: A to B to A makes three revisions and earlier ones stay retrievable', { skip }, async () => {
  const task = taskOf('ingest-revisions');
  const send = async text => ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/x.md', text)]))).documents[0];
  const first = await send('A\n');
  assert.deepEqual([first.revision, first.new], [1, true]);
  const second = await send('B\n');
  assert.deepEqual([second.revision, second.new], [2, true]);
  const same = await send('B\n');
  assert.deepEqual([same.revision, same.new], [2, false], 'unchanged content adds no revision');
  const third = await send('A\n');
  assert.deepEqual([third.revision, third.new], [3, true], 'A, B, A is three revisions');
  const get = async revision => (await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/documents/notes/x.md' + (revision ? '?revision=' + revision : ''), { token: creds.a.token })).text;
  assert.deepEqual([await get(1), await get(2), await get(3), await get()], ['A\n', 'B\n', 'A\n', 'A\n']);
  assert.equal((await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/documents/notes/x.md?revision=9', { token: creds.a.token })).status, 404);
  assert.equal(await count('document_revisions', 'WHERE true') > 0, true);
  const listed = ok(await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/documents', { token: creds.a.token }));
  const entry = (Array.isArray(listed) ? listed : listed.documents).find(item => item.path === 'notes/x.md');
  assert.ok(entry, 'the document is listed');
  assert.equal(JSON.stringify(entry).match(/"revision"/g)?.length >= 3 || entry.latest_revision === 3 || entry.revisions?.length === 3, true, 'its revisions are listed');
});

test('records are immutable per sequence: the same content is accepted, different content is 409 record-immutable', { skip }, async () => {
  const task = taskOf('ingest-immutable');
  ok(await post('proj-a', creds.a.token, batchOf(task, [record(1, { type: 'route' })])));
  ok(await post('proj-a', creds.a.token, batchOf(task, [record(1, { type: 'route' })])));
  refused(await post('proj-a', creds.a.token, batchOf(task, [record(1, { type: 'checkpoint' })])), 409, 'record-immutable');
  const records = ok(await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/records', { token: creds.a.token })).records;
  assert.equal(records.length, 1);
  assert.equal(records[0].event.type, 'route');
});

test('validation refuses hash mismatches, unsafe paths, bad records, missing evidence and oversize documents, all or nothing', { skip }, async () => {
  const task = taskOf('ingest-validation');
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('prompts/001.md', 'ok\n')])));
  const snapshot = async () => [await count('documents'), await count('document_revisions'), await count('records'), await count('requests'), await count('ingestion_batches')];
  const before = await snapshot();
  const good = doc('prompts/002.md', 'would be stored\n');
  const evidence = { path: 'prompts/001.md', algorithm: 'sha256-utf8-lf-v1', sha256: sha256Utf8Lf('ok\n') };
  const cases = [
    [[good, doc('a.md', 'x', { sha256: '0'.repeat(64) })], 422, 'hash-mismatch'],
    [[good, doc('a.md', 'x', { sha256_utf8_lf: '0'.repeat(64) })], 422, 'hash-mismatch'],
    [[good, doc('../escape.md', 'x')], 400, 'invalid-batch'],
    [[good, doc('a\\b.md', 'x')], 400, 'invalid-batch'],
    [[good, doc('CON.md', 'x')], 400, 'invalid-batch'],
    [[good, doc('x.lock', 'x')], 400, 'invalid-batch'],
    [[good, doc('x.tmp', 'x')], 400, 'invalid-batch'],
    [[good, doc('records/000001.json', '{bad')], 422, 'invalid-record'],
    [[good, record(1, { type: 'route' }, { path: 'prompts/009.md', algorithm: 'sha256-utf8-lf-v1', sha256: 'a'.repeat(64) })], 422, 'evidence-missing'],
    [[good, record(1, { type: 'route' }, { ...evidence, sha256: 'b'.repeat(64) })], 422, 'evidence-missing'],
    [[good, doc('big.bin', Buffer.alloc(2 * 1024 * 1024 + 1, 97))], 413, 'too-large'],
  ];
  for (const [documents, status, code] of cases) refused(await post('proj-a', creds.a.token, batchOf(task, documents)), status, code);
  assert.deepEqual(await snapshot(), before, 'a refused batch stores nothing');
  assert.equal((await http('GET', '/v1/projects/proj-a/tasks/' + task.audit_id + '/documents/prompts/002.md', { token: creds.a.token })).status, 404);
  // Evidence that matches a stored document, or a document of the same batch, is accepted.
  ok(await post('proj-a', creds.a.token, batchOf(task, [record(1, { type: 'route' }, evidence)])));
  const inBatch = doc('evidence/001.json', '{"ok":true}\n');
  ok(await post('proj-a', creds.a.token, batchOf(task, [inBatch, record(2, { type: 'verify' }, { path: 'evidence/001.json', algorithm: 'sha256-utf8-lf-v1', sha256: inBatch.sha256_utf8_lf })])));
  for (const raw of ['{not json', '[]', '"x"']) assert.equal((await http('POST', '/v1/projects/proj-a/batches', { token: creds.a.token, raw, headers: { 'content-type': 'application/json' } })).status, 400);
});

// ---------------------------------------------------------------------------------------------------------------------
// Retrieval (criterion 11) and stored values (criterion 12)

test('retrieval: resume index, records paging, documents, report and a deterministic export, with no secrets', { skip }, async () => {
  const task = taskOf('retrieve-all');
  const documents = [doc('task.json', JSON.stringify({ id: task.slug }) + '\n'), doc('prompts/001.md', 'prompt\n'), doc('status.md', 'view\n'), record(1), record(2, { type: 'dispatch', dispatch_id: 'D001' }), record(3, { type: 'result', dispatch_id: 'D001' })];
  const sent = ok(await post('proj-a', creds.a.token, batchOf(task, documents, [{ source_key: hex64(), session_id: 's', observed_model: 'm' }])));
  assert.equal(sent.records.length, 3);
  const base = '/v1/projects/proj-a/tasks/' + task.audit_id;
  const index = ok(await http('GET', base, { token: creds.a.token }));
  assert.equal(index.task.audit_id, task.audit_id);
  assert.equal(index.record_count, 3);
  assert.equal(index.max_sequence, 3);
  const entry = index.documents.find(item => item.path === 'prompts/001.md');
  assert.deepEqual([entry.latest_revision, entry.sha256, entry.sha256_utf8_lf], [1, sha256Raw('prompt\n'), sha256Utf8Lf('prompt\n')]);
  assert.ok(index.documents.some(item => item.path === 'records/000003.json'));
  const page = ok(await http('GET', base + '/records?after=1&limit=1', { token: creds.a.token })).records;
  assert.deepEqual(page.map(item => item.sequence), [2]);
  assert.deepEqual(ok(await http('GET', base + '/records', { token: creds.a.token })).records.map(item => item.sequence), [1, 2, 3]);
  assert.equal((await http('GET', base + '/records?limit=1001', { token: creds.a.token })).status, 400);
  assert.equal((await http('GET', base + '/records?after=abc', { token: creds.a.token })).status, 400);
  const report = await http('GET', base + '/report', { token: creds.a.token });
  assert.equal(report.status, 200);
  const exportOne = await http('GET', base + '/export', { token: creds.a.token });
  const exportTwo = await http('GET', base + '/export', { token: creds.a.token });
  assert.equal(exportOne.status, 200);
  assert.match(exportOne.headers.get('content-type'), /ndjson/);
  assert.equal(exportOne.text, exportTwo.text, 'the export is deterministic');
  const lines = exportOne.text.trim().split('\n').map(json);
  assert.ok(lines.length >= 4);
  for (const secret of [creds.a.token, creds.a.token.split('.')[2], pg.database.host, pg.database.migrator_password_file, pg.database.app_password_file]) {
    assert.ok(!exportOne.text.includes(secret) && !report.text.includes(secret), 'no secret or setting in the export or report');
  }
  assert.equal((await http('GET', base + '/documents/..%2Ftask.json', { token: creds.a.token })).status, 404);
  assert.equal((await http('GET', base + '/documents/records/999999.json', { token: creds.a.token })).status, 404);
  assert.equal((await http('GET', '/v1/projects/proj-a/tasks/not-a-uuid', { token: creds.a.token })).status >= 400, true);
});

test('recorded, event and ingested times are separate columns on records and requests', { skip }, async () => {
  const columns = async table => (await pg.query('SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', [pg.schema, table])).rows.map(row => row.column_name);
  const records = await columns('records'), requests = await columns('requests');
  for (const name of ['recorded_at', 'event_time', 'ingested_at']) assert.ok(records.includes(name), 'records.' + name);
  for (const name of ['recorded_at', 'event_time', 'ingested_at']) assert.ok(requests.includes(name), 'requests.' + name);
});

test('request rows are deduplicated by source key across batches', { skip }, async () => {
  const task = taskOf('ingest-requests');
  const key = hex64();
  const first = ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/a.md', '1')], [{ source_key: key }])));
  assert.deepEqual([first.requests.inserted, first.requests.existing], [1, 0]);
  const second = ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/a.md', '1')], [{ source_key: key }, { source_key: hex64() }])));
  assert.deepEqual([second.requests.inserted, second.requests.existing], [1, 1]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Logs (criterion 13), startup refusals (criterion 5), pg isolation (criterion 14)

test('service logs hold route templates only: no token, secret, host, database name, user, body, path value or query string', { skip }, async () => {
  await http('GET', '/v1/projects/proj-a/tasks?slug=query-string-marker', { token: creds.a.token });
  await post('proj-a', creds.a.token, batchOf(taskOf('log-body-marker'), [doc('notes/log-body-marker.md', 'log-body-marker\n')]));
  const logs = service.logs();
  const text = logs.stdout + logs.stderr;
  assert.ok(text.includes('{p}'), 'route templates are logged');
  const forbidden = [creds.a.token, creds.a.token.split('.')[2], creds.b.token.split('.')[2], 'query-string-marker', 'log-body-marker', 'Bearer', pg.database.host, pg.database.name, pg.database.migrator_user, pg.database.app_user,
    pg.database.migrator_password_file, pg.database.app_password_file, readFileSync(pg.database.app_password_file, 'utf8').trim()].filter(value => value && String(value).length > 3);
  for (const value of forbidden) assert.ok(!text.includes(value), 'the service output printed a forbidden value');
  for (const line of logs.stderr.split('\n').filter(Boolean)) json(line);
});

test('startup refuses a non-loopback bind without TLS, and schema drift, with exit 3 and no settings in the output', { skip }, async () => {
  const bind = pg.cli(['serve', '--listen-host', '0.0.0.0', '--listen-port', '1']);
  assert.equal(bind.status, 3, bind.stdout.slice(0, 300));
  assert.equal(json(bind.stdout).error, 'tls-required');
  const original = (await pg.query('SELECT checksum FROM ' + pg.schema + '.schema_migrations WHERE version = 1')).rows[0].checksum;
  try {
    await pg.query('UPDATE ' + pg.schema + '.schema_migrations SET checksum = $1 WHERE version = 1', ['0'.repeat(64)]);
    const drift = pg.cli(['serve', '--listen-host', '127.0.0.1', '--listen-port', '1']);
    assert.equal(drift.status, 3, drift.stdout.slice(0, 300));
    for (const value of [pg.database.host, pg.database.name, pg.database.app_user, pg.database.app_password_file]) assert.ok(!(drift.stdout + drift.stderr).includes(value));
  } finally { await pg.query('UPDATE ' + pg.schema + '.schema_migrations SET checksum = $1 WHERE version = 1', [original]); }
});

test('pg environment isolation: garbage PG* variables and a PGPASSFILE do not influence the connection, and a wrong password fails without falling back', { skip }, async () => {
  const garbage = { PGHOST: 'garbage.invalid', PGPORT: '1', PGUSER: 'nobody', PGDATABASE: 'nothing', PGSSLMODE: 'require', PGOPTIONS: '-c bogus=1', PGPASSWORD: 'wrong', PGCONNECT_TIMEOUT: '1', pgservice: 'x' };
  const fine = pg.cli(['migrate', '--status'], { env: garbage });
  assert.equal(fine.status, 0, fine.stdout.slice(0, 300) + fine.stderr.slice(0, 300));
  // A wrong migrator password file, while PGPASSFILE holds the correct password in pgpass format.
  const dir = join(pg.scratch, 'isolation');
  mkdirSync(dir, { recursive: true });
  const wrong = join(dir, 'wrong.pw');
  writeFileSync(wrong, 'definitely-wrong\n', { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(wrong, 0o600);
  const correct = readFileSync(pg.database.migrator_password_file, 'utf8').replace(/\r?\n$/, '');
  const passfile = join(dir, 'pgpass');
  writeFileSync(passfile, [pg.database.host, pg.database.port, '*', pg.database.migrator_user, correct].join(':') + '\n', { mode: 0o600 });
  const central = join(dir, 'audit-central.json');
  writeFileSync(central, JSON.stringify({ schema_version: 1, database: { ...pg.database, migrator_password_file: wrong } }));
  const refused = pg.cli(['migrate', '--status'], { env: { KORDRUN_AUDIT_CENTRAL_FILE: central, PGPASSFILE: passfile, PGPASSWORD: correct } });
  assert.notEqual(refused.status, 0, 'the wrong password must not fall back to PGPASSFILE or PGPASSWORD');
  assert.equal(json(refused.stdout).error, 'db-auth-failed');
  for (const value of [correct, 'definitely-wrong', pg.database.host]) assert.ok(!(refused.stdout + refused.stderr).includes(value));
});

test('both TLS modes work against a TLS cluster (cluster mode only)', { skip: skip || (pg.mode === 'supplied' && 'supplied servers decide their own TLS') }, async t => {
  const tls = await setupPostgres({ tls: true });
  if (tls.skip) { t.skip(tls.skip); return; }
  try {
    const status = tls.cli(['migrate', '--status']);
    assert.equal(status.status, 0, status.stdout.slice(0, 300) + status.stderr.slice(0, 300));
    const encrypted = json(status.stdout).role_checks.find(item => item.id === 'connection-encrypted');
    assert.equal(encrypted.status, 'pass', 'verify-full over TLS is encrypted');
    // sslmode require (no verification) also connects.
    const central = join(tls.scratch, 'require.json');
    writeFileSync(central, JSON.stringify({ schema_version: 1, database: { ...tls.database, sslmode: 'require', ca_file: undefined } }));
    assert.equal(tls.cli(['migrate', '--status'], { env: { KORDRUN_AUDIT_CENTRAL_FILE: central } }).status, 0);
    // verify-full without the CA is refused (the throwaway certificate is not publicly trusted).
    const noCa = join(tls.scratch, 'noca.json');
    writeFileSync(noCa, JSON.stringify({ schema_version: 1, database: { ...tls.database, ca_file: undefined } }));
    assert.notEqual(tls.cli(['migrate', '--status'], { env: { KORDRUN_AUDIT_CENTRAL_FILE: noCa } }).status, 0);
  } finally { await tls.teardown(); }
});

// ---------------------------------------------------------------------------------------------------------------------
// F1: request identity across uploads; F3: the request-keys route (follow-up F001)

const sumTokens = async (taskId, column) => Number((await pg.query('SELECT coalesce(sum(r.' + column + '), 0) AS n FROM ' + pg.schema + '.requests r WHERE r.task_id = $1', [taskId])).rows[0].n);
const requestOf = (raw, extra = {}) => ({ source_key: requestSourceKey(raw), session_id: 's1', event_time: '2026-01-02T03:04:05Z', input_tokens: 10, output_tokens: 5, raw, ...extra });

test('F1: one request seen in two uploads with other event IDs and receive times is one row and its tokens count once', { skip }, async () => {
  const task = taskOf('request-identity');
  const first = requestOf({ kind: 'api_request', request_id: 'req-A', event_id: 'e1', received_at: '2026-01-02T03:04:05Z' });
  const again = requestOf({ kind: 'api_request', request_id: 'req-A', event_id: 'e2', received_at: '2026-02-02T03:04:05Z' });
  assert.equal(first.source_key, again.source_key, 'the key is the request identity, not the event');
  assert.deepEqual([ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/r.md', '1\n')], [first]))).requests.inserted], [1]);
  const second = ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/r.md', '2\n')], [again])));
  assert.deepEqual([second.requests.inserted, second.requests.existing], [0, 1], 'the second upload finds the stored request');
  assert.equal(await count('requests', 'WHERE task_id = $1', [task.audit_id]), 1);
  assert.equal(await sumTokens(task.audit_id, 'input_tokens'), 10, 'tokens are counted once');
  // client_request_id is the second identity; request_id wins when both are present.
  const byClient = requestOf({ kind: 'api_request', client_request_id: 'cli-A', event_id: 'e3' });
  const byClientAgain = requestOf({ kind: 'api_request', client_request_id: 'cli-A', event_id: 'e4', received_at: 'later' });
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/r.md', '3\n')], [byClient])));
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/r.md', '4\n')], [byClientAgain])));
  const both = requestOf({ kind: 'api_request', request_id: 'req-A', client_request_id: 'cli-other', event_id: 'e5' });
  assert.equal(both.source_key, first.source_key, 'request_id wins');
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/r.md', '5\n')], [both])));
  assert.equal(await count('requests', 'WHERE task_id = $1', [task.audit_id]), 2, 'one row per request_id and one per client_request_id');
  assert.equal(await sumTokens(task.audit_id, 'input_tokens'), 20);
});

test('F1: requests with neither identity stay distinct observations', { skip }, async () => {
  const task = taskOf('request-no-identity');
  const one = requestOf({ kind: 'api_request', event_id: 'n1', timestamp: '2026-01-02T03:04:05Z' });
  const two = requestOf({ kind: 'api_request', event_id: 'n2', timestamp: '2026-01-02T03:04:05Z' });
  assert.notEqual(one.source_key, two.source_key);
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/n.md', '1\n')], [one, two])));
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/n.md', '2\n')], [one])));
  assert.equal(await count('requests', 'WHERE task_id = $1', [task.audit_id]), 2, 'the same observation is not duplicated, different ones are kept');
  assert.equal(await sumTokens(task.audit_id, 'input_tokens'), 20);
});

test('F1: a request row whose source_key is not the key of its request_id or client_request_id is 422 request-key-mismatch', { skip }, async () => {
  const task = taskOf('request-mismatch');
  const before = await count('requests');
  for (const raw of [{ kind: 'api_request', request_id: 'req-M' }, { kind: 'api_request', client_request_id: 'cli-M' }]) {
    refused(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/m.md', 'x\n')], [{ ...requestOf(raw), source_key: hex64() }])), 422, 'request-key-mismatch');
    refused(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/m.md', 'x\n')], [{ ...requestOf(raw), source_key: requestSourceKey({ ...raw, request_id: 'other', client_request_id: 'other' }) }])), 422, 'request-key-mismatch');
  }
  assert.equal(await count('requests'), before, 'a refused batch stores nothing');
  assert.equal(await count('documents', 'WHERE task_id = $1', [task.audit_id]), 0);
  // The correct key is accepted.
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/m.md', 'x\n')], [requestOf({ kind: 'api_request', request_id: 'req-M' })])));
});

test('F3: the request-keys route lists the stored keys in order, pages, validates its query and keeps project boundaries', { skip }, async () => {
  const task = taskOf('request-keys');
  const rows = ['k1', 'k2', 'k3'].map(id => requestOf({ kind: 'api_request', request_id: 'rk-' + id }));
  ok(await post('proj-a', creds.a.token, batchOf(task, [doc('notes/k.md', 'x\n')], rows)));
  const route = '/v1/projects/proj-a/tasks/' + task.audit_id + '/request-keys';
  const sorted = rows.map(row => row.source_key).sort();
  const all = ok(await http('GET', route, { token: creds.a.token }));
  assert.deepEqual(all, { source_keys: sorted, next_after: null });
  const page1 = ok(await http('GET', route + '?limit=2', { token: creds.a.token }));
  assert.deepEqual(page1.source_keys, sorted.slice(0, 2));
  assert.equal(page1.next_after, sorted[1]);
  const page2 = ok(await http('GET', route + '?limit=2&after=' + page1.next_after, { token: creds.a.token }));
  assert.deepEqual(page2.source_keys, sorted.slice(2));
  assert.equal(page2.next_after, null);
  assert.deepEqual(ok(await http('GET', route + '?limit=10000', { token: creds.a.token })).source_keys, sorted);
  for (const bad of ['?limit=0', '?limit=10001', '?limit=abc', '?after=zz', '?after=' + 'A'.repeat(64)]) assert.equal((await http('GET', route + bad, { token: creds.a.token })).status, 400, bad);
  assert.equal((await http('GET', route)).status, 401);
  // Another project's credential: 403 on this project's URL, 404 for this task's ID under its own project.
  refused(await http('GET', route, { token: creds.b.token }), 403, 'project-mismatch');
  assert.equal((await http('GET', '/v1/projects/proj-b/tasks/' + task.audit_id + '/request-keys', { token: creds.b.token })).status, 404);
  assert.equal((await http('GET', '/v1/projects/proj-a/tasks/' + randomUUID() + '/request-keys', { token: creds.a.token })).status, 404);
  assert.equal((await http('POST', route, { token: creds.a.token, body: {} })).status, 405);
  // The keys belong to the task: another task of the project has none.
  const empty = taskOf('request-keys-empty');
  ok(await post('proj-a', creds.a.token, batchOf(empty, [doc('notes/e.md', 'x\n')])));
  assert.deepEqual(ok(await http('GET', '/v1/projects/proj-a/tasks/' + empty.audit_id + '/request-keys', { token: creds.a.token })).source_keys, []);
});
