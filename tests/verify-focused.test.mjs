// runtime verify focused (issue #22, plan revision 2, AC4 focused part, AC18, and the focused parts of AC10 and AC17): one configured command
// under its exclusive_group lock, a request entry, no verification evidence, no join, no gate. Real runtime CLI against fake node commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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

const focusedArgs = (taskPath, id, extra = []) => ['verify', 'focused', taskPath, '--command', id, '--shell', SHELL, ...extra];
const focused = (p, taskPath, id, extra = [], options) => parsed(p.run(focusedArgs(taskPath, id, extra), options));
const lockDir = p => join(p.root, '.git', 'kordrun', 'resource-locks');
function plantForeignLock(p, group, holderPid) {
  mkdirSync(lockDir(p), { recursive: true });
  writeFileSync(join(lockDir(p), group + '.lock'), JSON.stringify({ kind: 'kordrun-resource-lock', pid: holderPid, token: 'planted-token', group, command_id: 'unit',
    platform: process.platform, host_hash: 'f'.repeat(64), acquired_ms: Date.now() }));
}
async function deadPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => child.on('exit', resolve));
  return child.pid;
}
const evidenceNames = (p, taskPath) => listT(p, taskPath, 'evidence');

test('AC18: a focused run executes one command, returns its scrubbed output tail, writes one request entry and no verification evidence; it never deduplicates', { timeout: 240000 }, t => {
  const { p, taskPath } = fixture(t);
  control(p.root, 'print', 'unit', 'focused-marker-7731\n');
  const first = focused(p, taskPath, 'unit');
  assert.equal(first.status, 0, first.raw);
  assert.deepEqual(startedIds(p.root), ['unit']);
  assert.ok(first.stdout.includes('focused-marker-7731'), 'the output tail is in the JSON:\n' + first.stdout.slice(0, 800));
  const second = focused(p, taskPath, 'unit');
  assert.equal(second.status, 0, second.raw);
  assert.deepEqual(startedIds(p.root), ['unit', 'unit'], 'a second identical focused call executes again: no join, no already-verified');

  const log = requests(p, taskPath);
  assert.equal(log.length, 2);
  for (const entry of log) {
    assert.equal(entry.kind, 'kordrun-verify-request');
    assert.equal(entry.request_type, 'focused');
    assert.equal(entry.command_id, 'unit');
    assert.match(entry.argv_sha256, HEX64);
    assert.equal(entry.exit_status, 0);
    assert.equal(typeof entry.duration_ms, 'number');
    assert.equal(typeof entry.queued_ms, 'number');
  }
  assert.deepEqual(evidenceNames(p, taskPath), ['requests'], 'no run directory, no content manifest, no verification or coordination file');
});

test('AC18: a failing focused command exits 1 and records its exit status; a command without extra_args refuses --arg with exit 2', { timeout: 240000 }, t => {
  const { p, taskPath } = fixture(t);
  control(p.root, 'fail', 'lint-check');
  const failed = focused(p, taskPath, 'lint-check');
  assert.equal(failed.status, 1, failed.raw);
  assert.equal(requests(p, taskPath).at(-1).exit_status, 3);
  assert.equal(requests(p, taskPath).at(-1).request_type, 'focused');

  const before = startedIds(p.root).length;
  const refused = focused(p, taskPath, 'lint-check', ['--arg', 'alpha']);
  assert.equal(refused.status, 2, refused.raw);
  assert.equal(refused.out.kind, 'kordrun-diagnostics');
  assert.ok(diagnosticCodes(refused).includes('arg.extra-not-allowed'), refused.raw);
  assert.equal(startedIds(p.root).length, before, 'nothing executed');
  assert.deepEqual(evidenceNames(p, taskPath), ['requests']);
});

test('AC18: --arg values reach the command of a command with extra_args', { timeout: 240000 }, t => {
  const { p, taskPath } = fixture(t);
  const run = focused(p, taskPath, 'unit', ['--arg', 'alpha', '--arg', 'beta']);
  assert.equal(run.status, 0, run.raw);
  assert.deepEqual(entries(p.root).filter(entry => entry.phase === 'start').map(entry => [entry.id, entry.argc]), [['unit', 2]]);
  assert.equal(requests(p, taskPath).length, 1);
});

