// Offline sync of opted-in tasks (plan revision 005 sections 5.2 to 5.4, criteria 18 to 23) against a fake service: outbox and ack
// bookkeeping, every crash window, A to B to A, request acks, rejection handling, blocked files, the summary, status gating and the
// precondition exits. The runtime runs as real child processes; the fake service answers in this process. No PostgreSQL.
import test from 'node:test';
import { main } from '../tools/cli/main.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import { utimesSync, appendFileSync, chmodSync, closeSync, existsSync, openSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProject, workflowConfig, RUNTIME } from './runtime-fixtures.mjs';
import { sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { tempDir, treeSnapshot } from './config-fixtures.mjs';
import { lockProcessSpace, sameProcessSpace, taskWriteLockPath } from '../tools/workflow/task-record.mjs';
import { centralTaskFiles, scanJournalChunks, syncTask } from '../tools/workflow/audit-sync.mjs';

const PROJECT = 'rt-demo';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ROUTE = { type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null };

/** A fake audit service: stores revisions per path, replays by idempotency key, and can refuse, fail or drop responses. */
async function fakeService(t) {
  const state = { mode: 'ok', attempts: 0, posts: [], byKey: new Map(), latest: new Map(), revisions: new Map(), requestKeys: new Set(), checkEvidence: true, refuseSha: new Set(), noKeysRoute: false, delayMs: 0 };
  const server = http.createServer((req, res) => {
    state.attempts += 1;
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      // 'hang' never answers a POST; delayMs holds every POST answer back (budget and request-timeout tests).
      if (req.method === 'POST' && state.mode === 'hang') return;
      if (req.method === 'POST' && state.delayMs > 0) setTimeout(() => answer(), state.delayMs); else answer();
      function answer() {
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
      }
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }));
  state.url = 'http://127.0.0.1:' + server.address().port;
  state.docPosts = path => state.posts.flatMap(post => post.documents.filter(doc => doc.path === path));
  return state;
}

