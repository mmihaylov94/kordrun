// Client acceptance without a checkout, production credentials or network services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs, { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { EVIDENCE_ALGORITHM, sha256Raw, sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { createServer, globalAgent } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { main } from '../tools/cli/main.mjs';
import { reviewer } from '../tools/cli/audit-review.mjs';
import { localStatus } from '../tools/cli/monitor-local.mjs';
import { assertUsage, expectedActivity } from './claude-usage-fixture.mjs';

const project = 'example';
const credential = 'kordrun-ar1.' + 'a'.repeat(16) + '.' + 'b'.repeat(43);
const config = { kind: 'kordrun-review-credential', schema_version: 1, project, credential };
const serverReply = { project, source: 'server', as_of: '2026-01-03T00:00:00Z', unsynced_work: 'unknown', scope: 'audit:read' };

test('monitor reads only matching local queue metadata, with unknown for missing observations', t => {
  const { dir, env } = fixture(t);
  env.KORDRUN_AUDIT_SYNC_HOME = dir;
  const repo = 'example/tools';
  const task = { task_id: 'monitor-demo', audit_id: '4d0fd261-fef2-4990-9131-f60060a3c78c' };
  const read = overrides => localStatus({ project, repo, task, env, ...overrides });
  assert.equal(read(), null);
  const base = join(dir, 'projects', project), tree = join(base, 'tree');
  const sync = join(base, 'sync', task.task_id);
  function write(path, fields) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify({ schema_version: 1, ...fields }));
  }
  write(join(dir, 'layout.json'), { kind: 'kordrun-audit-sync-store', machine_id: 'fixture' });
  write(join(base, 'project.json'), { project, repository_slug: repo });
  write(join(tree, 'kordrun-audit-tree.json'), { project, kind: 'kordrun-audit-tree' });
  write(join(base, 'index', task.task_id + '.json'), { task_path: 'docs/tasks/' + task.task_id, audit_id: task.audit_id });
  write(join(tree, 'docs', 'tasks', task.task_id, 'large.md'), { data: 'a'.repeat(2 ** 21) });
  write(join(sync, 'outbox', '000001.json'), {});
  const rev = '000000000001-0123456789ab-0123456789abcdef-01234567';
  write(join(sync, 'journal', rev + '.json'), {});
  assert.equal(read().last_category, null);
  assert.equal(read().pending_revisions, null);
  writeFileSync(join(sync, 'acks.jsonl'), '');
  write(join(sync, 'state.json'), { last_category: 'rejected', rejected: { batch_seq: 1 }, last_error: 'hidden' });
  const status = read();
  assert.equal(status.last_category, 'rejected');
  assert.equal(status.rejected, true);
  assert.equal(status.blocked, 1);
  assert.equal(status.pending_revisions, 1);
  assert.equal(status.outbox_batches, 1);
  assert.ok(Date.parse(status.observed_at));
  assert.doesNotMatch(JSON.stringify(status), /hidden|large\.md|fixture/);
  writeFileSync(join(sync, 'acks.jsonl'), JSON.stringify({ t: 'doc', path: 'example.md', rev }));
  assert.equal(read().pending_revisions, 0);
  assert.equal(read({ task: { ...task, audit_id: 'another' } }), null);
  assert.equal(read({ task: { ...task, task_id: '../monitor-demo' } }), null);
  assert.equal(read({ repo: 'other/tools' }), null);
  write(join(base, 'project.json'), { project: 'another', repository_slug: repo });
  assert.equal(read(), null);
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-read-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(dir, 'audit-central.json');
  const env = { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: file };
  const configure = (url, extra = {}) => writeFileSync(file, JSON.stringify({
    schema_version: 1, service_url: url, credential_dir: dir, ...extra,
  }));
  mkdirSync(join(dir, 'review'));
  const save = value => writeFileSync(join(dir, 'review', project + '.json'), JSON.stringify(value), { mode: 0o600 });
  save(config);
  const call = reviewer({ project, env });
  return { dir, configure, env, save, call };
}

async function start(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return '127.0.0.1:' + server.address().port;
}

test('no local upload key fallback, no caller-selected project, endpoint, path traversal or ambiguous PR parameters', async t => {
  const { call, configure, save } = fixture(t);
  assert.equal((await call('doctor')).error, 'review-unconfigured');
  assert.equal(reviewer({ project: '../example' }), null);
  assert.equal(reviewer({ project, client: '../user' }), null);
  const id = 'a'.repeat(8) + '-0000-0000-0000-' + 'b'.repeat(12);
  for (const [op, args] of [['admin', {}], ['doctor', { project }], ['doctor', { url: 'https://other.invalid' }],
    ['document', { id, path: '../key' }], ['document', { id, path: 'evidence/check.md', after: 12 }],
    ['find', { pr: 1 }], ['find', { head: 'a'.repeat(40) }], ['records', { id, limit: 41 }]]) {
    assert.equal((await call(op, args)).error, 'invalid-arguments');
  }
  configure('http://127.example.com');
  assert.equal((await call('doctor')).error, 'insecure-service-url');
  save({ ...config, kind: 'kordrun-audit-credential' });
  assert.equal((await call('doctor')).error, 'invalid-review-key');
  save({ ...config, project: 'another' });
  assert.equal((await call('doctor')).error, 'invalid-review-key');
});

