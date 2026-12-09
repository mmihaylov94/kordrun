// Progress and stall classification (plan revision 005, section 5; acceptance criteria 12, 13, 16 and the pure half of 14).
// Every test uses the fixed clock of tests/verification-v2-fixtures.mjs (T(minutes) after a constant base): there is no real time,
// no sleep and no process. Waits and observations are produced from synthetic task records by the module's own readers, so the
// whole path from records to a state is exercised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './config-fixtures.mjs';
import {
  DEFAULT_THRESHOLDS, THRESHOLD_BOUNDS, PROGRESS_STATES, PROGRESS_REASONS, WAIT_KINDS, mergeThresholds, observationsFromRecords, waitsFromRecords, taskProgressContext,
  classifyProgress, progressMeasures, detectGaps, planProgressRecords
} from '../tools/workflow/progress.mjs';
import { T, MIN, rec, dispatchEvent, resultEvent, checkpointEvent, waitSpec, progressEvent, collectorObservation, recordObservation } from './verification-v2-fixtures.mjs';

/** Records: an optional dispatch-less task whose only declared waits are the given [minutes, wait] pairs. */
function waitRecords(pairs, { resolvedCommands } = {}) {
  const records = pairs.map(([minutes, wait], index) => rec(index + 1, minutes, progressEvent('work', wait)));
  return { records, waits: waitsFromRecords(records, { resolvedCommands }), observations: observationsFromRecords(records) };
}
const start = (kind, ref = null, extra = {}) => waitSpec(kind, 'start', { ref, ...extra });
const end = (kind, ref = null) => waitSpec(kind, 'end', { ref });
/** classifyProgress at T(now) with defaults unless overridden. */
function at(now, input) { return classifyProgress({ now: T(now), thresholds: {}, ...input }); }
const states = result => [result.state, result.reason_code];

test('AC12 the default thresholds and bounds are the documented starting points; the vocabularies are exact', () => {
  assert.deepEqual({ ...DEFAULT_THRESHOLDS }, { quiet_minutes: 10, long_running_minutes: 15, agent_long_running_minutes: 60, stall_multiple: 3, probable_stall_minutes: 45, usage_limit_grace_minutes: 15, ci_long_running_minutes: 30 });
  assert.deepEqual([...PROGRESS_STATES], ['idle', 'active', 'quiet', 'long-running', 'waiting-user', 'waiting-ci', 'usage-limit-pause', 'probable-stall']);
  assert.deepEqual([...WAIT_KINDS], ['command', 'device', 'agent', 'user', 'ci', 'usage-limit']);
  for (const reason of ['no-pending-work', 'user-input-pending', 'usage-limit-declared', 'no-progress-after-usage-reset', 'ci-pending', 'ci-long-running', 'in-declared-wait', 'wait-past-expected',
    'wait-exceeded', 'recent-progress', 'quiet-period', 'no-progress', 'recovered', 'reclassified-by-declaration']) assert.ok(PROGRESS_REASONS.includes(reason), reason);
  assert.deepEqual({ ...THRESHOLD_BOUNDS.stall_multiple }, { min: 2, max: 10 });
  assert.deepEqual({ ...THRESHOLD_BOUNDS.quiet_minutes }, { min: 1, max: 1440 });
  for (const value of [DEFAULT_THRESHOLDS, THRESHOLD_BOUNDS, PROGRESS_STATES, WAIT_KINDS]) assert.ok(Object.isFrozen(value));
});

test('AC12 mergeThresholds takes project values over the defaults and reports each source; out-of-range values fall back', () => {
  const none = mergeThresholds(undefined);
  assert.deepEqual(none.thresholds, { ...DEFAULT_THRESHOLDS });
  assert.ok(Object.values(none.source).every(item => item === 'default'));
  const flat = mergeThresholds({ quiet_minutes: 5, stall_multiple: 4 });
  assert.equal(flat.thresholds.quiet_minutes, 5);
  assert.equal(flat.thresholds.stall_multiple, 4);
  assert.equal(flat.thresholds.probable_stall_minutes, 45);
  assert.deepEqual([flat.source.quiet_minutes, flat.source.stall_multiple, flat.source.probable_stall_minutes], ['project', 'project', 'default']);
  assert.equal(mergeThresholds({ thresholds: { quiet_minutes: 7 } }).thresholds.quiet_minutes, 7, 'effective.progress itself is accepted');
  for (const bad of [{ quiet_minutes: 0 }, { quiet_minutes: 1441 }, { stall_multiple: 1 }, { stall_multiple: 11 }, { quiet_minutes: 1.5 }, { quiet_minutes: '5' }]) {
    const merged = mergeThresholds(bad);
    assert.deepEqual(merged.thresholds, { ...DEFAULT_THRESHOLDS }, JSON.stringify(bad));
    assert.ok(Object.values(merged.source).every(item => item === 'default'));
  }
});

test('observations and waits are read from task records: every record is an observation except progress-state; dispatches open implicit agent waits', () => {
  const records = [
    rec(1, 0, dispatchEvent('D001')), rec(2, 5, progressEvent('build', start('command', 'build', { expected_minutes: 20 }))), rec(3, 9, checkpointEvent()),
    rec(4, 12, { type: 'progress-state', state: 'active' }), rec(5, 25, progressEvent('build', end('command', 'build'))), rec(6, 30, resultEvent('D001'))];
  const observations = observationsFromRecords(records);
  assert.deepEqual(observations.map(item => [item.at, item.source, item.kind, item.timestamp_source]), [
    [T(0), 'record', 'dispatch', 'recorded'], [T(5), 'progress', 'progress', 'recorded'], [T(9), 'record', 'checkpoint', 'recorded'],
    [T(25), 'progress', 'progress', 'recorded'], [T(30), 'record', 'result', 'recorded']]);
  const waits = waitsFromRecords(records);
  assert.deepEqual(waits.map(item => [item.kind, item.ref, item.started_at, item.ended_at, item.implicit, item.expected_minutes]), [
    ['agent', 'D001', T(0), T(30), true, null], ['command', 'build', T(5), T(25), false, 20]]);
  // An end without an open wait is ignored; a wait declared after the fact starts at started_at; configured minutes fill a command wait.
  const odd = waitsFromRecords([rec(1, 10, progressEvent('x', end('user'))), rec(2, 20, progressEvent('x', start('usage-limit', null, { declared_after_fact: true, started_at: T(2), resets_at: T(30) }))),
    rec(3, 21, progressEvent('x', start('command', 'build')))], { resolvedCommands: { build: { expected_minutes: 33 } } });
  assert.equal(odd.length, 2);
  assert.equal(odd[0].started_at, T(2));
  assert.equal(odd[0].declared_after_fact, true);
  assert.equal(odd[0].resets_at, T(30));
  assert.equal(odd[1].expected_minutes, 33);
});