function runtime(p, args, { env = {}, input, cwd = p.root, nodeArgs = [] } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [...nodeArgs, RUNTIME, ...args], { cwd, env: { ...p.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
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
  const config = { ...workflowConfig(), schema_version: 3, audit: { storage: 'central', summary } };
  const p = createProject(t, { config, name: 'central' });
  delete p.env.KORDRUN_AUDIT_SYNC_HOME; // Never let the caller's store override the fixture file.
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
  assert.deepEqual(started.configuration.enforced.branch_prefixes, { feature: 'feat/', bug: 'bug/' });
  assert.deepEqual(started.configuration.enforced.protected_branches, []);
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
  // Read a runtime-created config-resolution and task hash while the first batch is still offline.
  let local;
  assert.equal(await main(['audit', 'summary', '--local', '--project', PROJECT, '--id', started.audit.audit_id], {
    env: w.env, out: line => { local = JSON.parse(line); },
  }), 0, JSON.stringify(local));
  assert.equal(local.task.checkpoint.event.stage, 'implement');
  assert.equal(local.sync.outbox_batches, w.outbox().length);
  assert.ok(local.sync.pending_revisions > 0);
  assert.equal(w.service.attempts, before);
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
  const { run: resent, collided } = await nextSync(t, w, 'crash window (b)');
  if (collided) return;
  assert.equal(resent.status, 0, 'the second sync: ' + resent.out.slice(0, 2000));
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
  const { run: replayed, collided } = await nextSync(t, w, 'crash window (c)');
  if (collided) return;
  assert.equal(replayed.status, 0, 'the second sync: ' + replayed.out.slice(0, 2000));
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
  const { run: cleaned, collided } = await nextSync(t, w, 'crash window (d)');
  if (collided) return;
  assert.equal(cleaned.status, 0, 'the second sync: ' + cleaned.out.slice(0, 2000));
  assert.equal(w.service.posts.length, posts, 'nothing is sent again');
  assert.deepEqual(w.outbox(), []);
});

test('crash window (a): leftover temporary files in the outbox are ignored and a new batch is built', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  writeFileSync(join(w.folder, 'outbox', '000001.json.tmp-1-abc'), '{"half":');
  const built = await w.sync();
  assert.equal(built.status, 0, 'the sync: ' + built.out.slice(0, 2000));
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
  const resynced = await w.sync();
  assert.equal(resynced.status, 0, 'the later sync: ' + resynced.out.slice(0, 2000));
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
  const { run: finished, collided } = await nextSync(t, w, 'crash window (f)');
  if (collided) return;
  assert.equal(finished.status, 0, 'the second sync: ' + finished.out.slice(0, 2000));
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
  const { run: recovered, collided } = await nextSync(t, w, 'crash window (g)');
  if (collided) return;
  assert.equal(recovered.status, 0, 'the second sync: ' + recovered.out.slice(0, 2000));
  writeFileSync(join(w.tree, 'notes.md'), 'one\n');
  const third = await w.sync();
  assert.equal(third.status, 0, 'the third sync: ' + third.out.slice(0, 2000));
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

// Observe real Git calls and the task's records directory in one child. Exclude the
// sync engine's file inventory, which runs under its own lock after recording.
function centralTrace(w) {
  const file = join(w.dir, 'trace.mjs');
  const lock = w.tree && taskWriteLockPath(join(w.projectDir, 'tree'), w.taskPath);
  writeFileSync(file, `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import { basename } from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const trace = event => console.error('trace ' + event);
    for (const name of ['execFileSync', 'spawnSync']) {
      const real = cp[name];
      cp[name] = function (cmd, args) {
        if (args?.[0] === 'status' && args.at(-1) === 'kordrun.config.json') trace('committed');
        if (args?.[0] === 'check-ignore' && args.at(-1) === '.scratch/kordrun-probe') trace('load');
        if (['fetch', 'switch'].includes(args?.[0])) trace(args[0]);
        return real.apply(this, arguments);
      };
    }
    const read = fs.readdirSync;
    const lock = ${JSON.stringify(lock)}, sync = ${JSON.stringify(w.folder && join(w.folder, 'sync.lock'))};
    fs.readdirSync = function (path) {
      if (lock && basename(String(path)) === 'records' && !fs.existsSync(sync)) trace(fs.existsSync(lock) ? 'locked' : 'scan');
      return read.apply(this, arguments);
    };
    syncBuiltinESMExports();
  `);
  return { nodeArgs: ['--import', pathToFileURL(file).href] };
}
const traceEvents = run => Array.from(run.stderr.matchAll(/^trace (\w+)/gm), match => match[1]);

test('central runtime validates once before fetch and checks a different target again after switching', { timeout: 180000 }, async t => {
  const w = await world(t);
  const target = structuredClone(w.p.config);
  target.project.name = 'Selected project';
  target.audit.summary = false;
  w.p.remoteBranch('variant', { files: { 'kordrun.config.json': JSON.stringify(target) } });
  const run = await w.rt(['start', 'variant-task', '--prompt-file', w.p.prompt, '--base', 'upstream/variant'], centralTrace(w));
  assert.equal(run.status, 0, run.out);
  const calls = traceEvents(run);
  assert.deepEqual(calls.slice(0, calls.indexOf('fetch') + 1), ['committed', 'load', 'fetch']);
  assert.ok(calls.indexOf('switch') > calls.indexOf('fetch'));
  assert.ok(calls.lastIndexOf('committed') > calls.indexOf('switch'), 'the selected project must be committed too');
  const started = parse(run.stdout);
  assert.equal(started.audit_sync.status, 'synced');
  assert.equal(Object.hasOwn(started, 'files'), false);
  const evidence = parse(readFileSync(join(w.projectDir, 'tree', started.taskPath, 'config/001-resolution.json'), 'utf8'));
  assert.equal(evidence.resolution.effective.project.name, target.project.name);
});

test('central runtime rechecks the index, ignored scratch path and sync home within one process', { timeout: 120000 }, async t => {
  const w = await world(t, { configured: false });
  await w.start();
  const script = join(w.dir, 'recheck.mjs');
  writeFileSync(script, `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    import { readFileSync, writeFileSync, existsSync } from 'node:fs';
    import { filesFor } from ${JSON.stringify(pathToFileURL(RUNTIME).href)};
    const root = process.cwd(), file = 'kordrun.config.json';
    const bytes = readFileSync(file), ignore = readFileSync('.gitignore');
    const first = filesFor(root);
    assert.ok(first.central);
    writeFileSync(file, '{}');
    execFileSync('git', ['add', file]);
    writeFileSync(file, bytes);
    assert.throws(() => filesFor(root), { precondition: 'config-uncommitted' });
    execFileSync('git', ['add', file]);
    writeFileSync('.gitignore', '');
    assert.throws(() => filesFor(root), { precondition: 'config-invalid', message: /not ignored/ });
    writeFileSync('.gitignore', ignore);
    process.env.KORDRUN_AUDIT_SYNC_HOME = process.argv[2];
    assert.throws(() => filesFor(root, { create: false }), { precondition: 'audit-task-not-local' });
    assert.equal(existsSync(process.argv[2]), false);
    assert.notEqual(filesFor(root).auditRoot, first.auditRoot);
  `);
  const checkout = w.p.snapshot(), store = treeSnapshot(w.syncDir);
  w.p.ok([join(w.dir, 'second home')], { runtime: script, env: w.env });
  assert.deepEqual(w.p.snapshot(), checkout);
  assert.deepEqual(treeSnapshot(w.syncDir), store);
});

for (const summary of [false, true]) {
  test('central runtime keeps override, verified history and locked reads distinct with summary=' + summary, { timeout: 180000 }, async t => {
    const w = await world(t, { summary });
    await w.start();
    w.service.mode = 'refuse';
    const input = join(w.dir, 'checkpoint.json');
    writeFileSync(input, JSON.stringify({ type: 'checkpoint', stage: 'implement', next_action: 'Continue', open_items: [] }));
    const run = await w.rt(['record', w.taskPath, '--input', input], centralTrace(w));
    assert.equal(run.status, 0, run.out);
    const reads = traceEvents(run).filter(event => event !== 'committed');
    // Overrides before the task-aware load, then one verified history read.
    // Only with summaries enabled do two additional scans bracket the locked write.
    assert.deepEqual(reads, summary ? ['load', 'scan', 'load', 'scan', 'scan', 'locked', 'scan']
      : ['load', 'scan', 'load', 'scan', 'locked']);
    assert.match(run.stderr, /Kordrun audit sync: offline/);
    assert.ok(w.outbox().length && w.state().backoff_until);
    const report = w.taskPath + '.md';
    assert.equal(w.p.read(report), null);
    mkdirSync(join(w.tree, 'outcomes'), { recursive: true });
    const outcome = { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' };
    writeFileSync(join(w.tree, outcome.evidence_path), 'First report.\n');
    const single = await w.record(outcome);
    assert.equal(single.status, 0, single.out);
    if (!summary) {
      assert.equal(w.p.read(report), null);
      return;
    }
    assert.match(w.p.read(report), /First report/);
    const next = { ...outcome, evidence_path: 'outcomes/002.md' };
    writeFileSync(join(w.tree, next.evidence_path), 'Second report.\n');
    const batch = { type: 'batch', batch_id: 'B001', events: [ROUTE, next] };
    const send = async status => {
      const result = await w.record(batch);
      assert.equal(result.status, 0, result.out);
      const output = parse(result.stdout);
      assert.equal(output.status, status);
      return output;
    };
    const recorded = await send('recorded');
    assert.match(w.p.read(report), /Second report/);
    // Simulate interruption after the first event, leaving the outcome to the retry.
    const last = recorded.appended.at(-1).split('/').at(-1);
    assert.match(last, /^\d{6}\.json$/);
    rmSync(join(w.tree, 'records', last));
    w.p.write(report, 'previous summary');
    await send('completed-retry');
    assert.match(w.p.read(report), /Second report/);
    w.p.write(report, 'preserve this summary');
    await send('already-recorded');
    assert.equal(w.p.read(report), 'preserve this summary');
    assert.equal((await w.record()).status, 0);
    assert.equal(w.p.read(report), 'preserve this summary');
  });
}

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

test('journal scan amortizes lock acquisition, yields on elapsed time and keeps document order', () => {
  const docs = Array.from({ length: 67 }, (_, i) => i);
  const chunks = [];
  let held = false, time = 0;
  const withLock = action => {
    assert.equal(held, false);
    time += 100; // Waiting to acquire the lock does not consume the work budget.
    held = true;
    chunks.push([]);
    try { action(); } finally { held = false; }
  };
  const visit = i => {
    assert.equal(held, true);
    chunks.at(-1).push(i);
    if (i === 1) time += 25;
    if (i === 2) time += 50;
  };
  scanJournalChunks([], withLock, visit, () => time);
  scanJournalChunks(docs, withLock, visit, () => time);
  assert.deepEqual(chunks.map(chunk => chunk.length), [2, 1, 32, 32]);
  assert.deepEqual(chunks.flat(), docs);
  assert.equal(held, false);
});

test('journal scan stops before visiting a chunk whose lock is busy', () => {
  const busy = Object.assign(new Error('busy'), { code: 'journal-busy' });
  let locks = 0, visited = 0;
  const withLock = action => {
    if (++locks === 2) throw busy;
    action();
  };
  assert.throws(() => scanJournalChunks(Array(65), withLock, () => { visited++; }, () => 0), error => error === busy);
  assert.equal(visited, 32);
  assert.equal(locks, 2);
});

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
  const { run: cleaned, collided } = await nextSync(t, w, 'journal ack');
  if (collided) return;
  assert.equal(cleaned.status, 0, cleaned.out.slice(0, 1500));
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
  const { run: pendingSync, collided } = await nextSync(t, w, 'verify after send');
  if (collided) return;
  assert.equal(pendingSync.status, 0, pendingSync.out.slice(0, 1500));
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

test('N2: a journal.lock whose owner cannot be verified is never taken over; it is reported at once without waits, and released only by sync unlock', { timeout: 240000 }, async t => {
  const w = await world(t);
  await w.start();
  const variants = [['another boot with a live PID', 'boot:another-boot-id', process.pid], ['an unknown process space', { unexpected: true }, 1]];
  for (const [index, [label, processSpace, pid]] of variants.entries()) {
    const planted = plantLock(w, 'journal.lock', { pid, processSpace, createdAt: new Date(Date.now() - 120000).toISOString(), ageMs: 120000 });
    const token = JSON.parse(planted).token;
    const names = ['lock-a.md', 'lock-b.md', 'lock-c.md'].map(name => 'v' + index + '-' + name);
    for (const name of names) writeFileSync(join(w.tree, name), 'written under an unverifiable lock: ' + label + '\n');
    const started = Date.now();
    const run = await w.sync();
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 12000, label + ': the sync took ' + elapsed + ' ms; a cheap verdict never polls');
    const result = parse(run.stdout);
    assert.notEqual(result.status, 'synced', label + ': ' + run.out.slice(0, 1500));
    assert.equal(result.status, 'pending', label);
    assert.equal(result.reason, 'journal-busy', label);
    assert.equal(result.journal_busy, true, label);
    assert.equal(result.lock?.verdict, 'unverifiable', label + ': ' + JSON.stringify(result.lock));
    assert.equal(result.lock?.reason, 'another-machine-or-os', label);
    assert.equal(result.lock?.token, token, label);
    const diagnostic = result.lock.diagnostic;
    assert.equal(diagnostic.stage, 'owner-check');
    assert.equal(diagnostic.verdict, 'unverifiable');
    assert.ok(!JSON.stringify(diagnostic).includes(token));
    assert.match(String(result.lock?.name ?? result.lock?.label), /journal/, label);
    assert.equal(readFileSync(join(w.folder, 'journal.lock'), 'utf8'), planted, label + ': the lock bytes are unchanged');
    for (const name of names) assert.ok(!journalPaths(w).includes(name), label + ': ' + name + ' is not journaled');
    const recorded = Date.now();
    assert.equal((await w.record()).status, 0, label + ': a runtime write skips and exits 0');
    assert.ok(Date.now() - recorded < 12000, label + ': a runtime write does not wait for the lock');
    assert.equal(readFileSync(join(w.folder, 'journal.lock'), 'utf8'), planted, label + ': the lock is still there after the write');
    const listed = (await w.status()).locks?.find(lock => lock.name === 'journal');
    assert.ok(listed, label + ': sync status lists the journal lock');
    assert.equal(listed.verdict, 'unverifiable', label);
    assert.equal(listed.token, token, label);
    const unlocked = await w.rt(['sync', 'unlock', w.taskPath, '--lock', 'journal', '--token', token]);
    assert.equal(unlocked.status, 0, label + ': ' + unlocked.out.slice(0, 1000));
    assert.ok(!existsSync(join(w.folder, 'journal.lock')), label + ': unlock removed the lock');
    const synced = await w.sync();
    assert.equal(synced.status, 0, label + ': ' + synced.out.slice(0, 1500));
    assert.equal(parse(synced.stdout).status, 'synced', label);
    for (const name of names) {
      assert.ok(w.service.revisions.has(name), label + ': ' + name + ' reached the service');
      assert.equal(w.service.revisions.get(name).length, 1, label + ': one revision of ' + name);
    }
    assert.ok(!existsSync(join(w.folder, 'journal.lock')) && !existsSync(join(w.folder, 'sync.lock')), label + ': no lock is left behind');
  }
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

// ------------------------------------------------------------------------------------------------------------------
// sync-lock regressions, bug 2026-12-16 (task docs/tasks/2026-12-16-sync-resilience; issue #26)
// A sync.lock or journal.lock left by a dead owner, an earlier boot or an interrupted creation must not block sync forever;
// a lock held by a live owner must never be taken over. The locks are planted exactly as the runtime writes them.

/** A PID that is proven dead: a short child is spawned, awaited to its exit, and its PID is used. */
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise(resolve => child.on('close', resolve));
  assert.throws(() => process.kill(pid, 0), 'the child is gone');
  return pid;
}
/** A live owner: a child that stays up until the test ends. Returns its PID. */
async function liveOwner(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  process.kill(child.pid, 0);
  return child.pid;
}
/** This machine's own process space with a different boot: booted_at 400,000 s earlier, or another Linux boot ID. */
function previousBootSpace() {
  const space = lockProcessSpace();
  if (space === null) return null;
  return space.platform === 'linux' ? { ...space, boot_id: '00000000-0000-4000-8000-000000000000' } : { ...space, booted_at: space.booted_at - 400000 };
}
/** Plant a schema-1 lock in the production shape (the content ends in a newline) and age its mtime by `ageMs`; returns the bytes. */
function plantLock(w, name, { pid, processSpace, createdAt = new Date().toISOString(), ageMs = 0, bytes = null }) {
  const lock = join(w.folder, name);
  const kind = name === 'sync.lock' ? 'kordrun-audit-sync-lock' : 'kordrun-audit-journal-lock';
  const content = bytes ?? JSON.stringify({ kind, schema_version: 1, pid, process_space: processSpace, token: randomUUID(), created_at: createdAt }) + '\n';
  writeFileSync(lock, content);
  if (ageMs > 0) { const old = new Date(Date.now() - ageMs); utimesSync(lock, old, old); }
  return content;
}
const DAY = 24 * 3600 * 1000;
/** A sync whose stdout may not be JSON (a failure): the parsed status, or null. */
const statusOf = run => { try { return JSON.parse(run.stdout).status ?? null; } catch { return null; } };

test('sync-lock regressions: a sync.lock from an earlier boot whose owner is dead is recovered, the sync uploads and leaves no lock', { timeout: 120000 }, async t => {
  const space = previousBootSpace();
  assert.ok(space, 'this platform has a process space');
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const pid = await deadPid();
  const planted = plantLock(w, 'sync.lock', { pid, processSpace: space, createdAt: new Date(Date.now() - DAY).toISOString(), ageMs: DAY });
  assert.ok(planted.endsWith('}\n'));
  const run = await w.sync();
  assert.equal(run.status, 0, 'the sync after a restart: ' + run.out.slice(0, 2000));
  assert.equal(parse(run.stdout).status, 'synced', run.out.slice(0, 2000));
  assert.ok(w.service.posts.length >= 1, 'the pending documents were uploaded');
  assert.ok(w.acks().some(ack => ack.path === 'task.json'), 'task.json is acknowledged');
  assert.deepEqual(w.outbox(), []);
  assert.ok(!existsSync(join(w.folder, 'sync.lock')), 'no sync.lock is left behind');
});

test('sync-lock regressions: an empty sync.lock (interrupted creation) a day old is recovered', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  plantLock(w, 'sync.lock', { bytes: '', ageMs: DAY });
  const run = await w.sync();
  assert.equal(run.status, 0, 'the sync with an empty lock: ' + run.out.slice(0, 2000));
  assert.equal(parse(run.stdout).status, 'synced', run.out.slice(0, 2000));
  assert.ok(w.service.posts.length >= 1, 'the pending documents were uploaded');
  assert.ok(!existsSync(join(w.folder, 'sync.lock')), 'no sync.lock is left behind');
});

test('sync-lock regressions: a partial (truncated JSON) sync.lock a day old is recovered', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const whole = JSON.stringify({ kind: 'kordrun-audit-sync-lock', schema_version: 1, pid: 4242, process_space: lockProcessSpace(), token: randomUUID(), created_at: new Date().toISOString() });
  plantLock(w, 'sync.lock', { bytes: whole.slice(0, 60), ageMs: DAY });
  const run = await w.sync();
  assert.equal(run.status, 0, 'the sync with a truncated lock: ' + run.out.slice(0, 2000));
  assert.equal(parse(run.stdout).status, 'synced', run.out.slice(0, 2000));
  assert.ok(w.service.posts.length >= 1, 'the pending documents were uploaded');
  assert.ok(!existsSync(join(w.folder, 'sync.lock')), 'no sync.lock is left behind');
});

test('sync-lock regressions: a journal.lock held by a live owner in this process space is never taken over by age alone', { timeout: 120000 }, async t => {
  const space = lockProcessSpace();
  assert.ok(space, 'this platform has a process space');
  const w = await world(t);
  await w.start();
  const pid = await liveOwner(t);
  const planted = plantLock(w, 'journal.lock', { pid, processSpace: space, ageMs: 120000 });
  writeFileSync(join(w.tree, 'live-owner-note.md'), 'written while the journal lock owner is alive\n');
  const run = await w.sync();
  const after = existsSync(join(w.folder, 'journal.lock')) ? readFileSync(join(w.folder, 'journal.lock'), 'utf8') : null;
  assert.equal(after, planted, 'the live owner\'s lock bytes are unchanged (null: the lock was removed)');
  assert.ok(!journalPaths(w).includes('live-owner-note.md'), 'the new file is not journaled while the owner lives');
  assert.notEqual(statusOf(run), 'synced', 'the sync does not report synced: ' + run.out.slice(0, 2000));
});

test('sync-lock regressions: a sync.lock held by a live owner in this process space is protected: busy, exit non-zero, bytes unchanged', { timeout: 120000 }, async t => {
  const space = lockProcessSpace();
  assert.ok(space, 'this platform has a process space');
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const pid = await liveOwner(t);
  const planted = plantLock(w, 'sync.lock', { pid, processSpace: space, ageMs: DAY });
  const run = await w.sync();
  assert.notEqual(run.status, 0, 'the sync is refused: ' + run.out.slice(0, 2000));
  assert.equal(statusOf(run), 'busy', run.out.slice(0, 2000));
  assert.equal(readFileSync(join(w.folder, 'sync.lock'), 'utf8'), planted, 'the live owner\'s lock bytes are unchanged');
  assert.equal(w.service.posts.length, 0, 'nothing was uploaded');
});

// ------------------------------------------------------------------------------------------------------------------
// Plan revision 003 coverage (task docs/tasks/2026-12-16-sync-resilience): helpers
// ------------------------------------------------------------------------------------------------------------------
const hostHash = () => createHash('sha256').update('kordrun-host:' + hostname()).digest('hex').slice(0, 16);
const jsonOf = run => { try { return JSON.parse(run.stdout); } catch { return {}; } };
const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString();
/** A bounded poll (25 ms steps) for a condition another process makes true. */
async function waitUntil(condition, what, limitMs = 60000) {
  const end = Date.now() + limitMs;
  while (Date.now() < end) { if (condition()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.fail('timed out waiting for ' + what);
}
/** Linux start ticks of a live process (field 22 of /proc/<pid>/stat), or null elsewhere. */
function startTicks(pid) {
  try {
    const text = readFileSync('/proc/' + pid + '/stat', 'utf8');
    return Number(text.slice(text.lastIndexOf(')') + 2).split(' ')[19]);
  } catch { return null; }
}
/** A schema-2 lock record for a live process that was just started: judged live by every rule. */
function plantSchema2(w, name, pid, { ageMs = 0 } = {}) {
  const space = lockProcessSpace();
  const lock = join(w.folder, name);
  const content = JSON.stringify({ kind: name === 'sync.lock' ? 'kordrun-audit-sync-lock' : 'kordrun-audit-journal-lock', schema_version: 2, pid, token: randomUUID(), created_at: iso(-ageMs),
    owner_start_ms: Date.now(), owner_start_ticks: startTicks(pid),
    machine: { platform: process.platform, host_hash: hostHash(), boot_id: space.boot_id ?? null, pid_namespace: space.pid_namespace ?? null }, process_space: space }) + '\n';
  writeFileSync(lock, content);
  if (ageMs > 0) { const old = new Date(Date.now() - ageMs); utimesSync(lock, old, old); }
  return content;
}
/** PIDs recorded in the lock files a crash left behind whose process exists again (Windows reuses PIDs quickly). */
function revivedOwners(w) {
  const revived = [];
  for (const name of ['sync.lock', 'journal.lock']) {
    let pid = null;
    try { pid = JSON.parse(readFileSync(join(w.folder, name), 'utf8')).pid; } catch { continue; }
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, 0); revived.push({ name, pid }); } catch (error) { if (error?.code !== 'ESRCH') revived.push({ name, pid }); }
  }
  return revived;
}
/**
 * The sync that follows a crash. When the crashed owner's PID is alive again (a PID collision, as in 7B/7C) the lock is
 * held conservatively and the run reports busy; it is never retried and `collided` tells the test to stop there. A run that
 * nevertheless reports synced (the reuse was judged dead, e.g. an old schema-1 lock or a late reuse judged pid-reused) is a
 * recovered run: it is returned with `collided: false` so the caller's full checks (no duplicate revision, increasing
 * batch_seq, no leftovers) still run.
 */
async function nextSync(t, w, label, extra = {}) {
  const before = revivedOwners(w);
  const run = await w.sync(extra);
  const after = before.length ? before : run.status === 0 ? [] : revivedOwners(w);
  if (after.length === 0) return { run, collided: false };
  t.diagnostic(label + ': PID collision, the crashed owner PID is alive again (' + after.map(item => item.name + ' ' + item.pid).join(', ') + '); the lock is held conservatively');
  const out = jsonOf(run);
  if (run.status === 0 && out.status === 'synced') return { run, collided: false };
  assert.notEqual(run.status, 0, label + ': with the crashed owner PID alive again the sync must be busy or recovered: ' + run.out.slice(0, 1500));
  assert.equal(out.status, 'busy', label + ': ' + run.out.slice(0, 1500));
  return { run, collided: true };
}
/** Emits any lock.retry or outbox_retry a run reported (retry trace, M7a). */
function diagnoseRetry(t, run, label) {
  const out = jsonOf(run);
  for (const value of [out.lock?.retry, out.outbox_retry]) if (value) t.diagnostic((label ?? 'sync') + ' retry trace: ' + JSON.stringify(value));
}
/** Every revision list has the expected length, resends are byte-identical and batch_seq increases with each new key. */
function assertNoDuplicates(w, expectedPerPath = 1) {
  for (const [path, list] of w.service.revisions) assert.equal(list.length, expectedPerPath, path + ' has ' + list.length + ' revisions');
  const byKey = new Map(), order = [];
  for (const post of w.service.posts) {
    if (byKey.has(post.idempotency_key)) assert.deepEqual(post, byKey.get(post.idempotency_key), 'a resend is byte-identical');
    else { byKey.set(post.idempotency_key, post); order.push(post.batch_seq); }
  }
  assert.equal(new Set(order).size, order.length, 'batch_seq is unique per batch: ' + order);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'batch_seq increases: ' + order);
}
const leftovers = (w, prefix) => readdirSync(w.folder).filter(name => name.startsWith(prefix));
const lockIsValidOrAbsent = (w, name) => {
  const file = join(w.folder, name);
  if (!existsSync(file)) return true;
  try { return JSON.parse(readFileSync(file, 'utf8')).kind.startsWith('kordrun-'); } catch { return false; }
};
/** A PowerShell child holding path open with FileShare.Read (no delete sharing, like a scanner); resolves once it is open. */
async function holdHandle(t, path) {
  const script = "$f = [System.IO.File]::Open($env:KORDRUN_HOLD_PATH, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('OPEN'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()";
  const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, KORDRUN_HOLD_PATH: path }, stdio: ['pipe', 'pipe', 'pipe'] });
  let seen = '', failure = '';
  holder.stderr.on('data', chunk => { failure += chunk; });
  const exited = new Promise(resolve => holder.on('close', resolve));
  t.after(() => { try { holder.kill(); } catch { /* gone */ } });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the PowerShell holder did not open the file: ' + failure.slice(0, 500))), 60000);
    holder.stdout.on('data', chunk => { seen += chunk; if (/OPEN/.test(seen)) { clearTimeout(timer); resolve(); } });
    holder.on('close', () => { clearTimeout(timer); reject(new Error('the PowerShell holder exited early: ' + failure.slice(0, 500))); });
  });
  let closed = false;
  return { pid: holder.pid, async close() { if (closed) return; closed = true; holder.stdin.end('\n'); await exited; } };
}