test('repeated review reads do not accumulate connect listeners on a pooled socket', async t => {
  const { configure, call } = fixture(t);
  const server = createServer((req, res) => res.end(JSON.stringify(serverReply)));
  server.keepAliveTimeout = 30000;
  const host = await start(t, server);
  configure('http://' + host);
  const key = globalAgent.getName({ host: '127.0.0.1', port: server.address().port });
  assert.equal((await call('doctor')).ok, true);
  const socket = globalAgent.freeSockets[key]?.[0];
  assert.ok(socket);
  const initial = socket.listenerCount('connect');
  for (let i = 0; i < 3; i++) assert.equal((await call('doctor')).ok, true);
  assert.ok(globalAgent.freeSockets[key]?.[0] === socket);
  assert.equal(socket.listenerCount('connect'), initial);
});

test('server-only GET, labeled offline snapshots, no stale result on outage, redirects or untrusted errors', async t => {
  const { configure, call, env } = fixture(t);
  let mode = 200;
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, 'Bearer ' + credential);
    assert.ok(req.url.startsWith('/v1/projects/example/review/doctor'));
    res.writeHead(mode, { location: 'http://127.0.0.1:1/' });
    res.end(JSON.stringify(mode === 200 ? serverReply : { error: credential }));
  });
  const host = await start(t, server);
  configure('http://' + host);
  assert.equal((await call('doctor')).source, 'server');
  let output;
  const rc = await main(['audit', 'doctor', '--project', project, '--snapshot'], { env, out: value => { output = value; } });
  assert.equal(rc, 0);
  assert.equal(JSON.parse(output).source, 'offline-snapshot');
  assert.equal(JSON.parse(output).freshness, 'unknown');
  for (mode of [302, 401, 503]) {
    const result = await call('doctor');
    assert.equal(result.error, 'http-' + mode);
    assert.ok(!JSON.stringify(result).includes(credential));
  }
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  const offline = await call('doctor');
  assert.equal(offline.source, 'unavailable');
  assert.equal(offline.freshness, 'unknown');
  assert.ok(!JSON.stringify(offline).includes(host));
});

test('HTTPS requires a trusted certificate and supports an explicit private CA', async t => {
  const { dir, configure, call } = fixture(t);
  const cert = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
  const create = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-out', cert, '-keyout', key],
    { env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*' }, stdio: 'ignore' });
  if (create.error?.code === 'ENOENT') return t.skip('openssl is unavailable');
  assert.equal(create.status, 0);
  const server = httpsServer({ cert: readFileSync(cert), key: readFileSync(key) }, (_, res) => res.end(JSON.stringify(serverReply)));
  const url = 'https://' + await start(t, server);
  configure(url);
  assert.equal((await call('doctor')).error, 'tls-failed');
  configure(url, { ca_file: cert });
  assert.equal((await call('doctor')).ok, true);
});

test('CLI and existing MCP activity tool preserve task-wide groups on a one-event page', async t => {
  const { configure, env } = fixture(t);
  const id = 'aaaaaaaa-abcd-4123-a567-000000000001';
  const reply = { ...serverReply, task: { audit_id: id }, ...expectedActivity(), items: [{ sequence: 1 }], next_after: 1 };
  for (const key of Object.keys(reply.requests)) reply.requests[key] = Number(reply.requests[key]);
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    assert.equal(url.pathname, '/v1/projects/example/review/activity');
    assert.equal(url.searchParams.get('id'), id);
    assert.equal(url.searchParams.get('limit'), '1');
    res.end(JSON.stringify(reply));
  });
  configure('http://' + await start(t, server));
  let cli, mcp;
  assert.equal(await main(['audit', 'activity', '--project', project, '--id', id, '--limit', '1'],
    { env, out: text => { cli = JSON.parse(text); } }), 0);
  assertUsage(cli, 'api');
  const params = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'fixture', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
    name: 'get_agent_activity', arguments: { id, limit: 1 } };
  const input = Readable.from([JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) + '\n']);
  const output = new Writable({ write(chunk, _, done) { mcp = JSON.parse(chunk.toString()); done(); } });
  assert.equal(await main(['mcp', 'serve', '--project', project], { env, input, output }), 0);
  assert.deepEqual(JSON.parse(mcp.result.content[0].text), cli);
});

