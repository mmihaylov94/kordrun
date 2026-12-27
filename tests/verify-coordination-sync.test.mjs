// Verification coordination in central audit storage (issue #22, plan revision 2, AC19): a fake audit service, the real runtime as child processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { centralTaskFiles, ensureTaskIndex, syncTask } from '../tools/workflow/audit-sync.mjs';
import { RUNTIME, createProject } from './runtime-fixtures.mjs';
import { parsed } from './verification-fixtures.mjs';
import { decisionsV2, selectV2, checkV2, routeConfig, routeProject, routeProjectFiles, routeById, diagnosticCodes, SHELL } from './verification-v2-fixtures.mjs';
import { control, releaseChecks, scratch } from './bookkeeping-replay-fixtures.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Shared fixture block (copied into each verification-coordination test file; the test files do not import each other).
// The configured commands are `node coord-check.mjs <id>`: a fake check that appends start and end lines (with PID and time) to
// .scratch/exec/log.jsonl (or $COORD_LOG) and obeys control files .scratch/exec/<name>-<id>:
//   block (wait for .scratch/exec/release), sleep (milliseconds), fail (exit 3), touch (append to the named file during the run),
//   print (stdout text), rendezvous (wait until that many starts of this id are in the log).

const CHECK = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
const [id, ...rest] = process.argv.slice(2);
const dir = '.scratch/exec';
mkdirSync(dir, { recursive: true });
const ctl = name => (existsSync(dir + '/' + name + '-' + id) ? readFileSync(dir + '/' + name + '-' + id, 'utf8') : null);
const logFile = process.env.COORD_LOG || dir + '/log.jsonl';
const note = phase => appendFileSync(logFile, JSON.stringify({ id, phase, at: Date.now(), pid: process.pid, argc: rest.length, label: process.env.COORD_LABEL || null }) + '\\n');
const printed = ctl('print');
const text = printed !== null ? printed : 'ran ' + id + '\\n';
await new Promise(done => process.stdout.write(text, () => done()));
note('start');
const touched = ctl('touch');
if (touched !== null) appendFileSync(touched.trim(), 'changed during the run\\n');
const need = ctl('rendezvous');
if (need !== null) {
  const deadline = Date.now() + 20000;
  const seen = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line)).filter(e => e.phase === 'start' && e.id === id).length : 0);
  while (seen() < Number(need) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
}
const sleepMs = ctl('sleep');
if (sleepMs !== null) await new Promise(resolve => setTimeout(resolve, Number(sleepMs)));
if (ctl('block') !== null) {
  const deadline = Date.now() + 40000;
  while (!existsSync(dir + '/release') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
}
note('end');
if (ctl('fail') !== null) { process.stderr.write('failure marker\\n'); process.exit(3); }
`;
const IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
const config = () => routeConfig({ commands: Object.fromEntries(IDS.map(id => [id, { argv: ['node', 'coord-check.mjs', id] }])) });
const fixture = (t, slug = 'coord') => routeProject(t, { config: config(), files: { ...routeProjectFiles(), 'coord-check.mjs': CHECK }, slug });

/** Processes started by a test: released and killed when the test ends. */
function tracker(t, p) {
  const children = [];
  t.after(async () => {
    try { releaseChecks(p.root); } catch { /* the project directory is gone */ }
    for (const run of children) { try { run.child.kill('SIGKILL'); } catch { /* already gone */ } }
    await Promise.race([Promise.all(children.map(run => run.done)), delay(8000, undefined, { ref: false })]);
  });
  return children;
}
/** The real runtime CLI as a separate process; `done` resolves when it has closed; `out` is its parsed JSON output. */
function start(p, children, args, { cwd = p.root, env = {} } = {}) {
  const child = spawn(process.execPath, [RUNTIME, ...args], { cwd, env: { ...p.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const run = { child, pid: child.pid, stdout: '', stderr: '', t0: Date.now(), code: null, signal: null, out: null, closed: false };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { run.stderr += chunk; });
  run.done = new Promise(resolve => child.on('close', (code, signal) => {
    run.code = code; run.signal = signal; run.ms = Date.now() - run.t0; run.closed = true;
    try { run.out = JSON.parse(run.stdout); } catch { run.out = null; }
    resolve(run);
  }));
  children.push(run);
  return run;
}
const startRun = (p, children, taskPath, file, extra = [], options) => start(p, children, ['verify', 'run', taskPath, '--decisions', file, '--shell', SHELL, ...extra], options);
/** A synchronous `verify run` (nothing else running); returns { status, out, raw }. */
const runSync = (p, taskPath, file, extra = [], options) => parsed(p.run(['verify', 'run', taskPath, '--decisions', file, '--shell', SHELL, ...extra], options));
const shown = run => `exit ${run.code ?? run.status}${run.signal ? ' signal ' + run.signal : ''}\nstdout: ${String(run.stdout ?? run.raw ?? '').slice(0, 1800)}\nstderr: ${String(run.stderr ?? '').slice(0, 600)}`;
async function waitFor(condition, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (condition()) return true; await delay(25); }
  return Boolean(condition());
}

const entries = (root, file) => { const f = file ?? join(root, '.scratch', 'exec', 'log.jsonl'); return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; };
const startedIds = (root, file) => entries(root, file).filter(entry => entry.phase === 'start').map(entry => entry.id);
/** One interval per command execution (start and end times), keyed by PID and command. */
function intervals(list) {
  const map = new Map();
  for (const entry of list) { const key = entry.pid + ':' + entry.id; const item = map.get(key) ?? { id: entry.id, pid: entry.pid, label: entry.label }; item[entry.phase] = entry.at; map.set(key, item); }
  return [...map.values()];
}
const overlapping = list => list.flatMap((a, index) => list.slice(index + 1).filter(b => a.start < b.end && b.start < a.end).map(b => [a, b]));

const taskDir = (p, taskPath) => join(p.root, ...taskPath.split('/'));
const readJ = (p, taskPath, rel) => JSON.parse(readFileSync(join(taskDir(p, taskPath), ...rel.split('/')), 'utf8'));
const listT = (p, taskPath, rel) => { const dir = join(taskDir(p, taskPath), ...rel.split('/')); return existsSync(dir) ? readdirSync(dir).sort() : []; };
const requests = (p, taskPath) => listT(p, taskPath, 'evidence/requests').filter(name => /^[0-9]{6}\.json$/.test(name)).map(name => readJ(p, taskPath, 'evidence/requests/' + name));
const coordinationOf = (p, taskPath, evidencePath) => readJ(p, taskPath, evidencePath.replace(/-verification\.json$/, '-coordination.json'));
const planIds = (p, taskPath, applying, patch) => selectV2(p, taskPath, decisionsV2(applying, patch)).out.run.map(item => item.command_id);
/** The same decisions with other reason and rationale texts (the request key must ignore them). */
const reworded = (d, tag) => ({ ...d, rules: d.rules.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })),
  manual_acceptance: d.manual_acceptance.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })), docs: d.docs.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })) });
const HEX64 = /^[0-9a-f]{64}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
/** The runtime's record command (--input), for events that a configured task accepts without profile evidence. */
let eventCounter = 0;
const recordCli = (p, taskPath, event) => { const file = '.scratch/event-' + (++eventCounter) + '.json'; p.write(file, JSON.stringify(event)); return p.run(['record', taskPath, '--input', file]); };
/** Record a full route (an escalation may be the first route) so that any role is accepted. */
function fullRoute(p, taskPath) {
  p.write(taskPath + '/decisions/001-escalation.md', 'The fixture needs the full route.\n');
  const result = recordCli(p, taskPath, { type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
  assert.equal(result.status, 0, result.out);
}
function dispatchCli(p, taskPath, id, worker, extra = {}) {
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt ' + id + '\n');
  return recordCli(p, taskPath, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role: 'fixture-writer', prompt_path: `agents/${id}-prompt.md`, ...extra });
}
function resultCli(p, taskPath, id, outcome = 'completed') {
  p.write(`${taskPath}/agents/${id}-result.md`, 'Result ' + id + '\n');
  return recordCli(p, taskPath, { type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md` });
}
// ---------------------------------------------------------------------------------------------------------------

