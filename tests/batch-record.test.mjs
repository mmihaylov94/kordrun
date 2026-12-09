// Batched recording (task 2026-12-09-lightweight-default-batched-bookkeeping, plan revision 2, acceptance criteria 9 to 14):
// `record <task-dir> --input <batch.json>` with { type: "batch", batch_id, events }. Each event stays one individually numbered,
// timestamped and hashed record; a batch is validated as a whole before anything is written; a retry never duplicates records.
// The tests drive the real runtime CLI in isolated temporary repositories (the recorder takes the task write lock, which lives in the
// repository's git directory) and the library for the metric comparison. No network, no collector, no real session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, defaultConfig } from './runtime-fixtures.mjs';
import { lfHash } from './config-fixtures.mjs';
import { canonicalJson, sha256 } from './bookkeeping-replay-fixtures.mjs';
import { recordTask, readTaskRecords, renderTask, withTaskLock, TASK_LOCKED } from '../tools/workflow/task-record.mjs';
import { bindTask, writeEvent } from '../tools/workflow/agent-audit.mjs';
import { exportReport, toCsv, toMarkdown, progressSection } from '../tools/workflow/audit-report.mjs';

const TASKS_ROOT = 'docs/tasks';
const ESCALATION = 'decisions/001-escalation.md';

function environment(t, { slug = 'batch', config = null } = {}) {
  const p = config ? createProject(t, { config }) : createProject(t, { config: null, remoteName: 'origin' });
  const taskPath = p.start(slug).taskPath;
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  const e = {
    p, taskPath, put,
    count: () => p.records(taskPath).length,
    records: () => p.records(taskPath),
    file: sequence => join(p.root, taskPath, 'records', String(sequence).padStart(6, '0') + '.json'),
    bytes: sequence => readFileSync(e.file(sequence), 'utf8'),
    status: () => readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'),
    route: (fields = {}) => ({ type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null, ...fields }),
    escalation(fields = {}) {
      put(ESCALATION, 'The reviewer found a design-level blocker.\n');
      return e.route({ route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'The change touches a gate.', evidence_path: ESCALATION, ...fields });
    },
    dispatch(id, worker, role, extra = {}) {
      put(`agents/${id}-prompt.md`, `Prompt ${id}\n`);
      return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md`, ...extra };
    },
    result(id, outcome = 'completed') {
      put(`agents/${id}-result.md`, `Result ${id}\n`);
      return { type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md` };
    },
    checkpoint: (stage = 'implement') => ({ type: 'checkpoint', stage, next_action: 'Continue', open_items: [] }),
    progress: phase => ({ type: 'progress', phase }),
    /** Run `record` with a batch (or any input) through the CLI; { status, out (parsed JSON or null), raw }. */
    send(input, options) {
      p.write('.scratch/input.json', JSON.stringify(input));
      const result = p.run(['record', taskPath, '--input', '.scratch/input.json', '--adopt-legacy'], options);
      let out = null;
      try { out = JSON.parse(result.stdout); } catch { /* single records and refusals print text */ }
      return { status: result.status, out, raw: result.out, stdout: result.stdout };
    },
    batch: (id, events) => ({ type: 'batch', batch_id: id, events }),
    /** A refused input leaves every file below the task directory exactly as it was. */
    refused(input, pattern) {
      const before = p.taskFiles(taskPath);
      const result = e.send(input);
      assert.notEqual(result.status, 0, `unexpectedly accepted:\n${result.raw}`);
      if (pattern) assert.match(result.raw, pattern);
      const after = p.taskFiles(taskPath);
      assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), 'no file was added or removed');
      for (const [path, bytes] of Object.entries(before)) assert.ok(bytes.equals(after[path]), `${path} is unchanged`);
      return result;
    }
  };
  return e;
}
const sequenceOf = path => Number(/(\d{6})\.json$/.exec(path)?.[1]);

// ---------------------------------------------------------------------------------------------------------------
// Criterion 9: one record per event, in order