test('isolated MCP sessions expose read tools and sanitized errors even without any service access', async () => {
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'fixture', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
  const frames = [
    { method: 'server/discover', params: { _meta } },
    { method: 'tools/list', params: { _meta } },
    { method: 'tools/call', params: { _meta, name: 'check_access' } },
    { method: 'tools/call', params: { _meta, name: 'check_access', arguments: { project: 'elsewhere' } } },
    { method: 'tools/call', params: { _meta, name: 'upload' } },
    { method: 'tools/list', params: { _meta: { ..._meta, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } },
  ].map((msg, id) => JSON.stringify({ jsonrpc: '2.0', id, ...msg }));
  const input = Readable.from([frames.join('\n') + '\nbroken\n', 'x'.repeat(66000) + '\n']);
  const messages = [];
  const output = new Writable({ write(chunk, _, done) { messages.push(JSON.parse(chunk.toString())); done(); } });
  assert.equal(await main(['mcp', 'serve', '--project', project], { env: { KORDRUN_REQUIRE_OVERRIDES: '1' }, input, output }), 0);
  assert.ok(messages[0].result.supportedVersions.includes('2026-07-28'));
  assert.ok(messages[1].result.tools.some(t => t.name === 'find_task'));
  assert.equal(JSON.parse(messages[2].result.content[0].text).error, 'review-unconfigured');
  assert.equal(JSON.parse(messages[3].result.content[0].text).error, 'invalid-arguments');
  assert.deepEqual(messages.slice(4).map(msg => msg.error.code), [-32602, -32022, -32700, -32600]);
});

// Local review fixtures are independent of any repository, runtime session or upload.
const localId = 'aaaaaaaa-abcd-4123-a567-000000000001';
const otherId = 'aaaaaaaa-abcd-4123-a567-000000000002';
const localTask = '2026-01-03-review-fixture';
const repo = 'example/tools';
const previous = 'a'.repeat(40), current = 'b'.repeat(40);
const created_at = '2026-01-03T00:00:00.000Z';
const pr = { repo, pr: 27 };
const privateText = 'private-fixture-value';
const checkpoint = { type: 'checkpoint', stage: 'testing', next_action: 'check CI',
  open_items: ['resolve review finding'], summary: 'token=' + privateText };

function put(path, content) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, typeof content === 'string' || Buffer.isBuffer(content)
    ? content : JSON.stringify({ schema_version: 1, ...content }) + '\n');
}

function localFixture(t) {
  const { dir, env, configure } = fixture(t);
  const root = join(dir, 'store'), base = join(root, 'projects', project), tree = join(base, 'tree');
  const sync = join(base, 'sync', localTask);
  env.KORDRUN_AUDIT_SYNC_HOME = root;
  env.KORDRUN_AUDIT_HOME = join(dir, 'collector');
  put(join(root, 'layout.json'), { kind: 'kordrun-audit-sync-store', machine_id: 'dddddddd-abcd-4123-a567-000000000003', created_at });
  put(join(base, 'project.json'), { project, repository_slug: repo });
  put(join(tree, 'kordrun-audit-tree.json'), { kind: 'kordrun-audit-tree', project });
  function addTask(id, audit_id) {
    const task_path = 'custom/reviews/' + id;
    const task = join(tree, task_path);
    put(join(base, 'index', id + '.json'), { task_path, audit_id, created_at });
    put(join(task, 'task.json'), { id, created_at, workflow: 'feature' });
    mkdirSync(join(task, 'records'));
    return task;
  }
  const task = addTask(localTask, localId);
  async function run(operation, args = {}, ok = true, selected = project) {
    const argv = ['audit', operation, '--local', '--project', selected];
    if (operation !== 'find') args = { id: localId, ...args };
    for (const [key, value] of Object.entries(args)) {
      argv.push('--' + key);
      if (value !== true) argv.push(String(value));
    }
    let output;
    const rc = await main(argv, { env, out: text => { output = text; } });
    assert.ok(!output.includes(privateText) && !output.includes(credential) && !output.includes('kordrun-read-'));
    const result = JSON.parse(output);
    assert.equal(result.ok, ok, operation + ' ' + output.slice(0, 400));
    assert.equal(rc === 0, ok);
    assert.equal(result.source, 'local');
    assert.equal(result.freshness, 'unknown');
    assert.ok(Number.isFinite(Date.parse(result.as_of)));
    if (ok) {
      assert.equal(result.project, selected);
      if (operation !== 'find') assert.equal(result.task.audit_id, args.id);
      if (result.items || operation === 'document') assert.match(result.pin, /^[a-f0-9]{64}$/);
    } else assert.ok(result.error);
    return result;
  }
  return { dir, env, configure, root, base, tree, task, sync, addTask, run };
}

function record(task, sequence, event, original) {
  const path = event.evidence_path ?? event.prompt_path;
  const evidence = path ? { path, algorithm: EVIDENCE_ALGORITHM, sha256: sha256Utf8Lf(original) } : null;
  put(join(task, 'records', String(sequence).padStart(6, '0') + '.json'),
    { sequence, recorded_at: created_at, event, evidence });
}

function publish(task, sequence, head_sha, extra = {}) {
  const evidence_path = 'evidence/' + sequence + '.md';
  const content = 'Delivered ' + head_sha + '\n';
  put(join(task, evidence_path), content);
  record(task, sequence, { type: 'delivery', state: 'published', pr_url: 'https://github.com/' + repo + '/pull/27',
    head_sha, evidence_path, ...extra }, content);
}

test('explicit local lookup works outside a checkout, with no server fallback in either direction', async t => {
  const { dir, env, task, run } = localFixture(t);
  publish(task, 1, previous);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/kordrun.mjs', import.meta.url)),
    'audit', 'find', '--local', '--project', project, '--repo', repo, '--pr', '27', '--head', current],
    { cwd: dir, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const stale = JSON.parse(result.stdout);
  assert.equal(stale.source, 'local');
  assert.equal(stale.ambiguous, false);
  assert.equal(stale.items[0].audit_id, localId);
  assert.equal(stale.items[0].delivery_head, 'mismatch');
  assert.equal(stale.items[0].recorded_head, previous);
  for (const query of [{ id: localId }, { task: localTask }, { commit: previous }]) {
    const page = await run('find', query);
    assert.deepEqual(page.items.map(row => row.task_id), [localTask]);
    assert.equal(page.items[0].delivery_head, 'unknown');
  }
  let online;
  assert.equal(await main(['audit', 'find', '--project', project, '--task', localTask],
    { env, out: text => { online = JSON.parse(text); } }), 1);
  assert.equal(online.error, 'review-unconfigured');
  assert.equal(online.source, 'unavailable');
  await run('find', { pr: 27 }, false);
  await run('find', { head: current }, false);
  assert.deepEqual((await run('find', { ...pr, repo: 'other/tools' })).items, []);
});