// AC19 (central storage): the request entries, the coordination file and the join files of a verify run in a project that opted in to central
// audit storage are written through the task-file layer (files.create/write), so they land in the sync store and are uploaded and verified like
// every other task file. A fake audit service answers in this process; the runtime runs as real child processes. No PostgreSQL, no network.
import http from 'node:http';
import { statSync } from 'node:fs';
import { tempDir } from './config-fixtures.mjs';
import { mergeConfig } from './runtime-fixtures.mjs';

const PROJECT = 'rt-demo';

/** A fake audit service that accepts every batch and lists what it stored. */
async function fakeService(t) {
  const state = { posts: [], revisions: new Map() };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method === 'GET') {
        const url = new URL(req.url, 'http://x');
        if (url.pathname.endsWith('/request-keys')) return send(200, { source_keys: [], next_after: null });
        return send(200, { documents: [...state.revisions].map(([path, list]) => ({ path, kind: 'other', latest_revision: list.length, sha256: list.at(-1).sha256, size: list.at(-1).content.length })) });
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      state.posts.push(body);
      const documents = body.documents.map(doc => {
        const list = state.revisions.get(doc.path) ?? [];
        const created = !list.length || list.at(-1).sha256 !== doc.sha256;
        if (created) list.push({ sha256: doc.sha256, content: Buffer.from(doc.content_base64, 'base64') });
        state.revisions.set(doc.path, list);
        return { path: doc.path, sha256: doc.sha256, revision: list.length, new: created };
      });
      return send(200, { batch_id: 'batch-' + state.posts.length, status: 'accepted', documents, records: [], requests: { inserted: body.requests.length, existing: 0 } });
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }));
  state.url = 'http://127.0.0.1:' + server.address().port;
  state.sent = () => state.posts.flatMap(post => post.documents);
  return state;
}