test('AC18: an unconfigured task gets the guidance output and nothing runs', { timeout: 120000 }, t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const { taskPath } = p.start('plain');
  const run = focused(p, taskPath, 'unit');
  assert.equal(run.status, 0, run.raw);
  assert.equal(run.out.configured, false);
  assert.equal(typeof run.out.guidance, 'string');
});

test('AC17/AC18: a focused run never satisfies verify run or readiness: the full request still executes every command', { timeout: 300000 }, t => {
  const { p, taskPath } = fixture(t);
  assert.equal(focused(p, taskPath, 'unit').status, 0);
  assert.equal(focused(p, taskPath, 'lint-check').status, 0);
  const run = parsed(p.run(['verify', 'run', taskPath, '--decisions', scratch(p, 'a.json', decisionsV2(['checks'])), '--shell', SHELL]));
  assert.equal(run.status, 0, run.raw);
  assert.equal(run.out.status, 'recorded', 'not already-verified: focused runs publish no evidence\n' + run.raw.slice(0, 500));
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'unit', 'lint-check']);
  assert.deepEqual(evidenceNames(p, taskPath).filter(name => name.endsWith('-verification.json')), ['001-verification.json']);
  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.status, 0, stats.raw);
  assert.equal(stats.out.runs, 1, 'focused requests are not runs');
});

test('AC10: a focused run is not subject to the writer gate', { timeout: 240000 }, t => {
  const { p, taskPath } = fixture(t);
  fullRoute(p, taskPath);
  assert.equal(dispatchCli(p, taskPath, 'D001', 'W-writer', { ownership: ['src/a'] }).status, 0);
  const gated = parsed(p.run(['verify', 'run', taskPath, '--decisions', scratch(p, 'a.json', decisionsV2(['checks'])), '--shell', SHELL]));
  assert.equal(gated.out.code, 'writer-dispatch-active', 'precondition: verify run is gated\n' + gated.raw);
  const run = focused(p, taskPath, 'unit');
  assert.equal(run.status, 0, run.raw);
  assert.deepEqual(startedIds(p.root), ['unit']);
});

test('AC4: a focused command in an exclusive group is resource-busy while a lock is held; a command without a group runs unlocked', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  plantForeignLock(p, 'gradle', await deadPid());
  const busy = focused(p, taskPath, 'unit', ['--wait-minutes', '0']);
  assert.equal(busy.status, 3, busy.raw);
  assert.equal(busy.out.kind, 'kordrun-precondition');
  assert.equal(busy.out.code, 'resource-busy');
  assert.equal(busy.out.details.group, 'gradle');
  assert.deepEqual(startedIds(p.root), []);
  const free = focused(p, taskPath, 'validate', ['--wait-minutes', '0']);
  assert.equal(free.status, 0, 'validate has no exclusive_group\n' + free.raw);
  assert.deepEqual(startedIds(p.root), ['validate']);
  rmSync(join(lockDir(p), 'gradle.lock'));
  const after = focused(p, taskPath, 'unit', ['--wait-minutes', '0']);
  assert.equal(after.status, 0, after.raw);
  assert.ok(!existsSync(join(lockDir(p), 'gradle.lock')), 'the lock is released after the command');
});

test('AC4: a focused command never overlaps a verify run command of the same group in the same worktree', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsV2(['checks'])), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const refused = focused(p, taskPath, 'lint-check', ['--wait-minutes', '0']);
  assert.equal(refused.status, 3, 'the run holds the gradle group while unit runs\n' + refused.raw);
  assert.equal(refused.out.code, 'resource-busy');
  assert.deepEqual(startedIds(p.root), ['unit']);
  const waiting = start(p, children, focusedArgs(taskPath, 'lint-check', ['--wait-minutes', '2']));
  await delay(1500);
  assert.equal(waiting.closed, false, 'the focused call queues behind the run\n' + shown(waiting));
  assert.deepEqual(startedIds(p.root), ['unit']);
  releaseChecks(p.root);
  await Promise.all([owner.done, waiting.done]);
  assert.equal(owner.code, 0, shown(owner));
  assert.equal(waiting.code, 0, shown(waiting));
  assert.deepEqual(startedIds(p.root).sort(), ['lint-check', 'lint-check', 'unit']);
  assert.deepEqual(overlapping(intervals(entries(p.root))), [], 'no two executions of the group overlap');
  const queued = requests(p, taskPath).filter(entry => entry.request_type === 'focused' && entry.exit_status === 0).at(-1);
  assert.ok(queued.queued_ms > 0, 'the focused request records its queue time: ' + queued.queued_ms);
});