test('local follow-up compares the latest delivery for this PR and preserves unresolved findings', async t => {
  const { task, run } = localFixture(t);
  record(task, 1, checkpoint);
  publish(task, 2, previous);
  const stale = await run('summary', { head: current });
  assert.equal(stale.delivery_head, 'mismatch');
  assert.deepEqual(stale.task.open_items, checkpoint.open_items);
  assert.equal(stale.task.reconciled, false);
  assert.equal(stale.task.checkpoint.event.stage, 'testing');
  const prefix = 'follow-ups/F001/';
  const prompt_path = prefix + 'prompts/001.md';
  put(join(task, prompt_path), 'repair');
  record(task, 3, { type: 'follow-up', action: 'start', follow_up_id: 'F001',
    session_id: privateText, context_mode: 'continued', prompt_path }, 'repair');
  publish(task, 4, current, { open_items: [] });
  const evidence_path = prefix + 'outcomes/001.md';
  put(join(task, evidence_path), 'repaired');
  const outcome = { follow_up_id: 'F001', outcome: 'completed', evidence_path };
  record(task, 5, { type: 'outcome', ...outcome }, 'repaired');
  record(task, 6, { type: 'follow-up', action: 'finish', ...outcome }, 'repaired');
  const summary = await run('summary', { head: current });
  assert.equal(summary.delivery_head, 'match');
  assert.match(summary.verification, /evidence/i);
  assert.equal(summary.task.outcome.sequence, 5);
  assert.equal(summary.task.record_count, 6);
  assert.equal(summary.task.missing_record_count, 0);
  assert.deepEqual(summary.task.open_items, []);
  assert.equal(summary.task.reconciled, true);
  const followups = await run('followups');
  assert.deepEqual(followups.items.map(row => [row.follow_up, row.action, row.outcome]), [['F001', 'finish', 'completed']]);
  assert.equal((await run('find', { ...pr, commit: previous, head: current })).items[0].delivery_head, 'match');
  publish(task, 7, 'c'.repeat(40), { pr_url: 'https://github.com/example/tools/pull/28' });
  assert.equal((await run('find', { ...pr, head: current })).items[0].recorded_head, current);
  assert.deepEqual((await run('find', { ...pr, commit: 'c'.repeat(40) })).items, []);
});

test('local head comparison never filters ambiguous results and pages require a stable pin', async t => {
  const { task, run, addTask } = localFixture(t);
  publish(task, 1, previous);
  const second = addTask('2026-01-03-other', otherId);
  publish(second, 1, current);
  const query = { ...pr, head: current, limit: 1 };
  const page = await run('find', query);
  assert.equal(page.ambiguous, true);
  assert.equal(page.next_after, 1);
  const next = { ...query, after: page.next_after };
  await run('find', next, false);
  const rest = await run('find', { ...next, pin: page.pin });
  assert.equal(rest.next_after, null);
  const rows = [...page.items, ...rest.items];
  assert.deepEqual(rows.map(row => row.delivery_head).sort(), ['match', 'mismatch']);
  assert.deepEqual(rows.map(row => row.audit_id).sort(), [localId, otherId]);
  publish(second, 2, previous);
  assert.equal((await run('find', { ...next, pin: page.pin }, false)).error, 'concurrent-change');
});

test('local record pages preserve sequence gaps, normalized evidence hashes and independent verification references', async t => {
  const { task, run } = localFixture(t);
  record(task, 1, checkpoint);
  publish(task, 3, previous);
  const proof = 'Passed on ' + previous + '\n';
  const delivery = { type: 'delivery', state: 'ready', head_sha: previous,
    pr_url: 'https://github.com/example/tools/pull/27', evidence_path: 'delivery.md',
    verification_path: 'verification.md', verification_sha256: sha256Utf8Lf(proof) };
  record(task, 4, delivery, 'ready\n');
  put(join(task, 'delivery.md'), 'ready\r\n');
  put(join(task, 'verification.md'), proof.replace('\n', '\r\n'));
  const ready = (await run('summary')).task.delivery;
  assert.equal(ready.evidence_status, 'verified');
  assert.equal(ready.verification_reference.status, 'verified');
  put(join(task, 'verification.md'), 'changed');
  put(join(task, 'evidence/3.md'), 'newer');
  record(task, 5, { type: 'outcome', outcome: 'completed', follow_up_id: null, evidence_path: 'outcomes/001.md' }, 'missing');
  record(task, 6, { type: 'outcome', outcome: 'completed', follow_up_id: null, evidence_path: 'outcomes/002.md' }, 'unknown');
  put(join(task, 'outcomes/002.md'), Buffer.from([255]));
  const page = await run('records', { limit: 2 });
  assert.equal(page.task.missing_record_count, 1);
  assert.deepEqual(page.items.map(row => row.sequence), [1, 3]);
  assert.match(page.items[0].event.summary, /redacted/);
  assert.equal(page.items[1].evidence_status, 'changed');
  const next = { pin: page.pin, after: page.next_after };
  const rest = await run('records', next);
  assert.equal(rest.items[0].verification_reference.status, 'changed');
  assert.deepEqual(rest.items.map(row => row.evidence_status), ['verified', 'missing', 'unverifiable']);
  const only = await run('records', { type: 'delivery' });
  assert.deepEqual(only.items.map(row => row.sequence), [3, 4]);
  assert.equal((await run('records', { ...next, type: 'delivery' }, false)).error, 'concurrent-change');
  put(join(task, 'delivery.md'), 'changed');
  assert.equal((await run('records', next, false)).error, 'concurrent-change');
});

