// Verification coordination, multi-process cases (issue #22, plan revision 2, AC1, AC3, AC4, AC8, AC10): simultaneous identical requests,
// queueing, resource groups across tasks and worktrees, a hard-killed runner, and the recorder gate against a live run. Every case starts the
// real runtime CLI as separate processes against fake node commands; blocking commands wait for a release file, never for a fixed time.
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
/** Ground truth before a safety assertion: the fake command (found by the PID of its logged start) outlived its killed runner. EPERM means alive. */
function assertOrphanAlive(root, id) {
  const started = entries(root).filter(entry => entry.phase === 'start' && entry.id === id).at(-1);
  assert.ok(started, 'the log has a start entry for ' + id);
  let alive;
  try { process.kill(started.pid, 0); alive = true; } catch (error) { alive = error.code === 'EPERM'; }
  assert.equal(alive, true, 'the orphaned command is still alive (pid ' + started.pid + '); if this fails the environment ended it, not Kordrun');
}
const overlapping = list => list.flatMap((a, index) => list.slice(index + 1).filter(b => a.start < b.end && b.start < a.end).map(b => [a, b]));
/** Pairs that ran at the same time at millisecond resolution: each starts at or before the other ends (inclusive, so touching or zero-length intervals count). Only for the positive case; the never-overlap assertions use the strict `overlapping`. */
const concurrent = list => list.flatMap((a, index) => list.slice(index + 1).filter(b => a.start <= b.end && b.start <= a.end).map(b => [a, b]));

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

const decisionsFor = applying => decisionsV2(applying);
const sleepControl = (root, ids, ms) => ids.forEach(id => control(root, 'sleep', id, String(ms)));
const runDirState = (p, taskPath, n = '001') => { try { return readJ(p, taskPath, `evidence/${n}-run/state.json`); } catch { return null; } };

test('AC1: simultaneous identical requests: exactly one executes each command, the others join and get the same evidence and verdict', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  sleepControl(p.root, ['unit', 'lint-check'], 1500);
  const files = ['a', 'b', 'c'].map(name => scratch(p, name + '.json', reworded(decisionsFor(['checks']), name)));
  const runs = files.map(file => startRun(p, children, taskPath, file, ['--wait-minutes', '2']));
  await Promise.all(runs.map(run => run.done));
  for (const run of runs) assert.equal(run.code, 0, shown(run));
  assert.deepEqual(runs.map(run => run.out.status).sort(), ['joined', 'joined', 'recorded'], runs.map(run => run.out.status).join());
  assert.deepEqual(startedIds(p.root).sort(), ['lint-check', 'unit'], 'one execution of each command');
  assert.equal(new Set(runs.map(run => run.out.evidence_path)).size, 1);
  assert.ok(runs.every(run => run.out.check.verdict === 'passed'));
  const owner = runs.find(run => run.out.status === 'recorded');
  const file = coordinationOf(p, taskPath, owner.out.evidence_path);
  assert.equal(file.joined_requests.length, 2);
  assert.deepEqual(file.joined_requests.map(item => item.pid).sort(), runs.filter(run => run !== owner).map(run => run.pid).sort());
  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.out.duplicate_executions, 0);
  assert.equal(stats.out.joined, 2);
});

test('AC1: a joiner that dies while waiting is marked abandoned in its join file and left out of joined_requests', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const joiner = startRun(p, children, taskPath, scratch(p, 'b.json', reworded(decisionsFor(['checks']), 'b')), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => listT(p, taskPath, 'evidence/001-run/joins').length >= 1), 'the join file exists\n' + shown(joiner));
  joiner.child.kill('SIGKILL');
  await joiner.done;
  releaseChecks(p.root);
  await owner.done;
  assert.equal(owner.code, 0, shown(owner));
  assert.equal(owner.out.status, 'recorded');
  const file = coordinationOf(p, taskPath, owner.out.evidence_path);
  assert.deepEqual(file.joined_requests, [], 'a dead joiner is not a joined request');
  const names = listT(p, taskPath, 'evidence/001-run/joins');
  assert.equal(names.length, 1);
  assert.equal(readJ(p, taskPath, 'evidence/001-run/joins/' + names[0]).abandoned, true, 'the join file is marked abandoned');
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);
});