// ------------------------------------------------------------------------------------------------------------------
// Issue #26 characterization (Windows only): a handle held on the leftover sync.lock of a crashed sync, as a scanner or an
// indexer would hold it. The crash at `ack` is the one of crash window (d). 7A: a handle with delete sharing (Node's default on
// Windows) does not matter. 7B: a handle without delete sharing gives a coded busy after the bounded retry, then a clean sync.
// 7C: closing the handle inside the retry window lets the same sync succeed.
// ------------------------------------------------------------------------------------------------------------------
const WINDOWS_ONLY = process.platform === 'win32' ? false : 'a file handle on the leftover lock is a Windows sharing-violation case (issue #26)';
async function crashedAtAck(t) {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'ack' } });
  assert.equal(crashed.status, 75, crashed.out.slice(0, 2000));
  const lock = join(w.folder, 'sync.lock');
  assert.ok(existsSync(lock), 'the crash left sync.lock behind');
  assert.ok(w.acks().length > 0 && w.outbox().length === 1);
  return { w, lock, lockPid: JSON.parse(readFileSync(lock, 'utf8')).pid };
}

test('sync-lock regressions (7A, issue #26, Windows): a handle with delete sharing in the test process on the leftover sync.lock: exit 0, nothing resent', { timeout: 120000, skip: WINDOWS_ONLY }, async t => {
  const { w, lock } = await crashedAtAck(t);
  const postsBefore = w.service.posts.length;
  const fd = openSync(lock, 'r');
  let run;
  try { run = await w.sync(); } finally { closeSync(fd); }
  const detail = 'status ' + run.status + '; stdout ' + run.stdout.slice(0, 1500) + '; stderr ' + run.stderr.slice(0, 1500);
  assert.equal(run.status, 0, detail);
  assert.equal(parse(run.stdout).status, 'synced', detail);
  assert.equal(w.service.posts.length, postsBefore, 'nothing is resent');
  assert.deepEqual(w.outbox(), []);
  diagnoseRetry(t, run, '7A');
});