test('taskProgressContext: pending work is a dispatch without a result or no final outcome since the latest follow-up start', () => {
  const ctx = records => taskProgressContext(records);
  assert.equal(ctx([]).pending, false);
  assert.equal(ctx([rec(1, 0, dispatchEvent())]).pending, true);
  assert.equal(ctx([rec(1, 0, dispatchEvent()), rec(2, 5, resultEvent())]).pending, true, 'the work is not finished until a final outcome is recorded');
  const outcome = { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' };
  assert.equal(ctx([rec(1, 0, dispatchEvent()), rec(2, 5, resultEvent()), rec(3, 6, outcome)]).pending, false);
  const followUp = { type: 'follow-up', follow_up_id: 'F001', action: 'start' };
  const again = ctx([rec(1, 0, dispatchEvent()), rec(2, 5, resultEvent()), rec(3, 6, outcome), rec(4, 7, followUp)]);
  assert.equal(again.pending, true, 'a follow-up start makes the scope pending again');
  assert.equal(again.pending_at(T(6.5)), false);
  assert.equal(again.pending_at(T(8)), true);
  assert.equal(ctx([rec(1, 0, progressEvent('design'))]).phase, 'design');
  assert.equal(ctx([rec(1, 3, checkpointEvent())]).start, T(3));
});

// Follow-up F001, finding F001-1 (decision F001-C1a, which replaces F001-C1): after the outcome of the current scope, only a `ci` or `user` wait whose
// start record lies after that outcome is pending work, until its end record. Kordrun records the final outcome before publication, so the CI wait
// of the publication step is outside the completed scope. Waits opened before the outcome and waits of other kinds opened after it never keep a
// completed scope pending; a follow-up start and the scope's outcome clear the set.
const finalOutcome = { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' };
const completedHistory = () => [rec(1, 0, dispatchEvent()), rec(2, 10, resultEvent()), rec(3, 20, finalOutcome)];

test('F001-1 taskProgressContext: a CI wait opened after the final outcome is pending while it is open (pending and pending_at before, inside and after it)', () => {
  const closed = [...completedHistory(), rec(4, 30, progressEvent('publish', start('ci', 'abc1234'))), rec(5, 70, progressEvent('publish', end('ci', 'abc1234')))];
  const open = closed.slice(0, 4);
  // Without the wait the completed task is not pending (unchanged behavior).
  const bare = taskProgressContext(completedHistory());
  assert.equal(bare.pending, false);
  assert.equal(bare.pending_at(T(25)), false);
  // The wait is open: pending now, and from its start record on.
  const whileOpen = taskProgressContext(open);
  assert.equal(whileOpen.pending, true, 'an open CI wait after the outcome keeps the task pending');
  assert.equal(whileOpen.pending_at(T(5)), true, 'before the outcome: pending as before');
  assert.equal(whileOpen.pending_at(T(25)), false, 'after the outcome and before the wait opens: not pending');
  assert.equal(whileOpen.pending_at(T(30)), true, 'at the record that opens the wait');
  assert.equal(whileOpen.pending_at(T(31)), true, 'one minute into the wait');
  assert.equal(whileOpen.pending_at(T(63)), true, 'thirty-three minutes into the wait');
  // The wait closed: pending only inside it.
  const afterClose = taskProgressContext(closed);
  assert.equal(afterClose.pending, false, 'the end record returns the task to not pending');
  assert.equal(afterClose.pending_at(T(25)), false, 'before the wait');
  assert.equal(afterClose.pending_at(T(31)), true, 'inside the wait');
  assert.equal(afterClose.pending_at(T(69.9)), true, 'just before the end record');
  assert.equal(afterClose.pending_at(T(70)), false, 'at the end record');
  assert.equal(afterClose.pending_at(T(80)), false, 'after the wait');
  // The phase and start are unaffected.
  assert.equal(afterClose.phase, 'publish');
  assert.equal(afterClose.start, T(0));
});

test('F001-1 taskProgressContext (C1a): a ci or user wait opened after the outcome is pending; a command, device or usage-limit wait opened after it is not; waits are keyed by kind and ref', () => {
  for (const kind of ['ci', 'user']) {
    const open = taskProgressContext([...completedHistory(), rec(4, 30, progressEvent('publish', start(kind, 'ref-1')))]);
    assert.equal(open.pending, true, kind);
    assert.equal(open.pending_at(T(25)), false, kind);
    assert.equal(open.pending_at(T(31)), true, kind);
  }
  for (const [kind, extra] of [['command', {}], ['device', {}], ['usage-limit', {}], ['usage-limit', { resets_at: T(90) }]]) {
    const open = taskProgressContext([...completedHistory(), rec(4, 30, progressEvent('publish', start(kind, kind === 'usage-limit' ? null : 'ref-1', extra)))]);
    assert.equal(open.pending, false, kind + ' ' + JSON.stringify(extra) + ' opened after the outcome does not keep the completed scope pending');
    for (const time of [25, 31, 60, 600]) assert.equal(open.pending_at(T(time)), false, kind + ' at ' + time);
  }
  // Two open waits: closing one leaves the task pending until the other closes too (ci and user are keyed by kind and ref).
  const two = [...completedHistory(), rec(4, 30, progressEvent('publish', start('ci', 'a'))), rec(5, 32, progressEvent('publish', start('user', 'b'))), rec(6, 40, progressEvent('publish', end('ci', 'a')))];
  const context = taskProgressContext(two);
  assert.equal(context.pending, true, 'the user wait is still open');
  assert.equal(context.pending_at(T(31)), true);
  assert.equal(context.pending_at(T(45)), true);
  const both = taskProgressContext([...two, rec(7, 50, progressEvent('publish', end('user', 'b')))]);
  assert.equal(both.pending, false);
  assert.equal(both.pending_at(T(45)), true);
  assert.equal(both.pending_at(T(50)), false);
  // Two ci waits with different refs are independent.
  const refs = taskProgressContext([...completedHistory(), rec(4, 30, progressEvent('publish', start('ci', 'a'))), rec(5, 31, progressEvent('publish', start('ci', 'b'))), rec(6, 40, progressEvent('publish', end('ci', 'a')))]);
  assert.equal(refs.pending, true, 'ci b is still open');
  // A wait opened and closed before the outcome never changes the outcome's effect.
  const before = taskProgressContext([rec(1, 0, dispatchEvent()), rec(2, 5, progressEvent('x', start('ci', 'a'))), rec(3, 8, progressEvent('x', end('ci', 'a'))), rec(4, 10, resultEvent()), rec(5, 20, finalOutcome)]);
  assert.equal(before.pending, false);
  assert.equal(before.pending_at(T(6)), true);
  assert.equal(before.pending_at(T(25)), false);
});

test('F001-1 taskProgressContext (C1a): a wait opened before the outcome and left open does not keep the completed scope pending, whatever its kind', () => {
  for (const kind of ['ci', 'user', 'command', 'device', 'usage-limit']) {
    const ref = kind === 'usage-limit' ? null : 'ref-1';
    const open = taskProgressContext([rec(1, 0, dispatchEvent()), rec(2, 5, progressEvent('work', start(kind, ref))), rec(3, 10, resultEvent()), rec(4, 20, finalOutcome)]);
    assert.equal(open.pending, false, kind + ' left open across the outcome');
    assert.equal(open.pending_at(T(8)), true, kind + ': the scope is pending before its outcome');
    assert.equal(open.pending_at(T(20)), false, kind + ' at the outcome');
    assert.equal(open.pending_at(T(80)), false, kind + ' an hour after the outcome');
  }
  // Even a later end record for it changes nothing, and a later ci wait with the same ref is a new wait that counts.
  const reopened = taskProgressContext([rec(1, 0, dispatchEvent()), rec(2, 5, progressEvent('work', start('ci', 'a'))), rec(3, 10, resultEvent()), rec(4, 20, finalOutcome),
    rec(5, 25, progressEvent('publish', end('ci', 'a'))), rec(6, 30, progressEvent('publish', start('ci', 'a')))]);
  assert.equal(reopened.pending, true);
  assert.equal(reopened.pending_at(T(26)), false);
});

test('F001-1 taskProgressContext (C1a): a usage-limit wait does not keep a completed scope pending, declared in time or after the fact; the pause is not a stall at the outcome', () => {
  // Declared after the fact (recorded at T40 for a pause that started at T25): with a reset already passed it was never open, with a reset still ahead it is open
  // as a wait but is not pending work after the outcome.
  const passed = taskProgressContext([...completedHistory(), rec(4, 40, progressEvent('publish', start('usage-limit', null, { declared_after_fact: true, started_at: T(25), resets_at: T(35) })))]);
  assert.equal(passed.pending, false, 'the reset had passed when it was recorded');
  for (const time of [25, 30, 41, 60]) assert.equal(passed.pending_at(T(time)), false, 'at ' + time);
  const ahead = [...completedHistory(), rec(4, 40, progressEvent('publish', start('usage-limit', null, { declared_after_fact: true, started_at: T(25), resets_at: T(90) })))];
  assert.equal(taskProgressContext(ahead).pending, false, 'a usage-limit wait never keeps a completed scope pending (C1a)');
  for (const time of [41, 60, 95, 200]) assert.equal(taskProgressContext(ahead).pending_at(T(time)), false, 'at ' + time);
  // An end record for it changes nothing about the completed scope.
  assert.equal(taskProgressContext([...ahead, rec(5, 60, progressEvent('publish', end('usage-limit')))]).pending, false);
});

test('F001-1 reviewer regression (a): a usage-limit wait with a reset, opened during work and never ended, then result and outcome: idle / no-pending-work an hour after the outcome, and no retroactive gap later', () => {
  const records = [rec(1, 0, dispatchEvent()), rec(2, 5, progressEvent('work', start('usage-limit', null, { resets_at: T(50) }))), rec(3, 55, resultEvent()), rec(4, 60, finalOutcome)];
  const context = taskProgressContext(records);
  assert.equal(context.pending, false);
  const stateAt = minutes => classifyProgress({ now: T(minutes), observations: observationsFromRecords(records), waits: waitsFromRecords(records), pending: context.pending_at(T(minutes)), thresholds: {} });
  assert.deepEqual(states(stateAt(120)), ['idle', 'no-pending-work'], 'outcome plus 60 minutes');
  assert.deepEqual(states(stateAt(24 * 60)), ['idle', 'no-pending-work'], 'a day later');
  assert.equal(stateAt(120).recovery_action, null);
  // A later record (a follow-up start three days on) produces no probable-stall gap over the delivered period: planProgressRecords at a fixed now
  // appends only the current state of the new scope, never a detected_after_fact stall.
  const followUp = { type: 'follow-up', follow_up_id: 'F001', action: 'start', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' };
  const later = [...records, rec(5, 3 * 24 * 60, followUp)];
  const planned = planProgressRecords({ records: later, now: T(3 * 24 * 60 + 5), thresholds: {}, collector: 'unavailable' });
  assert.deepEqual(planned.filter(event => event.detected_after_fact), [], JSON.stringify(planned.map(event => [event.state, event.interval])));
  assert.ok(!planned.some(event => event.state === 'probable-stall'), JSON.stringify(planned.map(event => event.state)));
  // The same history without the follow-up start, evaluated days later with records for the delivered period only: nothing to record but the idle state.
  const idle = planProgressRecords({ records, now: T(3 * 24 * 60), thresholds: {}, collector: 'unavailable' });
  assert.ok(idle.every(event => event.state === 'idle' && !event.detected_after_fact), JSON.stringify(idle.map(event => event.state)));
  // detectGaps with the context's pending_at never flags the delivered period.
  const gaps = detectGaps({ observations: observationsFromRecords(later), waits: waitsFromRecords(later), thresholds: {}, from: T(0), to: T(3 * 24 * 60 + 5), pending: taskProgressContext(later).pending_at });
  assert.ok(!gaps.some(gap => Date.parse(gap.interval.from) >= Date.parse(T(60)) && Date.parse(gap.interval.to) <= Date.parse(T(3 * 24 * 60))), JSON.stringify(gaps));
});

test('F001-1 reviewer regression (b): a CI wait opened after the task outcome and never ended, then a follow-up start and its outcome: the earlier wait does not keep the task pending afterwards', () => {
  const followUp = { type: 'follow-up', follow_up_id: 'F001', action: 'start', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' };
  const followOutcome = { type: 'outcome', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'outcomes/002.md' };
  const records = [...completedHistory(), rec(4, 30, progressEvent('publish', start('ci', 'abc1234'))), rec(5, 100, followUp), rec(6, 150, followOutcome)];
  const context = taskProgressContext(records);
  assert.equal(context.pending_at(T(25)), false, 'between the outcome and the CI wait');
  assert.equal(context.pending_at(T(31)), true, 'the CI wait is open after the outcome');
  assert.equal(context.pending_at(T(99)), true, 'still open before the follow-up starts');
  assert.equal(context.pending_at(T(101)), true, 'the follow-up scope is pending until its own outcome');
  assert.equal(context.pending_at(T(150)), false, 'the follow-up outcome ends it: the earlier CI wait does not count');
  assert.equal(context.pending_at(T(24 * 60)), false);
  assert.equal(context.pending, false);
  // The classifier: the stale CI wait is still an open declared wait, but an idle task wins.
  const stateAt = minutes => classifyProgress({ now: T(minutes), observations: observationsFromRecords(records), waits: waitsFromRecords(records), pending: context.pending_at(T(minutes)), thresholds: {} });
  assert.deepEqual(states(stateAt(155)), ['idle', 'no-pending-work']);
  assert.deepEqual(states(stateAt(24 * 60)), ['idle', 'no-pending-work']);
  // A CI wait opened after the follow-up's outcome counts again, and ends the same way.
  const again = [...records, rec(7, 200, progressEvent('publish', start('ci', 'def5678')))];
  assert.equal(taskProgressContext(again).pending, true);
  assert.equal(taskProgressContext(again).pending_at(T(201)), true);
  assert.equal(taskProgressContext([...again, rec(8, 240, progressEvent('publish', end('ci', 'def5678')))]).pending, false);
});

test('F001-1 the classifier agrees with the context: an open CI wait after the outcome is waiting-ci, then long-running, then idle once it ends', () => {
  const records = [...completedHistory(), rec(4, 30, progressEvent('publish', start('ci', 'abc1234')))];
  const stateAt = (minutes, list) => {
    const context = taskProgressContext(list);
    return classifyProgress({ now: T(minutes), observations: observationsFromRecords(list), waits: waitsFromRecords(list), pending: context.pending_at(T(minutes)), thresholds: {} });
  };
  assert.deepEqual(states(stateAt(25, records)), ['idle', 'no-pending-work']);
  assert.deepEqual(states(stateAt(31, records)), ['waiting-ci', 'ci-pending']);
  assert.equal(stateAt(31, records).open_wait.kind, 'ci');
  assert.deepEqual(states(stateAt(60, records)), ['waiting-ci', 'ci-pending'], 'the threshold itself is still waiting');
  assert.deepEqual(states(stateAt(63, records)), ['long-running', 'ci-long-running']);
  assert.equal(stateAt(63, records).open_wait.kind, 'ci');
  const closed = [...records, rec(5, 70, progressEvent('publish', end('ci', 'abc1234')))];
  assert.deepEqual(states(stateAt(75, closed)), ['idle', 'no-pending-work']);
  assert.equal(stateAt(75, closed).open_wait ?? null, null);
});

// ---------------------------------------------------------------------------------------------------------------
// AC 12: the eight states and the precedence rules

test('AC12 idle: no pending work, whatever else is open (it is the first rule)', () => {
  const { waits, observations } = waitRecords([[0, start('user')]]);
  assert.deepEqual(states(at(500, { observations, waits, pending: false })), ['idle', 'no-pending-work']);
  assert.deepEqual(states(at(500, { observations: [], waits: [], pending: false })), ['idle', 'no-pending-work']);
  assert.equal(at(500, { observations, waits, pending: false }).recovery_action, null);
});

test('AC12 waiting-user: a user wait is open however long; it beats usage-limit, CI and command waits', () => {
  const { waits, observations } = waitRecords([[0, start('command', 'build', { expected_minutes: 1 })], [1, start('ci', 'abc')], [2, start('usage-limit', null, { resets_at: T(3) })], [3, start('user')]]);
  const result = at(24 * 60, { observations, waits });
  assert.deepEqual(states(result), ['waiting-user', 'user-input-pending']);
  assert.equal(result.open_wait.kind, 'user');
  assert.ok(result.recovery_action.length > 0);
  // After the user wait ends the next rule applies.
  const closed = waitRecords([[0, start('user')], [5, end('user')]]);
  assert.notEqual(at(6, { observations: closed.observations, waits: closed.waits }).state, 'waiting-user');
});

test('AC12 usage-limit-pause until the declared reset plus grace; then probable-stall without progress, active with it; a missing reset time pauses', () => {
  const { waits, observations } = waitRecords([[50, start('usage-limit', null, { resets_at: T(100) })]]);
  assert.deepEqual(states(at(110, { observations, waits })), ['usage-limit-pause', 'usage-limit-declared']);
  assert.deepEqual(states(at(114.9, { observations, waits })), ['usage-limit-pause', 'usage-limit-declared']);
  assert.deepEqual(states(at(115, { observations, waits })), ['probable-stall', 'no-progress-after-usage-reset'], 'the grace period ends at reset plus 15 minutes');
  assert.deepEqual(states(at(200, { observations, waits })), ['probable-stall', 'no-progress-after-usage-reset']);
  const resumed = at(130, { observations: [...observations, collectorObservation(120)], waits });
  assert.deepEqual(states(resumed), ['active', 'recent-progress'], 'progress after the reset ends the pause');
  const noReset = waitRecords([[50, start('usage-limit')]]);
  assert.deepEqual(states(at(5000, { observations: noReset.observations, waits: noReset.waits })), ['usage-limit-pause', 'usage-limit-declared']);
  const custom = at(105, { observations, waits, thresholds: { usage_limit_grace_minutes: 3 } });
  assert.deepEqual(states(custom), ['probable-stall', 'no-progress-after-usage-reset'], 'the grace threshold is configurable');
  // The usage-limit wait beats CI and command waits.
  const mixed = waitRecords([[0, start('ci', 'abc')], [1, start('command', 'b', { expected_minutes: 1 })], [50, start('usage-limit', null, { resets_at: T(100) })]]);
  assert.deepEqual(states(at(90, { observations: mixed.observations, waits: mixed.waits })), ['usage-limit-pause', 'usage-limit-declared']);
});

test('AC12 CI wait: waiting-ci up to the CI threshold, then long-running; never a stall; it beats command waits', () => {
  const { waits, observations } = waitRecords([[0, start('ci', 'abc1234')]]);
  assert.deepEqual(states(at(10, { observations, waits })), ['waiting-ci', 'ci-pending']);
  assert.deepEqual(states(at(30, { observations, waits })), ['waiting-ci', 'ci-pending'], 'the threshold itself is still waiting');
  assert.deepEqual(states(at(31, { observations, waits })), ['long-running', 'ci-long-running']);
  assert.deepEqual(states(at(24 * 60, { observations, waits })), ['long-running', 'ci-long-running'], 'silence for a day is still not a stall');
  assert.deepEqual(states(at(45, { observations, waits, thresholds: { ci_long_running_minutes: 60 } })), ['waiting-ci', 'ci-pending']);
  const both = waitRecords([[0, start('command', 'b', { expected_minutes: 1 })], [1, start('ci', 'abc')]]);
  assert.equal(at(5, { observations: both.observations, waits: both.waits }).state, 'waiting-ci');
});

test('AC12 command and device waits: active inside the expected time, long-running to the multiple, probable-stall only beyond it and after silence', () => {
  for (const kind of ['command', 'device']) {
    const { waits, observations } = waitRecords([[0, start(kind, 'ref', { expected_minutes: 10 })]]);
    assert.deepEqual(states(at(10, { observations, waits })), ['active', 'in-declared-wait'], kind + ': the expected time itself is inside');
    assert.deepEqual(states(at(10.5, { observations, waits })), ['long-running', 'wait-past-expected']);
    assert.deepEqual(states(at(30, { observations, waits })), ['long-running', 'wait-past-expected'], 'the multiple itself is still long-running');
    assert.deepEqual(states(at(40, { observations, waits })), ['long-running', 'wait-past-expected'], 'beyond the multiple but silent for less than the stall threshold');
    assert.deepEqual(states(at(46, { observations, waits })), ['probable-stall', 'wait-exceeded']);
    const observed = at(46, { observations: [...observations, collectorObservation(40)], waits });
    assert.deepEqual(states(observed), ['long-running', 'wait-past-expected'], 'recent observed activity prevents the stall');
  }
  // M7: past the expected time but inside the multiple the state is long-running whether or not anything is observed.
  const slow = waitRecords([[0, start('command', 'b', { expected_minutes: 60 })]]);
  assert.deepEqual(states(at(150, { observations: slow.observations, waits: slow.waits })), ['long-running', 'wait-past-expected']);
  // The expected time: the wait's own minutes, then the configured command minutes, then long_running_minutes (15).
  const own = waitRecords([[0, start('command', 'b', { expected_minutes: 5 })]], { resolvedCommands: { b: { expected_minutes: 50 } } });
  assert.equal(at(6, { observations: own.observations, waits: own.waits }).state, 'long-running');
  const configured = waitRecords([[0, start('command', 'b')]], { resolvedCommands: { b: { expected_minutes: 50 } } });
  assert.deepEqual(states(at(40, { observations: configured.observations, waits: configured.waits })), ['active', 'in-declared-wait']);
  const fallback = waitRecords([[0, start('command', 'b')]]);
  assert.equal(at(15, { observations: fallback.observations, waits: fallback.waits }).state, 'active');
  assert.equal(at(16, { observations: fallback.observations, waits: fallback.waits }).state, 'long-running');
  assert.deepEqual(states(at(40, { observations: fallback.observations, waits: fallback.waits, thresholds: { long_running_minutes: 60 } })), ['active', 'in-declared-wait']);
  assert.deepEqual(states(at(16, { observations: fallback.observations, waits: fallback.waits, thresholds: { stall_multiple: 2 } })), ['long-running', 'wait-past-expected']);
});

test('AC12 agent waits come from dispatches without a result: 60 minutes by default, then long-running, then probable-stall after silence', () => {
  const records = [rec(1, 0, dispatchEvent('D001'))];
  const waits = waitsFromRecords(records), observations = observationsFromRecords(records);
  assert.deepEqual(states(at(60, { observations, waits })), ['active', 'in-declared-wait']);
  assert.deepEqual(states(at(61, { observations, waits })), ['long-running', 'wait-past-expected']);
  assert.deepEqual(states(at(180, { observations, waits })), ['long-running', 'wait-past-expected']);
  assert.deepEqual(states(at(181, { observations, waits })), ['probable-stall', 'wait-exceeded']);
  assert.deepEqual(states(at(181, { observations: [...observations, collectorObservation(150, 'SubagentStart')], waits })), ['long-running', 'wait-past-expected']);
  const done = [...records, rec(2, 30, resultEvent('D001'))];
  assert.notEqual(at(181, { observations: observationsFromRecords(done), waits: waitsFromRecords(done) }).reason_code, 'wait-exceeded', 'a result closes the implicit wait');
  assert.deepEqual(states(at(100, { observations, waits, thresholds: { agent_long_running_minutes: 120 } })), ['active', 'in-declared-wait']);
});

test('AC12 no wait open: active within the quiet threshold, quiet to the probable-stall threshold, probable-stall beyond', () => {
  const observations = [recordObservation(0)];
  assert.deepEqual(states(at(10, { observations })), ['active', 'recent-progress']);
  assert.deepEqual(states(at(11, { observations })), ['quiet', 'quiet-period']);
  assert.deepEqual(states(at(45, { observations })), ['quiet', 'quiet-period']);
  assert.deepEqual(states(at(46, { observations })), ['probable-stall', 'no-progress']);
  assert.deepEqual(states(at(46, { observations: [...observations, collectorObservation(40)] })), ['active', 'recent-progress'], 'collector activity counts as positive progress');
  assert.deepEqual(states(at(8, { observations, thresholds: { quiet_minutes: 5 } })), ['quiet', 'quiet-period']);
  assert.deepEqual(states(at(20, { observations, thresholds: { probable_stall_minutes: 15 } })), ['probable-stall', 'no-progress']);
  assert.deepEqual(states(at(5, { observations: [] })), ['probable-stall', 'no-progress'], 'nothing was ever observed');
  const stalled = at(60, { observations });
  assert.match(stalled.recovery_action, /Kordrun does not stop processes/);
  assert.match(stalled.recovery_action, /runtime resume/);
  assert.equal(stalled.last_progress.at, T(0));
});

test('AC12 each precedence rule beats the next one: a table of two open conditions where the earlier one decides', () => {
  const open = (...pairs) => { const w = waitRecords(pairs); return { observations: w.observations, waits: w.waits }; };
  const cases = [
    ['idle over user', { ...open([0, start('user')]), pending: false }, 'idle'],
    ['user over usage-limit', open([0, start('usage-limit')], [1, start('user')]), 'waiting-user'],
    ['user over ci', open([0, start('ci', 'a')], [1, start('user')]), 'waiting-user'],
    ['user over command', open([0, start('command', 'b', { expected_minutes: 1 })], [1, start('user')]), 'waiting-user'],
    ['usage-limit over ci', open([0, start('ci', 'a')], [1, start('usage-limit')]), 'usage-limit-pause'],
    ['usage-limit over command', open([0, start('command', 'b', { expected_minutes: 1 })], [1, start('usage-limit')]), 'usage-limit-pause'],
    // Inside the CI threshold (30 minutes) so that the CI wait itself is `waiting-ci`; beyond it the same wait is `long-running`.
    ['ci over command', open([0, start('command', 'b', { expected_minutes: 1 })], [1, start('ci', 'a')]), 'waiting-ci', 20],
    ['a declared wait over the silence rule', open([0, start('device', 'd', { expected_minutes: 300 })]), 'active']
  ];
  for (const [name, input, expected, minutes = 100] of cases) assert.equal(at(minutes, input).state, expected, name);
});

test('AC12 inside a declared user, CI or usage-limit wait the state is never probable-stall, with or without collector observations', () => {
  const scenarios = {
    user: waitRecords([[0, start('user')]]), ci: waitRecords([[0, start('ci', 'abc')]]), usage: waitRecords([[0, start('usage-limit')]]),
    usageBeforeReset: waitRecords([[0, start('usage-limit', null, { resets_at: T(10000) })]])
  };
  for (const [name, scenario] of Object.entries(scenarios)) {
    for (const now of [1, 20, 120, 180, 24 * 60]) {
      for (const observations of [scenario.observations, [...scenario.observations, collectorObservation(now - 1)]]) {
        assert.notEqual(at(now, { observations, waits: scenario.waits }).state, 'probable-stall', `${name} at ${now}`);
      }
    }
  }
});

// Coordinator decision C10 (plan/006-decisions.md): (a) the collector status alone never changes the classification;
// (b) adding collector observations never moves a result toward a stall (the state is the same or less alarming).
const ALARM = { idle: 0, active: 0, 'waiting-user': 0, 'waiting-ci': 0, 'usage-limit-pause': 0, quiet: 1, 'long-running': 2, 'probable-stall': 3 };

test('AC12 (C10a) the collector status alone never changes the classification', () => {
  const scenarios = [
    { observations: [recordObservation(0)], now: [5, 20, 46, 600] },
    { observations: [], now: [5, 60] },
    { ...waitRecords([[0, start('command', 'b', { expected_minutes: 10 })]]), now: [5, 20, 46, 400] },
    { ...waitRecords([[0, start('user')]]), now: [5, 600] },
    { ...waitRecords([[0, start('usage-limit', null, { resets_at: T(100) })]]), now: [50, 110, 300] }
  ];
  for (const scenario of scenarios) {
    for (const now of scenario.now) {
      const results = ['available', 'unbound', 'unavailable'].map(collector => at(now, { observations: scenario.observations, waits: scenario.waits, collector }));
      for (const result of results) {
        assert.deepEqual([result.state, result.reason_code], [results[0].state, results[0].reason_code], `at ${now}`);
      }
      assert.deepEqual(results.map(result => result.collector), ['available', 'unbound', 'unavailable'], 'the status is only reported back');
    }
  }
});

test('AC12 (C10b) adding collector observations never makes a result more alarming', () => {
  const scenarios = {
    none: { observations: [recordObservation(0)], waits: [] }, noObservations: { observations: [], waits: [] },
    user: waitRecords([[0, start('user')]]), ci: waitRecords([[0, start('ci', 'abc')]]), usage: waitRecords([[0, start('usage-limit', null, { resets_at: T(100) })]]),
    insideExpected: waitRecords([[0, start('command', 'b', { expected_minutes: 600 })]]), pastExpected: waitRecords([[0, start('command', 'b', { expected_minutes: 10 })]]),
    device: waitRecords([[0, start('device', 'd', { expected_minutes: 20 })]])
  };
  for (const [name, scenario] of Object.entries(scenarios)) {
    for (const now of [1, 12, 20, 46, 61, 100, 130, 200, 400, 24 * 60]) {
      const base = at(now, { observations: scenario.observations, waits: scenario.waits });
      for (const extra of [[collectorObservation(now - 1)], [collectorObservation(now - 40), collectorObservation(now - 20, 'SubagentStop')], [collectorObservation(5)]]) {
        const more = at(now, { observations: [...scenario.observations, ...extra], waits: scenario.waits });
        assert.ok(ALARM[more.state] <= ALARM[base.state], `${name} at ${now}: ${base.state} became ${more.state}`);
      }
    }
  }
  // The positive case: a stall caused only by silence ends when the collector shows later activity.
  const silent = at(60, { observations: [recordObservation(0)] });
  assert.equal(silent.state, 'probable-stall');
  assert.equal(at(60, { observations: [recordObservation(0), collectorObservation(55)] }).state, 'active');
});

test('AC12 the result names the observation it relies on and its timestamp label', () => {
  const result = at(5, { observations: [recordObservation(0), collectorObservation(3)] });
  assert.deepEqual([result.last_progress.at, result.last_progress.source, result.last_progress.timestamp_source], [T(3), 'collector', 'received']);
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason.length > 0);
});

test('classification needs a valid evaluation time', () => {
  assert.throws(() => classifyProgress({ now: 'not a time', observations: [] }));
  assert.throws(() => classifyProgress({ observations: [] }));
  // The time may be an ISO string, a Date or milliseconds; all give the same answer.
  const observations = [recordObservation(0)];
  const asString = classifyProgress({ now: T(20), observations }).state;
  assert.equal(classifyProgress({ now: new Date(T(20)), observations }).state, asString);
  assert.equal(classifyProgress({ now: Date.parse(T(20)), observations }).state, asString);
});

// ---------------------------------------------------------------------------------------------------------------
// AC 13: measures

test('AC13 measures: a hand-computed fixture with overlapping waits', () => {
  // Observations at 0, 5, 10, 40, 45. A user wait 20..30 overlaps a command wait 8..25.
  const records = [rec(1, 20, progressEvent('x', start('user'))), rec(2, 30, progressEvent('x', end('user'))), rec(3, 8, progressEvent('x', start('command', 'b', { expected_minutes: 99 }))),
    rec(4, 25, progressEvent('x', end('command', 'b')))].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at)).map((item, index) => ({ ...item, sequence: index + 1 }));
  const waits = waitsFromRecords(records);
  const observations = [0, 5, 10, 40, 45].map(minutes => recordObservation(minutes));
  const measures = progressMeasures({ start: T(0), end: T(120), observations, waits, quietMs: 10 * MIN });
  assert.deepEqual(measures, { elapsed_ms: 120 * MIN, wait_ms: 10 * MIN, declared_work_ms: 12 * MIN, observed_activity_ms: 13 * MIN, unobserved_ms: 85 * MIN },
    'overlaps are assigned wait first, then declared work, then activity');
});

function lcg(seed) { let state = seed; return () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; }; }