test('local verification distinguishes current files from pinned prior revisions and stream content', async t => {
  const { task, run } = localFixture(t);
  const path = 'evidence/check.json';
  const pin = { path: 'evidence/output.txt', sha256: sha256Utf8Lf('token=original\n') };
  put(join(task, pin.path), 'token=original\r\n');
  put(join(task, path), { kind: 'kordrun-verification', prior: { ...pin, path: 'evidence/prior.json' },
    execution: { commands: [{ stdout: pin, stderr: { ...pin, path: '../hidden' } }] } });
  const doc = await run('document', { path });
  assert.deepEqual(doc.verification_links.map(ref => ref.status), ['missing', 'verified', 'unverifiable']);
  const first = await run('document', { path: pin.path });
  put(join(task, pin.path), 'token=changed\r\n');
  assert.equal((await run('document', { path })).verification_links[1].status, 'changed');
  assert.equal((await run('document', { path: pin.path, pin: first.pin }, false)).error, 'concurrent-change');
});

test('local document inventory excludes private files and redacts before paging current text', async t => {
  const { task, run } = localFixture(t);
  const path = 'follow-ups/F001/evidence/check.md';
  const visible = ['agents/001-result.md', 'decisions/001.md', 'findings.md', path, 'reviews/001.md', 'verification.md'];
  const hidden = ['task.json', 'config/private.json', 'agents/001-prompt.md', 'status.md', 'evidence/run.lock', 'evidence/run.tmp'];
  for (const name of visible) put(join(task, name), 'check');
  for (const name of hidden.slice(1)) put(join(task, name), privateText);
  const text = 'x'.repeat(11999) + '\u{1f642} Bearer ' + privateText + '\n' + credential + '\n/home/owner/' + privateText + '\nend';
  put(join(task, path), text);
  const paths = async operation => (await run(operation)).items.map(row => row.path);
  assert.deepEqual(await paths('documents'), visible);
  assert.deepEqual(await paths('decisions'), ['decisions/001.md']);
  assert.deepEqual(await paths('findings'), ['agents/001-result.md', 'findings.md', 'reviews/001.md']);
  const list = await run('verification');
  assert.deepEqual(list.items.map(row => row.path), [path, 'verification.md']);
  assert.equal(list.items[0].follow_up, 'F001');
  assert.equal(list.items[0].sha256, sha256Raw(text));
  for (const name of [...hidden, 'Evidence/run.lock', path.toUpperCase(), '../project.json', 'C:\\private', 'evidence/NUL']) {
    await run('document', { path: name }, false);
  }
  const first = await run('document', { path });
  assert.equal(first.next_after, 11999);
  assert.equal(first.pin, sha256Raw(text));
  assert.equal(first.text, 'x'.repeat(11999));
  await run('document', { path, after: first.next_after }, false);
  const next = { path, after: first.next_after, pin: first.pin };
  const tail = await run('document', next);
  assert.equal(tail.next_after, null);
  assert.match(tail.text, /^\u{1f642} \[redacted\]\n\[redacted\]\n\[local-path\]\nend$/u);
  put(join(task, path), 'updated');
  assert.equal((await run('document', next, false)).error, 'concurrent-change');
  put(join(task, path), Buffer.from([0]));
  assert.equal((await run('document', { path }, false)).error, 'non-text');
  for (const invalid of [{ revision: 1 }, { snapshot: true }, { client: 'codex' }, { pin: 'invalid' }]) {
    await run('document', { path, ...invalid }, false);
  }
  for (const operation of ['doctor', 'activity', 'search']) await run(operation, {}, false);
});

test('local review rejects malformed data, cross-project and unsafe task paths without leaking details', async t => {
  const { base, task, run } = localFixture(t);
  publish(task, 1, current);
  await run('find', { ...pr }, false, '../example');
  await run('summary', { id: otherId }, false);
  await run('summary', {}, false, 'elsewhere');
  await run('document', { path: 'records/000001.json' }, false);
  const index = join(base, 'index', localTask + '.json');
  const file = join(task, 'records', '000001.json');
  for (const [path, invalid] of [
    [join(base, 'project.json'), { project: 'elsewhere', repository_slug: repo }],
    [index, { audit_id: localId, task_path: '../tree/custom/reviews/' + localTask, created_at }],
    [join(task, 'task.json'), { id: 'foreign', workflow: 'feature', created_at }],
    [file, '{' + privateText],
    [file, { sequence: 2, recorded_at: created_at, event: checkpoint, evidence: null }],
  ]) {
    const saved = readFileSync(path);
    put(path, invalid);
    await run('summary', {}, false);
    put(path, saved);
  }
  rmSync(join(task, 'task.json'));
  await run('summary', {}, false);
});