test('batch: each event becomes its own record, in order, with its own time, evidence hash and the batch envelope (criteria 9 and 12)', t => {
  const e = environment(t);
  const events = [e.route(), e.checkpoint('Plan agreed'), e.progress('implement'), e.dispatch('D001', 'W-impl', 'kordrun:implementer')];
  const sent = e.send(e.batch('B001', events));
  assert.equal(sent.status, 0, sent.raw);
  assert.equal(sent.out.kind, 'kordrun-record-batch');
  assert.equal(sent.out.batch_id, 'B001');
  assert.equal(sent.out.status, 'recorded');
  assert.deepEqual(sent.out.existing, []);
  assert.deepEqual(sent.out.appended.map(sequenceOf), [1, 2, 3, 4], 'the appended records are listed in input order');

  const records = e.records();
  assert.deepEqual(records.map(record => record.sequence), [1, 2, 3, 4]);
  assert.deepEqual(records.map(record => record.event.type), ['route', 'checkpoint', 'progress', 'dispatch']);
  const expectedHash = sha256(canonicalJson(events));
  const indexes = records.map(record => record.batch.index);
  assert.equal(new Set(indexes).size, 4, 'every record has its own index in the batch');
  assert.deepEqual(indexes.map((value, at) => value - indexes[0] - at), [0, 0, 0, 0], 'indexes follow the input order');
  for (const record of records) {
    assert.equal(record.batch.id, 'B001');
    assert.equal(record.batch.count, 4);
    assert.equal(record.batch.sha256, expectedHash, 'the batch hash covers the canonical JSON of the raw input events');
    assert.equal(new Date(record.recorded_at).toISOString(), record.recorded_at);
  }
  const times = records.map(record => Date.parse(record.recorded_at));
  assert.deepEqual([...times].sort((a, b) => a - b), times, 'recording times do not go backwards');
  assert.deepEqual(records[0].evidence, { path: 'prompts/001.md', algorithm: 'sha256-utf8-lf-v1', sha256: lfHash(readFileSync(join(e.p.root, e.taskPath, 'prompts/001.md'))) });
  assert.equal(records[1].evidence, null);
  assert.equal(records[3].evidence.sha256, lfHash(Buffer.from('Prompt D001\n')));

  // The same events recorded one by one give the same events and evidence; only the envelope differs.
  const single = environment(t, { slug: 'single' });
  for (const event of [single.route(), single.checkpoint('Plan agreed'), single.progress('implement'), single.dispatch('D001', 'W-impl', 'kordrun:implementer')]) {
    const result = single.send(event);
    assert.equal(result.status, 0, result.raw);
  }
  single.records().forEach((record, at) => {
    assert.deepEqual(record.event, records[at].event, `event ${at + 1} is identical`);
    assert.deepEqual(record.evidence, records[at].evidence, `evidence ${at + 1} is identical`);
    assert.equal(Object.hasOwn(record, 'batch'), false, 'a single record has no batch envelope');
  });
  // Each event is individually identifiable in the views.
  const ledger = readFileSync(join(e.p.root, e.taskPath, 'agents', 'execution.md'), 'utf8');
  for (let sequence = 1; sequence <= 4; sequence += 1) assert.ok(ledger.includes(`records/${String(sequence).padStart(6, '0')}.json`), `the ledger links record ${sequence}`);
});

