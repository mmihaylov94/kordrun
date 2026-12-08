// `runtime progress`, recording of progress and progress-state records, resume integration and the recorded views (plan revision 005,
// sections 5.5 to 5.7; acceptance criteria 12, 14 and 15) in isolated temporary repositories. History is written through the real
// recorder with its test-only clock (recordTask's `now`), and the records the project creation wrote are re-stamped before the fixed
// base time, so every classification in the live view uses `--now` with a time derived from the fixed base: no sleeps, no wall clock.
// `--record` uses the recording clock by design; it is exercised on history that lies months in the past, so its outcome is
// deterministic. Nothing here reads a collector, a session, a credential or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { recordTask, readTaskRecords, withTaskLock } from '../tools/workflow/task-record.mjs';
import { progressSection } from '../tools/workflow/audit-report.mjs';
import { bootstrapProject } from './verification-fixtures.mjs';
import { parsed } from './verification-fixtures.mjs';
import { T, waitSpec, progressEvent, checkpointEvent, routeProject, routeConfig } from './verification-v2-fixtures.mjs';

const start = (kind, ref = null, extra = {}) => waitSpec(kind, 'start', { ref, ...extra });
const end = (kind, ref = null) => waitSpec(kind, 'end', { ref });

/** Re-stamp the records the project creation wrote so they lie before the fixed base time (the recorded files, not the evidence, carry the time). */
function restamp(p, taskPath) {
  const directory = join(p.root, ...taskPath.split('/'), 'records');
  // An unconfigured task has no record directory until its first record; there is nothing to re-stamp then.
  const names = existsSync(directory) ? readdirSync(directory).filter(name => /^\d{6}\.json$/.test(name)).sort() : [];
  names.forEach((name, index) => {
    const file = join(directory, name);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    record.recorded_at = T(-60 + index);
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  });
}
function history(p, taskPath, tasksRoot) {
  const record = (event, minutes) => recordTask(p.root, taskPath, event, { tasksRoot, adoptLegacy: true, ...(minutes === undefined ? {} : { now: T(minutes) }) });
  return { record, records: () => readTaskRecords(p.root, taskPath, { tasksRoot }) };
}
const progressCli = (p, taskPath, ...args) => parsed(p.run(['progress', taskPath, ...args]));
const stateRecords = records => records.filter(item => item.event.type === 'progress-state');
const noIdentifiers = value => {
  const text = JSON.stringify(value).toLowerCase();
  for (const forbidden of ['session_id', 'sessionid', 'agent_id', 'agentid', '"model"', 'transcript']) assert.ok(!text.includes(forbidden), forbidden);
};