test('AC13 the identity elapsed = wait + declared work + activity + unobserved holds on generated fixtures, all parts at least zero', () => {
  const random = lcg(20261208);
  const kinds = ['user', 'ci', 'usage-limit', 'command', 'device'];
  for (let round = 0; round < 60; round += 1) {
    const records = [];
    let sequence = 0;
    const count = 1 + Math.floor(random() * 6);
    for (let i = 0; i < count; i += 1) {
      const kind = kinds[Math.floor(random() * kinds.length)];
      const from = Math.floor(random() * 200), length = 1 + Math.floor(random() * 120);
      const extra = kind === 'usage-limit' && random() < 0.5 ? { resets_at: T(from + Math.floor(random() * 60)) } : {};
      records.push([from, start(kind, 'r' + i, extra)]);
      if (random() < 0.7) records.push([from + length, end(kind, 'r' + i)]);
    }
    const sorted = records.sort((a, b) => a[0] - b[0]).map(([minutes, wait]) => rec(++sequence, minutes, progressEvent('x', wait)));
    const waits = waitsFromRecords(sorted);
    const observations = Array.from({ length: Math.floor(random() * 12) }, () => recordObservation(Math.floor(random() * 300)));
    const quietMs = (1 + Math.floor(random() * 20)) * MIN;
    const windowEnd = 150 + Math.floor(random() * 200);
    const m = progressMeasures({ start: T(0), end: T(windowEnd), observations, waits, quietMs });
    assert.equal(m.elapsed_ms, windowEnd * MIN);
    assert.equal(m.elapsed_ms, m.wait_ms + m.declared_work_ms + m.observed_activity_ms + m.unobserved_ms, `round ${round}`);
    for (const [name, value] of Object.entries(m)) assert.ok(Number.isFinite(value) && value >= 0, `${name} in round ${round}`);
  }
});