test('sync-lock regressions (7B, issue #26, Windows): a handle without delete sharing on the leftover sync.lock gives busy lock-in-use with a retry trace; after it closes the sync succeeds without a resend', { timeout: 120000, skip: WINDOWS_ONLY }, async t => {
  const { w, lock, lockPid } = await crashedAtAck(t);
  const postsBefore = w.service.posts.length;
  const holder = await holdHandle(t, lock);
  let run;
  try { run = await w.sync(); } finally { await holder.close(); }
  const out = jsonOf(run);
  const detail = 'status ' + run.status + '; stdout ' + run.stdout.slice(0, 1500) + '; stderr ' + run.stderr.slice(0, 1500);
  assert.doesNotMatch(run.stderr, /\n\s+at\s|node:internal|Uncaught/, 'no uncaught exception\n' + detail);
  assert.equal(run.status, 1, detail);
  assert.equal(out.status, 'busy', detail);
  if (holder.pid === lockPid) {
    // C-4: the holder got the crashed owner's PID; both outcomes are conservative (live: lock-held, reused and old enough: lock-in-use).
    t.diagnostic('PID collision: the holder has the PID of the crashed owner (' + lockPid + '); reason ' + out.reason);
    assert.ok(['lock-held', 'lock-in-use'].includes(out.reason), detail);
  } else {
    assert.equal(out.reason, 'lock-in-use', detail);
    assert.ok(['EBUSY', 'EPERM', 'EACCES'].includes(out.lock?.code), 'lock.code: ' + detail);
    assert.ok(out.lock?.retry?.attempts >= 1, 'lock.retry.attempts: ' + detail);
    t.diagnostic('7B retry trace: ' + JSON.stringify(out.lock?.retry));
  }
  assert.equal(w.service.posts.length, postsBefore, 'nothing was resent');
  assert.ok(existsSync(lock), 'the leftover lock is still there while the handle is held');
  const later = await w.sync();
  assert.equal(later.status, 0, 'after the handle is closed: ' + later.out.slice(0, 2000));
  assert.equal(parse(later.stdout).status, 'synced');
  assert.equal(w.service.posts.length, postsBefore, 'nothing is resent after the handle is closed');
  assert.ok(!existsSync(lock));
});

