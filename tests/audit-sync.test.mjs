// Offline sync of opted-in tasks (plan revision 005 sections 5.2 to 5.4, criteria 18 to 23) against a fake service: outbox and ack
// bookkeeping, every crash window, A to B to A, request acks, rejection handling, blocked files, the summary, status gating and the
// precondition exits. The runtime runs as real child processes; the fake service answers in this process. No PostgreSQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import { utimesSync, appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, defaultConfig, RUNTIME } from './runtime-fixtures.mjs';
import { sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { tempDir } from './config-fixtures.mjs';

const PROJECT = 'rt-demo';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ROUTE = { type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null };

/** A fake audit service: stores revisions per path, replays by idempotency key, and can refuse, fail or drop responses. */
async function fakeService(t) {
  const state = { mode: 'ok', attempts: 0, posts: [], byKey: new Map(), latest: new Map(), revisions: new Map(), requestKeys: new Set(), checkEvidence: true, refuseSha: new Set(), noKeysRoute: false };
  const server = http.createServer((req, res) => {
    state.attempts += 1;
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (state.mode === 'refuse') { req.socket.destroy(); return; }
      if (req.method === 'GET' && state.mode !== '404') {
        const url = new URL(req.url, 'http://x');
        if (url.pathname.endsWith('/request-keys') && state.noKeysRoute) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not-found","message":"No such route."}'); return; }
        res.writeHead(200, { 'content-type': 'application/json' });
        if (url.pathname.endsWith('/request-keys')) {
          const limit = Number(url.searchParams.get('limit') ?? 10000), after = url.searchParams.get('after');
          const keys = [...state.requestKeys].sort().filter(key => after === null || key > after).slice(0, limit);
          res.end(JSON.stringify({ source_keys: keys, next_after: keys.length === limit ? keys.at(-1) : null }));
        } else res.end(JSON.stringify({ documents: [...state.revisions].map(([path, list]) => ({ path, kind: 'other', latest_revision: list.length, sha256: list.at(-1).sha256, size: list.at(-1).content.length })) }));
        return;
      }
      if (req.method !== 'POST') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      state.posts.push(body);
      if (state.mode === '401') { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"credential-revoked"}'); return; }
      if (state.mode === '500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"db-error"}'); return; }
      if (state.mode === '422') { res.writeHead(422, { 'content-type': 'application/json' }); res.end('{"error":"hash-mismatch"}'); return; }
      if (body.documents.some(doc => state.refuseSha.has(doc.sha256))) { res.writeHead(422, { 'content-type': 'application/json' }); res.end('{"error":"hash-mismatch"}'); return; }
      if (state.checkEvidence && !state.byKey.has(body.idempotency_key)) {
        const known = new Set([...state.revisions].flatMap(([path, list]) => list.map(item => path + '\0' + sha256Utf8Lf(item.content))));
        for (const doc of body.documents) known.add(doc.path + '\0' + doc.sha256_utf8_lf);
        const missing = body.documents.filter(doc => /^records\/\d{6}\.json$/.test(doc.path)).map(doc => JSON.parse(Buffer.from(doc.content_base64, 'base64').toString('utf8')))
          .find(record => record.evidence && !known.has(record.evidence.path + '\0' + record.evidence.sha256));
        if (missing) { res.writeHead(422, { 'content-type': 'application/json' }); res.end('{"error":"evidence-missing"}'); return; }
      }
      const prior = state.byKey.get(body.idempotency_key);
      let result;
      if (prior) result = { ...prior, status: 'replayed' };
      else {
        const documents = body.documents.map(doc => {
          const list = state.revisions.get(doc.path) ?? [];
          const latest = list.at(-1);
          const created = !latest || latest.sha256 !== doc.sha256;
          if (created) list.push({ sha256: doc.sha256, content: Buffer.from(doc.content_base64, 'base64') });
          state.revisions.set(doc.path, list);
          return { path: doc.path, sha256: doc.sha256, revision: list.length, new: created };
        });
        result = { batch_id: 'batch-' + (state.byKey.size + 1), status: 'accepted', documents, records: [], requests: { inserted: body.requests.length, existing: 0 } };
        state.byKey.set(body.idempotency_key, result);
        for (const row of body.requests) state.requestKeys.add(row.source_key);
      }
      if (state.mode === 'drop') { req.socket.destroy(); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }));
  state.url = 'http://127.0.0.1:' + server.address().port;
  state.docPosts = path => state.posts.flatMap(post => post.documents.filter(doc => doc.path === path));
  return state;
}

function runtime(p, args, { env = {}, input, cwd = p.root } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [RUNTIME, ...args], { cwd, env: { ...p.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', status => resolve({ status, stdout, stderr, out: stdout + '\n' + stderr }));
    child.stdin.end(input ?? '');
  });
}
const parse = text => { try { return JSON.parse(text); } catch { assert.fail('not JSON: ' + String(text).slice(0, 400)); } };