test('AC13 measures: no observations or waits is all unobserved; a wait is clipped to the window; an empty window is zero', () => {
  assert.deepEqual(progressMeasures({ start: T(0), end: T(60), observations: [], waits: [] }), { elapsed_ms: 60 * MIN, wait_ms: 0, declared_work_ms: 0, observed_activity_ms: 0, unobserved_ms: 60 * MIN });
  const open = waitsFromRecords([rec(1, -30, progressEvent('x', start('user')))]);
  const clipped = progressMeasures({ start: T(0), end: T(60), observations: [], waits: open });
  assert.equal(clipped.wait_ms, 60 * MIN, 'an open wait runs to the end of the window and starts at its beginning');
  assert.equal(clipped.unobserved_ms, 0);
  assert.deepEqual(progressMeasures({ start: T(10), end: T(10), observations: [], waits: [] }), { elapsed_ms: 0, wait_ms: 0, declared_work_ms: 0, observed_activity_ms: 0, unobserved_ms: 0 });
  // Gaps longer than the quiet threshold are unobserved, gaps at most the threshold are activity.
  const m = progressMeasures({ start: T(0), end: T(100), observations: [recordObservation(0), recordObservation(10), recordObservation(21)], waits: [], quietMs: 10 * MIN });
  assert.equal(m.observed_activity_ms, 10 * MIN);
  assert.equal(m.unobserved_ms, 90 * MIN);
});