test('AC12/AC14 the live view classifies at a fixed --now, is read-only, takes no lock, and exits 1 only for probable-stall', t => {
  const { p, taskPath } = bootstrapProject(t);
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  h.record(progressEvent('implement', start('command', 'build', { expected_minutes: 10 })), 0);
  const before = p.taskFiles(taskPath);
  const at = minutes => progressCli(p, taskPath, '--now', T(minutes));

  const active = at(5);
  assert.equal(active.status, 0, active.raw);
  assert.equal(active.out.kind, 'kordrun-progress');
  assert.equal(active.out.evaluated_at, T(5));
  assert.equal(active.out.state, 'active');
  assert.equal(active.out.reason_code, 'in-declared-wait');
  assert.equal(active.out.phase, 'implement');
  assert.equal(active.out.open_wait.kind, 'command');
  assert.equal(active.out.open_wait.ref, 'build');
  assert.equal(active.out.previous_recorded_state, null);
  // Store isolation (as tests/outcome-record.test.mjs and tests/profile-report.test.mjs do): the project environment carries the
  // test guard and none of the audit or collector location variables, so no user store (and none of the machine's real audit data)
  // can be found; the collector is therefore reported unavailable, never read.
  assert.equal(p.env.DAYFLOW_REQUIRE_OVERRIDES, '1');
  for (const name of ['DAYFLOW_AUDIT_HOME', 'KORDRUN_AUDIT_HOME', 'DAYFLOW_COLLECTOR_HOME', 'KORDRUN_COLLECTOR_HOME', 'KORDRUN_MACHINE_FILE']) assert.equal(p.env[name], undefined, name);
  assert.equal(active.out.collector, 'unavailable');
  for (const key of ['reason', 'recovery_action', 'last_progress', 'thresholds', 'thresholds_source', 'measures', 'recorded']) assert.ok(Object.hasOwn(active.out, key), key);
  assert.deepEqual(active.out.thresholds.quiet_minutes, 10);
  assert.ok(Object.values(active.out.thresholds_source).every(item => item === 'default'), 'an unconfigured task uses the defaults');
  const m = active.out.measures;
  assert.equal(m.elapsed_ms, m.wait_ms + m.declared_work_ms + m.observed_activity_ms + m.unobserved_ms);

  const slow = at(20);
  assert.equal(slow.status, 0, 'long-running is not an error');
  assert.deepEqual([slow.out.state, slow.out.reason_code], ['long-running', 'wait-past-expected']);
  const stalled = at(60);
  assert.equal(stalled.status, 1, stalled.raw);
  assert.deepEqual([stalled.out.state, stalled.out.reason_code], ['probable-stall', 'wait-exceeded']);
  assert.match(stalled.out.recovery_action, /does not stop processes/);
  assert.match(stalled.out.recovery_action, /runtime resume/);

  assert.deepEqual(p.taskFiles(taskPath), before, 'the live view writes nothing');
  // No lock: the live view works while another command holds the task write lock; recording is refused with precondition 3.
  withTaskLock(p.root, taskPath, () => {
    const live = at(5);
    assert.equal(live.status, 0, live.raw);
    const recording = progressCli(p, taskPath, '--record');
    assert.equal(recording.status, 3, recording.raw);
    assert.equal(recording.out.kind, 'kordrun-precondition');
    assert.equal(recording.out.code, 'task-locked');
  });
  assert.deepEqual(p.taskFiles(taskPath), before);
});

test('AC14 usage errors exit 2: --now with --record, a malformed time, a missing task argument; an unknown task is precondition 3', t => {
  const { p, taskPath } = bootstrapProject(t);
  const withRecord = progressCli(p, taskPath, '--record', '--now', T(5));
  assert.equal(withRecord.status, 2, withRecord.raw);
  for (const bad of ['yesterday', '2026-13-45T00:00:00Z', '2026-03-02 09:00', '']) assert.equal(progressCli(p, taskPath, '--now', bad).status, 2, JSON.stringify(bad));
  assert.equal(parsed(p.run(['progress'])).status, 2);
  assert.equal(parsed(p.run(['progress', taskPath, 'extra'])).status, 2);
  assert.equal(parsed(p.run(['progress', taskPath, '--surprise'])).status, 2);
  const unknown = progressCli(p, 'docs/tasks/2026-01-01-does-not-exist');
  assert.equal(unknown.status, 3, unknown.raw);
  assert.equal(unknown.out.kind, 'kordrun-precondition');
});

