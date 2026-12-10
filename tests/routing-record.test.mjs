// Recording, resuming and rendering agent and skill selections (task 2026-12-09-project-skills-agents-testing, plan revision 2 section
// 3.4; acceptance criteria AC6, AC8, AC9, AC14, AC15, AC16 and AC17): the dispatch `agent` and `skills` fields, the result
// `reported_application`, the recorder rules for new events, inheritance on resume, routing.recorded and drift, the ledger, status and
// report views, the batch path, the stored shape of records without the new fields, and the hook mapping for specialists.
//
// FIXTURE tests: isolated temporary git repositories, the real runtime CLI for recording, the library for state, report and hook.
// Reported application is what a worker said, not something the runtime observed. Nothing here proves a live Claude session behaves so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { recordTask, readTaskRecords, workerState, renderTask } from '../tools/workflow/task-record.mjs';
import { repositoryDeps } from '../tools/workflow/routing.mjs';
import { git } from '../tools/workflow/start-task.mjs';
import { captureHook, bindPortable } from '../tools/workflow/plugin-runtime.mjs';
import { bindTask, readEvents, writeEvent } from '../tools/workflow/agent-audit.mjs';
import { exportReport } from '../tools/workflow/audit-report.mjs';
import { REPO, pluginProfiles } from './config-fixtures.mjs';
import { routingHarness, specialistsConfig, mergeConfig, lightweightRoute, STANDARD_AGENTS, STANDARD_SPECIALISTS, lfSha, skillPath, agentPath, agentText, skillText, TASKS_ROOT } from './routing-fixtures.mjs';

// The in-process hook and exporter must not see the caller's machine-local settings.
for (const name of ['CLAUDE_CONFIG_DIR', 'DAYFLOW_AUDIT_HOME', 'KORDRUN_AUDIT_HOME', 'DAYFLOW_COLLECTOR_HOME', 'KORDRUN_COLLECTOR_HOME', 'DAYFLOW_CLAUDE_BIN', 'KORDRUN_CLAUDE_EXECUTABLE', 'KORDRUN_MACHINE_FILE']) delete process.env[name];

const COMPOSE = ['compose'];
const lines = text => text.split('\n');
const ledgerLine = (h, id) => lines(h.read('agents/execution.md')).find(line => line.includes(id + ' / ')) ?? '';

/** A specialist implementer worker W-impl with the translate skill, finished with a runtime ID. Returns the harness. */
function withSpecialist(t, options) {
  const h = routingHarness(t, options);
  h.dispatch('D001', 'W-impl', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', COMPOSE), skills: [h.skillField('translate')] });
  h.finish('D001', 'agent-impl');
  return h;
}

// ---------------------------------------------------------------------------------------------------------------
// AC6: the recorder rules for new events

test('AC6 a project agent and skills are stored as given; workerState reports the effective values and where they come from', t => {
  const h = withSpecialist(t);
  const [event] = h.dispatchEvents();
  assert.equal(event.role, 'kordrun:implementer', 'the logical role stays the role');
  assert.deepEqual(event.agent, h.agentField('android-ui', COMPOSE));
  assert.deepEqual(event.skills, [h.skillField('translate')]);
  assert.equal(event.profile_evidence.installed.definition, agentPath('android-ui'));
  assert.equal(event.profile_evidence.installed.definition_sha256, lfSha(h.readRepo(agentPath('android-ui'))));
  const state = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT }));
  const worker = state.workers['W-impl'];
  assert.deepEqual(worker.agent, event.agent);
  assert.deepEqual(worker.skills, event.skills);
  assert.equal(worker.agent_from, 'D001');
  assert.equal(worker.skills_from, 'D001');
  assert.deepEqual(worker.anchor.agent, event.agent);
  assert.deepEqual(worker.anchor.skills, event.skills);
});