test('AC3: with --wait-minutes 0 a request during an active run is refused at once with the run-in-progress details, whether or not it is the same request', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])));
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const different = runSync(p, taskPath, scratch(p, 'd.json', decisionsFor(['documents'])), ['--wait-minutes', '0']);
  assert.equal(different.status, 3, different.raw);
  assert.equal(different.out.code, 'run-in-progress');
  assert.equal(different.out.details.same_request, false);
  assert.match(different.out.details.request_key, HEX64);
  assert.equal(typeof different.out.details.waited_ms, 'number');
  assert.equal(different.out.details.run_dir, 'evidence/001-run', 'the existing details stay');
  const same = runSync(p, taskPath, scratch(p, 's.json', reworded(decisionsFor(['checks']), 's')));
  assert.equal(same.status, 3, 'the default wait is 0: even the same request is refused\n' + same.raw);
  assert.equal(same.out.code, 'run-in-progress');
  assert.equal(same.out.details.same_request, true);
  assert.equal(owner.closed, false, 'both refusals came while the owner was still running');
  assert.deepEqual(startedIds(p.root), ['unit']);
  releaseChecks(p.root);
  await owner.done;
  assert.equal(owner.code, 0, shown(owner));
});

test('AC3: with --wait-minutes n a different request is admitted only after the running run ended: no overlap of executions, the queue time is recorded', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])), ['--wait-minutes', '2']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const queued = startRun(p, children, taskPath, scratch(p, 'd.json', decisionsFor(['documents'])), ['--wait-minutes', '2']);
  await delay(2500);
  assert.equal(queued.closed, false, 'the queued request waits\n' + shown(queued));
  assert.deepEqual(startedIds(p.root), ['unit'], 'it has not started anything while the run is active');
  const heldMs = Date.now() - queued.t0; // how long the queued process had existed while the owner still ran
  releaseChecks(p.root);
  await Promise.all([owner.done, queued.done]);
  assert.equal(owner.code, 0, shown(owner));
  assert.equal(queued.code, 0, shown(queued));
  assert.equal(queued.out.status, 'recorded');
  assert.notEqual(queued.out.evidence_path, owner.out.evidence_path);
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'validate']);
  const list = intervals(entries(p.root));
  assert.deepEqual(overlapping(list), [], 'no two executions overlap');
  const validate = list.find(item => item.id === 'validate');
  assert.ok(validate.start >= Math.max(...list.filter(item => item.id !== 'validate').map(item => item.end)), 'validate started after the whole first run');
  const file = coordinationOf(p, taskPath, queued.out.evidence_path);
  // Robust against process start-up time: the wait is judged against how long the queued process had existed while the owner ran (minus a
  // start-up allowance), and it can never exceed the queued call's own duration.
  const floor = Math.max(1000, heldMs - 3000);
  assert.ok(file.admission_wait_ms >= floor && file.admission_wait_ms <= queued.ms, 'admission_wait_ms ' + file.admission_wait_ms + ' (held ' + heldMs + ', call ' + queued.ms + ')');
  assert.ok(requests(p, taskPath).some(entry => entry.status === 'recorded' && entry.waited_ms >= floor && entry.waited_ms <= queued.ms));
});

// Two tasks cannot share one checkout and verify at once (a task is bound to its branch and task.json is immutable), so the same-worktree lock is
// exercised with two requests of one task whose keys differ and whose commands share the group; tests/verify-focused.test.mjs covers a
// focused call against a run.
test('AC4: two requests with different keys whose commands share an exclusive group never overlap in one worktree', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t, 'one');
  const children = tracker(t, p);
  sleepControl(p.root, ['unit', 'lint-check', 'build-all'], 700);
  const a = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])), ['--wait-minutes', '2']);
  const b = startRun(p, children, taskPath, scratch(p, 'b.json', decisionsFor(['all'])), ['--wait-minutes', '2']);
  await Promise.all([a.done, b.done]);
  assert.equal(a.code, 0, shown(a));
  assert.equal(b.code, 0, shown(b));
  const list = intervals(entries(p.root));
  assert.equal(list.length, 4, 'each request executed its commands');
  assert.deepEqual(overlapping(list.filter(item => item.id !== 'build-all')), [], 'commands of one group never run at the same time in one worktree: ' + JSON.stringify(list));
});