/** A central project with the version 3 form of the route configuration, its sync store and the fake service. */
async function world(t) {
  const service = await fakeService(t);
  const dir = tempDir(t, 'kordrun-coord-sync-');
  const syncDir = join(dir, 'sync store'), credDir = join(dir, 'credentials');
  mkdirSync(credDir, { recursive: true });
  const central = join(dir, 'audit-central.json');
  writeFileSync(central, JSON.stringify({ schema_version: 1, sync_dir: syncDir, credential_dir: credDir, service_url: service.url }));
  writeFileSync(join(credDir, PROJECT + '.json'), JSON.stringify({ schema_version: 1, kind: 'kordrun-audit-credential', project: PROJECT, credential: 'kordrun-ak1.0123456789abcdef.' + 'x'.repeat(43) }), { mode: 0o600 });
  const patch = { schema_version: 3, audit: { storage: 'central', summary: false }, commands: Object.fromEntries(IDS.map(id => [id, { argv: ['node', 'coord-check.mjs', id] }])) };
  const p = createProject(t, {
    config: mergeConfig(config(), patch), name: 'central', initialFiles: { ...routeProjectFiles(), 'coord-check.mjs': CHECK }
  });
  const env = { KORDRUN_AUDIT_CENTRAL_FILE: central };
  const w = { p, service, env, central, syncDir, children: tracker(t, p) };
  const rt = (args, extra = {}) => start(p, w.children, args, { env, ...extra }).done;
  w.rt = async args => { const run = await rt(args); return run; };
  const started = await w.rt(['start', 'coord-sync', '--prompt-file', p.prompt]);
  assert.equal(started.code, 0, shown(started));
  w.taskPath = started.out.taskPath;
  w.tree = join(syncDir, 'projects', PROJECT, 'tree', ...w.taskPath.split('/'));
  w.run = (file, extra = []) => startRun(p, w.children, w.taskPath, file, extra, { env });
  return w;
}
const walk = (dir, prefix = '') => readdirSync(dir).flatMap(name => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name), prefix + name + '/') : [prefix + name]));

test('releaseChecks signals a live check, surfaces write failures and never recreates a removed worktree', t => {
  const root = join(tempDir(t, 'kordrun-coord-release-'), 'worktree');
  const marker = join(root, '.scratch', 'exec', 'release');
  control(root, 'block', 'unit');
  releaseChecks(root);
  assert.equal(readFileSync(marker, 'utf8'), 'go');

  rmSync(marker);
  mkdirSync(marker);
  assert.throws(() => releaseChecks(root), { path: marker });

  rmSync(root, { recursive: true });
  assert.throws(() => releaseChecks(root), { code: 'ENOENT' });
  assert.equal(existsSync(root), false);
});

