// Follow-up F001 (findings F1 and F3) regressions for `verify run`, written independently of the implementation.
//
// F1: two `verify run` processes that start at the same time must not both pass admission and both execute the commands.
// The test drives the real runtime CLI twice against one configured version 2 task. A test-only admission hold, inert unless
// explicitly set, makes the interleaving deterministic: with KORDRUN_TEST_VERIFY_ADMISSION_HOLD=<path> the process writes
// `<path>.<pid>.reached` and waits until `<path>` exists; the hold sits inside admission, after the active-run check and
// before the claim. Without an admission lock the second process also reaches the hold and both execute; with the lock the
// second process cannot enter admission until the first has claimed the run, and then refuses with `run-in-progress`.
// The configured command is the fake check of the other `verify run` tests: it appends one line per execution to
// .scratch/exec/log.jsonl (the counter file) and, with a `block-<id>` control file, waits for .scratch/exec/release.
//
// F3: a failed Windows process listing is "unknown", never "not running": processAlive reports 'unknown' for an ended PID.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RUNTIME } from './runtime-fixtures.mjs';
import { processAlive } from '../tools/workflow/process-runner.mjs';
import { parsed } from './verification-fixtures.mjs';
import { decisionsV2, selectV2, checkV2, routeConfig, routeProject, routeProjectFiles, SHELL } from './verification-v2-fixtures.mjs';
import { FAKE_CHECK, executionIds, control, releaseChecks, inTask, scratch } from './bookkeeping-replay-fixtures.mjs';

const HOLD_VARIABLE = 'KORDRUN_TEST_VERIFY_ADMISSION_HOLD';
const RULES = ['code', 'checks', 'all', 'documents', 'prose', 'corpus'];
const APPLYING = ['checks', 'documents', 'all'];
const COMMAND_IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];

function runConfig() {
  const base = routeConfig();
  return routeConfig({
    commands: {
      ...Object.fromEntries(COMMAND_IDS.map(id => [id, { argv: ['node', 'fake-check.mjs', id] }])),
      corpus: { description: 'Receives literal arguments', extra_args: true,
        platforms: { windows: { argv: ['node.exe', 'fake-check.mjs', 'corpus'] }, linux: { argv: ['node', 'fake-check.mjs', 'corpus'] } } }
    },
    verification: { rules: [...base.verification.rules, { id: 'corpus', applies_when: 'literal arguments', commands: ['corpus'] }] }
  });
}
const decisions = () => ({
  ...decisionsV2([]),
  rules: RULES.map(id => ({ id, applies: APPLYING.includes(id), reason: APPLYING.includes(id) ? id + ' applies' : id + ' does not apply' }))
});
const fixture = t => routeProject(t, { config: runConfig(), files: { ...routeProjectFiles(), 'fake-check.mjs': FAKE_CHECK }, slug: 'race' });

/** Wait until `condition()` is truthy, polling every 25 ms; returns false at the deadline (the caller reports the failure). */
async function waitFor(condition, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await delay(25);
  }
  return Boolean(condition());
}