test('AC6 a project agent is refused when it is undeclared for the role, outside the declared tags, stale, edited, missing, or the task is unconfigured', t => {
  const h = routingHarness(t);
  const builtinOut = h.dp('implementer', 'W-impl').out;
  const projectOut = h.dp('implementer', 'W-impl', { agent: 'android-ui' }).out;
  const field = h.agentField('android-ui', COMPOSE);
  const send = (agent, out = projectOut) => h.eventFor(out, 'D001', 'W-impl', 'implementer', { agent });
  h.reject(send(h.agentField('ui-reviewer', ['ui']), builtinOut), /project agent ui-reviewer is not a specialist declared for implementer/);
  h.reject(send({ ...field, tags: ['compose', 'zzz'] }), /tags must be among its declared tags/);
  h.reject(send({ ...field, tags: ['legacy'] }), /tags must be among its declared tags/);
  h.reject(send({ ...field, tags: [] }), /a project agent records 1 to 8 tags/);
  h.reject(send({ ...field, definition_sha256: 'c'.repeat(64) }), /definition hash differs from the current/);
  h.reject(send({ ...field, source: 'other' }), /source must be project or builtin/);
  h.reject(send({ ...field, unexpected: true }), /use exactly \{source, name, definition, definition_sha256, tags, reason\}/);
  h.reject(send({ ...field, reason: 'r'.repeat(401) }), /reason is null or text of at most 400 characters/);
  // The definition changes after dispatch-profile and before the record: modified, and then missing.
  const original = h.readRepo(agentPath('android-ui'));
  h.writeRepo(agentPath('android-ui'), original + '\nEdited.\n');
  h.reject(send(field), /definition \.claude\/agents\/android-ui\.md is modified/);
  h.writeRepo(agentPath('android-ui'), original);
  unlinkSync(join(h.p.root, agentPath('android-ui')));
  h.reject(send(field), /definition \.claude\/agents\/android-ui\.md is missing/);
  assert.deepEqual(h.dispatchEvents(), []);
  // An unconfigured task has no declared specialists at all.
  const bare = routingHarness(t, { bootstrap: true, slug: 'bare' });
  const out = bare.dp('implementer', 'W-impl').out;
  bare.reject(bare.eventFor(out, 'D001', 'W-impl', 'implementer', { agent: bare.agentField('android-ui', COMPOSE) }), /is recorded only for configured tasks with declared specialists/);
});

test('AC6 a built-in agent records its fallback reason; its name must equal the role and a reason is required', t => {
  const h = routingHarness(t);
  const out = h.dp('implementer', 'W-impl').out;
  const send = agent => h.eventFor(out, 'D001', 'W-impl', 'implementer', { agent });
  h.reject(send(h.builtinField('planner', 'no-eligible-specialist')), /a built-in agent names the dispatch role kordrun:implementer/);
  h.reject(send({ ...h.builtinField('implementer', 'x'), reason: null }), /a built-in agent records its reason/);
  h.reject(send({ ...h.builtinField('implementer', 'x'), definition: '.claude/agents/x.md' }), /a built-in agent records definition and definition_sha256 as null/);
  h.dispatch('D001', 'W-impl', 'implementer', { out, agent: h.builtinField('implementer', 'no-eligible-specialist', ['database']) });
  assert.match(ledgerLine(h, 'D001'), /agent built-in \(no-eligible-specialist\)/);
});

test('AC6 a resume inherits an absent agent and skills, accepts an equal restatement and refuses a different value', t => {
  const h = withSpecialist(t);
  const resume = h.dp('implementer', 'W-impl').out;
  assert.equal(resume.decision, 'resume');
  const send = (id, extra) => h.eventFor(resume, id, 'W-impl', 'implementer', extra);
  h.reject(send('D002', { agent: h.agentField('android-ui', ['compose', 'ui']) }), /A resume inherits agent from D001/);
  h.reject(send('D002', { agent: h.builtinField('implementer', 'switch') }), /A resume inherits agent from D001/);
  h.reject(send('D002', { skills: [] }), /A resume inherits skills from D001/);
  h.reject(send('D002', { skills: [h.skillField('copywriting')] }), /A resume inherits skills from D001/);
  h.recordOk(send('D002', {}));
  h.finish('D002', 'agent-impl');
  h.recordOk(send('D003', { agent: h.agentField('android-ui', COMPOSE), skills: [h.skillField('translate')] }));
  const stored = h.dispatchEvents();
  assert.equal(Object.hasOwn(stored[1], 'agent') || Object.hasOwn(stored[1], 'skills'), false, 'an inherited field is not stored on the resume');
  assert.deepEqual(stored[2].agent, stored[0].agent);
  const worker = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-impl'];
  assert.equal(worker.agent_from, 'D001', 'a resume never moves the anchor');
  assert.deepEqual(worker.agent, stored[0].agent);
});