test('AC19: request entries, the coordination file and join files of a verify run in central storage sync and verify like other task files', { timeout: 300000 }, async t => {
  const w = await world(t);
  const { p } = w;
  control(p.root, 'block', 'unit');
  const owner = w.run(scratch(p, 'a.json', decisionsV2(['checks'])), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const joiner = w.run(scratch(p, 'b.json', reworded(decisionsV2(['checks']), 'b')), ['--wait-minutes', '1']);
  const joins = join(w.tree, 'evidence', '001-run', 'joins');
  assert.ok(await waitFor(() => existsSync(joins) && readdirSync(joins).length >= 1), 'the join file is written into the store tree\n' + shown(joiner));
  releaseChecks(p.root);
  await Promise.all([owner.done, joiner.done]);
  assert.equal(owner.code, 0, shown(owner));
  assert.equal(joiner.code, 0, shown(joiner));
  assert.equal(joiner.out.status, 'joined', shown(joiner));
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);

  const expected = ['evidence/001-coordination.json', 'evidence/001-verification.json', 'evidence/requests/000001.json', 'evidence/requests/000002.json',
    ...readdirSync(joins).map(name => 'evidence/001-run/joins/' + name)];
  const local = walk(w.tree);
  for (const path of expected) assert.ok(local.includes(path), path + ' is in the store tree: ' + local.join(', '));
  assert.ok(!existsSync(join(p.root, ...w.taskPath.split('/'), 'evidence')), 'nothing of the task is written into the checkout');

  const synced = await w.rt(['sync', w.taskPath]);
  assert.equal(synced.code, 0, shown(synced));
  const sent = new Map(w.service.sent().map(doc => [doc.path, doc]));
  for (const path of expected) {
    assert.ok(sent.has(path), path + ' reached the service; sent: ' + [...sent.keys()].join(', '));
    assert.ok(Buffer.from(sent.get(path).content_base64, 'base64').equals(readFileSync(join(w.tree, ...path.split('/')))), path + ' was sent verbatim');
  }
  const posts = w.service.posts.length;
  assert.equal((await w.rt(['sync', w.taskPath])).code, 0);
  assert.equal(w.service.posts.length, posts, 'a second sync has nothing to send');
  const verified = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verified.code, 0, shown(verified));
  assert.equal(verified.out.status, 'complete');
});

function syncSnapshot(dir) {
  return readdirSync(dir, { recursive: true }).sort().map(path => {
    const file = join(dir, path);
    return [path, statSync(file).isDirectory() ? null : sha256(readFileSync(file))];
  });
}

test('offline reliability rejects help, invalid paths and usage without writing or syncing', { timeout: 120000 }, async t => {
  const w = await world(t);
  await t.test('usage does not initialize an absent store', async () => {
    const home = join(w.syncDir, '..', 'absent-store');
    const env = { ...w.env, KORDRUN_AUDIT_SYNC_HOME: home };
    const result = await start(w.p, w.children, ['verify', 'run', '--help'], { env }).done;
    assert.ok(result.code === 2 || (result.code === 3 && result.out?.code === 'audit-task-not-local'), shown(result));
    assert.equal(result.out?.audit_sync, undefined);
    assert.equal(existsSync(home), false);
  });
  const attempts = [
    ['--help'],
    ['work/audit/nonexistent', '--shell', SHELL],
    [w.taskPath, '--timeout-minutes', '0'],
    ['--shell', SHELL, w.taskPath, '--rerun'],
  ];
  for (const args of attempts) {
    await t.test(args.join(' '), async () => {
      const before = syncSnapshot(w.syncDir);
      const posts = w.service.posts.length;
      const result = await w.rt(['verify', 'run', ...args]);
      assert.ok([2, 3].includes(result.code), shown(result));
      assert.deepEqual(syncSnapshot(w.syncDir), before);
      assert.equal(result.out?.audit_sync, undefined, shown(result));
      assert.equal(w.service.posts.length, posts);
      assert.deepEqual(startedIds(w.p.root), []);
    });
  }
});