/** A central project, its sync store and a fake service; `configured: false` leaves the service URL out. */
async function world(t, { mode = 'ok', configured = true, summary = true, syncDirKey = true } = {}) {
  const service = await fakeService(t);
  service.mode = mode;
  const dir = tempDir(t, 'kordrun-sync-');
  const syncDir = join(dir, 'sync store'), credDir = join(dir, 'credentials');
  mkdirSync(credDir, { recursive: true });
  const central = join(dir, 'audit-central.json');
  writeFileSync(central, JSON.stringify({ schema_version: 1, ...(syncDirKey ? { sync_dir: syncDir } : {}), credential_dir: credDir, ...(configured ? { service_url: service.url } : {}) }));
  const credential = join(credDir, PROJECT + '.json');
  writeFileSync(credential, JSON.stringify({ schema_version: 1, kind: 'kordrun-audit-credential', project: PROJECT, credential: 'kordrun-ak1.0123456789abcdef.' + 'x'.repeat(43) }), { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(credential, 0o600);
  const config = { ...defaultConfig(), schema_version: 3, audit: { storage: 'central', summary } };
  const p = createProject(t, { config, name: 'central' });
  const env = { KORDRUN_AUDIT_CENTRAL_FILE: central };
  const w = {
    p, service, syncDir, env, central, dir,
    rt: (args, options = {}) => runtime(p, args, { ...options, env: { ...env, ...(options.env ?? {}) } }),
    projectDir: join(syncDir, 'projects', PROJECT),
    async start(slug = 'sync-task') {
      const run = await w.rt(['start', slug, '--prompt-file', p.prompt]);
      assert.equal(run.status, 0, run.out.slice(0, 600));
      const started = parse(run.stdout);
      w.taskPath = started.taskPath;
      w.taskId = started.taskPath.split('/').at(-1);
      w.tree = join(w.projectDir, 'tree', ...started.taskPath.split('/'));
      w.folder = join(w.projectDir, 'sync', w.taskId);
      w.scratch = started.audit.scratch_dir;
      return started;
    },
    async record(event = { type: 'checkpoint', stage: 'implement', next_action: 'Continue ' + randomUUID(), open_items: [] }) {
      mkdirSync(w.scratch, { recursive: true });
      const input = join(w.scratch, 'event-' + randomUUID() + '.json');
      writeFileSync(input, JSON.stringify(event));
      return w.rt(['record', w.taskPath, '--input', input]);
    },
    sync: (extra = {}) => w.rt(['sync', w.taskPath], extra),
    status: async () => parse((await w.rt(['sync', 'status'])).stdout).tasks.find(task => task.task === w.taskPath),
    acks: () => (existsSync(join(w.folder, 'acks.jsonl')) ? readFileSync(join(w.folder, 'acks.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean) : []),
    outbox: () => (existsSync(join(w.folder, 'outbox')) ? readdirSync(join(w.folder, 'outbox')).filter(name => /^\d{6}\.json$/.test(name)).sort() : []),
    state: () => JSON.parse(readFileSync(join(w.folder, 'state.json'), 'utf8')),
    gitStatus: () => p.gitTry('status', '--porcelain', '--ignored', '--untracked-files=all').stdout.split('\n').filter(Boolean),
  };
  return w;
}

test('a task starts, records and resumes with the service down: exit 0, a pending outbox batch, nothing in the checkout', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  const started = await w.start();
  assert.equal(started.audit.storage, 'central');
  assert.ok(started.audit_sync, 'start reports audit_sync');
  assert.ok(!existsSync(join(w.p.root, started.taskPath)), 'the task directory is not in the checkout');
  const recorded = await w.record();
  assert.equal(recorded.status, 0, recorded.out.slice(0, 400));
  assert.ok(recorded.stderr.split('\n').filter(line => /audit/i.test(line)).length <= 1, 'record prints at most one audit stderr line');
  const resumed = await w.rt(['resume', w.taskPath]);
  assert.equal(resumed.status, 0, resumed.out.slice(0, 400));
  assert.ok(parse(resumed.stdout).audit_sync);
  assert.ok(w.outbox().length >= 1, 'a batch is waiting');
  assert.ok(w.state().backoff_until, 'the failure set a backoff');
  const before = w.service.attempts;
  assert.equal((await w.record()).status, 0);
  assert.equal(w.service.attempts, before, 'automatic sync is skipped while in backoff');
  assert.deepEqual(w.gitStatus(), [], 'the checkout is clean');
  assert.equal(existsSync(join(w.p.root, '.kordrun')) || existsSync(join(w.p.root, '.dayflow')), false);
});

test('an explicit sync ignores backoff, uploads every document in order with acks, and a second sync sends nothing', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  await w.record();
  w.service.mode = 'ok';
  const run = await w.sync();
  assert.equal(run.status, 0, run.out.slice(0, 500));
  assert.equal(parse(run.stdout).status, 'synced');
  assert.deepEqual(w.outbox(), []);
  const acked = new Set(w.acks().filter(ack => ack.t === 'doc').map(ack => ack.path));
  for (const path of ['task.json', 'prompts/001.md', 'records/000001.json']) assert.ok(acked.has(path), path + ' is acknowledged');
  const sentDocs = w.service.posts.flatMap(post => post.documents.map(doc => doc.path + '@' + doc.sha256));
  assert.equal(new Set(sentDocs).size, sentDocs.length, 'no identical content is sent twice');
  const sent = w.service.posts.flatMap(post => post.documents.map(doc => doc.path));
  for (const post of w.service.posts) {
    const order = post.documents.map(doc => doc.path.startsWith('records/'));
    assert.ok(order.indexOf(true) === -1 || !order.slice(order.indexOf(true)).includes(false), 'within a batch the records follow the other documents');
  }
  assert.ok(!sent.some(path => /\.(lock|tmp|takeover)$|\.lock\.break$/.test(path)), 'transient files are never uploaded');
  for (const post of w.service.posts) {
    assert.match(post.idempotency_key, /^[0-9a-f]{64}$/);
    assert.ok(post.batch_seq >= 1 && /^[0-9a-f-]{36}$/.test(post.batch_uuid));
  }
  const posts = w.service.posts.length;
  const again = await w.sync();
  assert.equal(again.status, 0);
  assert.equal(w.service.posts.length, posts, 'nothing pending, nothing sent');
  const status = await w.status();
  assert.deepEqual([status.pending_documents, status.pending_requests, status.outbox_batches], [[], 0, 0]);
});

test('crash window (b): a crash after the outbox write resends the same batch verbatim', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  writeFileSync(join(w.tree, 'notes.md'), 'new content\n');
  w.service.posts.length = 0;
  const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'outbox' } });
  assert.equal(crashed.status, 75, crashed.out.slice(0, 300));
  assert.equal(w.service.posts.length, 0, 'nothing was sent');
  const files = w.outbox();
  assert.equal(files.length, 1);
  const stored = JSON.parse(readFileSync(join(w.folder, 'outbox', files[0]), 'utf8'));
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.length, 1);
  assert.equal(w.service.posts[0].idempotency_key, stored.idempotency_key, 'the same key');
  assert.deepEqual(w.service.posts[0], stored.body, 'the same body');
  assert.deepEqual(w.outbox(), []);
});

test('crash window (c): a crash after the server committed replays by key, appends the acks once, and creates no duplicate', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  w.service.posts.length = 0;
  const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'send' } });
  assert.equal(crashed.status, 75, crashed.out.slice(0, 300));
  assert.equal(w.service.posts.length, 1);
  assert.deepEqual(w.acks(), [], 'no ack was written');
  assert.equal(w.outbox().length, 1);
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.length, 2, 'the batch was sent again');
  assert.equal(w.service.posts[1].idempotency_key, w.service.posts[0].idempotency_key);
  assert.equal(w.service.byKey.size, 1, 'the server stored it once');
  for (const [path, revisions] of w.service.revisions) assert.equal(revisions.length, 1, path + ' has one revision');
  assert.ok(w.acks().some(ack => ack.path === 'task.json'));
  assert.deepEqual(w.outbox(), []);
});