test('AC6 a replacement may change the skills, still needs its reason, and a profile-driven replacement records the generated reason verbatim (AC16)', t => {
  const h = withSpecialist(t);
  // A free-choice replacement: any reason text, a different skill selection.
  const free = h.dp('implementer', 'W-impl').out;
  const replacement = (id, out, extra) => {
    const event = h.eventFor(out, id, 'W-impl', 'implementer', { skills: [h.skillField('copywriting')], extra });
    delete event.runtime_id;
    return { ...event, mode: 'replacement', profile_evidence: out.fresh_profile_evidence };
  };
  h.reject(replacement('D002', free, {}), /a replacement records its reason/);
  h.recordOk(replacement('D002', free, { reason: 'Replace the worker to change the skill selection.' }));
  h.finish('D002', 'agent-impl-2');
  const stored = h.dispatchEvents()[1];
  assert.deepEqual(stored.skills.map(skill => skill.name), ['copywriting']);
  const worker = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-impl'];
  assert.equal(worker.skills_from, 'D002', 'the replacement is the new anchor of the skills');
  assert.equal(worker.agent_from, 'D001', 'the agent stays the one recorded at D001 until a dispatch states another');

  // A profile change makes the replacement required: its generated reason must be recorded verbatim, whatever else it changes.
  h.p.commitConfig(mergeConfig(specialistsConfig(), { agents: { profiles: { implementer: { effort: 'medium' } } } }));
  h.resume();
  const required = h.dp('implementer', 'W-impl').out;
  assert.equal(required.decision, 'replacement-required');
  assert.ok(required.reason && required.reason.length > 0);
  h.reject(replacement('D003', required, { reason: 'Some other reason text.' }), /generated reason|verbatim/i);
  h.recordOk(replacement('D003', required, { reason: required.reason }));
});

test('AC16 changing the agent of an anchored worker is a replacement with the generated reason verbatim; omitting agent and skills inherits (decisions 004 item 3 and 005)', t => {
  const h = withSpecialist(t, {
    config: specialistsConfig({ specialists: [...STANDARD_SPECIALISTS, { agent: 'android-alt', roles: ['implementer'], tags: ['compose'] }] }),
    agents: { ...STANDARD_AGENTS, 'android-alt': agentText('android-alt', { maxTurns: 50 }) }
  });
  const replacement = (id, out, extra = {}, { agent, skills } = {}) => {
    const event = h.eventFor(out, id, 'W-impl', 'implementer', { agent, skills, promptLines: ['Skill: ' + skillPath('translate')], extra });
    delete event.runtime_id;
    return { ...event, mode: 'replacement', profile_evidence: out.fresh_profile_evidence };
  };
  // Another specialist: required, with a reason naming both agents; any other reason is refused and the audit stays untouched.
  const swap = h.dp('implementer', 'W-impl', { agent: 'android-alt' }).out;
  assert.equal(swap.decision, 'replacement-required');
  assert.match(swap.reason, /android-ui/);
  assert.match(swap.reason, /android-alt/);
  const alt = h.agentField('android-alt', COMPOSE);
  h.reject(replacement('D002', swap, { reason: 'Some other reason text.' }, { agent: alt }), /generated reason|verbatim/i);
  h.recordOk(replacement('D002', swap, { reason: swap.reason }, { agent: alt }));
  h.finish('D002', 'agent-impl-2');
  let worker = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-impl'];
  assert.equal(worker.agent.name, 'android-alt');
  assert.equal(worker.agent_from, 'D002', 'the replacement is the new anchor of the agent');
  assert.equal(worker.skills_from, 'D001', 'skills were omitted: the replacement inherits the recorded selection');
  assert.deepEqual(worker.skills.map(skill => skill.name), ['translate']);
  // A replacement that omits agent and skills inherits both (it does not fall back to the built-in).
  const same = h.dp('implementer', 'W-impl').out;
  const inheriting = h.eventFor(same, 'D003', 'W-impl', 'implementer', { promptLines: ['Skill: ' + skillPath('translate')], extra: { reason: 'Replace the worker, nothing else changes.' } });
  delete inheriting.runtime_id;
  h.recordOk({ ...inheriting, mode: 'replacement', profile_evidence: same.fresh_profile_evidence ?? same.profile_evidence });
  worker = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-impl'];
  assert.equal(worker.agent.name, 'android-alt', 'agent inherited by the replacement');
});