for (const fail of [false, true]) {
  test('offline reliability syncs only the actual custom-root task after options-first verification ' + (fail ? 'fails' : 'passes'),
    { timeout: 120000 }, async t => {
      const w = await world(t);
      const projectDir = join(w.syncDir, 'projects', PROJECT);
      const id = w.taskPath.split('/').at(-1);
      const index = JSON.parse(readFileSync(join(projectDir, 'index', id + '.json'), 'utf8'));
      assert.equal(w.taskPath, 'work/audit/' + id);
      const file = scratch(w.p, 'checks.json', decisionsV2(['checks']));
      if (fail) control(w.p.root, 'fail', 'unit');
      const posts = w.service.posts.length;
      const result = await w.rt(['verify', 'run', '--shell', SHELL, '--decisions', file, w.taskPath]);
      assert.equal(result.code, fail ? 1 : 0, shown(result));
      assert.ok(startedIds(w.p.root).includes('unit'));
      assert.equal(result.out.evidence_path, 'evidence/001-verification.json');
      assert.deepEqual(readdirSync(join(projectDir, 'index')), [id + '.json']);
      assert.deepEqual(readdirSync(join(projectDir, 'sync')), [id]);
      assert.equal(result.out.audit_sync?.status, 'synced', shown(result));
      const batches = w.service.posts.slice(posts);
      assert.ok(batches.length > 0);
      for (const { task } of batches) {
        assert.equal(task.audit_id, index.audit_id);
        assert.equal(task.tasks_root, 'work/audit');
      }
      const sent = batches.flatMap(batch => batch.documents);
      for (const path of [result.out.evidence_path, 'evidence/requests/000001.json']) {
        const document = sent.find(doc => doc.path === path);
        assert.ok(document, path + ' reached the service without manual sync');
        assert.deepEqual(Buffer.from(document.content_base64, 'base64'), readFileSync(join(w.tree, path)));
      }
    });
}

test('offline reliability guards direct index and sync calls before creating store entries', async t => {
  const dir = tempDir(t, 'kordrun-offline-');
  const root = join(dir, 'repo'), syncDir = join(dir, 'store');
  mkdirSync(root);
  const env = { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_SYNC_HOME: syncDir };
  const files = centralTaskFiles(root, { id: PROJECT, tasksRoot: 'work/audit', repositorySlug: 'owner/rt-demo' }, { env });
  const id = '2026-01-03-missing';
  const task = 'work/audit/' + id;
  const invalid = { code: 'ERR_KORDRUN_PRECONDITION', precondition: 'task-invalid' };
  const before = syncSnapshot(syncDir);
  for (const path of ['--help', 'work/audit/--shell', 'work/audit/undated', 'work/audit/../' + id, 'docs/tasks/' + id]) {
    assert.throws(() => ensureTaskIndex(files, path), invalid);
    await assert.rejects(syncTask(files, path, { env }), invalid);
  }
  await assert.rejects(syncTask(files, task, { env }), { precondition: 'audit-task-not-local' });
  assert.deepEqual(syncSnapshot(syncDir), before);

  // Start may reserve an ID before task.json exists. That alone cannot authorize a sync.
  assert.equal(ensureTaskIndex(files, task).task_path, task);
  mkdirSync(files.path(task), { recursive: true });
  const reserved = syncSnapshot(syncDir);
  await assert.rejects(syncTask(files, task, { env }), invalid);
  assert.deepEqual(syncSnapshot(syncDir), reserved);
});

test('offline reliability sync --all reports an incomplete reservation and uploads the next task', { timeout: 120000 }, async t => {
  const w = await world(t);
  const files = centralTaskFiles(w.p.root, { id: PROJECT, tasksRoot: 'work/audit', repositorySlug: 'owner/rt-demo' },
    { env: { ...w.p.env, ...w.env } });
  // An unattempted reservation sorts before the task already synced on start.
  const id = '2000-01-01-reserved', reserved = 'work/audit/' + id;
  ensureTaskIndex(files, reserved);
  mkdirSync(files.path(reserved));
  const snapshot = () => syncSnapshot(w.syncDir).filter(([path]) => path.includes(id));
  const before = snapshot();
  const path = 'evidence/pending.md', proof = 'Synthetic verification evidence\n';
  mkdirSync(files.path(w.taskPath, 'evidence'), { recursive: true });
  files.write(w.taskPath, path, proof);
  const valid = ensureTaskIndex(files, w.taskPath);
  const posts = w.service.posts.length;
  const result = await w.rt(['sync', '--all']);
  assert.equal(result.code, 1, shown(result));
  const [failed, uploaded] = result.out.tasks;
  assert.deepEqual([failed.task, failed.status, failed.category, failed.reason], [reserved, 'error', 'error', 'task-invalid']);
  assert.deepEqual([uploaded.task, uploaded.status], [w.taskPath, 'synced']);
  assert.deepEqual(snapshot(), before);
  const batches = w.service.posts.slice(posts);
  assert.ok(batches.every(batch => batch.task.audit_id === valid.audit_id));
  const document = batches.flatMap(batch => batch.documents).find(item => item.path === path);
  assert.ok(document, 'the pending evidence reached the fake service');
  assert.equal(Buffer.from(document.content_base64, 'base64').toString('utf8'), proof);
});
