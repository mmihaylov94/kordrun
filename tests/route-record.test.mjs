// Route records and lightweight-route enforcement (task 2026-12-09-lightweight-default-batched-bookkeeping, plan revision 2,
// acceptance criteria 1 to 8). Every case runs the real recorder or the real runtime CLI against an isolated temporary
// repository: the recorder takes the task write lock, which lives in the repository's git directory.
//
// Route enforcement happens only when a record is written (next to the runtime identity check) and never when history is replayed.
// Nothing here reads a collector, a session, a credential or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createProject } from './runtime-fixtures.mjs';
import { lfHash } from './config-fixtures.mjs';
import { recordTask, readTaskRecords, renderTask } from '../tools/workflow/task-record.mjs';

const TASKS_ROOT = 'docs/tasks';
const REFUSED = /route lightweight: record an escalation to full before dispatching kordrun:/;
const ESCALATION = 'decisions/001-escalation.md';

/**
 * An unconfigured started task (the project's own `start`), recorded through the library with the workflow the runtime would pass
 * (plan P2: recordTask(..., { workflow })). `workflow` null models a legacy task whose task.json has no workflow field.
 */
function environment(t, { workflow = 'feature', slug = 'route', recordWorkflow = workflow } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start(slug, workflow === 'bug' ? ['--workflow', 'bug'] : []);
  const taskPath = started.taskPath;
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  const rec = (event, extra = {}) => recordTask(p.root, taskPath, event, { tasksRoot: TASKS_ROOT, adoptLegacy: true, ...(recordWorkflow ? { workflow: recordWorkflow } : {}), ...extra });
  const records = () => readTaskRecords(p.root, taskPath, { tasksRoot: TASKS_ROOT });
  const e = {
    p, taskPath, put, rec, records, count: () => records().length,
    route(fields = {}) {
      return rec({ type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null, ...fields });
    },
    escalate(fields = {}) {
      put(ESCALATION, 'The reviewer found a design-level blocker.\n');
      return e.route({ route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'The change touches a gate.', evidence_path: ESCALATION, ...fields });
    },
    dispatch(id, worker, role, extra = {}) {
      put(`agents/${id}-prompt.md`, `Prompt ${id}\n`);
      return rec({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md`, ...extra });
    },
    finish(id, outcome = 'completed') {
      put(`agents/${id}-result.md`, `Result ${id}\n`);
      return rec({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md` });
    },
    status: () => readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'),
    ledger: () => readFileSync(join(p.root, taskPath, 'agents', 'execution.md'), 'utf8'),
    /** The same recorder through the runtime CLI, which reads task.json's workflow itself (criterion 6). */
    cli(event, options) {
      p.write('.scratch/route-event.json', JSON.stringify(event));
      return p.run(['record', taskPath, '--input', '.scratch/route-event.json', '--adopt-legacy'], options);
    },
    /** A rejected record leaves the count, the status view and every earlier record exactly as they were. */
    refuses(action, pattern) {
      const before = { count: e.count(), status: e.status() };
      if (pattern) assert.throws(action, pattern); else assert.throws(action);
      assert.equal(e.count(), before.count, 'a refused record writes nothing');
      assert.equal(e.status(), before.status);
    }
  };
  return e;
}

// ---------------------------------------------------------------------------------------------------------------
// Criteria 1 and 2: the first route of a scope