test('crash window (d): a crash after the acks, before the unlink, removes the file without sending', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'ack' } });
  assert.equal(crashed.status, 75, crashed.out.slice(0, 300));
  assert.equal(w.outbox().length, 1, 'the acknowledged batch file is still there');
  assert.ok(w.acks().length > 0);
  const posts = w.service.posts.length;
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.length, posts, 'nothing is sent again');
  assert.deepEqual(w.outbox(), []);
});

test('crash window (a): leftover temporary files in the outbox are ignored and a new batch is built', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  writeFileSync(join(w.folder, 'outbox', '000001.json.tmp-1-abc'), '{"half":');
  assert.equal((await w.sync()).status, 0);
  assert.ok(w.service.posts.length >= 1);
  assert.ok(w.acks().some(ack => ack.path === 'task.json'));
});

test('crash window (e): a torn last ack line is ignored and the document is sent again without corrupting later acks', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  assert.equal((await w.sync()).status, 0);
  const file = join(w.folder, 'acks.jsonl');
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const last = JSON.parse(lines.at(-1));
  writeFileSync(file, lines.slice(0, -1).join('\n') + '\n' + lines.at(-1).slice(0, 20));
  const pending = await w.status();
  assert.ok(pending.pending_documents.includes(last.path), 'the torn ack means the document is pending again');
  w.service.posts.length = 0;
  assert.equal((await w.sync()).status, 0);
  const after = await w.status();
  assert.deepEqual(after.pending_documents, [], 'the resend was acknowledged in a readable line');
  assert.equal(w.service.docPosts(last.path).length, 1, 'one round: the next sync sent the torn document once and acknowledged it, with no extra resend');
  assert.equal(w.acks().filter(ack => ack.path === last.path).length >= 1, true);
});

test('crash window (f): a file changed after the snapshot is sent as the snapshot and is pending again afterwards', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const original = readFileSync(join(w.tree, 'prompts', '001.md'));
  writeFileSync(join(w.tree, 'prompts', '001.md'), 'second version\n');
  w.service.posts.length = 0;
  assert.equal((await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'outbox' } })).status, 75);
  const snapshot = readFileSync(join(w.tree, 'prompts', '001.md'));
  writeFileSync(join(w.tree, 'prompts', '001.md'), 'changed after the snapshot\n');
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.docPosts('prompts/001.md')[0].sha256, sha(snapshot), 'the snapshot was sent verbatim');
  assert.notEqual(sha(original), sha(snapshot));
  assert.deepEqual((await w.status()).pending_documents, [], 'the sync loop went on to send the changed file as a new batch');
  assert.equal(w.service.revisions.get('prompts/001.md').length, 3, 'the original, the snapshot and the later change');
});

test('crash window (g): the sequence number is never reused after state is lost', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  writeFileSync(join(w.tree, 'notes.md'), 'first\n');
  assert.equal((await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'outbox' } })).status, 75);
  const state = w.state();
  writeFileSync(join(w.folder, 'state.json'), JSON.stringify({ ...state, next_batch_seq: 1 }));
  assert.equal((await w.sync()).status, 0);
  writeFileSync(join(w.tree, 'notes.md'), 'one\n');
  assert.equal((await w.sync()).status, 0);
  const seqs = w.service.posts.map(post => post.batch_seq);
  assert.equal(new Set(seqs).size, seqs.length, 'sequence numbers are unique: ' + seqs.join(','));
  assert.deepEqual([...seqs], [...seqs].sort((a, b) => a - b));
});

test('A to B to A makes three revisions: the latest ack decides, not the history', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const file = join(w.tree, 'notes.md');
  for (const text of ['A\n', 'B\n', 'A\n']) {
    writeFileSync(file, text);
    assert.equal((await w.sync()).status, 0);
  }
  assert.equal(w.service.revisions.get('notes.md').length, 3);
  const acks = w.acks().filter(ack => ack.path === 'notes.md');
  assert.deepEqual(acks.map(ack => ack.revision), [1, 2, 3]);
  assert.equal((await w.status()).pending_documents.length, 0);
  assert.equal(w.service.docPosts('notes.md').length, 3);
});

test('requests of a bound session are uploaded once and acknowledged by source key', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  assert.equal((await w.rt(['bind', w.taskPath, '--session', 'sess-1'])).status, 0);
  const hook = await w.rt(['hook'], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: w.p.root, session_id: 'sess-1', agent_id: 'a1', agent_type: 'kordrun:planner' }) });
  assert.equal(hook.status, 0, hook.out.slice(0, 300));
  assert.ok(existsSync(join(w.projectDir, 'capture')) || readdirSync(w.projectDir).length > 0, 'the event is captured in the store');
  assert.equal(w.gitStatus().filter(line => !/\.md$/.test(line)).length, 0, 'nothing in the checkout');
  const day = new Date().toISOString().slice(0, 10);
  mkdirSync(join(w.projectDir, 'capture'), { recursive: true });
  const events = [{ kind: 'api_request', session_id: 'sess-1', timestamp: '2026-01-02T03:04:05Z', observed_model: 'model-x', input_tokens: 11, output_tokens: 22 },
    { kind: 'api_request', session_id: 'sess-1', timestamp: '2026-01-02T03:04:06Z' }, { kind: 'api_request', session_id: 'other-session', timestamp: '2026-01-02T03:04:07Z', input_tokens: 1 }];
  appendFileSync(join(w.projectDir, 'capture', day + '.jsonl'), events.map(event => JSON.stringify(event)).join('\n') + '\n');
  assert.equal((await w.sync()).status, 0);
  const sent = w.service.posts.flatMap(post => post.requests);
  assert.equal(sent.length, 2, 'the two api_request events of the bound session became request rows, not the other session');
  const known = sent.find(row => row.input_tokens === 11);
  assert.deepEqual([known.output_tokens, known.observed_model, known.cache_read_tokens], [22, 'model-x', null]);
  const unknown = sent.find(row => row.input_tokens === null);
  assert.ok(unknown && unknown.output_tokens === null, 'unknown token fields stay null');
  const keys = w.acks().filter(ack => ack.t === 'req').map(ack => ack.source_key);
  assert.deepEqual(new Set(keys), new Set(sent.map(row => row.source_key)));
  const posts = w.service.posts.length;
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.length, posts, 'acknowledged requests are not sent again');
  for (const row of sent) for (const field of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens']) assert.ok(row[field] === null || row[field] === undefined || Number.isInteger(row[field]), field + ' is a number or null');
});