test('sync-lock regressions (7C, issue #26, Windows): closing the handle inside the retry window lets the same sync succeed without a resend', { timeout: 120000, skip: WINDOWS_ONLY }, async t => {
  const { w, lock, lockPid } = await crashedAtAck(t);
  const postsBefore = w.service.posts.length;
  const signals = join(w.dir, 'signals');
  mkdirSync(signals, { recursive: true });
  const holder = await holdHandle(t, lock);
  if (holder.pid === lockPid) { await holder.close(); t.skip('PID collision: the holder has the crashed owner PID, so the lock is conservatively held'); return; }
  const running = w.sync({ env: { KORDRUN_TEST_SYNC_SIGNAL_DIR: signals } });
  try {
    await waitUntil(() => existsSync(join(signals, 'retry-sync.lock')), 'the retry signal retry-sync.lock');
  } finally { await holder.close(); }
  const run = await running;
  const detail = 'status ' + run.status + '; stdout ' + run.stdout.slice(0, 1500) + '; stderr ' + run.stderr.slice(0, 1500);
  assert.equal(run.status, 0, detail);
  assert.equal(parse(run.stdout).status, 'synced', detail);
  assert.equal(w.service.posts.length, postsBefore, 'nothing is resent');
  assert.deepEqual(w.outbox(), []);
  assert.ok(!existsSync(lock));
  diagnoseRetry(t, run, '7C');
});

test('sync-lock regressions (outbox, issue #26, Windows): an acknowledged outbox file held open gives pending outbox-unlink-failed with a retry trace; after it closes the sync succeeds', { timeout: 120000, skip: WINDOWS_ONLY }, async t => {
  const { w } = await crashedAtAck(t);
  const postsBefore = w.service.posts.length;
  const file = join(w.folder, 'outbox', w.outbox()[0]);
  const holder = await holdHandle(t, file);
  let run;
  try { run = await w.sync(); } finally { await holder.close(); }
  const out = jsonOf(run);
  const detail = 'status ' + run.status + '; stdout ' + run.stdout.slice(0, 1500) + '; stderr ' + run.stderr.slice(0, 1500);
  assert.doesNotMatch(run.stderr, /\n\s+at\s|node:internal|Uncaught/, 'no uncaught exception\n' + detail);
  assert.equal(run.status, 1, detail);
  assert.equal(out.status, 'pending', detail);
  assert.equal(out.reason, 'outbox-unlink-failed', detail);
  assert.ok(['EBUSY', 'EPERM', 'EACCES'].includes(out.code), 'code: ' + detail);
  assert.ok(out.outbox_retry?.attempts >= 1, 'outbox_retry.attempts: ' + detail);
  t.diagnostic('outbox retry trace: ' + JSON.stringify(out.outbox_retry));
  assert.equal(w.service.posts.length, postsBefore, 'nothing was resent');
  const later = await w.sync();
  assert.equal(later.status, 0, later.out.slice(0, 2000));
  assert.equal(parse(later.stdout).status, 'synced');
  assert.equal(w.service.posts.length, postsBefore, 'nothing is resent after the handle is closed');
  assert.deepEqual(w.outbox(), []);
});