test('AC14/AC15 --record appends on change only, records after-the-fact gaps and a reclassification that supersedes, and never edits older records', t => {
  const { p, taskPath } = bootstrapProject(t);
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  // Silence of five hours between two records, long before the real clock. The task has declared progress (a `progress` record),
  // which is the point from which gaps are attributed after the fact; a task without any progress record is left as it was.
  h.record(progressEvent('design'), 0);
  h.record(checkpointEvent('second'), 300);
  const status = () => readFileSync(join(p.root, ...taskPath.split('/'), 'status.md'), 'utf8');
  assert.match(status(), /Last recorded state: none\./, 'a task with a progress record but no recorded state says so, and shows no state');
  assert.ok(!/probable-stall/.test(status()));

  const first = progressCli(p, taskPath, '--record');
  assert.equal(first.status, 1, 'the silence since the last record is a probable stall at the recording clock: ' + first.raw);
  const records = h.records();
  const states = stateRecords(records);
  assert.equal(states.length, 2, 'one after-the-fact gap and the current state: ' + JSON.stringify(states.map(item => item.event.state)));
  const [gap, current] = states;
  assert.deepEqual([gap.event.state, gap.event.detected_after_fact, gap.event.interval, gap.event.supersedes], ['probable-stall', true, { from: T(45), to: T(300) }, null]);
  assert.match(gap.event.detected_at, /^\d{4}-\d\d-\d\dT/);
  assert.notEqual(gap.event.detected_at, gap.event.interval.to, 'detected_at is the recording time, the interval is the silence');
  assert.deepEqual([current.event.state, current.event.detected_after_fact], ['probable-stall', false]);
  assert.equal(first.out.recorded.length, 2);
  noIdentifiers(states.map(item => item.event));
  for (const key of ['state', 'previous_state', 'phase', 'reason_code', 'reason', 'recovery_action', 'last_progress', 'interval', 'detected_at', 'detected_after_fact', 'supersedes',
    'thresholds', 'thresholds_source', 'collector', 'measures']) assert.ok(Object.hasOwn(gap.event, key), key);

  // Unchanged state: nothing is appended.
  const count = h.records().length;
  const second = progressCli(p, taskPath, '--record');
  assert.equal(second.status, 1);
  assert.equal(h.records().length, count, 'an unchanged state appends nothing');
  assert.deepEqual(second.out.recorded, []);

  // status.md shows the recorded state and says it is not live.
  const text = status();
  assert.match(text, /Recorded state, not live; run `runtime progress <task>`/);
  assert.match(text, /probable-stall/);
  assert.ok(!/Live state|classified now/i.test(text));

  // A usage limit declared after the fact, recorded now, overlaps the recorded stall: a new record supersedes it.
  const gapFile = join(p.root, ...taskPath.split('/'), 'records', String(gap.sequence).padStart(6, '0') + '.json');
  const gapBytes = readFileSync(gapFile);
  h.record(progressEvent('waiting', start('usage-limit', null, { declared_after_fact: true, started_at: T(50), resets_at: T(100) })));
  // The declared reset had passed when this was recorded, so the pause is complete and never stays open (no end record is needed).
  const third = progressCli(p, taskPath, '--record');
  assert.ok([0, 1].includes(third.status), third.raw);
  const after = stateRecords(h.records());
  const reclass = after.find(item => item.event.supersedes !== null);
  assert.ok(reclass, JSON.stringify(after.map(item => [item.sequence, item.event.state, item.event.reason_code, item.event.supersedes])));
  assert.deepEqual([reclass.event.state, reclass.event.reason_code, reclass.event.supersedes], ['usage-limit-pause', 'reclassified-by-declaration', gap.sequence]);
  assert.ok(readFileSync(gapFile).equals(gapBytes), 'the superseded record is never edited');
  // The execution ledger (agents/execution.md) lists every record, including the reclassification and what it supersedes.
  assert.match(readFileSync(join(p.root, ...taskPath.split('/'), 'agents', 'execution.md'), 'utf8'), /usage-limit-pause \/ reclassified-by-declaration .*supersedes record \d+/);
});