test('a permanent 4xx rejects the batch: automatic sync stops, status shows it, an explicit sync starts a fresh batch', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: '422' });
  await w.start();
  const state = w.state();
  assert.ok(state.rejected, 'the rejection is recorded');
  assert.equal(state.rejected.code, 'hash-mismatch');
  assert.ok(readdirSync(join(w.folder, 'rejected')).length === 1);
  const rejected = JSON.parse(readFileSync(join(w.folder, 'rejected', readdirSync(join(w.folder, 'rejected'))[0]), 'utf8'));
  assert.ok(rejected.error && rejected.body);
  const posts = w.service.posts.length;
  assert.equal((await w.record()).status, 0);
  assert.equal(w.service.posts.length, posts, 'automatic sync stays stopped');
  assert.deepEqual((await w.status()).rejected, state.rejected);
  w.service.mode = 'ok';
  const run = await w.sync();
  assert.equal(run.status, 0, run.out.slice(0, 300));
  const fresh = w.service.posts.at(-1);
  assert.notEqual(fresh.batch_uuid, rejected.batch_uuid);
  assert.ok(fresh.batch_seq > rejected.batch_seq);
  assert.equal(w.state().rejected, null);
});

test('a 5xx keeps the batch and backs off; the verbatim resend succeeds later', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: '500' });
  await w.start();
  assert.equal(w.outbox().length, 1);
  assert.equal(w.state().rejected, null);
  assert.ok(w.state().backoff_until);
  const key = w.service.posts[0].idempotency_key;
  w.service.mode = 'ok';
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.at(-1).idempotency_key, key);
});

test('files over 2 MiB are blocked: listed in status and verify (exit 1), never uploaded', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  writeFileSync(join(w.tree, 'big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1, 7));
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.docPosts('big.bin').length, 0);
  const status = await w.status();
  assert.deepEqual(status.blocked.map(item => item.path), ['big.bin']);
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 1, verify.out.slice(0, 300));
  assert.deepEqual(parse(verify.stdout).blocked.map(item => item.path), ['big.bin']);
  rmSync(join(w.tree, 'big.bin'));
  assert.equal((await w.status()).blocked.length, 0);
});

test('sync verify compares the central index with local hashes', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const documents = new Map();
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ documents: [...documents].map(([path, sha256]) => ({ path, sha256 })) })); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(() => done())));
  const central = join(w.dir, 'verify-central.json');
  const settings = JSON.parse(readFileSync(w.central, 'utf8'));
  writeFileSync(central, JSON.stringify({ ...settings, service_url: 'http://127.0.0.1:' + server.address().port }));
  const verify = () => w.rt(['sync', 'verify', w.taskPath], { env: { KORDRUN_AUDIT_CENTRAL_FILE: central } });
  const incomplete = await verify();
  assert.equal(incomplete.status, 1);
  assert.equal(parse(incomplete.stdout).status, 'incomplete');
  for (const name of ['task.json', 'prompts/001.md']) documents.set(name, sha(readFileSync(join(w.tree, ...name.split('/')))));
  for (const name of readdirSync(join(w.tree, 'records'))) documents.set('records/' + name, sha(readFileSync(join(w.tree, 'records', name))));
  const everything = [];
  const walk = (dir, prefix) => { for (const name of readdirSync(dir)) { const full = join(dir, name); if (statSync(full).isDirectory()) walk(full, prefix + name + '/'); else everything.push(prefix + name); } };
  walk(w.tree, '');
  for (const name of everything) if (!/\.(lock|tmp|takeover)$/.test(name)) documents.set(name, sha(readFileSync(join(w.tree, ...name.split('/')))));
  const complete = await verify();
  assert.equal(complete.status, 0, complete.out.slice(0, 400));
  assert.equal(parse(complete.stdout).status, 'complete');
  documents.set('prompts/001.md', '0'.repeat(64));
  const mismatch = parse((await verify()).stdout);
  assert.deepEqual(mismatch.mismatched, ['prompts/001.md']);
});

test('the summary is the only repository file, is deterministic, and the task scanners ignore it', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  await w.record();
  const first = await w.rt(['summary', w.taskPath, '--write']);
  assert.equal(first.status, 0, first.out.slice(0, 300));
  const summaryPath = parse(first.stdout).path;
  const file = join(w.p.root, ...summaryPath.split('/'));
  assert.ok(existsSync(file));
  const bytes = readFileSync(file);
  const preview = parse((await w.rt(['summary', w.taskPath])).stdout);
  assert.equal(preview.written, false);
  assert.equal(Buffer.from(preview.content).equals(bytes) || preview.content === bytes.toString('utf8'), true, 'the preview equals the written file');
  assert.ok(!/(?:[A-Za-z]:\\|\/Users\/|\/home\/)/.test(bytes.toString('utf8')), 'no machine path in the summary');
  const git = w.gitStatus();
  assert.deepEqual(git.map(line => line.slice(3)), [summaryPath], 'git sees exactly the summary');
  // The scanners (listBranchTasks and friends) must not treat <tasks.root>/<id>.md as a task. A start needs a clean tree, so commit it first.
  w.p.commitAll('Add the task summary');
  const firstBranch = w.p.git('branch', '--show-current');
  const other = await w.rt(['start', 'second-task', '--prompt-file', w.p.prompt]);
  assert.equal(other.status, 0, other.out.slice(0, 900));
  w.p.git('switch', '-q', firstBranch);
  const resumed = await w.rt(['resume', w.taskPath]);
  assert.equal(resumed.status, 0, resumed.out.slice(0, 500));
  assert.deepEqual(readFileSync(file), bytes, 'the summary file is unchanged');
  assert.equal(w.gitStatus().filter(line => !line.endsWith('.md')).length, 0);
});