// ------------------------------------------------------------------------------------------------------------------
// AC2, AC8: every crash point of plan 003 section 3.7, plus the fake service's drop mode. Oracle: the next sync reaches synced
// without waiting, any resend is byte-identical, no revision is duplicated and batch_seq keeps increasing.
// ------------------------------------------------------------------------------------------------------------------
for (const point of ['lock', 'journal-entry', 'outbox-written', 'outbox', 'send', 'ack', 'journal-released', 'outbox-removed']) {
  test('crash window (3.7 ' + point + '): a crash at ' + point + ' is recovered by the next sync without waiting, a resend, or a duplicate revision', { timeout: 120000 }, async t => {
    const w = await world(t, { mode: 'refuse' });
    await w.start();
    w.service.mode = 'ok';
    writeFileSync(join(w.tree, 'notes.md'), 'written before the crash at ' + point + '\n');
    const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: point } });
    assert.equal(crashed.status, 75, 'crash at ' + point + ': ' + crashed.out.slice(0, 2000));
    const started = Date.now();
    const { run: next, collided } = await nextSync(t, w, 'crash at ' + point);
    if (collided) return;
    assert.equal(next.status, 0, 'the sync after a crash at ' + point + ': ' + next.out.slice(0, 2000));
    assert.equal(parse(next.stdout).status, 'synced', next.out.slice(0, 2000));
    assert.ok(Date.now() - started < 12000, 'recovery waited ' + (Date.now() - started) + ' ms');
    diagnoseRetry(t, next, point);
    assert.ok(w.service.revisions.has('notes.md'), 'the new file arrived');
    assertNoDuplicates(w);
    assert.deepEqual(w.outbox(), []);
    assert.ok(!existsSync(join(w.folder, 'sync.lock')) && !existsSync(join(w.folder, 'journal.lock')), 'no lock is left behind');
    assert.deepEqual((await w.status()).pending_documents, []);
  });
}

for (const point of ['rejected-written', 'rejected-released']) {
  test('crash window (3.7 ' + point + '): a crash in the content-refusal path is recovered; after the repair the sync reaches synced with no duplicate revision', { timeout: 120000 }, async t => {
    const w = await world(t, { mode: 'refuse' });
    await w.start();
    w.service.mode = 'ok';
    const bad = Buffer.from('refused revision before ' + point + '\n');
    writeFileSync(join(w.tree, 'notes.md'), bad);
    w.service.refuseSha.add(sha(bad));
    const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: point } });
    assert.equal(crashed.status, 75, 'crash at ' + point + ': ' + crashed.out.slice(0, 2000));
    writeFileSync(join(w.tree, 'notes.md'), 'repaired after ' + point + '\n');
    let last;
    for (let round = 1; round <= 3; round++) {
      const started = Date.now();
      const attempt = await nextSync(t, w, 'crash at ' + point + ' round ' + round);
      if (attempt.collided) return;
      last = attempt.run;
      assert.ok(Date.now() - started < 12000, 'round ' + round + ' waited');
      diagnoseRetry(t, last, point + ' round ' + round);
      if (last.status === 0) break;
    }
    assert.equal(last.status, 0, 'a sync reaches synced after the repair: ' + last.out.slice(0, 2000));
    assert.equal(parse(last.stdout).status, 'synced');
    assert.equal(w.service.revisions.get('notes.md').at(-1).content.toString('utf8'), 'repaired after ' + point + '\n');
    assert.ok(!w.service.revisions.get('notes.md').some(item => item.sha256 === sha(bad)), 'the refused content never became a revision');
    assertNoDuplicates(w);
    assert.deepEqual(w.outbox(), []);
  });
}

test('crash window (3.7 drop): a committed batch whose response was lost is replayed by key; the next sync reaches synced with no duplicate', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'drop';
  writeFileSync(join(w.tree, 'notes.md'), 'response lost\n');
  const lost = await w.sync();
  assert.notEqual(lost.status, 0, 'a dropped response is not synced: ' + lost.out.slice(0, 1500));
  assert.ok(w.service.byKey.size >= 1, 'the server committed the batch');
  w.service.mode = 'ok';
  const next = await w.sync();
  assert.equal(next.status, 0, next.out.slice(0, 2000));
  assert.equal(parse(next.stdout).status, 'synced');
  assert.ok(w.service.posts.length > w.service.byKey.size, 'the batch was sent again and answered by key');
  assertNoDuplicates(w);
  assert.deepEqual(w.outbox(), []);
});

test('crash window (3.7 guard-taken, aside): a recoverer killed inside stale-lock recovery does not block the next sync', { timeout: 240000 }, async t => {
  const space = previousBootSpace();
  assert.ok(space, 'this platform has a process space');
  for (const [name, point] of [['sync.lock', 'guard-taken:sync.lock'], ['sync.lock', 'aside:sync.lock'], ['journal.lock', 'guard-taken:journal.lock'], ['journal.lock', 'aside:journal.lock']]) {
    const w = await world(t, { mode: 'refuse' });
    await w.start();
    w.service.mode = 'ok';
    writeFileSync(join(w.tree, 'notes.md'), 'recovery crash at ' + point + '\n');
    plantLock(w, name, { pid: await deadPid(), processSpace: space, createdAt: iso(-DAY), ageMs: DAY });
    const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: point } });
    assert.equal(crashed.status, 75, point + ': ' + crashed.out.slice(0, 2000));
    const started = Date.now();
    const { run: next, collided } = await nextSync(t, w, 'recoverer died at ' + point);
    if (collided) continue;
    assert.equal(next.status, 0, 'the sync after a recoverer died at ' + point + ': ' + next.out.slice(0, 2000));
    assert.equal(parse(next.stdout).status, 'synced', point);
    assert.ok(Date.now() - started < 12000, point + ': the next sync waited ' + (Date.now() - started) + ' ms');
    assert.ok(w.service.revisions.has('notes.md'), point);
    assertNoDuplicates(w);
    assert.ok(!existsSync(join(w.folder, 'sync.lock')) && !existsSync(join(w.folder, 'journal.lock')), point + ': no lock is left behind');
  }
});

test('crash window (3.7 publish): a crash while a lock is being published never leaves an empty lock, and the leftover temporary file of the dead process is swept', { timeout: 240000 }, async t => {
  for (const name of ['sync.lock', 'journal.lock']) {
    const w = await world(t, { mode: 'refuse' });
    await w.start();
    w.service.mode = 'ok';
    writeFileSync(join(w.tree, 'notes.md'), 'publish crash for ' + name + '\n');
    const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'publish:' + name } });
    assert.equal(crashed.status, 75, name + ': ' + crashed.out.slice(0, 2000));
    assert.ok(lockIsValidOrAbsent(w, name), name + ' is absent or a valid record, never empty or partial');
    const { run: next, collided } = await nextSync(t, w, 'publish crash for ' + name);
    if (collided) continue;
    assert.equal(next.status, 0, name + ': ' + next.out.slice(0, 2000));
    assert.equal(parse(next.stdout).status, 'synced', name);
    assert.deepEqual(leftovers(w, name + '.tmp-'), [], name + ': the dead process\'s temporary file is swept');
    assert.ok(w.service.revisions.has('notes.md'));
    assertNoDuplicates(w);
  }
});

// ------------------------------------------------------------------------------------------------------------------
// AC3, AC17: live owners, status, unlock
// ------------------------------------------------------------------------------------------------------------------
test('AC3: a live schema-2 owner of sync.lock is judged live: busy lock-held with a lock report, no upload, bytes unchanged', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const pid = await liveOwner(t);
  const planted = plantSchema2(w, 'sync.lock', pid, { ageMs: DAY });
  const run = await w.sync();
  const out = jsonOf(run);
  assert.notEqual(run.status, 0, run.out.slice(0, 2000));
  assert.equal(out.status, 'busy', run.out.slice(0, 2000));
  assert.equal(out.reason, 'lock-held', run.out.slice(0, 2000));
  assert.equal(out.lock?.verdict, 'live');
  assert.equal(out.lock?.holder_pid, pid);
  assert.equal(readFileSync(join(w.folder, 'sync.lock'), 'utf8'), planted);
  assert.equal(w.service.posts.length, 0);
});