// ---------------------------------------------------------------------------------------------------------------
// Gaps and planned records (pure half of AC 14)

test('AC14 detectGaps finds closed silences outside waits; the silence still running is the current state, not a gap', () => {
  const quiet = [recordObservation(0), recordObservation(120)];
  assert.deepEqual(detectGaps({ observations: quiet, waits: [], thresholds: {}, from: T(0), to: T(130) }).map(item => item.interval), [{ from: T(45), to: T(120) }]);
  assert.deepEqual(detectGaps({ observations: [recordObservation(0)], waits: [], thresholds: {}, from: T(0), to: T(500) }), []);
  assert.deepEqual(detectGaps({ observations: [recordObservation(0), recordObservation(30)], waits: [], thresholds: {}, from: T(0), to: T(60) }), [], 'a 30 minute silence is not a stall');
  const user = waitRecords([[10, start('user')], [100, end('user')]]);
  const withUser = detectGaps({ observations: [recordObservation(0), recordObservation(120)], waits: user.waits, thresholds: {}, from: T(0), to: T(130) });
  assert.deepEqual(withUser.map(item => item.interval), [{ from: T(100), to: T(120) }], 'user wait time is never part of a gap');
  assert.deepEqual(detectGaps({ observations: [recordObservation(0), recordObservation(120)], waits: [], thresholds: {}, from: T(0), to: T(130), pending: false }), [], 'no pending work, no gap');
  const command = waitRecords([[5, start('command', 'b', { expected_minutes: 10 })]]);
  assert.deepEqual(detectGaps({ observations: [recordObservation(0), recordObservation(120)], waits: command.waits, thresholds: {}, from: T(0), to: T(130) }).map(item => item.interval),
    [{ from: T(45), to: T(120) }], 'declared work below the stall multiple is not a gap, the time beyond it with silence is');
  const first = detectGaps({ observations: quiet, waits: [], thresholds: {}, from: T(0), to: T(130) })[0];
  assert.equal(first.last_progress.at, T(0));
});