test('a task missing from the local store exits 3 audit-task-not-local on resume, sync and verify', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const missing = 'work/audit/2026-01-01-nope';
  for (const args of [['resume', missing], ['sync', missing], ['sync', 'verify', missing]]) {
    const run = await w.rt(args);
    assert.equal(run.status, 3, args.join(' ') + ': ' + run.out.slice(0, 300));
    assert.match(run.out, /audit-task-not-local/);
    assert.match(run.out, /cross-machine resume is not supported until step 13/);
  }
  rmSync(w.tree, { recursive: true, force: true });
  const gone = await w.rt(['resume', w.taskPath]);
  assert.equal(gone.status, 3, gone.out.slice(0, 300));
  assert.match(gone.out, /audit-task-not-local/);
});

test('a missing sync directory refuses start and resume with audit-sync-unavailable and writes nothing', { timeout: 120000 }, async t => {
  const w = await world(t, { syncDirKey: false });
  const before = w.p.snapshot();
  const run = await w.rt(['start', 'no-sync', '--prompt-file', w.p.prompt]);
  assert.equal(run.status, 3, run.out.slice(0, 400));
  assert.match(run.out, /audit-sync-unavailable/);
  assert.deepEqual(w.p.snapshot(), before, 'the repository is untouched');
  assert.equal(existsSync(w.syncDir), false);
  const resume = await w.rt(['resume', 'work/audit/2026-01-01-x']);
  assert.equal(resume.status, 3);
  assert.match(resume.out, /audit-sync-unavailable/);
});

test('without a service URL the commands work and report not-configured, with no network use', { timeout: 120000 }, async t => {
  const w = await world(t, { configured: false });
  const started = await w.start();
  assert.equal(started.audit_sync.status, 'not-configured');
  assert.equal(w.service.attempts, 0);
  assert.equal((await w.record()).status, 0);
  assert.ok(w.outbox().length === 0);
});

test('a project that did not opt in refuses the sync commands with a precondition and no store', { timeout: 120000 }, async t => {
  const w = await world(t);
  const plain = createProject(t, { name: 'plain' });
  const started = plain.start('plain-task');
  const run = await runtime(plain, ['sync', 'status'], { env: w.env });
  assert.notEqual(run.status, 0);
  assert.match(run.out, /audit-central-not-enabled/);
  assert.equal(existsSync(w.syncDir), false);
  assert.ok(started.taskPath);
});

test('the legacy start-task CLI refuses an opted-in project with exit 3 audit-central-unsupported and writes nothing', { timeout: 120000 }, async t => {
  const w = await world(t);
  const before = w.p.snapshot();
  const legacy = join(RUNTIME, '..', 'start-task.mjs');
  const run = await new Promise(resolve => {
    const child = spawn(process.execPath, [legacy, 'legacy-task', '--prompt-file', w.p.prompt], { cwd: w.p.root, env: { ...w.p.env, ...w.env } });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', status => resolve({ status, out }));
  });
  assert.equal(run.status, 3, run.out.slice(0, 400));
  assert.match(run.out, /audit-central-unsupported/);
  assert.deepEqual(w.p.snapshot(), before);
  assert.equal(existsSync(w.syncDir), false);
});

test('isLoopbackHost: only loopback hosts may use http', async () => {
  const { isLoopbackHost } = await import('../tools/workflow/audit-sync.mjs');
  assert.equal(typeof isLoopbackHost, 'function', 'audit-sync.mjs exports isLoopbackHost');
  for (const host of ['127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]']) assert.equal(isLoopbackHost(host), true, host);
  for (const host of ['127.example.com', '127.0.0.1.nip.io', '10.0.0.1', 'example.com']) assert.equal(isLoopbackHost(host), false, host);
});

test('an http:// service_url on a non-loopback host is refused without sending a request', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const central = join(w.dir, 'plain-http-central.json');
  const settings = JSON.parse(readFileSync(w.central, 'utf8'));
  writeFileSync(central, JSON.stringify({ ...settings, service_url: 'http://10.255.255.1:9' }));
  writeFileSync(join(w.tree, 'notes.md'), 'pending content\n'); // something to upload, so the sync must reach the service
  w.service.posts.length = 0;
  const run = await w.rt(['sync', w.taskPath], { env: { KORDRUN_AUDIT_CENTRAL_FILE: central } });
  assert.notEqual(run.status, 0, run.out.slice(0, 400));
  assert.equal(w.service.posts.length, 0);
  assert.ok(run.out.includes('insecure-service-url'), 'the refusal names insecure-service-url: ' + run.out.slice(0, 400));
});

// ---------------------------------------------------------------------------------------------------------------------
// F1 and F3 (follow-up F001): request identity across syncs, and verify covering requests

const capture = (w, events) => {
  const day = new Date().toISOString().slice(0, 10);
  mkdirSync(join(w.projectDir, 'capture'), { recursive: true });
  appendFileSync(join(w.projectDir, 'capture', day + '.jsonl'), events.map(event => JSON.stringify(event)).join('\n') + '\n');
};
const bind = async (w, session) => assert.equal((await w.rt(['bind', w.taskPath, '--session', session])).status, 0);
const countOf = value => { assert.equal(typeof value, 'number', 'requests.local, stored and missing are counts'); return value; };

test('F1: the same request observed again with another event_id and received_at is posted and acknowledged once across two syncs', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  await bind(w, 'sess-id');
  capture(w, [{ kind: 'api_request', session_id: 'sess-id', timestamp: '2026-01-02T03:04:05Z', request_id: 'req-same', client_request_id: 'cli-1', event_id: 'ev-1', received_at: '2026-01-02T03:04:06Z', input_tokens: 5 }]);
  assert.equal((await w.sync()).status, 0);
  capture(w, [{ kind: 'api_request', session_id: 'sess-id', timestamp: '2026-01-02T03:04:05Z', request_id: 'req-same', client_request_id: 'cli-other', event_id: 'ev-2', received_at: '2026-03-04T05:06:07Z', input_tokens: 5 },
    { kind: 'api_request', session_id: 'sess-id', timestamp: '2026-01-02T03:05:00Z', client_request_id: 'cli-2', event_id: 'ev-3', received_at: '2026-01-02T03:05:01Z' }]);
  assert.equal((await w.sync()).status, 0);
  capture(w, [{ kind: 'api_request', session_id: 'sess-id', timestamp: '2026-01-02T03:05:00Z', client_request_id: 'cli-2', event_id: 'ev-4', received_at: '2026-06-01T00:00:00Z' }]);
  assert.equal((await w.sync()).status, 0);
  const sent = w.service.posts.flatMap(post => post.requests);
  const key = createHash('sha256').update('kordrun-request-v1\nrequest:req-same', 'utf8').digest('hex');
  const clientKey = createHash('sha256').update('kordrun-request-v1\nclient:cli-2', 'utf8').digest('hex');
  assert.equal(sent.filter(row => row.source_key === key).length, 1, 'request_id is the identity: sent once');
  assert.equal(sent.filter(row => row.source_key === clientKey).length, 1, 'client_request_id is the identity when request_id is absent: sent once');
  assert.equal(sent.length, 2);
  assert.equal(w.acks().filter(ack => ack.t === 'req' && ack.source_key === key).length, 1, 'acknowledged once');
  assert.deepEqual((await w.status()).pending_requests, 0);
});