test('AC17: sync status lists locks; sync unlock refuses a live lock, a wrong token and a missing token, and removes exactly the named unverifiable instance', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const unlock = (...extra) => w.rt(['sync', 'unlock', w.taskPath, ...extra]);
  // A lock from another machine: unverifiable, listed by status, and removable only by its own token.
  const foreign = plantLock(w, 'sync.lock', { pid: 4242, processSpace: { platform: process.platform, host: 'some-other-host', booted_at: 1 }, createdAt: iso(-DAY), ageMs: DAY });
  const token = JSON.parse(foreign).token;
  const status = await w.status();
  const listed = status.locks?.find(lock => lock.name === 'sync');
  assert.ok(listed, 'sync status lists the sync lock: ' + JSON.stringify(status.locks));
  assert.equal(listed.verdict, 'unverifiable');
  assert.equal(listed.reason, 'another-machine-or-os');
  assert.equal(listed.holder_pid, 4242);
  assert.equal(listed.token, token);
  assert.ok(Number.isInteger(listed.age_seconds) && listed.age_seconds >= 0);
  const busy = await w.sync();
  assert.equal(jsonOf(busy).status, 'busy');
  assert.equal(jsonOf(busy).reason, 'lock-unverifiable');
  assert.equal(readFileSync(join(w.folder, 'sync.lock'), 'utf8'), foreign, 'an unverifiable lock is never taken over');
  const noToken = await unlock('--lock', 'sync');
  assert.equal(noToken.status, 2, 'usage: ' + noToken.out.slice(0, 600));
  const wrong = await unlock('--lock', 'sync', '--token', randomUUID());
  assert.equal(wrong.status, 1, wrong.out.slice(0, 600));
  assert.equal(readFileSync(join(w.folder, 'sync.lock'), 'utf8'), foreign, 'a wrong token removes nothing');
  const right = await unlock('--lock', 'sync', '--token', token);
  assert.equal(right.status, 0, right.out.slice(0, 600));
  assert.ok(!existsSync(join(w.folder, 'sync.lock')));
  const synced = await w.sync();
  assert.equal(synced.status, 0, synced.out.slice(0, 1500));
  // A live owner: unlock refuses.
  const pid = await liveOwner(t);
  const live = plantSchema2(w, 'sync.lock', pid);
  const refused = await unlock('--lock', 'sync', '--token', JSON.parse(live).token);
  assert.equal(refused.status, 1, refused.out.slice(0, 600));
  assert.equal(readFileSync(join(w.folder, 'sync.lock'), 'utf8'), live, 'a live lock is not removed');
  // After a failed run the status carries the new per-task fields.
  rmSync(join(w.folder, 'sync.lock'), { force: true });
  w.service.mode = 'refuse';
  writeFileSync(join(w.tree, 'status-note.md'), 'x\n');
  await w.sync();
  const after = await w.status();
  assert.ok(after.consecutive_failures >= 1, JSON.stringify(after).slice(0, 600));
  assert.equal(typeof after.last_attempt_at, 'string');
  assert.equal(after.last_category, 'service-unreachable');
});

// ------------------------------------------------------------------------------------------------------------------
// AC10, AC11, AC29: categories, budget, request timeout
// ------------------------------------------------------------------------------------------------------------------
test('AC10: refused, 5xx and a recovery report their categories; only genuine failures back off; then synced', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  writeFileSync(join(w.tree, 'notes.md'), 'categories\n');
  const refused = await w.sync();
  assert.equal(jsonOf(refused).category, 'service-unreachable', refused.out.slice(0, 1500));
  assert.ok(w.state().backoff_until, 'a refused connection backs off');
  const failures = (await w.status()).consecutive_failures;
  w.service.mode = '500';
  const serverError = await w.sync();
  assert.equal(jsonOf(serverError).category, 'http-5xx', serverError.out.slice(0, 1500));
  assert.ok((await w.status()).consecutive_failures > failures, 'a 5xx counts as a failure');
  w.service.mode = 'ok';
  const synced = await w.sync();
  assert.equal(synced.status, 0, synced.out.slice(0, 1500));
  assert.equal(jsonOf(synced).category, 'synced');
  const before = await w.status();
  assert.equal(before.last_category, 'synced');
  // A busy lock is not a failure: the failure count does not move.
  const pid = await liveOwner(t);
  plantSchema2(w, 'sync.lock', pid);
  const busy = await w.sync();
  assert.equal(jsonOf(busy).status, 'busy');
  const after = await w.status();
  assert.equal(after.consecutive_failures, before.consecutive_failures, 'busy does not count as a failure');
});

test('AC11: --deadline-seconds ends a pass as pending/deadline/budget after progress, with no backoff and the exit codes unchanged', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  mkdirSync(join(w.tree, 'notes'), { recursive: true });
  for (const [path, text] of [['notes/a.md', 'a v1\n'], ['notes/b.md', 'b v1\n'], ['notes/a.md', 'a v2\n'], ['notes/c.md', 'c v1\n']]) {
    writeFileSync(join(w.tree, ...path.split('/')), text);
    await w.sync();
  }
  const before = await w.status();
  const stateBefore = w.state();
  w.service.mode = 'ok';
  w.service.delayMs = 6000;
  w.service.posts.length = 0;
  const run = await w.rt(['sync', w.taskPath, '--deadline-seconds', '5']);
  const out = jsonOf(run);
  assert.equal(run.status, 1, run.out.slice(0, 2000));
  assert.equal(out.status, 'pending', run.out.slice(0, 2000));
  assert.equal(out.reason, 'deadline', run.out.slice(0, 2000));
  assert.equal(out.category, 'budget', run.out.slice(0, 2000));
  assert.ok(out.progress?.batches >= 1, 'the pass made progress: ' + JSON.stringify(out.progress));
  assert.ok(w.service.posts.length >= 1, 'a batch was sent before the deadline');
  const after = await w.status();
  assert.ok(after.consecutive_failures <= before.consecutive_failures, 'the budget is not a failure: it does not add one (a batch that was acknowledged may reset the count): ' + before.consecutive_failures + ' -> ' + after.consecutive_failures);
  const stateAfter = w.state();
  assert.ok(!stateAfter.backoff_until || stateAfter.backoff_until === stateBefore.backoff_until, 'no new backoff');
  assert.equal(after.last_category, 'budget');
  w.service.delayMs = 0;
  const finished = await w.sync();
  assert.equal(finished.status, 0, finished.out.slice(0, 2000));
  assert.deepEqual(w.service.revisions.get('notes/a.md').map(item => item.content.toString('utf8')), ['a v1\n', 'a v2\n']);
});

test('AC11: sync --all goes by least recent attempt first and lists the tasks it did not reach', { timeout: 240000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  const a = (await w.start('task-a')).taskPath;
  const b = (await w.start('task-b')).taskPath;
  w.service.mode = 'ok';
  w.service.delayMs = 5000;
  const first = jsonOf(await w.rt(['sync', '--all', '--deadline-seconds', '3']));
  assert.equal(first.deadline_reached, true, JSON.stringify(first).slice(0, 1500));
  assert.equal(typeof first.duration_ms, 'number');
  assert.equal(first.tasks.length, 2);
  assert.deepEqual([...first.tasks.map(item => item.task)].sort(), [a, b].sort());
  const [ran, skipped] = first.tasks;
  assert.notEqual(ran.not_reached, true, 'the first task was processed');
  assert.equal(skipped.not_reached, true);
  assert.equal(skipped.status, 'pending');
  assert.equal(skipped.reason, 'deadline');
  assert.equal(skipped.category, 'budget');
  const second = await w.rt(['sync', '--all', '--deadline-seconds', '3']);
  assert.equal(second.status, 1, 'exit 1 while anything is pending: ' + second.out.slice(0, 600));
  assert.equal(jsonOf(second).tasks[0].task, skipped.task, 'the task not reached last time goes first');
  assert.notEqual(jsonOf(second).tasks[0].not_reached, true);
  w.service.delayMs = 0;
  const done = await w.rt(['sync', '--all']);
  assert.equal(done.status, 0, 'exit 0 only when everything is synced: ' + done.out.slice(0, 1000));
});