test('AC4: linked worktrees keep their own locks: the same group in two worktrees can overlap', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t, 'main');
  const children = tracker(t, p);
  const wt = join(p.dir, 'wt2');
  p.git('worktree', 'add', '-q', '-b', 'side', wt, 'upstream/trunk');
  const second = JSON.parse(p.run(['start', 'side-task', '--prompt-file', p.prompt], { cwd: wt }).stdout).taskPath;
  const shared = join(p.dir, 'shared-log.jsonl');
  mkdirSync(join(wt, '.scratch', 'exec'), { recursive: true });
  for (const root of [p.root, wt]) {
    mkdirSync(join(root, '.scratch', 'exec'), { recursive: true });
    writeFileSync(join(root, '.scratch', 'exec', 'rendezvous-unit'), '2');
  }
  writeFileSync(join(wt, '.scratch', 'd.json'), JSON.stringify(decisionsFor(['checks'])));
  const file = scratch(p, 'd.json', decisionsFor(['checks']));
  const a = startRun(p, children, taskPath, file, ['--wait-minutes', '1'], { env: { COORD_LOG: shared, COORD_LABEL: 'main' } });
  const b = startRun(p, children, second, '.scratch/d.json', ['--wait-minutes', '1'], { cwd: wt, env: { COORD_LOG: shared, COORD_LABEL: 'wt2' } });
  await Promise.all([a.done, b.done]);
  assert.equal(a.code, 0, shown(a));
  assert.equal(b.code, 0, shown(b));
  const units = intervals(entries(p.root, shared)).filter(item => item.id === 'unit');
  assert.equal(units.length, 2);
  assert.equal(concurrent(units).length, 1, 'both unit commands ran at the same time (each waited for the other to start): ' + JSON.stringify(units));
});

test('AC4: the concurrent helper counts touching and zero-length intervals (the hosted millisecond case) but not intervals where one ends before the other starts', () => {
  const interval = (label, start, end) => ({ id: 'unit', label, start, end });
  // The hosted case: main 759..759 and wt2 759..785 (both started in the same millisecond, one also ended in it).
  const hosted = [interval('main', 759, 759), interval('wt2', 759, 785)];
  assert.equal(overlapping(hosted).length, 0, 'the strict comparison cannot see it');
  assert.equal(concurrent(hosted).length, 1);
  assert.equal(concurrent([interval('a', 5, 5), interval('b', 5, 5)]).length, 1, 'two zero-length intervals at the same millisecond');
  assert.equal(concurrent([interval('a', 0, 10), interval('b', 10, 20)]).length, 1, 'touching intervals');
  assert.equal(concurrent([interval('a', 0, 100), interval('b', 40, 60)]).length, 1, 'one inside the other');
  assert.equal(concurrent([interval('a', 0, 30), interval('b', 20, 50)]).length, 1, 'a partial overlap');
  // What a broken lock would cause: one command runs entirely after the other ended.
  assert.equal(concurrent([interval('a', 0, 10), interval('b', 11, 20)]).length, 0, 'b starts after a ended');
  assert.equal(concurrent([interval('b', 11, 20), interval('a', 0, 10)]).length, 0, 'the order of the list does not matter');
  assert.equal(concurrent([interval('a', 5, 5), interval('b', 6, 6)]).length, 0, 'zero-length intervals in different milliseconds');
  assert.equal(concurrent([interval('a', 0, 10)]).length, 0, 'one interval has no pair');
});

test('AC8: a hard-killed runner leaves a live command: calls are refused or queued while it lives, and the resume runs only the unfinished commands, recorded as previous-interrupted', { timeout: 360000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  const ids = planIds(p, taskPath, ['checks', 'documents']);
  assert.equal(ids.length, 3);
  control(p.root, 'block', ids[1]);
  const file = scratch(p, 'a.json', decisionsFor(['checks', 'documents']));
  const a = startRun(p, children, taskPath, file);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 2), 'the second command started\n' + shown(a));
  a.child.kill('SIGKILL');
  await a.done;
  assert.equal(a.signal !== null || a.code !== 0, true);
  assertOrphanAlive(p.root, ids[1]);

  const refused = runSync(p, taskPath, file, ['--wait-minutes', '0']);
  assert.equal(refused.status, 3, refused.raw);
  assert.equal(refused.out.code, 'run-in-progress');
  assert.equal(refused.out.details.command_alive, true, 'the orphaned command is still alive');
  const queued = startRun(p, children, taskPath, file, ['--wait-minutes', '2']);
  await delay(2000);
  assert.equal(queued.closed, false, 'a live run is never taken over\n' + shown(queued));
  assert.deepEqual(startedIds(p.root), [ids[0], ids[1]], 'nothing else started while the orphan lives');
  releaseChecks(p.root);
  await queued.done;
  assert.equal(queued.code, 0, shown(queued));
  assert.equal(queued.out.status, 'resumed', shown(queued));
  assert.deepEqual(startedIds(p.root), [ids[0], ids[1], ids[1], ids[2]], 'the finished first command did not run again');
  const reruns = coordinationOf(p, taskPath, queued.out.evidence_path).reruns;
  assert.deepEqual(reruns.map(item => [item.command_id, item.code]), [[ids[1], 'previous-interrupted']], JSON.stringify(reruns));
});