test('F1: events without a request identity are separate observations', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  await bind(w, 'sess-none');
  capture(w, [{ kind: 'api_request', session_id: 'sess-none', timestamp: '2026-01-02T03:04:05Z', event_id: 'a' }, { kind: 'api_request', session_id: 'sess-none', timestamp: '2026-01-02T03:04:05Z', event_id: 'b' }]);
  assert.equal((await w.sync()).status, 0);
  assert.equal(w.service.posts.flatMap(post => post.requests).length, 2);
});

test('F3: verify is incomplete while requests are pending locally and the service stores none, and complete after the sync', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  await bind(w, 'sess-verify');
  assert.equal((await w.sync()).status, 0);
  capture(w, [{ kind: 'api_request', session_id: 'sess-verify', timestamp: '2026-01-02T03:04:05Z', request_id: 'rv-1', input_tokens: 1 }, { kind: 'api_request', session_id: 'sess-verify', timestamp: '2026-01-02T03:04:06Z', request_id: 'rv-2' }]);
  assert.equal(w.service.requestKeys.size, 0, 'the service stores no request');
  const pending = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(pending.status, 1, pending.out.slice(0, 500));
  const incomplete = parse(pending.stdout);
  assert.equal(incomplete.status, 'incomplete');
  assert.equal(countOf(incomplete.requests.local), 2);
  assert.equal(countOf(incomplete.requests.stored), 0);
  assert.equal(countOf(incomplete.requests.missing), 2);
  assert.ok(typeof incomplete.capture_coverage === 'string' && incomplete.capture_coverage.length > 20, 'the capture coverage note is present');
  assert.equal((await w.sync()).status, 0);
  const done = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(done.status, 0, done.out.slice(0, 500));
  const complete = parse(done.stdout);
  assert.equal(complete.status, 'complete');
  assert.deepEqual([countOf(complete.requests.local), countOf(complete.requests.stored), countOf(complete.requests.missing)], [2, 2, 0]);
  assert.ok(complete.capture_coverage, 'the note is present on a complete result too');
});

test('F3: verify is incomplete when the service lost a stored request even though every document matches', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  await bind(w, 'sess-lost');
  capture(w, [{ kind: 'api_request', session_id: 'sess-lost', timestamp: '2026-01-02T03:04:05Z', request_id: 'rl-1' }]);
  assert.equal((await w.sync()).status, 0);
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
  w.service.requestKeys.clear();
  const lost = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(lost.status, 1);
  assert.equal(countOf(parse(lost.stdout).requests.missing), 1);
});

test('F3: verify is incomplete for a rejected batch and for blocked files, and reports them as pending', { timeout: 180000 }, async t => {
  const rejected = await world(t, { mode: '422' });
  await rejected.start();
  const rejectedRun = await rejected.rt(['sync', 'verify', rejected.taskPath]);
  assert.equal(rejectedRun.status, 1, rejectedRun.out.slice(0, 400));
  const rejectedOut = parse(rejectedRun.stdout);
  assert.equal(rejectedOut.status, 'incomplete');
  assert.deepEqual(Object.keys(rejectedOut.pending).sort(), ['blocked', 'documents', 'outbox', 'rejected', 'requests', 'revisions']);
  assert.equal(rejectedOut.pending.rejected, 1, 'the rejected batch is counted in pending.rejected');
  const blocked = await world(t);
  await blocked.start();
  writeFileSync(join(blocked.tree, 'big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1, 7));
  assert.equal((await blocked.sync()).status, 0);
  const blockedRun = await blocked.rt(['sync', 'verify', blocked.taskPath]);
  assert.equal(blockedRun.status, 1, blockedRun.out.slice(0, 400));
  const blockedOut = parse(blockedRun.stdout);
  assert.equal(blockedOut.status, 'incomplete');
  assert.equal(blockedOut.pending.blocked, 1, 'the blocked file is counted in pending.blocked');
  assert.ok(blockedOut.capture_coverage);
});

// ---------------------------------------------------------------------------------------------------------------------
// F001 repair round 1: the revision journal (review m5, M1, M2, m1, m2)

const journalEntries = w => {
  const dir = join(w.folder, 'journal');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(name => /^\d{12}-.*\.json$/.test(name)).sort().map(name => {
    let value = null;
    try { value = JSON.parse(readFileSync(join(dir, name), 'utf8')); } catch { /* corrupt */ }
    return { name, value };
  });
};
const journalPaths = w => journalEntries(w).map(entry => entry.value?.path);

test('journal: runtime writes (start through files.create, record through the recorder) are journaled with their bytes before any upload', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  assert.equal(w.service.posts.length, 0, 'nothing was uploaded');
  const afterStart = journalEntries(w);
  for (const path of ['task.json', 'prompts/001.md']) {
    const entry = afterStart.find(item => item.value?.path === path);
    assert.ok(entry, path + ' is journaled after start');
    assert.equal(entry.value.source, 'runtime');
    assert.deepEqual(Buffer.from(entry.value.content_base64, 'base64'), readFileSync(join(w.tree, ...path.split('/'))));
    assert.equal(entry.value.sha256, sha(readFileSync(join(w.tree, ...path.split('/')))));
  }
  assert.equal((await w.record()).status, 0);
  const records = readdirSync(join(w.tree, 'records')).filter(name => /^\d{6}\.json$/.test(name));
  assert.ok(records.length >= 1);
  for (const name of records) assert.ok(journalPaths(w).includes('records/' + name), 'records/' + name + ' is journaled by the recorder');
  const names = journalEntries(w).map(entry => entry.name);
  assert.deepEqual(names, [...names].sort(), 'journal order is name order');
});

test('journal: acknowledged entries leave the journal, also after a crash at ack followed by a clean sync', { timeout: 180000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  assert.ok(journalEntries(w).length > 0, 'the outage left journal entries');
  w.service.mode = 'ok';
  assert.equal((await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'ack' } })).status, 75);
  const sentBefore = w.service.posts.flatMap(post => post.documents).length;
  assert.equal((await w.sync()).status, 0);
  assert.deepEqual(journalEntries(w), [], 'every acknowledged entry is removed');
  assert.equal(w.service.posts.flatMap(post => post.documents).length, sentBefore, 'nothing is sent again after the crash at ack');
  assert.deepEqual((await w.status()).pending_documents, []);
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).pending.revisions, 0);
});