test('AC14 recorded progress input is limited to phase changes and wait start or end; waits pair up', t => {
  const { p, taskPath } = bootstrapProject(t);
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  h.record(progressEvent('design'), 0);
  assert.throws(() => h.record(progressEvent('design'), 1), /limited to phase changes and wait start\/end/, 'a repeated record in the same phase without a wait');
  assert.throws(() => h.record(progressEvent('design', null, { note: 'still going' }), 2), /limited to phase changes/);
  h.record(progressEvent('implement'), 3);
  h.record(progressEvent('implement', start('command', 'build', { expected_minutes: 10 })), 4);
  assert.throws(() => h.record(progressEvent('implement', start('command', 'build')), 5), /already open|one wait|open/i, 'one open wait per kind and ref');
  h.record(progressEvent('implement', start('command', 'unit')), 5);
  assert.throws(() => h.record(progressEvent('implement', end('device', 'x')), 6), undefined, 'an end needs an open wait of the same kind and ref');
  assert.throws(() => h.record(progressEvent('implement', end('command', 'other')), 6));
  h.record(progressEvent('implement', end('command', 'build')), 6);
  assert.throws(() => h.record(progressEvent('implement', start('user', null, { started_at: T(1) })), 7), undefined, 'started_at needs declared_after_fact');
  assert.throws(() => h.record(progressEvent('implement', start('ci', null, { expected_minutes: 0 })), 7), undefined, 'expected_minutes is 1 to 1440');
  assert.throws(() => h.record(progressEvent('implement', start('ci', null, { expected_minutes: 1441 })), 7));
  assert.throws(() => h.record(progressEvent('x'.repeat(201)), 7), undefined, 'phase is at most 200 characters');
  assert.throws(() => h.record({ ...progressEvent('review'), counter: { done: 3, total: 0 } }, 7), undefined, 'a counter needs total at least 1');
  assert.throws(() => h.record({ ...progressEvent('review'), surprise: 1 }, 7));
  const ok = h.record({ ...progressEvent('review'), step: 'file 3 of 9', counter: { done: 3, total: 9 }, note: 'reading' }, 7);
  assert.equal(ok.record.event.counter.total, 9);
  // The same input is accepted through the runtime CLI, which stamps the recording clock.
  p.write('.scratch/progress.json', JSON.stringify(progressEvent('verify')));
  const cli = p.run(['record', taskPath, '--input', '.scratch/progress.json']);
  assert.equal(cli.status, 0, cli.out);
  p.write('.scratch/progress2.json', JSON.stringify(progressEvent('verify')));
  assert.notEqual(p.run(['record', taskPath, '--input', '.scratch/progress2.json']).status, 0, 'the CLI applies the same frequency rule');
  // progress-state records are written only by the runtime.
  p.write('.scratch/state.json', JSON.stringify({ type: 'progress-state', state: 'active' }));
  assert.notEqual(p.run(['record', taskPath, '--input', '.scratch/state.json']).status, 0, 'record --input rejects the stored-only type');
});

test('AC14 resume appends progress records only for tasks that already contain progress records', t => {
  const plain = bootstrapProject(t, { slug: 'plain-demo' });
  const resumedPlain = plain.p.run(['resume', plain.taskPath]);
  assert.equal(resumedPlain.status, 0, resumedPlain.out);
  assert.ok(!resumedPlain.stdout.includes('"progress"'), 'no progress member in the resume output of a historical task');
  assert.deepEqual(stateRecords(readTaskRecords(plain.p.root, plain.taskPath, { tasksRoot: 'docs/tasks' })), []);

  const { p, taskPath } = bootstrapProject(t, { slug: 'progress-demo' });
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  h.record(progressEvent('implement'), 0);
  assert.deepEqual(stateRecords(h.records()), []);
  const resumed = p.run(['resume', taskPath]);
  assert.equal(resumed.status, 0, resumed.out);
  const output = JSON.parse(resumed.stdout);
  assert.ok(output.progress, resumed.stdout);
  assert.equal(output.progress.recorded, true);
  assert.equal(stateRecords(h.records()).length >= 1, true);
  const again = JSON.parse(p.run(['resume', taskPath]).stdout);
  assert.equal(again.progress.recorded, false, 'a second resume finds nothing to record');
  assert.equal(again.progress.reason, 'unchanged');
  // A held lock never fails the resume. A new wait makes there be something to record, so the resume has to attempt the append.
  h.record(progressEvent('verify', start('command', 'build', { expected_minutes: 10 })));
  const before = h.records().length;
  withTaskLock(p.root, taskPath, () => {
    const locked = p.run(['resume', taskPath]);
    assert.equal(locked.status, 0, locked.out);
    const lockedOutput = JSON.parse(locked.stdout);
    assert.ok(lockedOutput.progress, locked.stdout);
    assert.equal(lockedOutput.progress.recorded, false);
    assert.equal(lockedOutput.progress.reason, 'task-locked');
  });
  assert.equal(h.records().length, before, 'nothing was written while the lock was held');
  // Once the lock is released the same resume records the change.
  const released = JSON.parse(p.run(['resume', taskPath]).stdout);
  assert.equal(released.progress.recorded, true);
  assert.ok(h.records().length > before);
});