const stateRecord = (sequence, minutes, over = {}) => rec(sequence, minutes, { type: 'progress-state', state: 'active', reason_code: 'recent-progress', detected_at: T(minutes), detected_after_fact: false, supersedes: null, interval: null, ...over });
/** Append planned events as stored records at `minutes`. */
const applied = (records, events, minutes) => [...records, ...events.map((event, index) => rec(records.length + index + 1, minutes, event))];

test('AC14 planProgressRecords: the first call appends the current state with the settled fields and no identifiers of sessions, agents or models', () => {
  const records = [rec(1, 0, dispatchEvent('D001'))];
  const events = planProgressRecords({ records, now: T(5) });
  assert.equal(events.length, 1);
  const [event] = events;
  assert.deepEqual([event.type, event.state, event.previous_state, event.reason_code, event.detected_after_fact, event.supersedes, event.interval, event.detected_at],
    ['progress-state', 'active', null, 'in-declared-wait', false, null, null, T(5)]);
  assert.equal(event.collector, 'unavailable');
  assert.deepEqual(Object.keys(event.measures).sort(), ['declared_work_ms', 'elapsed_ms', 'observed_activity_ms', 'unobserved_ms', 'wait_ms']);
  assert.deepEqual(event.thresholds, { ...DEFAULT_THRESHOLDS });
  assert.ok(Object.values(event.thresholds_source).every(item => item === 'default'));
  assert.equal(typeof event.reason, 'string');
  const text = JSON.stringify(events).toLowerCase();
  for (const forbidden of ['session', 'agent_id', 'agentid', '"model"', 'transcript']) assert.ok(!text.includes(forbidden), forbidden);
  assert.equal(planProgressRecords({ records, now: T(5), collector: 'available' })[0].collector, 'available');
  assert.equal(planProgressRecords({ records, now: T(5), collector: 'weird' })[0].collector, 'unavailable');
  const custom = planProgressRecords({ records, now: T(5), thresholds: { quiet_minutes: 5 }, thresholdsSource: { quiet_minutes: 'project' } })[0];
  assert.equal(custom.thresholds.quiet_minutes, 5);
  assert.equal(custom.thresholds_source.quiet_minutes, 'project');
});