test('M1: a record and the evidence it cites reach the service in order across a 200-document batch cut, with no 422', { timeout: 300000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  mkdirSync(join(w.tree, 'notes'), { recursive: true });
  for (let index = 0; index < 210; index++) writeFileSync(join(w.tree, 'notes', 'n' + String(index).padStart(3, '0') + '.md'), 'note ' + index + '\n');
  writeFileSync(join(w.tree, 'prompts', '002.md'), 'evidence written by an agent\n');
  const recorded = await w.record({ ...ROUTE, evidence_path: 'prompts/002.md' });
  assert.equal(recorded.status, 0, recorded.out.slice(0, 500));
  const paths = journalPaths(w);
  const recordPath = paths.filter(path => /^records\//.test(path)).at(-1);
  assert.ok(paths.indexOf('prompts/002.md') >= 0 && paths.indexOf('prompts/002.md') < paths.indexOf(recordPath), 'the cited evidence is journaled before the record');
  w.service.mode = 'ok';
  const synced = await w.sync();
  assert.equal(synced.status, 0, synced.out.slice(0, 600));
  assert.equal(w.state().rejected, null, 'no batch was refused');
  assert.ok(w.service.posts.length >= 2, 'the 200-document cut happened: ' + w.service.posts.length + ' posts');
  assert.equal(w.service.revisions.get('prompts/002.md')?.length, 1);
  assert.ok(w.service.revisions.has('records/' + recordPath.split('/').at(-1)), 'the record arrived');
  assert.equal(w.service.revisions.size >= 215, true);
  assert.deepEqual((await w.status()).pending_documents, []);
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
});

test('M2: a permanently refused revision moves to rejected/, and after the file is repaired an explicit sync succeeds and verify is complete', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
  const bad = Buffer.from('this revision is refused\n');
  writeFileSync(join(w.tree, 'notes.md'), bad);
  w.service.refuseSha.add(sha(bad));
  await w.sync();
  assert.ok(w.state().rejected, 'the refusal is recorded');
  assert.ok(readdirSync(join(w.folder, 'rejected')).length >= 1, 'the batch is in rejected/');
  assert.ok(!journalPaths(w).includes('notes.md'), 'the refused revision no longer holds the journal');
  const blocked = parse((await w.rt(['sync', 'verify', w.taskPath])).stdout);
  assert.equal(blocked.status, 'incomplete');
  writeFileSync(join(w.tree, 'notes.md'), 'repaired\n');
  const repaired = await w.sync();
  assert.equal(repaired.status, 0, repaired.out.slice(0, 500));
  assert.equal(w.state().rejected, null);
  assert.equal(w.service.revisions.get('notes.md').at(-1).content.toString('utf8'), 'repaired\n');
  assert.deepEqual(journalEntries(w), []);
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  assert.equal(parse(verify.stdout).status, 'complete');
});

test('m1: a corrupt journal entry is moved aside, the file is journaled again and pending revisions reach 0', { timeout: 180000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  const entry = journalEntries(w).find(item => item.value?.path === 'prompts/001.md');
  assert.ok(entry);
  const file = join(w.folder, 'journal', entry.name);
  writeFileSync(file, '{"torn": ');
  w.service.mode = 'ok';
  const synced = await w.sync();
  assert.equal(synced.status, 0, synced.out.slice(0, 500));
  const sent = w.service.docPosts('prompts/001.md');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sha256, sha(readFileSync(join(w.tree, 'prompts', '001.md'))), 'the current bytes were sent');
  assert.ok(!existsSync(file), 'the corrupt entry is no longer in the journal');
  assert.deepEqual(journalEntries(w).filter(item => item.value === null), [], 'no unreadable entry stays in the journal');
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  assert.equal(parse(verify.stdout).pending.revisions, 0);
});

test('m2: verify against a service without the request-keys route is unavailable (exit 3), not missing requests', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  await bind(w, 'sess-old');
  capture(w, [{ kind: 'api_request', session_id: 'sess-old', timestamp: '2026-01-02T03:04:05Z', request_id: 'old-1' }]);
  assert.equal((await w.sync()).status, 0);
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
  w.service.noKeysRoute = true;
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 3, verify.out.slice(0, 400));
  assert.equal(parse(verify.stdout).status, 'unavailable');
});

test('verify is incomplete only because an upload is pending while every stored document matches', { timeout: 180000 }, async t => {
  const w = await world(t);
  await w.start();
  writeFileSync(join(w.tree, 'pending-only.md'), 'stored but not acknowledged\n');
  assert.equal((await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'send' } })).status, 75);
  assert.equal(w.service.revisions.get('pending-only.md')?.length, 1, 'the service stored the document');
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 1, verify.out.slice(0, 400));
  const out = parse(verify.stdout);
  assert.equal(out.status, 'incomplete');
  assert.deepEqual([out.missing, out.mismatched], [[], []], 'every document matches');
  assert.ok(out.pending.outbox + out.pending.revisions + out.pending.documents >= 1, 'something is pending: ' + JSON.stringify(out.pending));
  assert.equal((await w.sync()).status, 0);
  const done = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(done.status, 0, done.out.slice(0, 400));
  assert.equal(parse(done.stdout).status, 'complete');
});

// ---------------------------------------------------------------------------------------------------------------------
// F001 repair round 2 (N1, N2, N3 and the batch stop)