/** Start the real runtime CLI as a separate process; its output is collected and `finished` resolves when it has closed. */
function startRun(env, decisionsFile, extraEnv, label, children) {
  const { p, taskPath } = env;
  const child = spawn(process.execPath, [RUNTIME, 'verify', 'run', taskPath, '--decisions', decisionsFile, '--shell', SHELL],
    { cwd: p.root, env: { ...p.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const run = { label, child, stdout: '', stderr: '', closed: false, code: null, signal: null };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { run.stderr += chunk; });
  run.finished = new Promise(resolve => child.on('close', (code, signal) => { run.closed = true; run.code = code; run.signal = signal; resolve(run); }));
  children.push(run);
  return run;
}
/** Wait for a run to close within `timeoutMs`; a run that is still alive afterwards is killed and flagged. */
async function finish(run, timeoutMs) {
  const closed = await Promise.race([run.finished.then(() => true), delay(timeoutMs, undefined, { ref: false }).then(() => false)]);
  if (!closed) {
    run.timedOut = true;
    try { run.child.kill('SIGKILL'); } catch { /* already gone */ }
    await Promise.race([run.finished, delay(5000, undefined, { ref: false })]);
  }
  return run;
}
const describe = run => `${run.label}: exit ${run.code}${run.signal ? ' signal ' + run.signal : ''}${run.timedOut ? ' (killed: still running at the deadline)' : ''}\nstdout: ${run.stdout.slice(0, 1500)}\nstderr: ${run.stderr.slice(0, 1500)}`;
const reachedFiles = holdPath => {
  const directory = dirname(holdPath), prefix = basename(holdPath) + '.';
  return existsSync(directory) ? readdirSync(directory).filter(name => name.startsWith(prefix) && name.endsWith('.reached')) : [];
};

test('verify run: two simultaneous runs cannot both execute, the second is refused run-in-progress (follow-up F001, F1)', async t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions()).out.run.map(item => item.command_id);
  assert.ok(ids.length >= 3, 'the fixture needs several commands: ' + ids.join());
  const first = ids[0];
  // The first command appends to the counter file and then holds open until the release file exists.
  control(p.root, 'block', first);
  const decisionsFile = scratch(p, 'decisions.json', decisions());
  const holdPath = join(p.root, '.scratch', 'hold', 'admission');
  mkdirSync(dirname(holdPath), { recursive: true });
  const holdEnv = { [HOLD_VARIABLE]: holdPath };

  const children = [];
  t.after(async () => {
    // The fixture's own cleanup may already have removed the project directory: release best-effort, then stop the children.
    try { releaseChecks(p.root); } catch { /* the project directory is gone */ }
    try { writeFileSync(holdPath, 'go'); } catch { /* the project directory is gone */ }
    for (const run of children) { try { run.child.kill('SIGKILL'); } catch { /* already gone */ } }
    await Promise.race([Promise.all(children.map(run => run.finished)), delay(10000, undefined, { ref: false })]);
  });

  // A starts first and stops at the admission hold.
  const startedA = Date.now();
  const a = startRun(env, decisionsFile, holdEnv, 'A', children);
  const aReached = await waitFor(() => reachedFiles(holdPath).length >= 1 || a.closed || executionIds(p.root).length > 0, 90000);
  const aMs = Date.now() - startedA;
  assert.ok(aReached, 'A reached neither the admission hold nor a command within 90 s\n' + describe(a));
  assert.equal(a.closed, false, 'A ended before reaching the admission hold\n' + describe(a));
  assert.equal(reachedFiles(holdPath).length, 1, 'A must stop at the admission hold before running anything (the test-only hook ' + HOLD_VARIABLE + ' is missing or ineffective)\n'
    + 'executions so far: ' + JSON.stringify(executionIds(p.root)) + '\n' + describe(a));
  assert.deepEqual(executionIds(p.root), [], 'nothing may execute while A is held in admission');

  // B starts with the same hold. Without a lock it reaches the hold too (or exits); with the lock it waits for A and does neither.
  // The grace is bounded: three times A's own time to reach the hold, at least 6 s.
  const b = startRun(env, decisionsFile, holdEnv, 'B', children);
  await waitFor(() => reachedFiles(holdPath).length >= 2 || b.closed, Math.max(6000, aMs * 3));
  const bReachedHold = reachedFiles(holdPath).length >= 2;

  // Release the holds: A claims the run and starts its first command.
  writeFileSync(holdPath, 'go');
  const aStarted = await waitFor(() => executionIds(p.root).includes(first), 60000);
  assert.ok(aStarted, 'no command started after the admission hold was released\n' + describe(a) + '\n' + describe(b));
  // B ends on its own with a refusal; give it a bounded time, then release the blocked command either way.
  await waitFor(() => b.closed, 25000);
  const executedWhileBlocked = executionIds(p.root).slice();
  releaseChecks(p.root);
  await finish(b, 30000);
  await finish(a, 60000);

  const report = describe(a) + '\n' + describe(b);
  assert.equal(bReachedHold, false, 'B passed the admission hold while A was still inside admission, so both processes were admitted\n' + report);
  assert.deepEqual(executedWhileBlocked, [first], 'exactly one process may start the first command; saw ' + JSON.stringify(executedWhileBlocked) + '\n' + report);
  const b2 = parsed({ status: b.code, stdout: b.stdout, out: report });
  assert.equal(b.timedOut, undefined, 'B did not end by itself\n' + report);
  assert.equal(b2.status, 3, 'B must be refused with exit 3\n' + report);
  assert.equal(b2.out?.kind, 'kordrun-precondition', report);
  assert.equal(b2.out?.code, 'run-in-progress', report);

  const a2 = parsed({ status: a.code, stdout: a.stdout, out: report });
  assert.equal(a.timedOut, undefined, 'A did not end by itself\n' + report);
  assert.equal(a2.status, 0, report);
  assert.equal(a2.out?.status, 'recorded', report);
  assert.equal(a2.out?.check?.verdict, 'passed', report);
  assert.equal(checkV2(p, taskPath, inTask(taskPath, a2.out.evidence_path)).status, 0, 'verify check accepts the evidence of A');
  // The counter file has exactly one line per command: nothing ran twice.
  assert.deepEqual(executionIds(p.root), ids, 'each configured command ran exactly once, in order');
  assert.equal(executionIds(p.root).filter(id => id === first).length, 1, 'the blocked command ran exactly once');

  // A third call, with no hold, reuses the evidence and executes nothing.
  const executed = executionIds(p.root).length;
  const third = parsed(p.run(['verify', 'run', taskPath, '--decisions', decisionsFile, '--shell', SHELL]));
  assert.equal(third.status, 0, third.raw);
  assert.equal(third.out.status, 'already-verified');
  assert.equal(third.out.evidence_path, a2.out.evidence_path);
  assert.equal(executionIds(p.root).length, executed, 'the third call executed nothing');
});