test('AC14 --record appends only on change: an unchanged state, reason and set of open waits appends nothing', () => {
  let records = [rec(1, 0, dispatchEvent('D001'))];
  records = applied(records, planProgressRecords({ records, now: T(5) }), 5);
  assert.deepEqual(planProgressRecords({ records, now: T(6) }), [], 'nothing changed');
  assert.deepEqual(planProgressRecords({ records, now: T(40) }), [], 'still inside the declared agent wait');
  // The state changes with time: long-running after the expected time.
  const later = planProgressRecords({ records, now: T(70) });
  assert.equal(later.length, 1);
  assert.deepEqual([later[0].state, later[0].previous_state, later[0].reason_code], ['long-running', 'active', 'wait-past-expected']);
  // A change of the open waits alone is a change.
  const withUser = [...records, rec(3, 8, progressEvent('x', start('user')))];
  const userEvents = planProgressRecords({ records: withUser, now: T(9) });
  assert.equal(userEvents.length, 1);
  assert.equal(userEvents[0].state, 'waiting-user');
  const settled = applied(withUser, userEvents, 9);
  assert.deepEqual(planProgressRecords({ records: settled, now: T(10) }), []);
});

test('AC14 gaps are recorded after the fact with their interval and detected_at, then the current state as a recovery', () => {
  const records = [rec(1, 0, checkpointEvent()), stateRecord(2, 1), rec(3, 120, checkpointEvent('resumed'))];
  const events = planProgressRecords({ records, now: T(121) });
  assert.equal(events.length, 2);
  const [gap, current] = events;
  assert.deepEqual([gap.state, gap.detected_after_fact, gap.interval, gap.detected_at, gap.supersedes, gap.previous_state], ['probable-stall', true, { from: T(45), to: T(120) }, T(121), null, 'active']);
  assert.equal(gap.last_progress.at, T(0));
  assert.deepEqual([current.state, current.reason_code, current.previous_state, current.detected_after_fact], ['active', 'recovered', 'probable-stall', false]);
  assert.deepEqual(planProgressRecords({ records: applied(records, events, 121), now: T(122) }), [], 'recorded gaps are not repeated');
});