test('local document lookup refuses hardlinks and linked ancestors', async t => {
  const { dir, task, run } = localFixture(t);
  const outside = join(dir, 'outside');
  put(join(outside, 'private.md'), privateText);
  const hardlink = join(task, 'verification.md');
  linkSync(join(outside, 'private.md'), hardlink);
  await run('document', { path: 'verification.md' }, false);
  rmSync(hardlink);
  symlinkSync(outside, join(task, 'evidence'), process.platform === 'win32' ? 'junction' : 'dir');
  await run('document', { path: 'evidence/private.md' }, false);
});

test('local sync reports missing observations, partial acknowledgement, retained rejections and blocked files', async t => {
  const { task, sync, run } = localFixture(t);
  publish(task, 1, current);
  const never = (await run('summary')).sync;
  for (const key of ['acknowledged_documents', 'pending_revisions', 'outbox_batches', 'rejected_batches', 'rejected', 'last_category']) {
    assert.equal(never[key], null, key);
  }
  const rev = '000000000001-0123456789ab-0123456789abcdef-01234567';
  put(join(sync, 'journal', rev + '.json'), privateText);
  put(join(sync, 'journal', rev.replace('0001-', '0002-') + '.json'), privateText);
  put(join(sync, 'outbox/000003.json'), privateText);
  put(join(sync, 'rejected/000002.json'), privateText);
  put(join(sync, 'state.json'), { last_category: 'rejected', rejected: { batch_seq: 2 }, last_error: privateText });
  put(join(task, 'evidence/large.md'), Buffer.alloc(2 ** 21 + 1));
  assert.equal((await run('sync')).sync.pending_revisions, 2);
  const ack = { t: 'doc', path: 'task.json', sha256: sha256Raw(readFileSync(join(task, 'task.json'))), rev, batch_seq: 1 };
  put(join(sync, 'acks.jsonl'), JSON.stringify(ack) + '\n');
  const observed = (await run('sync')).sync;
  assert.equal(observed.acknowledged_documents, 1);
  assert.equal(observed.pending_revisions, 1);
  assert.equal(observed.blocked, 1);
  assert.equal(observed.outbox_batches, 1);
  assert.equal(observed.rejected_batches, 1);
  assert.equal(observed.rejected, true);
  assert.equal(observed.last_category, 'rejected');
  put(join(sync, 'state.json'), { last_category: privateText, rejected: null });
  put(join(sync, 'acks.jsonl'), '{' + privateText);
  const retry = (await run('sync')).sync;
  assert.equal(retry.rejected, false);
  assert.equal(retry.rejected_batches, 1);
  assert.equal(retry.last_category, null);
  assert.equal(retry.pending_revisions, null);
  assert.equal(retry.acknowledged_documents, null);
  assert.equal((await run('document', { path: 'evidence/large.md' }, false)).error, 'local-limit');
});

// Count forbidden attempts even if the command handles the injected error.
// These process-wide mocks are confined to this file's sequential test and
// restored before the fixture cleanup runs.
test('local success and failure avoid network, credential, upload payload, collector and write APIs', async t => {
  const { dir, root, env, configure, task, sync, run } = localFixture(t);
  publish(task, 1, previous);
  configure('http://127.0.0.1:1', { sync_dir: root });
  delete env.KORDRUN_AUDIT_SYNC_HOME;
  const secrets = [join(dir, 'review'), join(dir, 'example.json'), env.KORDRUN_AUDIT_HOME,
    join(root, 'projects', project, 'capture'), join(root, 'projects', project, 'bindings')];
  for (const folder of secrets.slice(2)) put(join(folder, 'data.jsonl'), privateText);
  put(secrets[1], privateText);
  const payloads = [join(sync, 'outbox/000001.json'), join(sync, 'rejected/000002.json'),
    join(sync, 'journal/000000000001-0123456789ab-0123456789abcdef-01234567.json')];
  for (const file of payloads) put(file, privateText);
  const snapshot = () => fs.readdirSync(root, { recursive: true }).sort().map(name => {
    const file = join(root, name), stat = fs.lstatSync(file, { bigint: true });
    return [name, stat.mtimeNs, stat.ino, stat.isFile() ? sha256Raw(readFileSync(file)) : null];
  });
  const originalStore = snapshot();
  const attempts = [];
  function deny(name) {
    attempts.push(name);
    throw new Error('prohibited offline access');
  }
  const watch = (object, method) => {
    const original = object[method];
    t.mock.method(object, method, function (path, ...args) {
      if (typeof path === 'string') {
        if (/^[\\/]{2}/.test(path) || secrets.some(prefix => path.startsWith(prefix))) deny(method);
        if (!/stat/i.test(method) && payloads.includes(path)) deny(method);
        if (/^open(Sync)?$/.test(method)) {
          const flags = args[0];
          if (typeof flags === 'number' ? flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT |
            fs.constants.O_TRUNC | fs.constants.O_APPEND) : flags && flags !== 'r') deny(method);
        }
      }
      return original.call(this, path, ...args);
    });
  };
  try {
    t.mock.method(Socket.prototype, 'connect', () => deny('connect'));
    t.mock.method(globalThis, 'fetch', () => deny('fetch'));
    for (const method of ['lstat', 'stat', 'open', 'readFile', 'opendir', 'readdir']) {
      watch(fs, method + 'Sync');
      watch(fs.promises, method);
    }
    for (const method of ['mkdir', 'writeFile', 'appendFile', 'unlink', 'rename', 'rm', 'truncate']) {
      t.mock.method(fs, method + 'Sync', () => deny(method));
      t.mock.method(fs.promises, method, () => deny(method));
    }
    syncBuiltinESMExports();
    await run('find', pr);
    await run('sync');
    await run('document', { path: 'evidence/1.md' });
    await run('document', { path: 'evidence/missing.md' }, false);
    await run('summary', { id: otherId }, false);
    env.KORDRUN_AUDIT_SYNC_HOME = join(dir, 'absent');
    await run('find', pr, false);
    env.KORDRUN_AUDIT_SYNC_HOME = '//fixture.invalid/store';
    await run('summary', {}, false);
    env.KORDRUN_AUDIT_CENTRAL_FILE = '//fixture.invalid/settings.json';
    await run('summary', {}, false);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(attempts, []);
  assert.deepEqual(snapshot(), originalStore);
});