test('review minor 4 --now before a later outcome record evaluates pending work at that time: not idle before the outcome, idle after it', t => {
  const { p, taskPath } = bootstrapProject(t);
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  h.record(progressEvent('implement'), 0);
  const report = join(p.root, ...taskPath.split('/'), 'outcomes', '001.md');
  mkdirSync(dirname(report), { recursive: true });
  writeFileSync(report, '# Outcome\n\nDone.\n');
  h.record({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' }, 100);
  const at = minutes => progressCli(p, taskPath, '--now', T(minutes));
  const before = at(5);
  assert.equal(before.status, 0, before.raw);
  assert.notEqual(before.out.state, 'idle', 'the outcome was recorded after this time, so work was pending then');
  assert.deepEqual([before.out.state, before.out.reason_code], ['active', 'recent-progress']);
  assert.equal(at(60).out.state, 'probable-stall', 'the same silence, still before the outcome, is a stall rather than idle');
  const after = at(105);
  assert.deepEqual([after.out.state, after.out.reason_code], ['idle', 'no-pending-work']);
  assert.equal(after.status, 0);
});

test('AC15 the report section is built from recorded progress-state records only', t => {
  const { p, taskPath } = bootstrapProject(t);
  restamp(p, taskPath);
  const h = history(p, taskPath, 'docs/tasks');
  h.record(checkpointEvent('work'), 0);
  assert.equal(progressSection(h.records()), null, 'a task without progress-state records has no section');
  progressCli(p, taskPath, '--record');
  const section = progressSection(h.records());
  assert.ok(section);
  assert.match(section.source, /not a live classification/);
  assert.ok(section.transitions.length >= 1);
  assert.deepEqual(Object.keys(section.last_measures).sort(), ['declared_work_ms', 'detected_at', 'elapsed_ms', 'observed_activity_ms', 'sequence', 'unobserved_ms', 'wait_ms']);
  const m = section.last_measures;
  assert.equal(m.elapsed_ms, m.wait_ms + m.declared_work_ms + m.observed_activity_ms + m.unobserved_ms);
  noIdentifiers(section);
});

test('AC12 a version 2 configuration supplies thresholds and command expectations; the live view reports their sources', t => {
  const config = routeConfig({ progress: { thresholds: { quiet_minutes: 3, long_running_minutes: 5 } } });
  const { p, taskPath } = routeProject(t, { config });
  restamp(p, taskPath);
  const h = history(p, taskPath, 'work/audit');
  h.record(progressEvent('build', start('command', 'assemble')), 0);
  const inside = progressCli(p, taskPath, '--now', T(10));
  assert.equal(inside.status, 0, inside.raw);
  assert.deepEqual([inside.out.state, inside.out.reason_code], ['active', 'in-declared-wait'], 'assemble declares expected_minutes 20');
  assert.equal(inside.out.thresholds.quiet_minutes, 3);
  assert.equal(inside.out.thresholds.long_running_minutes, 5);
  assert.equal(inside.out.thresholds.probable_stall_minutes, 45);
  assert.equal(inside.out.thresholds_source.quiet_minutes, 'project');
  assert.equal(inside.out.thresholds_source.long_running_minutes, 'project');
  assert.equal(inside.out.thresholds_source.probable_stall_minutes, 'default');
  assert.equal(progressCli(p, taskPath, '--now', T(25)).out.state, 'long-running', 'past the configured 20 minutes');
  h.record(progressEvent('build', end('command', 'assemble')), 1);
  h.record(progressEvent('build', start('command', 'lint-check')), 2);
  const fallback = progressCli(p, taskPath, '--now', T(9));
  assert.deepEqual([fallback.out.state, fallback.out.reason_code], ['long-running', 'wait-past-expected'], 'no expected_minutes: the configured long_running_minutes (5) applies');
});