// F002: the owner keeps its claim from the last command through publication. A second call in that window must be refused
// (it must not resume the finished run and publish it), and the owner must publish normally. A test-only publication hold,
// KORDRUN_TEST_VERIFY_PUBLISH_HOLD (same contract as the admission hold), pauses A after its last command, before publication.
test('verify run: a call during the owner\'s publication is refused run-in-progress and the owner publishes once (follow-up F002)', async t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions()).out.run.map(item => item.command_id);
  const decisionsFile = scratch(p, 'decisions.json', decisions());
  const holdPath = join(p.root, '.scratch', 'hold', 'publish');
  mkdirSync(dirname(holdPath), { recursive: true });
  const children = [];
  t.after(async () => {
    try { writeFileSync(holdPath, 'go'); } catch { /* the project directory is gone */ }
    for (const run of children) { try { run.child.kill('SIGKILL'); } catch { /* already gone */ } }
    await Promise.race([Promise.all(children.map(run => run.finished)), delay(10000, undefined, { ref: false })]);
  });

  // A runs every command and stops at the publication hold.
  const a = startRun(env, decisionsFile, { KORDRUN_TEST_VERIFY_PUBLISH_HOLD: holdPath }, 'A', children);
  const aReached = await waitFor(() => reachedFiles(holdPath).length >= 1 || a.closed, 180000);
  assert.ok(aReached && !a.closed, 'A did not stop at the publication hold\n' + describe(a));
  assert.deepEqual(executionIds(p.root), ids, 'A ran every command once before publication');

  // B, while A is between its last command and publication.
  const b = parsed(p.run(['verify', 'run', taskPath, '--decisions', decisionsFile, '--shell', SHELL]));
  const bSummary = 'B: exit ' + b.status + ', ' + JSON.stringify({ kind: b.out?.kind, code: b.out?.code, status: b.out?.status, evidence_path: b.out?.evidence_path });

  // Release A: it publishes.
  writeFileSync(holdPath, 'go');
  await finish(a, 120000);
  const a2 = parsed({ status: a.code, stdout: a.stdout, out: describe(a) });
  const report = bSummary + '\n' + describe(a);
  const evidenceDirectory = join(p.root, ...taskPath.split('/'), 'evidence');
  const published = readdirSync(evidenceDirectory).filter(name => name.endsWith('-verification.json'));

  assert.equal(b.status, 3, 'B must be refused while A publishes\n' + report);
  assert.equal(b.out?.code, 'run-in-progress', report);
  assert.equal(a.timedOut, undefined, 'A did not end by itself\n' + report);
  assert.equal(a2.status, 0, 'A must publish and pass\n' + report);
  assert.equal(a2.out?.status, 'recorded', report);
  assert.equal(a2.out?.check?.verdict, 'passed', report);
  assert.deepEqual(published, [basename(a2.out.evidence_path)], 'exactly one verification file, the one A published\n' + report);
  assert.deepEqual(executionIds(p.root), ids, 'each command ran exactly once\n' + report);

  // C reuses A's evidence and executes nothing.
  const c = parsed(p.run(['verify', 'run', taskPath, '--decisions', decisionsFile, '--shell', SHELL]));
  assert.equal(c.status, 0, c.raw);
  assert.equal(c.out.status, 'already-verified');
  assert.equal(c.out.evidence_path, a2.out.evidence_path);
  assert.deepEqual(executionIds(p.root), ids, 'C executed nothing');
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 (finding RF2): writer-dispatch admission and formal verify-run admission are mutually exclusive.
//
// The recorder's writer gate (task-record.mjs enforceVerifyRun) only sees an already claimed run, and verify run's writer check
// (verify-run.mjs admit) only sees a recorded dispatch; a writer recorded while verification sits between its writer check and its claim
// is accepted although the run then executes with a writer active. Both orderings are driven with real processes and file barriers:
//   verification wins: `verify run` stops at KORDRUN_TEST_VERIFY_ADMISSION_HOLD (inside admission, after the writer check, before the
//     claim); a writer dispatch recorded through `runtime record` (single or batched) must then be refused or deferred, a READ ONLY
//     dispatch must still be accepted, and the run completes with writer_dispatch_during_run false.
//   writer wins: `runtime record` of a writer dispatch stops at KORDRUN_TEST_RECORD_HOLD (a recorder-side test-only hold, specified in
//     the follow-up F001 report: after every gate check, including the shared admission mechanism, and before the record is written);
//     `verify run` started meanwhile must not be admitted and, once the writer is recorded, refuses and executes nothing.