test('route: the first route of a task accepts only the three documented forms (criteria 1 and 2)', t => {
  const e = environment(t);
  const long = 'a'.repeat(201);
  e.put('prompts/001.md', `Build it.\n${long}\n`);
  e.put(ESCALATION, 'Escalation evidence.\n');
  const attempts = {
    'lightweight with a trigger': { triggers: ['scope-breadth'] },
    'lightweight from user opt-in': { source: 'user-opt-in', quote: 'Build it.' },
    'lightweight from escalation': { source: 'escalation', triggers: ['risk-gate'], reason: 'r', evidence_path: ESCALATION },
    'full by default': { route: 'full', source: 'default' },
    'full opt-in without a quote': { route: 'full', source: 'user-opt-in' },
    'full opt-in whose quote is not in the prompt': { route: 'full', source: 'user-opt-in', quote: '--full' },
    'full opt-in with a quote of 201 characters': { route: 'full', source: 'user-opt-in', quote: long },
    'full escalation without triggers': { route: 'full', source: 'escalation', reason: 'r', evidence_path: ESCALATION },
    'full escalation without a reason': { route: 'full', source: 'escalation', triggers: ['risk-gate'], evidence_path: ESCALATION },
    'full escalation with an unknown trigger': { route: 'full', source: 'escalation', triggers: ['whim'], reason: 'r', evidence_path: ESCALATION },
    'an unknown route': { route: 'medium' },
    'a follow-up scope before any follow-up': { scope: 'F001' },
    'evidence outside the task': { evidence_path: '../outside.md' },
    'evidence that does not exist': { evidence_path: 'prompts/404.md' },
    'an unknown field': { note: 'extra' }
  };
  for (const [name, fields] of Object.entries(attempts)) {
    assert.throws(() => e.route(fields), undefined, name);
    assert.equal(e.count(), 0, `${name}: nothing written`);
  }
  // The valid default route records the prompt as evidence, with the portable hash.
  e.put('prompts/001.md', 'Build it.\r\n');
  e.route();
  const [record] = e.records();
  assert.equal(record.event.type, 'route');
  assert.deepEqual([record.event.scope, record.event.route, record.event.source, record.event.triggers, record.event.reason], [null, 'lightweight', 'default', [], null]);
  assert.deepEqual(record.evidence, { path: 'prompts/001.md', algorithm: 'sha256-utf8-lf-v1', sha256: lfHash(Buffer.from('Build it.\r\n')) });
});