test('AC6 dispatches with a project agent or a non-empty skill list are refused without the plugin runtime\'s repository checks (library and legacy CLI)', t => {
  const h = routingHarness(t);
  const out = h.dp('implementer', 'W-impl', { agent: 'android-ui' }).out;
  const projectEvent = h.eventFor(out, 'D001', 'W-impl', 'implementer', { agent: h.agentField('android-ui', COMPOSE) });
  const skillsEvent = h.eventFor(h.dp('docs-updater', 'W-docs').out, 'D002', 'W-docs', 'docs-updater', { skills: [h.skillField('translate')] });
  const options = { tasksRoot: TASKS_ROOT, installedProfiles: pluginProfiles(), workflow: 'feature' };
  const message = /record dispatches with project agents or skills through the plugin runtime/;
  const before = h.p.taskFiles(h.taskPath);
  assert.throws(() => recordTask(h.p.root, h.taskPath, projectEvent, options), message);
  assert.throws(() => recordTask(h.p.root, h.taskPath, skillsEvent, options), message);
  assert.throws(() => recordTask(h.p.root, h.taskPath, { type: 'batch', batch_id: 'B001', events: [projectEvent] }, options), message);
  assert.deepEqual(h.p.taskFiles(h.taskPath), before, 'nothing was written');
  // The legacy task-record CLI has no repository either.
  h.p.write('.scratch/legacy-event.json', JSON.stringify(projectEvent));
  const legacy = spawnSync(process.execPath, [join(REPO, 'tools/workflow/task-record.mjs'), h.taskPath, '--input', '.scratch/legacy-event.json'], { cwd: h.p.root, encoding: 'utf8', env: h.p.env });
  assert.notEqual(legacy.status, 0);
  assert.deepEqual(h.p.taskFiles(h.taskPath), before);
  // With the repository dependency the same event is accepted, and an empty skill list never needs it.
  recordTask(h.p.root, h.taskPath, projectEvent, { ...options, repository: repositoryDeps(h.p.root, git) });
  assert.equal(h.dispatchEvents().length, 1);
  const emptySkills = h.eventFor(h.dp('planner', 'W-plan').out, 'D003', 'W-plan', 'planner', { skills: [] });
  recordTask(h.p.root, h.taskPath, emptySkills, options);
  assert.equal(h.dispatchEvents().length, 2);
});

test('AC6 a specialist implementer counts against max_implementers, and in a lightweight feature a second implementer identity is refused', t => {
  const capped = routingHarness(t, { config: specialistsConfig({ patch: { concurrency: { max_implementers: 1 } } }) });
  capped.dispatch('D001', 'W-a', 'implementer', { agentName: 'android-ui', agent: capped.agentField('android-ui', COMPOSE) });
  const second = capped.dp('implementer', 'W-b', { agent: 'android-ui' }).out;
  capped.reject(capped.eventFor(second, 'D002', 'W-b', 'implementer', { agent: capped.agentField('android-ui', COMPOSE) }), /max_implementers/);

  const light = routingHarness(t, { slug: 'light' });
  light.recordOk(lightweightRoute());
  light.dispatch('D001', 'W-a', 'implementer', { agentName: 'android-ui', agent: light.agentField('android-ui', COMPOSE) });
  light.finish('D001', 'agent-a');
  const other = light.dp('implementer', 'W-b', { agent: 'android-ui' }).out;
  light.reject(light.eventFor(other, 'D002', 'W-b', 'implementer', { agent: light.agentField('android-ui', COMPOSE) }), /route lightweight: record an escalation to full/);
});

test('AC6 reported_application names only dispatched skills, inherited ones included, with a status and a note of at most 200 characters', t => {
  const h = withSpecialist(t);
  const second = h.dp('implementer', 'W-impl').out;
  h.recordOk(h.eventFor(second, 'D002', 'W-impl', 'implementer', {}));
  h.put('agents/D002-result.md', 'Result.\n');
  const send = reported => ({ type: 'result', dispatch_id: 'D002', outcome: 'completed', result_path: 'agents/D002-result.md', runtime_id: 'agent-impl', reported_application: reported });
  h.reject(send([{ skill: 'copywriting', status: 'applied', note: null }]), /did not carry: copywriting/);
  h.reject(send([{ skill: 'translate', status: 'maybe', note: null }]), /status is applied or not-applied/);
  h.reject(send([{ skill: 'translate', status: 'applied', note: 'n'.repeat(201) }]), /note is null or text of at most 200 characters/);
  h.reject(send([]), /list 1 to 8 skills/);
  h.recordOk(send([{ skill: 'translate', status: 'applied', note: 'Used for the strings.' }]));
  assert.deepEqual(h.resultEvents().at(-1).reported_application, [{ skill: 'translate', status: 'applied', note: 'Used for the strings.' }]);
});

// ---------------------------------------------------------------------------------------------------------------
// AC8: reproduce the recorded selection after resume and for a follow-up; drift is advisory