test('local reads reject an in-flight evidence change before returning projected data', async t => {
  const { task, run } = localFixture(t);
  publish(task, 1, previous);
  const file = join(task, 'evidence/1.md');
  const open = fs.openSync, close = fs.closeSync;
  let watched, replaced = false;
  try {
    t.mock.method(fs, 'openSync', (path, ...args) => {
      const fd = open(path, ...args);
      if (path === file && !replaced) watched = fd;
      return fd;
    });
    t.mock.method(fs, 'closeSync', fd => {
      close(fd);
      if (fd === watched && !replaced) {
        replaced = true;
        writeFileSync(file, 'changed during review');
      }
    });
    syncBuiltinESMExports();
    const result = await run('document', { path: 'evidence/1.md' }, false);
    assert.ok(replaced);
    assert.equal(result.error, 'concurrent-change');
    assert.equal(result.text, undefined);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

function assertPartial(result, count) {
  assert.equal(result.incomplete, true);
  assert.ok(Array.isArray(result.warnings));
  const codes = new Set();
  for (const warning of result.warnings) {
    assert.deepEqual(Object.keys(warning).sort(), ['code', 'count']);
    assert.match(warning.code, /^[a-z][a-z0-9-]{0,63}$/);
    assert.ok(Number.isSafeInteger(warning.count) && warning.count > 0);
    codes.add(warning.code);
  }
  assert.equal(codes.size, result.warnings.length, 'aggregate warnings by code');
  assert.equal(result.warnings.reduce((sum, item) => sum + item.count, 0), count);
}

test('offline reliability reports a complete clean lookup and a definite clean miss', async t => {
  const { task, run } = localFixture(t);
  publish(task, 1, current);
  for (const number of [27, 28]) {
    const page = await run('find', { repo, pr: number });
    assert.equal(page.incomplete, false);
    assert.deepEqual(page.warnings, []);
    assert.equal(page.ambiguous, false);
    assert.equal(page.items.length, number === 27 ? 1 : 0);
  }
  assert.equal((await run('summary', { id: otherId }, false)).error, 'not-found');
});

test('offline reliability keeps PR, UUID and pinned evidence readable beside an orphan and malformed indexes', async t => {
  const { base, task, run } = localFixture(t);
  publish(task, 1, current);
  put(join(base, 'index', '--help.json'), { task_path: '--help', audit_id: otherId, created_at });
  const copies = 32;
  for (let i = 0; i < copies; i++) put(join(base, 'index', privateText + '-' + i + '.json'), '{' + privateText);
  const read = async (operation, args) => {
    const result = await run(operation, args);
    assertPartial(result, copies + 1);
    assert.ok(!JSON.stringify(result).includes('--help'));
    return result;
  };
  for (const query of [pr, { id: localId }]) {
    const page = await read('find', { ...query, head: current });
    assert.equal(page.ambiguous, null);
    assert.deepEqual(page.items.map(row => [row.audit_id, row.delivery_head]), [[localId, 'match']]);
  }
  const empty = await read('find', { repo, pr: 28 });
  assert.equal(empty.ambiguous, null);
  assert.deepEqual(empty.items, []);
  assert.equal((await read('summary')).task.delivery.evidence_status, 'verified');
  assert.equal((await read('records')).items[0].evidence_status, 'verified');
  const doc = (await read('verification')).items.find(item => item.path === 'evidence/1.md');
  assert.ok(doc);
  assert.equal((await read('document', { path: doc.path, pin: doc.sha256 })).text, 'Delivered ' + current + '\n');
  await read('sync');
  assert.notEqual((await run('summary', { id: otherId }, false)).error, 'not-found');
});

for (const damage of ['missing task root', 'linked task root', 'malformed record']) {
  test('offline reliability isolates an unrelated ' + damage + ' and refuses direct selection', async t => {
    const { dir, base, tree, task, addTask, run } = localFixture(t);
    publish(task, 1, previous);
    const id = '2026-01-03-damaged';
    const task_path = 'custom/reviews/' + id;
    if (damage === 'malformed record') {
      const bad = addTask(id, otherId);
      put(join(bad, 'records', '000001.json'), '{' + privateText);
    } else {
      put(join(base, 'index', id + '.json'), { task_path, audit_id: otherId, created_at });
      if (damage === 'linked task root') {
        const outside = join(dir, privateText);
        put(join(outside, 'task.json'), { id, created_at, workflow: 'feature' });
        publish(outside, 1, current);
        symlinkSync(outside, join(tree, task_path), process.platform === 'win32' ? 'junction' : 'dir');
      }
    }
    const page = await run('find', pr);
    assertPartial(page, 1);
    assert.equal(page.ambiguous, null);
    assert.deepEqual(page.items.map(item => item.audit_id), [localId]);
    assert.equal((await run('document', { path: 'evidence/1.md' })).text, 'Delivered ' + previous + '\n');
    for (const [operation, args] of [['summary', { id: otherId }], ['find', { id: otherId }], ['find', { task: id }]]) {
      const failure = await run(operation, args, false);
      assert.notEqual(failure.error, 'not-found');
      assert.ok(!failure.items && !failure.task);
    }
  });
}

test('offline reliability keeps ambiguity and rejects a changed excluded entry between pages', async t => {
  const { base, task, addTask, run } = localFixture(t);
  publish(task, 1, previous);
  publish(addTask('2026-01-03-other', otherId), 1, current);
  const bad = join(base, 'index', 'broken.json');
  put(bad, '{' + privateText + '1');
  const query = { ...pr, limit: 1 };
  const page = await run('find', query);
  assertPartial(page, 1);
  assert.equal(page.ambiguous, true);
  assert.equal(page.next_after, 1);
  const next = { ...query, pin: page.pin, after: page.next_after };
  assert.equal((await run('find', next)).items[0].audit_id, otherId);
  put(bad, '{' + privateText + '2');
  assert.equal((await run('find', next, false)).error, 'concurrent-change');
});

test('offline reliability refuses duplicate UUIDs and invalid store boundaries even with unrelated damage', async t => {
  const { root, base, tree, task, run } = localFixture(t);
  publish(task, 1, current);
  put(join(base, 'index', 'broken.json'), '{' + privateText);
  for (const marker of [join(root, 'layout.json'), join(base, 'project.json'), join(tree, 'kordrun-audit-tree.json')]) {
    const saved = readFileSync(marker);
    put(marker, { project: 'elsewhere', kind: privateText });
    await run('find', pr, false);
    await run('summary', {}, false);
    put(marker, saved);
  }
  put(join(base, 'index', 'duplicate.json'), { task_path: 'custom/reviews/duplicate', audit_id: localId, created_at });
  await run('find', pr, false);
  await run('summary', {}, false);
});

for (const damage of ['oversized', 'linked']) {
  test('offline reliability skips an unrelated ' + damage + ' index without opening it', async t => {
    const { dir, base, task, run } = localFixture(t);
    publish(task, 1, current);
    const bad = join(base, 'index', damage + '.json');
    const target = join(dir, 'outside.json');
    if (damage === 'oversized') put(bad, privateText.padEnd(65537));
    else {
      put(target, { task_path: 'custom/reviews/linked', audit_id: localId, created_at });
      linkSync(target, bad);
    }
    const attempts = [];
    try {
      for (const method of ['openSync', 'readFileSync']) {
        const original = fs[method];
        t.mock.method(fs, method, (path, ...args) => {
          if (path === bad || path === target) attempts.push(path);
          return original(path, ...args);
        });
      }
      syncBuiltinESMExports();
      const page = await run('find', pr);
      assert.deepEqual(page.items.map(row => row.audit_id), [localId]);
      assertPartial(page, 1);
      assert.deepEqual(page.warnings, [{ code: 'invalid-index-entry', count: 1 }]);
      assertPartial(await run('summary'), 1);
      assert.equal((await run('find', { task: damage }, false)).error, 'local-unavailable');
      assert.deepEqual(attempts, []);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

test('offline reliability refuses a duplicate UUID even under an invalid index filename', async t => {
  const { base, task, run } = localFixture(t);
  publish(task, 1, current);
  put(join(base, 'index', '--help.json'), { task_path: '--help', audit_id: localId, created_at });
  await run('find', pr, false);
  await run('summary', {}, false);
});

test('offline reliability isolates ENAMETOOLONG during task lookup and refuses the affected UUID', async t => {
  const { task, addTask, run } = localFixture(t);
  const damaged = addTask('2026-01-03-damaged', otherId);
  publish(damaged, 1, previous);
  publish(task, 1, current);
  const lstat = fs.lstatSync;
  let injected = false;
  try {
    t.mock.method(fs, 'lstatSync', (path, ...args) => {
      if (path !== damaged) return lstat(path, ...args);
      injected = true;
      throw Object.assign(new Error(privateText), { code: 'ENAMETOOLONG' });
    });
    syncBuiltinESMExports();
    const page = await run('find', pr);
    assert.ok(injected);
    assertPartial(page, 1);
    assert.deepEqual(page.warnings, [{ code: 'unreadable-task', count: 1 }]);
    assert.equal(page.ambiguous, null);
    assert.deepEqual(page.items.map(row => row.audit_id), [localId]);
    assert.equal((await run('summary', { id: otherId }, false)).error, 'local-unavailable');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