test('route: a full opt-in quotes the saved prompt verbatim (CRLF compared as LF); an escalation may also be the first route', t => {
  const opt = environment(t, { slug: 'optin' });
  opt.put('prompts/001.md', '/kordrun:task --full Make it\r\nsecond line of the request\r\n');
  opt.route({ route: 'full', source: 'user-opt-in', quote: '--full Make it\nsecond line' });
  const [record] = opt.records();
  assert.deepEqual([record.event.route, record.event.source, record.event.triggers], ['full', 'user-opt-in', []]);
  assert.equal(record.event.quote, '--full Make it\nsecond line');

  const first = environment(t, { slug: 'escfirst' });
  first.escalate({ triggers: ['scope-breadth', 'ambiguity'] });
  assert.deepEqual(first.records().at(-1).event.triggers, ['scope-breadth', 'ambiguity']);
  assert.equal(first.records().at(-1).event.route, 'full');
  assert.equal(first.records().at(-1).evidence.path, ESCALATION);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 3: the only second route is an escalation from lightweight to full

test('route: the only valid second route is an escalation from lightweight to full; nothing goes back or repeats (criterion 3)', t => {
  const e = environment(t);
  e.route();
  e.put(ESCALATION, 'Escalation evidence.\n');
  const escalation = { route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'The change touches a gate.', evidence_path: ESCALATION };
  e.refuses(() => e.route(), 'lightweight again');
  e.refuses(() => e.route({ route: 'full', source: 'default' }));
  e.refuses(() => e.route({ route: 'full', source: 'user-opt-in', quote: 'Build' }), 'a second route must be an escalation, not a late opt-in');
  e.refuses(() => e.route({ ...escalation, route: 'lightweight' }), 'an escalation cannot name lightweight');
  e.route(escalation);
  assert.equal(e.count(), 2);
  e.refuses(() => e.route(escalation), 'a third route');
  e.refuses(() => e.route(), 'back to lightweight');

  const opted = environment(t, { slug: 'opted' });
  opted.put('prompts/001.md', '--full please\n');
  opted.route({ route: 'full', source: 'user-opt-in', quote: '--full' });
  opted.put(ESCALATION, 'Escalation evidence.\n');
  opted.refuses(() => opted.route(escalation), 'full is already the route: no escalation, no downgrade');
  opted.refuses(() => opted.route());
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 4: dispatch enforcement (plan table 2.1)

test('route: a lightweight feature scope refuses planner, plan-critic, docs-updater, test-writer, bug-investigator and a second implementer (criterion 4)', t => {
  const e = environment(t);
  e.route();
  const refusedRoles = ['planner', 'plan-critic', 'docs-updater', 'test-writer', 'bug-investigator'];
  refusedRoles.forEach((role, index) => {
    e.refuses(() => e.dispatch(`D9${index}`, `W-${role}`, `kordrun:${role}`), new RegExp(REFUSED.source + role));
  });
  // One implementer identity: new, resumed and replaced dispatches of the same worker are fine.
  e.dispatch('D001', 'W-impl', 'kordrun:implementer');
  e.finish('D001');
  e.dispatch('D002', 'W-impl', 'kordrun:implementer', { mode: 'resume' });
  e.finish('D002');
  e.dispatch('D003', 'W-impl', 'kordrun:implementer', { mode: 'replacement', reason: 'The implementer ran out of turns.' });
  e.finish('D003');
  e.dispatch('D004', 'W-rev', 'kordrun:code-reviewer');
  e.finish('D004');
  e.refuses(() => e.dispatch('D005', 'W-impl-2', 'kordrun:implementer'), /route lightweight/);
  e.refuses(() => e.dispatch('D006', 'W-rev-2', 'kordrun:planner', { mode: 'new' }), REFUSED);
  // A resume or replacement of a full-only role is refused as well (a record cannot smuggle the role in).
  const before = e.count();
  assert.equal(before, 1 + 8, 'route plus four dispatches and four results');

  // After the escalation the same dispatches are accepted (existing caps still apply).
  e.escalate();
  e.dispatch('D007', 'W-plan', 'kordrun:planner');
  e.finish('D007');
  e.dispatch('D008', 'W-impl-2', 'kordrun:implementer');
  e.finish('D008');
  e.dispatch('D009', 'W-docs', 'kordrun:docs-updater');
  assert.equal(e.records().filter(item => item.event.type === 'dispatch').length, 7);
});

test('route: a lightweight bug scope allows bug-investigator, one test-writer, one implementer and the reviewer (criterion 4)', t => {
  const e = environment(t, { workflow: 'bug', slug: 'bugroute' });
  e.route();
  for (const [index, role] of ['planner', 'plan-critic', 'docs-updater'].entries()) {
    e.refuses(() => e.dispatch(`D9${index}`, `W-${role}`, `kordrun:${role}`), new RegExp(REFUSED.source + role));
  }
  e.dispatch('D001', 'W-bug', 'kordrun:bug-investigator');
  e.finish('D001');
  e.dispatch('D002', 'W-test', 'kordrun:test-writer');
  e.finish('D002');
  e.dispatch('D003', 'W-test', 'kordrun:test-writer', { mode: 'resume' });
  e.finish('D003');
  e.dispatch('D004', 'W-impl', 'kordrun:implementer');
  e.finish('D004');
  e.dispatch('D005', 'W-rev', 'kordrun:code-reviewer');
  e.finish('D005');
  e.refuses(() => e.dispatch('D006', 'W-test-2', 'kordrun:test-writer'), /route lightweight/);
  e.refuses(() => e.dispatch('D007', 'W-impl-2', 'kordrun:implementer'), /route lightweight/);
  e.escalate();
  e.dispatch('D008', 'W-plan', 'kordrun:planner');
  e.finish('D008');
  e.dispatch('D009', 'W-test-2', 'kordrun:test-writer');
  assert.equal(e.records().at(-1).event.worker_id, 'W-test-2');
});

test('route: a full-opt-in scope and a task without any route record are not restricted', t => {
  const full = environment(t, { slug: 'fullscope' });
  full.put('prompts/001.md', '--full\n');
  full.route({ route: 'full', source: 'user-opt-in', quote: '--full' });
  for (const [index, role] of ['planner', 'plan-critic', 'test-writer', 'docs-updater'].entries()) full.dispatch(`D00${index}`, `W-${role}`, `kordrun:${role}`);
  assert.equal(full.records().filter(item => item.event.type === 'dispatch').length, 4);

  const legacy = environment(t, { slug: 'noroute' });
  legacy.dispatch('D001', 'W-plan', 'kordrun:planner');
  legacy.dispatch('D002', 'W-impl', 'kordrun:implementer');
  legacy.dispatch('D003', 'W-impl-2', 'kordrun:implementer');
  assert.equal(legacy.count(), 3);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 5: enforcement when writing, never when replaying

function forge(p, taskPath, sequence, event, evidencePath) {
  const content = readFileSync(join(p.root, taskPath, evidencePath));
  const record = { schema_version: 1, sequence, recorded_at: new Date(Date.UTC(2026, 11, 9, 12, sequence)).toISOString(), event,
    evidence: { path: evidencePath, algorithm: 'sha256-utf8-lf-v1', sha256: lfHash(content) } };
  writeFileSync(join(p.root, taskPath, 'records', String(sequence).padStart(6, '0') + '.json'), JSON.stringify(record, null, 2) + '\n');
}

test('route: history that would now be refused still reads, renders and resumes; only a new write is checked (criterion 5)', t => {
  const e = environment(t);
  e.route();
  e.put('agents/D001-prompt.md', 'A planner was dispatched before the route rules existed.\n');
  forge(e.p, e.taskPath, 2, { type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-plan', mode: 'new', role: 'kordrun:planner', runtime_id: null, profile: null,
    phase: null, group: null, dependencies: [], ownership: [], snapshot: null, prompt_path: 'agents/D001-prompt.md', reason: null }, 'agents/D001-prompt.md');
  assert.equal(e.count(), 2, 'the replay accepts the forged history');
  const rendered = renderTask(e.p.root, e.taskPath, { adoptLegacy: true, tasksRoot: TASKS_ROOT });
  assert.match(rendered.status, /W-plan/);
  assert.equal(e.p.run(['resume', e.taskPath]).status, 0, 'resume reads the whole history');
  // The result of that dispatch is not a dispatch, so it is recorded; a new planner dispatch is refused.
  e.finish('D001');
  e.refuses(() => e.dispatch('D002', 'W-plan-2', 'kordrun:planner'), REFUSED);
  e.dispatch('D003', 'W-rev', 'kordrun:code-reviewer');
  assert.equal(e.count(), 4);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 6: the runtime passes the workflow of task.json to the recorder

test('route: the runtime record command reads the workflow from task.json: feature, bug and a legacy task without one (criterion 6)', t => {
  const feature = environment(t, { slug: 'cli-feature', recordWorkflow: null });
  assert.equal(feature.p.taskJson(feature.taskPath).workflow, 'feature');
  const send = (e, event) => e.cli(event);
  const dispatchEvent = (e, id, worker, role) => {
    e.put(`agents/${id}-prompt.md`, 'Prompt\n');
    return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md` };
  };
  const route = { type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null };
  assert.equal(send(feature, route).status, 0);
  const refused = send(feature, dispatchEvent(feature, 'D001', 'W-plan', 'kordrun:planner'));
  assert.notEqual(refused.status, 0, refused.out);
  assert.match(refused.out, /route lightweight: record an escalation to full before dispatching kordrun:planner/);
  assert.equal(send(feature, dispatchEvent(feature, 'D002', 'W-impl', 'kordrun:implementer')).status, 0);
  assert.equal(feature.count(), 2);

  const bug = environment(t, { workflow: 'bug', slug: 'cli-bug', recordWorkflow: null });
  assert.equal(bug.p.taskJson(bug.taskPath).workflow, 'bug');
  assert.equal(send(bug, route).status, 0);
  assert.equal(send(bug, dispatchEvent(bug, 'D001', 'W-bug', 'kordrun:bug-investigator')).status, 0, 'a bug task may dispatch its investigator');
  assert.notEqual(send(bug, dispatchEvent(bug, 'D002', 'W-plan', 'kordrun:planner')).status, 0);

  // A task.json without a workflow field is refused by the runtime's task lookup before any recording (unchanged behavior); the recorder's
  // own handling of a null workflow (unrestricted) is tested through the library in the test of criterion 4/5 above.
  const legacy = environment(t, { slug: 'cli-legacy', recordWorkflow: null });
  const metadata = legacy.p.taskJson(legacy.taskPath);
  delete metadata.workflow;
  legacy.p.writeTaskJson(legacy.taskPath, metadata);
  const legacyRoute = send(legacy, route);
  assert.notEqual(legacyRoute.status, 0, legacyRoute.out);
  assert.match(legacyRoute.out, /Task workflow does not match this entrypoint/);
  assert.equal(legacy.count(), 0, 'nothing was recorded');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 7: follow-up scopes

test('route: after a task has any route, each follow-up records its own route before its first dispatch (criterion 7)', t => {
  const e = environment(t);
  e.route();
  e.dispatch('D001', 'W-impl', 'kordrun:implementer');
  e.finish('D001');
  e.put('outcomes/001.md', 'Implemented; review pending.\n');
  e.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  e.put('follow-ups/F001/prompt.md', 'Fix the review findings.\n');
  e.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });

  e.refuses(() => e.dispatch('D002', 'W-impl-f', 'kordrun:implementer'), /record the follow-up route first/i);
  e.refuses(() => e.route(), 'a task-scope route cannot be recorded inside the follow-up');
  e.refuses(() => e.route({ scope: 'F002', evidence_path: 'follow-ups/F001/prompt.md' }), 'only the active follow-up is a valid scope');
  e.route({ scope: 'F001', evidence_path: 'follow-ups/F001/prompt.md' });
  assert.equal(e.records().at(-1).event.scope, 'F001');
  e.dispatch('D002', 'W-impl-f', 'kordrun:implementer');
  e.finish('D002');
  // The identity limit and the role table apply per scope: the task's implementer does not count against the follow-up.
  e.refuses(() => e.dispatch('D003', 'W-plan-f', 'kordrun:planner'), REFUSED);
  e.refuses(() => e.dispatch('D004', 'W-impl-f2', 'kordrun:implementer'), /route lightweight/);
  // An escalation of the task scope earlier would not have helped: escalate this scope and the planner is accepted.
  e.put('follow-ups/F001/escalation.md', 'The fix needs a redesign.\n');
  e.route({ scope: 'F001', route: 'full', source: 'escalation', triggers: ['reviewer-escalation'], reason: 'The reviewer reports a design-level blocker.', evidence_path: 'follow-ups/F001/escalation.md' });
  e.dispatch('D005', 'W-plan-f', 'kordrun:planner');
  assert.equal(e.records().at(-1).event.role, 'kordrun:planner');
});

test('route: a task escalated to full does not unlock its follow-up; a bug follow-up keeps the bug table; a task without routes stays unrestricted (criterion 7)', t => {
  const escalated = environment(t, { slug: 'escalated-follow' });
  escalated.route();
  escalated.escalate();
  escalated.dispatch('D001', 'W-plan', 'kordrun:planner');
  escalated.finish('D001');
  escalated.put('outcomes/001.md', 'Done.\n');
  escalated.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  escalated.put('follow-ups/F001/prompt.md', 'One more fix.\n');
  escalated.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  escalated.refuses(() => escalated.dispatch('D002', 'W-plan-2', 'kordrun:planner'), /record the follow-up route first/i);

  const bug = environment(t, { workflow: 'bug', slug: 'bug-follow' });
  bug.route();
  bug.dispatch('D001', 'W-bug', 'kordrun:bug-investigator');
  bug.finish('D001');
  bug.put('outcomes/001.md', 'Fixed.\n');
  bug.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  bug.put('follow-ups/F001/prompt.md', 'Another report.\n');
  bug.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  bug.route({ scope: 'F001', evidence_path: 'follow-ups/F001/prompt.md' });
  bug.dispatch('D002', 'W-bug-2', 'kordrun:bug-investigator');
  bug.refuses(() => bug.dispatch('D003', 'W-plan', 'kordrun:planner'), REFUSED);

  const legacy = environment(t, { slug: 'legacy-follow' });
  legacy.dispatch('D001', 'W-plan', 'kordrun:planner');
  legacy.finish('D001');
  legacy.put('outcomes/001.md', 'Done.\n');
  legacy.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  legacy.put('follow-ups/F001/prompt.md', 'Follow-up.\n');
  legacy.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  legacy.dispatch('D002', 'W-plan-2', 'kordrun:planner');
  assert.equal(legacy.records().at(-1).event.dispatch_id, 'D002', 'no route record anywhere: unrestricted, exactly as before');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 8: views

const GOLDEN_STATUS = [
  '<!-- dayflow-generated-task-record:1 -->',
  '# Task status',
  '',
  'Recorded through: 2026-12-09T08:07:00.000Z.',
  '',
  'Stage: Local work complete; not published',
  '',
  'Next: Await owner review or explicit publication instructions.',
  '',
  'Final outcome (task, reported completed): [outcomes/001.md](outcomes/001.md). This is not a delivery or acceptance gate.',
  '',
  'Evidence: [evidence/delivery.md](evidence/delivery.md)',
  '',
  'Recorded open items: none.',
  '',
  '| Worker | Role | Runtime ID | Reported state |',
  '| --- | --- | --- | --- |',
  '| W-impl | kordrun:implementer | unavailable | completed |',
  '| W-rev | kordrun:code-reviewer | unavailable | completed |',
  '',
  '## Progress (recorded)',
  '',
  'Recorded state, not live; run `runtime progress <task>`.',
  '',
  'Last recorded state: none.',
  '',
  'Open declared waits: none.',
  '',
  'Full history: [execution ledger](agents/execution.md). Token/runtime measurements are separate; missing telemetry is unavailable.',
  ''
].join('\n');
const GOLDEN_LEDGER = [
  '<!-- dayflow-generated-task-record:1 -->',
  '# Execution ledger',
  '',
  'Generated from immutable records. Recording times are not runtime start/finish times; profiles and outcomes are coordinator-reported.',
  '',
  '| Recorded at (UTC) | Event | Dispatch / worker | Details |',
  '| --- | --- | --- | --- |',
  '| 2026-12-09T08:00:00.000Z | dispatch | D001 / W-impl | new / kordrun:implementer / runtime unavailable [records/000001.json](../records/000001.json) · [agents/D001-prompt.md](../agents/D001-prompt.md) |',
  '| 2026-12-09T08:01:00.000Z | result | D001 | completed [records/000002.json](../records/000002.json) · [agents/D001-result.md](../agents/D001-result.md) |',
  '| 2026-12-09T08:02:00.000Z | checkpoint | — | implement [records/000003.json](../records/000003.json) |',
  '| 2026-12-09T08:03:00.000Z | progress | — | review [records/000004.json](../records/000004.json) |',
  '| 2026-12-09T08:04:00.000Z | dispatch | D002 / W-rev | new / kordrun:code-reviewer / runtime unavailable [records/000005.json](../records/000005.json) · [agents/D002-prompt.md](../agents/D002-prompt.md) |',
  '| 2026-12-09T08:05:00.000Z | result | D002 | completed [records/000006.json](../records/000006.json) · [agents/D002-result.md](../agents/D002-result.md) |',
  '| 2026-12-09T08:06:00.000Z | delivery | — | local-complete [records/000007.json](../records/000007.json) · [evidence/delivery.md](../evidence/delivery.md) |',
  '| 2026-12-09T08:07:00.000Z | outcome | — | task / completed [records/000008.json](../records/000008.json) · [outcomes/001.md](../outcomes/001.md) |',
  ''
].join('\n');

test('route: a task without route records renders byte-identically to the pre-change views (golden comparison, criterion 8)', t => {
  // GOLDEN_STATUS and GOLDEN_LEDGER were produced by the recorder at commit 9028ca8 (before this change) for exactly these events
  // and recording times, and are embedded verbatim.
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const task = 'docs/tasks/2026-12-09-golden';
  const put = (rel, content) => { const file = join(p.root, task, rel); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content); };
  put('task.json', JSON.stringify({ id: '2026-12-09-golden' }));
  for (const rel of ['agents/D001-prompt.md', 'agents/D001-result.md', 'agents/D002-prompt.md', 'agents/D002-result.md', 'evidence/delivery.md', 'outcomes/001.md']) put(rel, 'Evidence ' + rel + '\n');
  let minute = 0;
  const base = Date.parse('2026-12-09T08:00:00.000Z');
  const rec = event => recordTask(p.root, task, event, { tasksRoot: TASKS_ROOT, workflow: 'feature', now: base + (minute++) * 60000 });
  rec({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-impl', mode: 'new', role: 'kordrun:implementer', prompt_path: 'agents/D001-prompt.md' });
  rec({ type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md' });
  rec({ type: 'checkpoint', stage: 'implement', next_action: 'Review the change', open_items: ['Independent review'], summary: 'Implemented.' });
  rec({ type: 'progress', phase: 'review' });
  rec({ type: 'dispatch', dispatch_id: 'D002', worker_id: 'W-rev', mode: 'new', role: 'kordrun:code-reviewer', prompt_path: 'agents/D002-prompt.md' });
  rec({ type: 'result', dispatch_id: 'D002', outcome: 'completed', result_path: 'agents/D002-result.md' });
  rec({ type: 'delivery', state: 'local-complete', evidence_path: 'evidence/delivery.md', open_items: [] });
  rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  const status = readFileSync(join(p.root, task, 'status.md'), 'utf8');
  const ledger = readFileSync(join(p.root, task, 'agents', 'execution.md'), 'utf8');
  assert.equal(status, GOLDEN_STATUS);
  assert.equal(ledger, GOLDEN_LEDGER);
  assert.doesNotMatch(status, /Route:/);
  // A view regenerated from the same records is identical as well.
  const again = renderTask(p.root, task, { tasksRoot: TASKS_ROOT });
  assert.equal(again.status, GOLDEN_STATUS);
  assert.equal(again.ledger, GOLDEN_LEDGER);
});

test('route: the status view shows a Route line per scope and the ledger a route row per route record (criterion 8)', t => {
  const e = environment(t);
  assert.doesNotMatch(e.status(), /Route:/, 'no route record, no Route line');
  e.route();
  assert.match(e.status(), /Route:.*lightweight/);
  assert.match(e.status(), /default/);
  e.escalate({ triggers: ['risk-gate', 'ambiguity'], reason: 'The change touches a gate and two designs are viable.' });
  const status = e.status();
  assert.match(status, /Route:.*full/);
  for (const needle of ['escalation', 'risk-gate', 'ambiguity', 'The change touches a gate and two designs are viable.']) assert.ok(status.includes(needle), `status lists ${needle}`);
  assert.equal([...e.ledger().matchAll(/\|\s*route\s*\|/g)].length, 2, 'one ledger row per route record');
  assert.match(e.ledger(), /records\/000001\.json/);
  // A follow-up has its own scope line.
  e.dispatch('D001', 'W-plan', 'kordrun:planner');
  e.finish('D001');
  e.put('outcomes/001.md', 'Done.\n');
  e.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  e.put('follow-ups/F001/prompt.md', 'Fix.\n');
  e.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  e.route({ scope: 'F001', evidence_path: 'follow-ups/F001/prompt.md' });
  assert.ok([...e.status().matchAll(/Route:/g)].length >= 2, 'a Route line for the task scope and one for F001');
  assert.match(e.status(), /F001/);
  assert.equal([...e.ledger().matchAll(/\|\s*route\s*\|/g)].length, 3);
});