test('AC10: a writer dispatch is refused with verify-run-active while a run is live, a READ ONLY dispatch is not, and the writer is accepted after the run', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  fullRoute(p, taskPath);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const writer = dispatchCli(p, taskPath, 'D001', 'W-writer', { ownership: ['src/a'] });
  assert.notEqual(writer.status, 0, 'a writer dispatch during a run is refused\n' + writer.out);
  assert.match(writer.out, /verify-run-active:/);
  assert.equal(p.records(taskPath).filter(record => record.event.type === 'dispatch').length, 0, 'nothing was recorded');
  const readOnly = dispatchCli(p, taskPath, 'D002', 'W-reviewer', { role: 'fixture-reviewer', ownership: ['READ ONLY'] });
  assert.equal(readOnly.status, 0, readOnly.out);
  assert.equal(resultCli(p, taskPath, 'D002').status, 0);
  releaseChecks(p.root);
  await owner.done;
  assert.equal(owner.code, 0, shown(owner));
  assert.equal(coordinationOf(p, taskPath, owner.out.evidence_path).writer_dispatch_during_run, false);
  const after = dispatchCli(p, taskPath, 'D003', 'W-writer', { ownership: ['src/a'] });
  assert.equal(after.status, 0, 'accepted once the run has ended\n' + after.out);
});

// S1 (repair round 1): a resource lock whose runner was hard-killed but whose command is still alive is not stale and is never broken.
test('S1: a lock whose runner died but whose command still runs is not broken: focused is resource-busy or waits until the command ended', { timeout: 360000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks'])));
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), shown(owner));
  const lock = join(p.root, '.git', 'kordrun', 'resource-locks', 'gradle.lock');
  assert.ok(await waitFor(() => existsSync(lock)), 'the running command holds the gradle lock');
  owner.child.kill('SIGKILL');
  await owner.done;
  assertOrphanAlive(p.root, 'unit');
  assert.ok(existsSync(lock), 'the dead runner left its lock behind');

  const busy = parsed(p.run(['verify', 'focused', taskPath, '--command', 'lint-check', '--shell', SHELL, '--wait-minutes', '0']));
  assert.equal(busy.status, 3, busy.raw);
  assert.equal(busy.out.code, 'resource-busy', 'the orphaned command is still alive, so the lock is not stale\n' + busy.raw);
  assert.ok(existsSync(lock), 'the lock was not broken');
  assert.deepEqual(startedIds(p.root), ['unit']);

  const waiting = start(p, children, ['verify', 'focused', taskPath, '--command', 'lint-check', '--shell', SHELL, '--wait-minutes', '2']);
  await delay(1500);
  assert.equal(waiting.closed, false, 'the focused call waits for the orphaned command\n' + shown(waiting));
  assert.deepEqual(startedIds(p.root), ['unit'], 'nothing overlaps the orphaned command');
  releaseChecks(p.root);
  await waiting.done;
  assert.equal(waiting.code, 0, shown(waiting));
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);
  const list = intervals(entries(p.root));
  assert.deepEqual(overlapping(list), [], 'the focused command started only after the orphan ended');
});

// S4 (repair round 1): an interrupted run is resumed by the request key, so a reworded retry runs only the remaining commands.
test('S4: a reworded retry of an interrupted run resumes it and runs only the remaining commands', { timeout: 360000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  const ids = planIds(p, taskPath, ['checks', 'documents']);
  assert.equal(ids.length, 3);
  control(p.root, 'block', ids[1]);
  const owner = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsFor(['checks', 'documents'])));
  assert.ok(await waitFor(() => startedIds(p.root).length >= 2), shown(owner));
  owner.child.kill('SIGKILL');
  await owner.done;
  releaseChecks(p.root);
  assert.ok(await waitFor(() => entries(p.root).some(entry => entry.id === ids[1] && entry.phase === 'end')), 'the orphaned command ended');
  const retry = runSync(p, taskPath, scratch(p, 'b.json', reworded(decisionsFor(['checks', 'documents']), 'reworded retry')), ['--wait-minutes', '1']);
  assert.equal(retry.status, 0, retry.raw);
  assert.equal(retry.out.status, 'resumed', 'a different reason text still resumes the interrupted run\n' + retry.raw.slice(0, 600));
  assert.deepEqual(startedIds(p.root), [ids[0], ids[1], ids[1], ids[2]], 'the finished first command did not run again');
  assert.equal(retry.out.evidence_path, 'evidence/001-verification.json', 'the interrupted run was completed, not abandoned for a new one');
});