const RECORD_HOLD_VARIABLE = 'KORDRUN_TEST_RECORD_HOLD';
let eventCounter = 0;
const eventFile = (p, event) => { const file = '.scratch/event-' + (++eventCounter) + '.json'; p.write(file, JSON.stringify(event)); return file; };
const recordSync = (p, taskPath, event) => p.run(['record', taskPath, '--input', eventFile(p, event)]);
/** The real `runtime record` as a separate process (it may be held by the recorder-side hold). */
function startRecord(env, event, extraEnv, label, children) {
  const { p, taskPath } = env;
  const child = spawn(process.execPath, [RUNTIME, 'record', taskPath, '--input', eventFile(p, event)],
    { cwd: p.root, env: { ...p.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const run = { label, child, stdout: '', stderr: '', closed: false, code: null, signal: null };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { run.stderr += chunk; });
  run.finished = new Promise(resolve => child.on('close', (code, signal) => { run.closed = true; run.code = code; run.signal = signal; resolve(run); }));
  children.push(run);
  return run;
}
function fullRoute(p, taskPath) {
  p.write(taskPath + '/decisions/001-escalation.md', 'The fixture needs the full route.\n');
  const result = recordSync(p, taskPath, { type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
  assert.equal(result.status, 0, result.out);
}
const dispatchEvent = (p, taskPath, id, worker, { role = 'fixture-writer', ownership = ['src/a'] } = {}) => {
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt ' + id + '\n');
  return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, ownership, prompt_path: `agents/${id}-prompt.md` };
};
/** The dispatch IDs of the task's records (the files under records/). */
function recordedDispatches(p, taskPath) {
  const directory = join(p.root, ...taskPath.split('/'), 'records');
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => JSON.parse(readFileSync(join(directory, name), 'utf8')))
    .filter(record => record.event.type === 'dispatch').map(record => record.event.dispatch_id);
}
/** Cleanup shared by the RF2 tests: release every hold, then stop the child processes. */
function cleanup(t, p, holds, children) {
  t.after(async () => {
    for (const hold of holds) { try { writeFileSync(hold, 'go'); } catch { /* the project directory is gone */ } }
    for (const run of children) { try { run.child.kill('SIGKILL'); } catch { /* already gone */ } }
    await Promise.race([Promise.all(children.map(run => run.finished)), delay(10000, undefined, { ref: false })]);
  });
}

for (const batched of [false, true]) {
  test(`RF2, verification wins: a writer dispatch recorded ${batched ? 'in a batch ' : ''}while verify run is held in admission is refused or deferred, a READ ONLY dispatch is accepted, and the run completes without a writer`, { timeout: 420000 }, async t => {
    const env = fixture(t);
    const { p, taskPath } = env;
    fullRoute(p, taskPath);
    const ids = selectV2(p, taskPath, decisions()).out.run.map(item => item.command_id);
    assert.ok(ids.length >= 3, ids.join());
    const decisionsFile = scratch(p, 'decisions.json', decisions());
    const holdPath = join(p.root, '.scratch', 'hold', 'admission');
    mkdirSync(dirname(holdPath), { recursive: true });
    const children = [];
    cleanup(t, p, [holdPath], children);
    const readOnly = dispatchEvent(p, taskPath, 'D001', 'W-reviewer', { role: 'fixture-reviewer', ownership: ['READ ONLY'] });
    const writer = dispatchEvent(p, taskPath, 'D002', 'W-writer');
    const writerInput = batched ? { type: 'batch', batch_id: 'B001', events: [writer] } : writer;

    // Verification is admitted far enough to have passed its writer check, and is held before its claim.
    const startedA = Date.now();
    const a = startRun(env, decisionsFile, { [HOLD_VARIABLE]: holdPath }, 'A', children);
    await waitFor(() => reachedFiles(holdPath).length >= 1 || a.closed, 90000);
    const aMs = Date.now() - startedA;
    assert.equal(reachedFiles(holdPath).length, 1, 'A must stop at the admission hold\n' + describe(a));
    assert.deepEqual(executionIds(p.root), [], 'nothing executes while A is held in admission');

    // A READ ONLY dispatch at the same point is still accepted.
    const accepted = recordSync(p, taskPath, readOnly);
    assert.equal(accepted.status, 0, 'a READ ONLY dispatch is accepted while verification is admitted\n' + accepted.out);
    // The writer: refused or deferred (it may wait for the admission to end, or be refused, e.g. task-locked); never recorded in this window.
    const w = startRecord(env, writerInput, {}, 'W', children);
    await waitFor(() => w.closed, Math.max(10000, aMs * 2));
    assert.deepEqual(recordedDispatches(p, taskPath), ['D001'], 'the writer dispatch was recorded while verification was held between its writer check and its claim (' + describe(w) + ')');
    if (w.closed) assert.notEqual(w.code, 0, 'a refused writer dispatch exits non-zero\n' + describe(w));

    // Release: the run executes every command and publishes without a writer having been active.
    writeFileSync(holdPath, 'go');
    await finish(a, 240000);
    const a2 = parsed({ status: a.code, stdout: a.stdout, out: describe(a) });
    assert.equal(a.timedOut, undefined, 'A did not end by itself\n' + describe(a));
    assert.equal(a2.status, 0, describe(a));
    assert.equal(a2.out?.status, 'recorded', describe(a));
    assert.equal(a2.out?.check?.verdict, 'passed', describe(a));
    assert.deepEqual(executionIds(p.root), ids, 'every command ran once');
    assert.equal(a2.out?.coordination?.writer_dispatch_during_run, false, 'the printed coordination: ' + JSON.stringify(a2.out?.coordination));
    const coordinationFile = join(p.root, ...taskPath.split('/'), 'evidence', basename(a2.out.evidence_path).replace(/-verification\.json$/, '-coordination.json'));
    assert.equal(JSON.parse(readFileSync(coordinationFile, 'utf8')).writer_dispatch_during_run, false, 'the coordination file');
    assert.equal(checkV2(p, taskPath, inTask(taskPath, a2.out.evidence_path)).status, 0, 'verify check accepts the evidence');

    // A deferred writer may be recorded only after the run; a refused one stays refused.
    await finish(w, 120000);
    assert.equal(w.timedOut, undefined, 'the writer record did not end by itself\n' + describe(w));
    const after = recordedDispatches(p, taskPath);
    if (w.code === 0) {
      const finishedAt = Date.parse(JSON.parse(readFileSync(join(p.root, ...taskPath.split('/'), ...inTask(taskPath, a2.out.evidence_path).split('/')), 'utf8')).execution.finished_at);
      const record = readdirSync(join(p.root, ...taskPath.split('/'), 'records')).map(name => JSON.parse(readFileSync(join(p.root, ...taskPath.split('/'), 'records', name), 'utf8')))
        .find(item => item.event.type === 'dispatch' && item.event.dispatch_id === 'D002');
      assert.ok(record && Date.parse(record.recorded_at) >= finishedAt, 'a deferred writer dispatch is recorded only after the run ended');
    } else {
      assert.deepEqual(after, ['D001'], 'a refused writer dispatch wrote nothing\n' + describe(w));
    }
  });
}

test('RF2, writer wins: a verify run started while a writer dispatch is between its gate checks and its record is not admitted, and refuses once the writer is recorded', { timeout: 420000 }, async t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  fullRoute(p, taskPath);
  const decisionsFile = scratch(p, 'decisions.json', decisions());
  const recordHold = join(p.root, '.scratch', 'hold', 'record'), admissionHold = join(p.root, '.scratch', 'hold', 'admission');
  mkdirSync(dirname(recordHold), { recursive: true });
  const children = [];
  cleanup(t, p, [recordHold, admissionHold], children);
  const writer = dispatchEvent(p, taskPath, 'D001', 'W-writer');

  // The writer's admission is complete (every gate checked) and it is held before its record is written.
  const startedW = Date.now();
  const w = startRecord(env, writer, { [RECORD_HOLD_VARIABLE]: recordHold }, 'W', children);
  await waitFor(() => reachedFiles(recordHold).length >= 1 || w.closed, 90000);
  const wMs = Date.now() - startedW;
  assert.equal(reachedFiles(recordHold).length, 1, 'the writer record must stop at the recorder hold before writing (the test-only hook ' + RECORD_HOLD_VARIABLE
    + ' is missing or ineffective)\n' + describe(w));
  assert.equal(w.closed, false, 'the writer record ended before the hold\n' + describe(w));
  assert.deepEqual(recordedDispatches(p, taskPath), [], 'nothing is recorded while the writer is held');

  // Verification starts now. It must not be admitted (it would not see the writer): it waits, or is refused, but never reaches its own hold.
  const v = startRun(env, decisionsFile, { [HOLD_VARIABLE]: admissionHold }, 'V', children);
  await waitFor(() => reachedFiles(admissionHold).length >= 1 || v.closed, Math.max(8000, wMs * 3));
  assert.equal(reachedFiles(admissionHold).length, 0, 'verify run was admitted while a writer dispatch was between its gate checks and its record\n' + describe(v) + '\n' + describe(w));
  assert.deepEqual(executionIds(p.root), [], 'nothing executes');

  // Release the writer: it is recorded. Verification then refuses, whether it waited or already refused.
  writeFileSync(recordHold, 'go');
  await finish(w, 120000);
  assert.equal(w.timedOut, undefined, 'the writer record did not end by itself\n' + describe(w));
  assert.equal(w.code, 0, 'the writer won the admission, so its dispatch is recorded\n' + describe(w));
  assert.deepEqual(recordedDispatches(p, taskPath), ['D001']);
  await finish(v, 120000);
  assert.equal(v.timedOut, undefined, 'verify run did not end by itself\n' + describe(v));
  const refused = parsed({ status: v.code, stdout: v.stdout, out: describe(v) });
  assert.equal(refused.status, 3, 'verify run is refused\n' + describe(v));
  assert.equal(refused.out?.kind, 'kordrun-precondition', describe(v));
  assert.ok(['writer-dispatch-active', 'run-in-progress', 'task-locked'].includes(refused.out?.code), 'the refusal code: ' + refused.out?.code + '\n' + describe(v));
  assert.deepEqual(executionIds(p.root), [], 'the refused run executed nothing');
  // A fresh run, with the writer recorded, is refused for the writer dispatch.
  const fresh = parsed(p.run(['verify', 'run', taskPath, '--decisions', decisionsFile, '--shell', SHELL]));
  assert.equal(fresh.status, 3, fresh.raw);
  assert.equal(fresh.out?.code, 'writer-dispatch-active', fresh.raw);
  assert.deepEqual(fresh.out?.details?.dispatch_ids, ['D001']);
  assert.deepEqual(executionIds(p.root), [], 'nothing executed');
});

test('processAlive: a failed Windows process listing is unknown, never not running (follow-up F001, F3)', async t => {
  // The PID check is real on every platform: a process started here and ended before the check.
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(gone, 'exit');
  const pid = gone.pid;
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  const options = { tree: true, platform: 'win32', sinceMs: Date.now() - 60000 };

  assert.equal(processAlive(pid, { ...options, listProcesses: () => null }), 'unknown', 'the listing failed, so the status cannot be known');
  // Controls: a working listing that names no child of the ended PID means it is not running; a live PID needs no listing.
  assert.equal(processAlive(pid, { ...options, listProcesses: () => [] }), false, 'an empty but successful listing is a definite "not running"');
  assert.equal(processAlive(process.pid, { ...options, listProcesses: () => null }), true, 'a live process is alive whatever the listing says');
  // Without the tree option the plain PID check never needs the listing.
  assert.equal(processAlive(pid, { tree: false, platform: 'win32', listProcesses: () => null }), false);
  t.diagnostic('process ' + pid + ' ended before the check');
});