test('AC8 routing.recorded reproduces agent and skills after runtime resume and in a follow-up, and a resume dispatch that inherits is accepted', t => {
  const h = withSpecialist(t);
  const expected = { worker_id: 'W-impl', role: 'kordrun:implementer', agent: h.dispatchEvents()[0].agent, agent_from: 'D001', skills: h.dispatchEvents()[0].skills, skills_from: 'D001', drift: [] };
  assert.deepEqual(h.routing().out.recorded, [expected]);
  h.resume();
  assert.deepEqual(h.routing().out.recorded, [expected], 'after runtime resume');
  // A follow-up: the worker is reused (continued context) and the inherited selection is still reported from D001.
  h.put('follow-ups/F001/prompts/001.md', 'Follow-up request.\n');
  h.recordOk({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompts/001.md' });
  const resume = h.dp('implementer', 'W-impl').out;
  assert.equal(resume.decision, 'resume');
  h.dispatch('D002', 'W-impl', 'implementer', { out: resume });
  assert.deepEqual(h.routing().out.recorded, [expected]);
  assert.match(ledgerLine(h, 'D002'), /agent inherited from D001/);
  assert.match(ledgerLine(h, 'D002'), /skills inherited from D001/);
});

test('AC8 an edited definition or skill shows in drift without refusing a resume', t => {
  const h = withSpecialist(t);
  const before = h.dp('implementer', 'W-impl').out;
  const drift = () => h.routing().out.recorded[0].drift;
  const definition = h.readRepo(agentPath('android-ui')), translate = h.readRepo(skillPath('translate'));
  h.writeRepo(agentPath('android-ui'), definition + '\nEdited.\n');
  h.writeRepo(skillPath('translate'), translate + '\nEdited.\n');
  assert.deepEqual(drift().map(item => [item.kind, item.name, item.reason]).sort(), [['agent', 'android-ui', 'modified'], ['skill', 'translate', 'modified']]);
  h.commit('Edit both');
  assert.deepEqual(drift().map(item => [item.kind, item.name, item.reason]).sort(), [['agent', 'android-ui', 'changed'], ['skill', 'translate', 'changed']]);
  h.writeRepo(skillPath('translate'), skillText('translate', { description: 'Does translate.', lines: ['disable-model-invocation: true'] }));
  h.commit('Make translate manual-only');
  assert.ok(drift().some(item => item.kind === 'skill' && item.reason === 'manual-only'));
  unlinkSync(join(h.p.root, skillPath('translate')));
  assert.ok(drift().some(item => item.kind === 'skill' && item.reason === 'missing'));
  // The resume decided before the edits is still recorded: the recorder compares with the anchor and checks no repository file.
  h.dispatch('D002', 'W-impl', 'implementer', { out: before });
  assert.equal(h.dispatchEvents().length, 2);
  assert.equal(h.routing().status, 0, 'drift is advisory: routing still answers');
});

// ---------------------------------------------------------------------------------------------------------------
// AC9: views and report

test('AC9 the ledger, the status table and the result detail show the logical role, the actual agent, the skills and the worker-reported application', t => {
  const h = withSpecialist(t);
  const second = h.dp('implementer', 'W-impl').out;
  h.dispatch('D002', 'W-impl', 'implementer', { out: second });
  h.finish('D002', 'agent-impl', { reported: [{ skill: 'translate', status: 'applied', note: null }] });
  h.dispatch('D003', 'W-docs', 'docs-updater', { agent: h.builtinField('docs-updater', 'no-eligible-specialist'), skills: [] });
  assert.match(ledgerLine(h, 'D001'), /agent project:android-ui \(tags compose\)/);
  assert.match(ledgerLine(h, 'D001'), /skills: translate/);
  assert.match(ledgerLine(h, 'D002'), /agent inherited from D001/);
  assert.match(ledgerLine(h, 'D002'), /skills inherited from D001/);
  assert.match(ledgerLine(h, 'D003'), /agent built-in \(no-eligible-specialist\)/);
  assert.match(ledgerLine(h, 'D003'), /skills: none selected/);
  const ledger = h.read('agents/execution.md');
  assert.match(ledger, /applied: translate/);
  assert.match(ledger, /\(worker-reported\)/);
  const status = h.read('status.md');
  const header = lines(status).find(line => line.startsWith('| Worker |'));
  assert.match(header, /\bAgent\b/, 'an Agent column when some dispatch carries agent');
  assert.match(lines(status).find(line => line.startsWith('| W-impl |')), /project:android-ui/);
  assert.match(lines(status).find(line => line.startsWith('| W-docs |')), /built-in/);
  // Rendering again from the records gives the same bytes.
  const rendered = { status, ledger };
  renderTask(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT });
  assert.equal(h.read('status.md'), rendered.status);
  assert.equal(h.read('agents/execution.md'), rendered.ledger);
});

test('AC9 a task whose dispatches carry none of the new fields renders without an Agent column or any routing text', t => {
  const h = routingHarness(t);
  h.dispatch('D001', 'W-impl', 'implementer');
  h.finish('D001', 'agent-impl');
  const status = h.read('status.md'), ledger = h.read('agents/execution.md');
  assert.equal(lines(status).find(line => line.startsWith('| Worker |')), '| Worker | Role | Runtime ID | Reported state | Settings in effect |');
  assert.doesNotMatch(ledger, /agent (project|built-in|inherited)|skills[: ]|worker-reported/);
});

test('AC9 historical records render byte-identically: the PR #16 audit and the historical-resume fixture', t => {
  const scratch = mkdtempSync(join(tmpdir(), 'kordrun-render-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const cases = [
    { source: join(REPO, 'docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping'), tasksRoot: 'docs/tasks', id: '2026-12-09-lightweight-default-batched-bookkeeping' },
    ...readdirSync(join(REPO, 'tests/fixtures/historical-resume')).filter(name => /^\d{4}-/.test(name)).map(id => ({ source: join(REPO, 'tests/fixtures/historical-resume', id), tasksRoot: 'work/audit', id }))
  ];
  for (const { source, tasksRoot, id } of cases) {
    const root = join(scratch, id);
    const target = join(root, ...tasksRoot.split('/'), id);
    mkdirSync(target, { recursive: true });
    cpSync(source, target, { recursive: true });
    const original = { status: readFileSync(join(target, 'status.md')), ledger: readFileSync(join(target, 'agents', 'execution.md')) };
    renderTask(root, tasksRoot + '/' + id, { tasksRoot });
    assert.ok(readFileSync(join(target, 'status.md')).equals(original.status), id + ': status.md');
    assert.ok(readFileSync(join(target, 'agents', 'execution.md')).equals(original.ledger), id + ': execution.md');
  }
});

const SESSION = 'session-routing';
const BASE = Date.parse('2026-12-09T10:00:00.000Z');
const at = seconds => new Date(BASE + seconds * 1000).toISOString();
const hookEvent = (event, seconds, fields) => ({ kind: 'hook', event, session_id: SESSION, timestamp: at(seconds), ...fields });
const started = (seconds, agent, type) => hookEvent('SubagentStart', seconds, { agent_id: agent, agent_type: type });
const called = (seconds, agent, type) => hookEvent('PostToolUse', seconds, { agent_id: agent, agent_type: type, tool_use_id: 'tool-' + agent, result_status: 'completed', configured_model: null, configured_effort: null,
  requested_model: null, requested_effort: null, observed_model: null, models_used: [], runtime_duration_ms: 1000, tool_count: 1 });

test('AC9 the report adds a routing list and an "Agent routing and skills" section only when dispatches carry the fields; the agent type match comes from the runtime join', t => {
  const h = routingHarness(t);
  h.dispatch('D001', 'W-a', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', COMPOSE), skills: [h.skillField('translate')] });
  h.finish('D001', 'agent-a', { reported: [{ skill: 'translate', status: 'not-applied', note: 'Nothing to translate.' }] });
  h.dispatch('D002', 'W-b', 'code-reviewer', { agentName: 'ui-reviewer', agent: h.agentField('ui-reviewer', ['ui']) });
  h.finish('D002', 'agent-b');
  h.dispatch('D003', 'W-c', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', COMPOSE) });
  h.finish('D003', 'agent-c');
  h.dispatch('D004', 'W-c', 'implementer', {});
  h.finish('D004', 'agent-c');
  h.dispatch('D005', 'W-d', 'docs-updater', {});
  h.finish('D005', 'agent-d');
  bindTask(h.p.root, h.taskPath, SESSION, { tasksRoot: TASKS_ROOT });
  for (const event of [started(1, 'agent-a', 'android-ui'), called(2, 'agent-a', 'android-ui'), started(11, 'agent-b', 'kordrun:code-reviewer'), called(12, 'agent-b', 'kordrun:code-reviewer'),
    started(21, 'agent-c', 'android-ui'), called(22, 'agent-c', 'android-ui')]) writeEvent(h.p.root, event);
  exportReport(h.p.root, h.taskPath, { now: new Date(at(100)), tasksRoot: TASKS_ROOT });
  const json = JSON.parse(readFileSync(join(h.p.root, h.taskPath, 'metrics', 'agents.json'), 'utf8'));
  const markdown = readFileSync(join(h.p.root, h.taskPath, 'metrics', 'summary.md'), 'utf8');
  const row = id => json.routing.find(item => item.dispatch_id === id);
  assert.deepEqual(json.routing.map(item => item.dispatch_id), ['D001', 'D002', 'D003', 'D004', 'D005']);
  assert.deepEqual([row('D001').agent_source, row('D001').agent_name, row('D001').role, row('D001').worker_id], ['project', 'android-ui', 'kordrun:implementer', 'W-a']);
  assert.deepEqual(row('D001').reported_application, [{ skill: 'translate', status: 'not-applied', note: 'Nothing to translate.' }]);
  assert.deepEqual(row('D001').observed_agent_types, ['android-ui']);
  assert.equal(row('D001').agent_match, 'match');
  assert.equal(row('D002').agent_match, 'differs', 'the recorded ui-reviewer was observed as kordrun:code-reviewer');
  assert.deepEqual(row('D002').observed_agent_types, ['kordrun:code-reviewer']);
  for (const id of ['D003', 'D004']) {
    assert.equal(row(id).observed_agent_types, null, id + ' shares a runtime with another dispatch');
    assert.equal(row(id).agent_match, 'unknown');
  }
  assert.equal(row('D004').agent_from, 'D003');
  assert.equal(row('D005').agent_match, 'unknown', 'no telemetry at all');
  assert.match(markdown, /Agent routing and skills/);

  const plain = routingHarness(t, { slug: 'plain' });
  plain.dispatch('D001', 'W-a', 'implementer');
  plain.finish('D001', 'agent-a');
  bindTask(plain.p.root, plain.taskPath, SESSION, { tasksRoot: TASKS_ROOT });
  exportReport(plain.p.root, plain.taskPath, { now: new Date(at(100)), tasksRoot: TASKS_ROOT });
  const none = JSON.parse(readFileSync(join(plain.p.root, plain.taskPath, 'metrics', 'agents.json'), 'utf8'));
  assert.equal(Object.hasOwn(none, 'routing'), false);
  assert.doesNotMatch(readFileSync(join(plain.p.root, plain.taskPath, 'metrics', 'summary.md'), 'utf8'), /Agent routing and skills/);
});

// ---------------------------------------------------------------------------------------------------------------
// AC14 and AC15: stored shape and batches

test('AC14 records written without the new fields keep exactly the stored key order of the current runtime, configured or not', t => {
  const DISPATCH = ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'runtime_id', 'profile', 'phase', 'group', 'dependencies', 'ownership', 'snapshot', 'prompt_path', 'reason'];
  const RESULT = ['type', 'dispatch_id', 'outcome', 'result_path', 'runtime_id'];
  const configured = routingHarness(t);
  configured.dispatch('D001', 'W-impl', 'implementer');
  configured.finish('D001', 'agent-impl');
  const bare = routingHarness(t, { bootstrap: true, slug: 'bare' });
  bare.dispatch('D001', 'W-impl', 'implementer');
  bare.finish('D001', 'agent-impl');
  assert.deepEqual(Object.keys(configured.dispatchEvents()[0]), [...DISPATCH, 'profile_evidence']);
  assert.deepEqual(Object.keys(bare.dispatchEvents()[0]), DISPATCH);
  for (const h of [configured, bare]) assert.deepEqual(Object.keys(h.resultEvents()[0]), RESULT);
  // The stored record envelope is unchanged too.
  assert.deepEqual(Object.keys(configured.records().at(-1)), ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence']);
});

test('AC15 a batch with agent and skills dispatches is recorded; an exact retry is already-recorded and an interrupted prefix is completed-retry', t => {
  const h = routingHarness(t);
  const a = h.dp('implementer', 'W-impl', { agent: 'android-ui' }).out, b = h.dp('docs-updater', 'W-docs').out;
  const events = [h.eventFor(a, 'D001', 'W-impl', 'implementer', { agent: h.agentField('android-ui', COMPOSE), skills: [h.skillField('translate')] }),
    h.eventFor(b, 'D002', 'W-docs', 'docs-updater', { agent: h.builtinField('docs-updater', 'no-eligible-specialist'), skills: [] })];
  const input = { type: 'batch', batch_id: 'B001', events };
  const send = () => { const result = h.record(input); assert.equal(result.status, 0, result.out); return JSON.parse(result.stdout); };
  const before = h.records().length;
  const first = send();
  assert.equal(first.status, 'recorded');
  assert.equal(first.appended.length, 2);
  assert.deepEqual(h.dispatchEvents().map(event => event.agent.source), ['project', 'builtin']);
  assert.equal(send().status, 'already-recorded');
  assert.equal(h.records().length, before + 2);
  unlinkSync(join(h.p.root, h.taskPath, 'records', String(before + 2).padStart(6, '0') + '.json'));
  const completed = send();
  assert.equal(completed.status, 'completed-retry');
  assert.equal(completed.appended.length, 1);
  assert.equal(h.dispatchEvents().length, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// AC17: the hook

test('AC17 a specialist declared in exactly one role gets that role\'s recorded configured model and effort; several roles or undeclared keep null', t => {
  const config = specialistsConfig({ specialists: [
    { agent: 'android-ui', roles: ['implementer'], tags: ['compose'] },
    { agent: 'multi-role', roles: ['implementer', 'docs-updater'], tags: ['compose'] }
  ], patch: { agents: { profiles: { implementer: { model: 'haiku', effort: 'max' } } } } });
  const h = routingHarness(t, { config, agents: { 'android-ui': agentText('android-ui'), 'multi-role': agentText('multi-role'), 'not-declared': agentText('not-declared') } });
  bindPortable(h.p.root, h.taskPath, 'hook-session', { store: null });
  const capture = type => {
    const payload = { hook_event_name: 'SubagentStart', session_id: 'hook-session', agent_id: 'agent-' + type.replace(/[^a-z0-9]+/g, '-'), agent_type: type };
    assert.equal(captureHook(payload, { cwd: h.p.root, store: null }), true);
    return readEvents(h.p.root).find(event => event.agent_id === payload.agent_id && event.event === 'SubagentStart');
  };
  const specialist = capture('android-ui');
  assert.deepEqual([specialist.agent_type, specialist.configured_model, specialist.configured_effort], ['android-ui', 'haiku', 'max'], 'the implementer role\'s recorded profile, not the definition\'s sonnet/high');
  const builtin = capture('kordrun:implementer');
  assert.deepEqual([builtin.configured_model, builtin.configured_effort], ['haiku', 'max'], 'the built-in mapping is unchanged');
  for (const type of ['multi-role', 'not-declared']) {
    const event = capture(type);
    assert.deepEqual([event.configured_model, event.configured_effort], [null, null], type + ' keeps null (the report notes the hook-time values)');
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 (F1): the recorder refuses manual-only skills in every key form, and undetermined ones

test('F001 F1 the recorder refuses quoted-key, spaced-key and undetermined manual-only skills (audit untouched) and accepts an ordinary skill and explicit false', t => {
  const skills = {
    'quoted-key': skillText('quoted-key', { lines: ['"disable-model-invocation": true'] }),
    'spaced-key': skillText('spaced-key', { lines: ['disable-model-invocation : true'] }),
    'next-line': skillText('next-line', { lines: ['disable-model-invocation:', '  true'] }),
    'explicit-false': skillText('explicit-false', { lines: ['disable-model-invocation: false'] }),
    ordinary: skillText('ordinary')
  };
  const h = routingHarness(t, { skills });
  const out = h.dp('implementer', 'W-impl').out;
  const sketch = name => ({ name, path: skillPath(name), purpose: 'Does ' + name + '.', sha256: lfSha(skills[name]) });
  const attempt = names => h.eventFor(out, 'D001', 'W-impl', 'implementer', { skills: names.map(sketch) });
  h.reject(attempt(['quoted-key']), /skill quoted-key is manual-only \(disable-model-invocation: true\)/);
  h.reject(attempt(['spaced-key']), /skill spaced-key is manual-only \(disable-model-invocation: true\)/);
  // One manual-only skill refuses the whole dispatch.
  h.reject(attempt(['ordinary', 'spaced-key']), /skill spaced-key is manual-only/);
  h.reject(attempt(['next-line']), /skill next-line is not eligible \(manual-only-unparsed\): its invocation setting cannot be determined/);
  assert.deepEqual(h.dispatchEvents(), []);
  h.dispatch('D001', 'W-impl', 'implementer', { out, skills: [sketch('ordinary'), sketch('explicit-false')] });
  assert.deepEqual(h.dispatchEvents()[0].skills.map(skill => skill.name), ['ordinary', 'explicit-false']);
});