test('N1: a 401 keeps every revision of a path in the journal; after the credential is fixed an explicit sync delivers them in order; a 422 still releases', { timeout: 240000 }, async t => {
  const w = await world(t);
  await w.start();
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
  w.service.mode = '401';
  const texts = ['revision A\n', 'revision B\n', 'revision C\n'];
  for (const text of texts) {
    writeFileSync(join(w.tree, 'notes.md'), text);
    await w.sync();
  }
  const kept = journalEntries(w).filter(entry => entry.value?.path === 'notes.md');
  assert.equal(kept.length, 3, 'the 401 released nothing: ' + JSON.stringify(journalPaths(w)));
  assert.deepEqual(kept.map(entry => Buffer.from(entry.value.content_base64, 'base64').toString('utf8')), texts);
  assert.equal(w.state().rejected?.retained, true, 'the 401 retains the batch and its journal entries');
  assert.ok(w.outbox().length >= 1, 'the outbox batch file is still present');
  const attempts = w.service.attempts;
  assert.equal((await w.record()).status, 0);
  assert.equal(w.service.attempts, attempts, 'automatic sync is paused after the 401');
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'incomplete', 'verify stays incomplete while entries remain');
  w.service.mode = 'ok';
  const fixed = await w.sync();
  assert.equal(fixed.status, 0, fixed.out.slice(0, 500));
  assert.deepEqual(w.service.revisions.get('notes.md').map(item => item.content.toString('utf8')), texts, 'every revision arrived, in order');
  assert.deepEqual(journalEntries(w).filter(entry => entry.value?.path === 'notes.md'), []);
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  assert.equal(parse(verify.stdout).status, 'complete');
  // A 422 (the content was refused) still releases the refused entries.
  const bad = Buffer.from('refused content\n');
  writeFileSync(join(w.tree, 'refused.md'), bad);
  w.service.refuseSha.add(sha(bad));
  await w.sync();
  assert.ok(w.state().rejected);
  assert.ok(!journalPaths(w).includes('refused.md'), 'the 422 released the refused revision');
});

test('N2: a journal.lock older than 30 s from another boot or a live PID is taken over without the 5 s waits', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  const plant = (processSpace, pid) => {
    const lock = join(w.folder, 'journal.lock');
    const old = new Date(Date.now() - 120000);
    writeFileSync(lock, JSON.stringify({ kind: 'kordrun-audit-journal-lock', schema_version: 1, pid, process_space: processSpace, token: randomUUID(), created_at: old.toISOString() }) + '\n');
    utimesSync(lock, old, old);
  };
  for (const [variant, [label, processSpace, pid]] of [['another boot with a live PID', 'boot:another-boot-id', process.pid], ['an unknown process space', { unexpected: true }, 1]].entries()) {
    plant(processSpace, pid);
    for (const name of ['lock-a.md', 'lock-b.md', 'lock-c.md']) writeFileSync(join(w.tree, 'v' + variant + '-' + name), 'written with a stale lock: ' + label + '\n');
    const started = Date.now();
    const synced = await w.sync();
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 12000, label + ': the sync took ' + elapsed + ' ms; every wait for a stale lock lasts 5 s');
    assert.notEqual(synced.status, null, 'the sync finished');
    for (const name of ['lock-a.md', 'lock-b.md', 'lock-c.md']) assert.ok(journalPaths(w).includes('v' + variant + '-' + name), label + ': ' + name + ' is journaled');
  }
  const recorded = Date.now();
  assert.equal((await w.record()).status, 0);
  assert.ok(Date.now() - recorded < 12000, 'a runtime write does not wait for a stale lock either');
  assert.ok(!existsSync(join(w.folder, 'journal.lock')), 'no lock is left behind');
});

test('N3: during the pause after a 422 a file written directly by an agent is still journaled and delivered after the repair', { timeout: 240000 }, async t => {
  const w = await world(t);
  await w.start();
  const bad = Buffer.from('refused revision\n');
  writeFileSync(join(w.tree, 'notes.md'), bad);
  w.service.refuseSha.add(sha(bad));
  await w.sync();
  assert.ok(w.state().rejected, 'the sync is paused');
  writeFileSync(join(w.tree, 'agent-note.md'), 'written directly during the pause\n');
  const attempts = w.service.attempts;
  assert.equal((await w.record()).status, 0, 'a recorder command during the pause');
  assert.equal(w.service.attempts, attempts, 'automatic sync stays paused');
  assert.ok(journalPaths(w).includes('agent-note.md'), 'the scan still journals files during the pause');
  writeFileSync(join(w.tree, 'notes.md'), 'repaired\n');
  const repaired = await w.sync();
  assert.equal(repaired.status, 0, repaired.out.slice(0, 500));
  assert.equal(w.service.revisions.get('agent-note.md')?.at(-1).content.toString('utf8'), 'written directly during the pause\n');
  assert.equal(w.service.revisions.get('notes.md').at(-1).content.toString('utf8'), 'repaired\n');
  assert.equal(parse((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
});

test('a batch stops at a path already in it: two revisions of one path with other paths between them go in separate batches, in order', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  mkdirSync(join(w.tree, 'notes'), { recursive: true });
  const steps = [['notes/a.md', 'a version 1\n'], ['notes/b.md', 'b version 1\n'], ['notes/a.md', 'a version 2\n'], ['notes/c.md', 'c version 1\n']];
  for (const [path, text] of steps) {
    writeFileSync(join(w.tree, ...path.split('/')), text);
    await w.sync();
  }
  const order = journalPaths(w).filter(path => /^notes\//.test(path));
  assert.deepEqual(order, steps.map(([path]) => path), 'the journal holds the revisions in write order');
  w.service.posts.length = 0;
  w.service.mode = 'ok';
  assert.equal((await w.sync()).status, 0);
  const batches = w.service.posts.map(post => post.documents.map(doc => doc.path).filter(path => /^notes\//.test(path))).filter(paths => paths.length);
  for (const paths of batches) assert.equal(new Set(paths).size, paths.length, 'no batch carries a path twice: ' + paths);
  assert.deepEqual(batches, [['notes/a.md', 'notes/b.md'], ['notes/a.md', 'notes/c.md']], 'the batch stops at the second notes/a.md, so notes/c.md does not overtake it');
  assert.deepEqual(w.service.revisions.get('notes/a.md').map(item => item.content.toString('utf8')), ['a version 1\n', 'a version 2\n']);
});