test('AC14 a usage limit declared after the fact reclassifies a recorded stall with a new record that supersedes it; older records are never edited', () => {
  const stall = stateRecord(3, 117, { state: 'probable-stall', reason_code: 'no-progress', detected_after_fact: true, interval: { from: T(45), to: T(116) } });
  const records = [rec(1, 0, checkpointEvent()), rec(2, 116, checkpointEvent('resumed')), stall,
    rec(4, 118, progressEvent('x', start('usage-limit', null, { declared_after_fact: true, started_at: T(50), resets_at: T(100) }))), rec(5, 119, progressEvent('x', end('usage-limit')))];
  const before = JSON.stringify(records);
  const events = planProgressRecords({ records, now: T(125) });
  assert.equal(JSON.stringify(records), before, 'the input records are not edited');
  const reclass = events.find(item => item.supersedes !== null);
  assert.ok(reclass, JSON.stringify(events));
  assert.deepEqual([reclass.state, reclass.reason_code, reclass.supersedes, reclass.detected_after_fact], ['usage-limit-pause', 'reclassified-by-declaration', 3, true]);
  assert.deepEqual(reclass.interval, { from: T(45), to: T(116) });
  assert.equal(events.at(-1).supersedes, null);
  // A stall is reclassified once: after the new record is appended nothing more is planned for it.
  const again = planProgressRecords({ records: applied(records, events, 125), now: T(126) });
  assert.equal(again.filter(item => item.supersedes !== null).length, 0);
  // A usage-limit wait that does not overlap the stall reclassifies nothing.
  const elsewhere = [...records.slice(0, 3), rec(4, 118, progressEvent('x', start('usage-limit', null, { declared_after_fact: true, started_at: T(200), resets_at: T(210) }))), rec(5, 119, progressEvent('x', end('usage-limit')))];
  assert.equal(planProgressRecords({ records: elsewhere, now: T(125) }).filter(item => item.supersedes !== null).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// AC 16: no process control

test('AC16 no new module calls a process or signal API: no process object, child_process, kill or signal names', () => {
  const blanked = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g, "''");
  const pure = ['progress.mjs', 'verification-route.mjs', 'device-scope.mjs'];
  for (const name of pure) {
    const code = blanked(readFileSync(join(REPO, 'tools/workflow', name), 'utf8'));
    for (const pattern of [/\bprocess\b/, /child_process/, /\bspawn\w*\s*\(/, /\bexec(?:Sync|File|FileSync)?\s*\(/, /\bfork\s*\(/, /\.kill\s*\(/, /\bSIG[A-Z]+\b/, /\bworker_threads\b/]) assert.ok(!pattern.test(code), `${name} matches ${pattern}`);
  }
  // Existing modules that carry the new behaviour gain no kill or signal call. The task lock's pre-existing liveness probe
  // `process.kill(pid, 0)` sends no signal (signal 0 only checks that the process exists) and is the one allowed form.
  for (const name of ['plugin-runtime.mjs', 'task-record.mjs', 'audit-report.mjs', 'verification.mjs']) {
    const code = blanked(readFileSync(join(REPO, 'tools/workflow', name), 'utf8')).replace(/process\.kill\(\s*[\w.]+\s*,\s*0\s*\)/g, 'LIVENESS_PROBE');
    for (const pattern of [/\.kill\s*\(/, /process\.kill\b/, /\bSIG(?:TERM|KILL|INT|HUP|BREAK)\b/, /process\.on\s*\(/]) assert.ok(!pattern.test(code), `${name} matches ${pattern}`);
  }
});