test('AC29: an explicit sync cuts a request that never answers at its own request limit (request-timeout), well before the task budget, and backs off', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'hang';
  const config = w.p.config;
  const env = { ...process.env, ...w.env };
  const files = centralTaskFiles(w.p.root, { id: config.project.id, tasksRoot: config.tasks.root, repositorySlug: config.repository.slug, summary: true }, { env });
  const limits = { connectMs: 2000, requestMs: 1500, totalMs: 40000 };
  const started = Date.now();
  const result = await syncTask(files, w.taskPath, { explicit: true, env, limits });
  const elapsed = Date.now() - started;
  assert.notEqual(result.status, 'synced', JSON.stringify(result).slice(0, 1500));
  assert.equal(result.category, 'request-timeout', JSON.stringify(result).slice(0, 1500));
  assert.ok(w.service.posts.length === 0, 'the hanging request was never answered');
  assert.ok(elapsed >= limits.requestMs - 100, 'the request was cut at its limit, not earlier: ' + elapsed + ' ms');
  assert.ok(elapsed < limits.totalMs / 2, 'and long before the ' + limits.totalMs + ' ms task budget: ' + elapsed + ' ms');
  assert.ok(w.state().backoff_until, 'a request timeout is a genuine failure and backs off');
});

test('AC29: the default limits of an explicit sync are a 5 s connect and a 60 s request inside a 120 s task budget', () => {
  const source = readFileSync(new URL('../tools/workflow/audit-sync.mjs', import.meta.url), 'utf8');
  const explicit = /const EXPLICIT = \{([^}]*)\}/.exec(source);
  assert.ok(explicit, 'the explicit limits are one literal');
  assert.match(explicit[1], /connectMs:\s*5000\b/);
  assert.match(explicit[1], /requestMs:\s*60000\b/);
  assert.match(explicit[1], /totalMs:\s*120000\b/);
});

// ------------------------------------------------------------------------------------------------------------------
// AC5, AC22: invalid locks, journal and outbox temporary files
// ------------------------------------------------------------------------------------------------------------------
test('AC22: a journal .tmp survives while a live owner holds journal.lock and is removed once the lock is free; an outbox .tmp is removed under sync.lock', { timeout: 240000 }, async t => {
  const w = await world(t);
  await w.start();
  const space = lockProcessSpace();
  const journalTmp = join(w.folder, 'journal', 'entry-in-progress.tmp');
  mkdirSync(join(w.folder, 'journal'), { recursive: true });
  writeFileSync(journalTmp, 'a writer is creating this entry\n');
  const pid = await liveOwner(t);
  const planted = plantLock(w, 'journal.lock', { pid, processSpace: space, ageMs: 120000 });
  writeFileSync(join(w.tree, 'tmp-note.md'), 'written while the journal lock is held\n');
  const busy = await w.sync();
  assert.notEqual(jsonOf(busy).status, 'synced', busy.out.slice(0, 1500));
  assert.ok(existsSync(journalTmp), 'a journal .tmp is never swept while a live owner holds journal.lock');
  assert.equal(readFileSync(join(w.folder, 'journal.lock'), 'utf8'), planted);
  rmSync(join(w.folder, 'journal.lock'));
  const outboxTmp = join(w.folder, 'outbox', '000009.json.tmp-1-abc');
  writeFileSync(outboxTmp, '{"half":');
  const synced = await w.sync();
  assert.equal(synced.status, 0, synced.out.slice(0, 1500));
  assert.ok(!existsSync(journalTmp), 'the scan removes the journal .tmp once the lock is free');
  assert.ok(!existsSync(outboxTmp), 'an outbox .tmp is removed under sync.lock');
});

// ------------------------------------------------------------------------------------------------------------------
// AC15, AC16: revisions across recovered locks, schema 2 record, an old state.json
// ------------------------------------------------------------------------------------------------------------------
test('AC15: A to B to A makes three revisions when every round is interrupted by a crash that leaves a lock behind', { timeout: 240000 }, async t => {
  const w = await world(t);
  await w.start();
  const file = join(w.tree, 'notes.md');
  for (const [index, text] of ['A\n', 'B\n', 'A\n'].entries()) {
    writeFileSync(file, text);
    const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: index === 1 ? 'ack' : 'send' } });
    assert.equal(crashed.status, 75, crashed.out.slice(0, 1500));
    const { run: next, collided } = await nextSync(t, w, 'AC15 round ' + index);
    if (collided) return;
    assert.equal(next.status, 0, 'round ' + index + ': ' + next.out.slice(0, 1500));
  }
  assert.deepEqual(w.service.revisions.get('notes.md').map(item => item.content.toString('utf8')), ['A\n', 'B\n', 'A\n']);
  assert.deepEqual(w.acks().filter(ack => ack.path === 'notes.md').map(ack => ack.revision), [1, 2, 3]);
  assert.equal(w.service.byKey.size, new Set(w.service.posts.map(post => post.idempotency_key)).size, 'a resend never made a second server batch');
});

test('AC16: a held sync.lock is a schema-2 record that keeps pid and process_space; an old state.json without the new fields still syncs', { timeout: 120000 }, async t => {
  const w = await world(t, { mode: 'refuse' });
  await w.start();
  w.service.mode = 'ok';
  const crashed = await w.sync({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'lock' } });
  assert.equal(crashed.status, 75, crashed.out.slice(0, 1500));
  const record = JSON.parse(readFileSync(join(w.folder, 'sync.lock'), 'utf8'));
  assert.equal(record.kind, 'kordrun-audit-sync-lock');
  assert.equal(record.schema_version, 2);
  assert.ok(Number.isSafeInteger(record.pid) && record.pid > 0);
  assert.equal(typeof record.token, 'string');
  assert.ok(Number.isSafeInteger(record.owner_start_ms));
  assert.equal(record.machine?.platform, process.platform);
  assert.match(String(record.machine?.host_hash), /^[0-9a-f]{16}$/);
  assert.ok(sameProcessSpace(record.process_space, lockProcessSpace()), 'process_space is the legacy value: ' + JSON.stringify(record.process_space));
  const state = w.state();
  delete state.last_attempt_at;
  delete state.last_category;
  writeFileSync(join(w.folder, 'state.json'), JSON.stringify(state));
  const { run: next, collided } = await nextSync(t, w, 'AC16 after a crash at lock');
  if (collided) return;
  assert.equal(next.status, 0, next.out.slice(0, 1500));
  assert.equal(parse(next.stdout).status, 'synced');
});

// ------------------------------------------------------------------------------------------------------------------
// AC28: the runtime-write observer never waits on a held journal.lock for the process table
// ------------------------------------------------------------------------------------------------------------------
test('AC28: a runtime write that meets a live schema-2 journal.lock returns with exit 0 and leaves the lock untouched', { timeout: 120000 }, async t => {
  const w = await world(t);
  await w.start();
  const pid = await liveOwner(t);
  const planted = plantSchema2(w, 'journal.lock', pid);
  const started = Date.now();
  const recorded = await w.record();
  assert.equal(recorded.status, 0, recorded.out.slice(0, 1500));
  assert.ok(Date.now() - started < 15000, 'the write took ' + (Date.now() - started) + ' ms');
  assert.equal(readFileSync(join(w.folder, 'journal.lock'), 'utf8'), planted);
});