test('batch: malformed batches are refused without writing anything (criteria 9 and 11)', t => {
  const e = environment(t);
  const ok = [e.checkpoint()];
  const dispatch = e.dispatch('D001', 'W-impl', 'kordrun:implementer');
  const cases = [
    ['a batch ID that is not the first', e.batch('B002', ok)],
    ['a malformed batch ID', e.batch('b001', ok)],
    ['an ID without digits', e.batch('B', ok)],
    ['no events', e.batch('B001', [])],
    ['too many events', e.batch('B001', Array.from({ length: 51 }, (_, index) => e.checkpoint('stage ' + index)))],
    ['events that are not a list', { type: 'batch', batch_id: 'B001', events: ok[0] }],
    ['a missing batch ID', { type: 'batch', events: ok }],
    ['an unknown field', { type: 'batch', batch_id: 'B001', events: ok, note: 'extra' }],
    ['a nested batch', e.batch('B001', [e.batch('B002', ok)])],
    ['a runtime-only config-resolution event', e.batch('B001', [{ type: 'config-resolution', phase: 'resume' }])],
    ['a runtime-only progress-state event', e.batch('B001', [{ type: 'progress-state', state: 'active' }])],
    ['a runtime-only task-override event', e.batch('B001', [{ type: 'task-override', override_id: 'O001' }])],
    ['an event that is not an object', e.batch('B001', ['checkpoint'])],
    ['an event of an unknown type', e.batch('B001', [{ type: 'mystery' }])],
    ['an event with a timestamp field', e.batch('B001', [{ ...e.checkpoint(), recorded_at: '2026-01-01T00:00:00Z' }])],
    ['one invalid event among valid ones', e.batch('B001', [e.checkpoint(), { ...dispatch, mode: 'sideways' }, e.checkpoint('later')])]
  ];
  for (const [name, input] of cases) {
    const result = e.refused(input);
    assert.ok(!/kordrun-record-batch/.test(result.stdout), `${name}: no success output`);
  }
  assert.equal(e.count(), 0);
  // A valid batch is still accepted afterwards (nothing was half-written).
  assert.equal(e.send(e.batch('B001', ok)).status, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 10: validation of the whole batch against the accumulated state

test('batch: events are validated in order against the state the earlier events create, and one invalid event writes nothing (criterion 10)', t => {
  const e = environment(t);
  // State rules.
  e.refused(e.batch('B001', [e.dispatch('D001', 'W-impl', 'kordrun:implementer'), e.dispatch('D001', 'W-other', 'kordrun:code-reviewer')]), /duplicate|Duplicate/);
  e.refused(e.batch('B001', [e.dispatch('D001', 'W-impl', 'kordrun:implementer'), e.dispatch('D002', 'W-impl', 'kordrun:implementer')]), /worker|Worker/);
  e.refused(e.batch('B001', [e.checkpoint(), e.progress('implement'), e.progress('implement')]), /progress records are limited/);
  // Route rules over the route the same batch records.
  e.refused(e.batch('B001', [e.route(), e.dispatch('D001', 'W-plan', 'kordrun:planner')]), /route lightweight/);
  e.refused(e.batch('B001', [e.route(), e.route()]));
  // Evidence and shape rules.
  const missing = { type: 'delivery', state: 'local-complete', evidence_path: 'evidence/absent.md', open_items: [] };
  e.refused(e.batch('B001', [e.checkpoint(), missing]));
  assert.equal(e.count(), 0, 'nothing was written by any refused batch');

  // The same events are accepted when they are valid in sequence: the escalation unlocks the planner within the batch.
  const accepted = e.send(e.batch('B001', [e.route(), e.escalation(), e.dispatch('D001', 'W-plan', 'kordrun:planner'), e.dispatch('D002', 'W-impl', 'kordrun:implementer')]));
  assert.equal(accepted.status, 0, accepted.raw);
  assert.deepEqual(e.records().map(record => record.event.type), ['route', 'route', 'dispatch', 'dispatch']);
});

test('batch: a result of an earlier call is accepted, the result of a dispatch in the same batch is refused (criterion 11)', t => {
  const e = environment(t);
  const together = e.refused(e.batch('B001', [e.dispatch('D001', 'W-impl', 'kordrun:implementer'), e.result('D001')]), /batch-dispatch-result/);
  assert.notEqual(together.status, 0);
  assert.equal(e.send(e.batch('B001', [e.dispatch('D001', 'W-impl', 'kordrun:implementer')])).status, 0);
  // The result belongs to a later batch, together with other events.
  const next = e.send(e.batch('B002', [e.result('D001'), e.checkpoint('review'), e.dispatch('D002', 'W-rev', 'kordrun:code-reviewer')]));
  assert.equal(next.status, 0, next.raw);
  assert.deepEqual(e.records().map(record => record.event.type), ['dispatch', 'result', 'checkpoint', 'dispatch']);
  assert.deepEqual(e.records().map(record => record.batch?.id), ['B001', 'B002', 'B002', 'B002']);
  // A result recorded by a separate single call is the other valid shape.
  assert.equal(e.send(e.result('D002')).status, 0);
});

test('batch: configured profile evidence is checked per event before anything is written (criterion 10)', t => {
  const e = environment(t, { slug: 'configured', config: defaultConfig() });
  const withoutEvidence = e.dispatch('D001', 'W-impl', 'kordrun:implementer');
  e.refused(e.batch('B001', [e.checkpoint(), withoutEvidence]), /profile_evidence/);
  const decided = e.p.json(['dispatch-profile', e.taskPath, '--role', 'implementer', '--worker', 'W-impl']);
  assert.equal(decided.decision, 'dispatch');
  const dispatch = e.dispatch('D001', 'W-impl', decided.agent_type, { mode: decided.mode, profile_evidence: decided.profile_evidence });
  const sent = e.send(e.batch('B001', [e.checkpoint(), dispatch]));
  assert.equal(sent.status, 0, sent.raw);
  assert.deepEqual(e.records().at(-1).event.profile_evidence, decided.profile_evidence, 'the recorded evidence is the runtime output verbatim');
  // A dispatch whose evidence is for another worker's decision is refused inside a batch as it is for a single record.
  const stale = e.dispatch('D002', 'W-rev', 'kordrun:code-reviewer', { profile_evidence: decided.profile_evidence });
  e.refused(e.batch('B002', [e.result('D001'), stale]), /profile_evidence|role/);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 12: retry behaviour

test('batch: retries are idempotent and a different batch under a used ID is a conflict (criterion 12)', t => {
  const e = environment(t);
  const events = [e.route(), e.checkpoint('Plan agreed'), e.progress('implement'), e.dispatch('D001', 'W-impl', 'kordrun:implementer')];
  const input = e.batch('B001', events);
  assert.equal(e.send(input).status, 0);
  const original = [1, 2, 3, 4].map(e.bytes);

  // Everything is present: nothing is appended and the exit status is 0.
  const again = e.send(input);
  assert.equal(again.status, 0, again.raw);
  assert.equal(again.out.status, 'already-recorded');
  assert.deepEqual(again.out.appended, []);
  assert.deepEqual(again.out.existing.map(sequenceOf), [1, 2, 3, 4]);
  assert.equal(e.count(), 4);
  assert.deepEqual([1, 2, 3, 4].map(e.bytes), original, 'the records are byte-identical');

  // An interruption left only a prefix: remove the last two record files, as a crash between two event writes would.
  unlinkSync(e.file(4)); unlinkSync(e.file(3));
  const completed = e.send(input);
  assert.equal(completed.status, 0, completed.raw);
  assert.equal(completed.out.status, 'completed-retry');
  assert.deepEqual(completed.out.existing.map(sequenceOf), [1, 2]);
  assert.deepEqual(completed.out.appended.map(sequenceOf), [3, 4]);
  assert.equal(e.count(), 4);
  assert.deepEqual([1, 2].map(e.bytes), original.slice(0, 2), 'the records that were present are untouched');
  e.records().forEach((record, at) => {
    assert.equal(record.sequence, at + 1);
    const first = JSON.parse(original[0]).batch;
    assert.deepEqual([record.batch.id, record.batch.count, record.batch.sha256], [first.id, first.count, first.sha256], 'same batch ID, count and hash');
    assert.deepEqual(record.event, JSON.parse(original[at]).event, 'the completed events equal the original ones');
  });
  const lastTwo = e.records().slice(2).map(record => record.batch.index);
  assert.equal(lastTwo[1] - lastTwo[0], 1);

  // A different batch under the same ID, or the same events spelled differently (the hash covers the raw input), is a conflict.
  const changed = e.batch('B001', [events[0], events[1], events[2], { ...events[3], ownership: ['src/x'] }]);
  const spelled = e.batch('B001', [events[0], events[1], events[2], { ...events[3], reason: null }]);
  for (const other of [changed, spelled, e.batch('B001', events.slice(0, 3))]) {
    const result = e.refused(other, /batch-conflict/);
    assert.notEqual(result.status, 0);
  }
  // Only the next sequential ID is new.
  e.refused(e.batch('B003', [e.checkpoint('skipped an ID')]));
  const next = e.send(e.batch('B002', [e.result('D001'), e.checkpoint('review')]));
  assert.equal(next.status, 0, next.raw);
  assert.equal(next.out.status, 'recorded');
  e.refused(e.batch('B002', [e.result('D001'), e.checkpoint('something else')]), /batch-conflict/);
  // The hash covers the raw events: it differs between the two batches.
  assert.notEqual(e.records().at(-1).batch.sha256, e.records()[0].batch.sha256);
  assert.equal(e.records().at(-1).batch.sha256, sha256(canonicalJson([e.result('D001'), e.checkpoint('review')])));
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 13: the task write lock

test('batch: single records and batches both take the task write lock; a held lock exits 3 and changes nothing (criterion 13)', t => {
  const e = environment(t);
  assert.equal(e.send(e.batch('B001', [e.route(), e.checkpoint('start')])).status, 0);
  const before = e.p.taskFiles(e.taskPath);
  const batch = e.batch('B002', [e.checkpoint('batched'), e.progress('implement')]);
  const single = e.checkpoint('single');

  withTaskLock(e.p.root, e.taskPath, () => {
    // Another writer (a single record) arrives while a batch writer holds the lock: it must not land in the middle.
    for (const [name, input] of [['single record', single], ['batch', batch]]) {
      const result = e.send(input);
      assert.equal(result.status, 3, `${name}: ${result.raw}`);
      assert.equal(result.out.kind, 'kordrun-precondition');
      assert.equal(result.out.code, 'task-locked');
    }
    // The library reports the pinned error code.
    for (const input of [single, batch]) {
      assert.throws(() => recordTask(e.p.root, e.taskPath, input, { tasksRoot: TASKS_ROOT, adoptLegacy: true }), error => error?.code === TASK_LOCKED);
    }
    const during = e.p.taskFiles(e.taskPath);
    assert.deepEqual(Object.keys(during).sort(), Object.keys(before).sort(), 'nothing was added while the lock was held');
    return {};
  });
  assert.equal(e.count(), 2);
  assert.equal(e.send(single).status, 0, 'the same single record succeeds once the lock is free');
  const sent = e.send(batch);
  assert.equal(sent.status, 0, sent.raw);
  assert.equal(sent.out.status, 'recorded');
  assert.equal(e.count(), 5);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 14: the same metrics as the equivalent single records

const SESSION = 'session-batch';
const BASE = Date.parse('2026-12-09T09:00:00.000Z');
const stamp = seconds => new Date(BASE + seconds * 1000).toISOString();
const NOW = new Date(stamp(600));

/** Write the same logical events either as batches or as single records, then bind a session and add the same telemetry. */
function recorded(t, { batched }) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const taskPath = p.start('metrics').taskPath;
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  for (const rel of ['agents/D001-prompt.md', 'agents/D001-result.md', 'agents/D002-prompt.md', 'agents/D002-result.md', 'agents/D003-prompt.md', 'agents/D003-result.md']) put(rel, 'Evidence ' + rel + '\n');
  put('evidence/delivery.md', 'Local work done.\n');
  put('outcomes/001.md', 'Done.\n');
  put('follow-ups/F001/prompt.md', 'Fix the review findings.\n');
  put('follow-ups/F001/outcomes/001.md', 'Fixed.\n');
  const dispatch = (id, worker, role) => ({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md` });
  const result = id => ({ type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md` });
  const route = scope => ({ type: 'route', scope, route: 'lightweight', source: 'default', triggers: [], reason: null,
    evidence_path: scope === null ? 'prompts/001.md' : 'follow-ups/F001/prompt.md', quote: null });
  // Each stage has one recording time; a batch and the single records of its events get the same one.
  const stages = [
    [0, [route(null), dispatch('D001', 'W-impl', 'kordrun:implementer'), { type: 'progress', phase: 'implement' }]],
    [60, [result('D001'), { type: 'checkpoint', stage: 'review', next_action: 'Review', open_items: ['Independent review'] }, dispatch('D002', 'W-rev', 'kordrun:code-reviewer')]],
    [120, [result('D002'), { type: 'delivery', state: 'local-complete', evidence_path: 'evidence/delivery.md', open_items: [] },
      { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' }]],
    [180, [{ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: SESSION, context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' }, route('F001')]],
    [240, [dispatch('D003', 'W-impl-f', 'kordrun:implementer')]],
    [300, [result('D003'), { type: 'outcome', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/outcomes/001.md' },
      { type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/outcomes/001.md' }]]
  ];
  const options = { tasksRoot: TASKS_ROOT, adoptLegacy: true, workflow: 'feature' };
  stages.forEach(([seconds, events], index) => {
    const now = BASE + seconds * 1000;
    if (batched) recordTask(p.root, taskPath, { type: 'batch', batch_id: 'B' + String(index + 1).padStart(3, '0'), events }, { ...options, now });
    else for (const event of events) recordTask(p.root, taskPath, event, { ...options, now });
  });
  bindTask(p.root, taskPath, SESSION, { tasksRoot: TASKS_ROOT });
  const hook = (event, seconds, fields) => ({ kind: 'hook', event, session_id: SESSION, timestamp: stamp(seconds), ...fields });
  const api = (seconds, agent) => ({ kind: 'api_request', event: 'api_request', session_id: SESSION, agent_id: agent, timestamp: stamp(seconds), request_id: agent + '-' + seconds,
    observed_model: 'claude-opus-5-5', observed_effort: 'high', input_tokens: 10, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 0, duration_ms: 500 });
  for (const event of [hook('SubagentStart', 10, { agent_id: 'agent-impl', agent_type: 'kordrun:implementer' }), api(20, 'agent-impl'), api(30, 'agent-impl'),
    hook('SubagentStop', 40, { agent_id: 'agent-impl', agent_type: 'kordrun:implementer' }), api(150, 'agent-rev'), api(250, 'agent-impl-f'), api(260, 'agent-impl-f')]) writeEvent(p.root, event);
  return { p, taskPath };
}

test('batch: reports, token exports and the follow-up window equal those of the same events recorded one by one (criterion 14)', t => {
  const batched = recorded(t, { batched: true });
  const singles = recorded(t, { batched: false });
  assert.equal(batched.taskPath, singles.taskPath, 'both projects name the task alike, so the exports are directly comparable');
  assert.equal(readTaskRecords(batched.p.root, batched.taskPath, { tasksRoot: TASKS_ROOT }).length, 15);
  assert.equal(readTaskRecords(singles.p.root, singles.taskPath, { tasksRoot: TASKS_ROOT }).length, 15);
  const exportOf = (project, followUp) => exportReport(project.p.root, project.taskPath, { now: NOW, tasksRoot: TASKS_ROOT, ...(followUp ? { followUp } : {}) });
  // Report and event identifiers are random UUIDs, different in every run: they are replaced before comparing.
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  const bare = text => text.replace(UUID, '<id>');
  for (const followUp of [undefined, 'F001']) {
    const a = exportOf(batched, followUp), b = exportOf(singles, followUp);
    assert.deepEqual(JSON.parse(bare(JSON.stringify(a.report))), JSON.parse(bare(JSON.stringify(b.report))), `report${followUp ? ' of ' + followUp : ''}`);
    assert.equal(bare(toCsv(a.report)), bare(toCsv(b.report)), 'the token export (CSV) is identical');
    assert.equal(bare(toMarkdown(a.report)), bare(toMarkdown(b.report)), 'the Markdown summary is identical');
  }
  const whole = exportOf(batched).report, window = exportOf(batched, 'F001').report;
  assert.ok(window.summary.api_request_count < whole.summary.api_request_count, 'the window of F001 is narrower than the whole task (the batch recorded the round boundaries)');
  assert.deepEqual(progressSection(readTaskRecords(batched.p.root, batched.taskPath, { tasksRoot: TASKS_ROOT })),
    progressSection(readTaskRecords(singles.p.root, singles.taskPath, { tasksRoot: TASKS_ROOT })));
  // The views of the two tasks list the same events (the batch only adds its envelope to the records).
  const kinds = project => renderTask(project.p.root, project.taskPath, { tasksRoot: TASKS_ROOT }).records.map(record => record.event.type);
  assert.deepEqual(kinds(batched), kinds(singles));
});
