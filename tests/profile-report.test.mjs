// Configuration-aware agent profiles: the "Dispatch profiles" report section (tools/workflow/audit-report.mjs;
// task 2026-12-06-configuration-aware-agent-profiles, plan 006 section 2.6 as replaced by delta 008).
//
// Every test here is a FIXTURE test. Hook and OTLP events are synthetic records written to an isolated checkout store;
// dispatch records are written through the real recorder with explicitly supplied installed definitions. No real Claude
// session, service, credentials or network is involved, so these tests prove how the exporter joins and labels what it is
// given, not what a live Claude Code run emits.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bindTask, writeEvent } from '../tools/workflow/agent-audit.mjs';
import { aggregate, aggregateSaved, exportReport, exportSaved, toCsv, toMarkdown } from '../tools/workflow/audit-report.mjs';
import { evaluateProfile, evaluationInput } from '../tools/workflow/dispatch-profile.mjs';
import { configResolutions, readTaskRecords, recordTask, workerState } from '../tools/workflow/task-record.mjs';
import { pluginProfiles } from './config-fixtures.mjs';
import { createProject, defaultConfig, mergeConfig } from './runtime-fixtures.mjs';

const TASKS_ROOT = 'work/audit';
const FULL_ID = 'claude-opus-4-1-20250805';
const SESSION = 'session-report';
const BASE = Date.parse('2026-12-03T10:00:00.000Z');
const at = seconds => new Date(BASE + seconds * 1000).toISOString();
const NOW = new Date(at(100));

// Installed definitions for the recorder: test-writer declares a full model ID and code-reviewer declares inherit.
const INSTALLED = (() => {
  const installed = structuredClone(pluginProfiles());
  installed['test-writer'].model = FULL_ID;
  installed['code-reviewer'].model = 'inherit';
  return installed;
})();
const CONFIG = mergeConfig(defaultConfig(), { agents: { profiles: {
  planner: { model: 'sonnet', effort: 'low' },
  implementer: { model: 'haiku', effort: 'max' },
  'test-writer': { model: FULL_ID },
  'code-reviewer': { model: 'inherit' }
} } });

// ---------------------------------------------------------------------------------------------------------------
// Harness (library level: the recorder and the exporter are called directly; the recorder gets the installed definitions)

function project(t, { config = CONFIG, bootstrap = false } = {}) {
  const p = bootstrap ? createProject(t, { config: null, remoteName: 'origin' }) : createProject(t, { config });
  const taskPath = p.start('report').taskPath;
  const tasksRoot = bootstrap ? 'docs/tasks' : TASKS_ROOT;
  const options = { tasksRoot, installedProfiles: INSTALLED, adoptLegacy: bootstrap };
  const r = {
    p, taskPath, tasksRoot,
    /** What dispatch-profile would decide, evaluated from the verified records exactly as the runtime does. */
    evaluate(role, worker) {
      const records = readTaskRecords(p.root, taskPath, { tasksRoot });
      const resolution = configResolutions(p.root, taskPath, { tasksRoot }).at(-1).resolution;
      const { anchor, reuseContext } = evaluationInput(workerState(records), worker);
      return evaluateProfile({ role, configured: resolution.configured_profiles[role], effective: resolution.effective.profiles.effective[role], installed: INSTALLED[role], anchor, reuseContext });
    },
    record: event => recordTask(p.root, taskPath, event, options),
    dispatch(id, worker, role, extra = {}) {
      const decision = r.evaluate(role, worker);
      assert.notEqual(decision.decision, 'blocked', JSON.stringify(decision.diagnostics));
      p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
      r.record({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode: decision.mode, role: 'kordrun:' + role, prompt_path: `agents/${id}-prompt.md`,
        ...(decision.runtime_id ? { runtime_id: decision.runtime_id } : {}), profile_evidence: decision.profile_evidence,
        ...(decision.reason ? { reason: decision.reason } : {}), ...extra });
      return decision;
    },
    finish(id, runtimeId, outcome = 'completed') {
      p.write(`${taskPath}/agents/${id}-result.md`, 'Result.\n');
      r.record({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...(runtimeId ? { runtime_id: runtimeId } : {}) });
    },
    bind: () => bindTask(p.root, taskPath, SESSION, { tasksRoot }),
    events(list) { for (const event of list) writeEvent(p.root, event); },
    exportAll: (options = {}) => exportReport(p.root, taskPath, { now: NOW, tasksRoot, ...options }),
    json: (folder = 'metrics') => JSON.parse(readFileSync(join(p.root, taskPath, folder, 'agents.json'), 'utf8')),
    markdown: (folder = 'metrics') => readFileSync(join(p.root, taskPath, folder, 'summary.md'), 'utf8')
  };
  return r;
}
const hook = (event, seconds, fields) => ({ kind: 'hook', event, session_id: SESSION, timestamp: at(seconds), ...fields });
const api = (seconds, agent, fields) => ({ kind: 'api_request', event: 'api_request', session_id: SESSION, agent_id: agent, timestamp: at(seconds), request_id: agent + '-' + seconds,
  observed_model: null, observed_effort: null, input_tokens: 10, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 0, duration_ms: 500, ...fields });
/** The Agent-call result hook (PostToolUse) as normalizeHook builds it: requested_* are the Agent tool_input values. */
const agentCall = (seconds, agent, role, fields) => hook('PostToolUse', seconds, { agent_id: agent, agent_type: 'kordrun:' + role, tool_use_id: 'tool-' + agent, result_status: 'completed',
  configured_model: null, configured_effort: null, requested_model: null, requested_effort: null, observed_model: null, models_used: [], runtime_duration_ms: 1000, tool_count: 3, ...fields });
const start = (seconds, agent, role) => hook('SubagentStart', seconds, { agent_id: agent, agent_type: 'kordrun:' + role });
const stop = (seconds, agent, role, effort) => hook('SubagentStop', seconds, { agent_id: agent, agent_type: 'kordrun:' + role, observed_effort: effort });

// One read-only scenario shared by the comparison tests (module-level cleanup; a per-test hook would remove it early).
const cleanups = [];
after(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
let sharedScenario = null;
const shared = () => (sharedScenario ??= scenario({ after: cleanup => cleanups.push(cleanup) }));

/** A configured task with every comparison case: see the per-dispatch expectations below. */
function scenario(t) {
  const r = project(t);
  r.bind();
  // D001/D002: planner, alias sonnet + effort low sent; D002 resumes the same worker (one runtime row).
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan', 'partial');
  r.dispatch('D002', 'W-plan', 'planner');
  r.finish('D002', 'agent-plan');
  // D003: implementer prescribed haiku/max, but opus was sent and an opus model with effort high was observed.
  r.dispatch('D003', 'W-impl', 'implementer');
  r.finish('D003', 'agent-impl');
  // D004: docs-updater with no telemetry at all.
  r.dispatch('D004', 'W-docs', 'docs-updater');
  r.finish('D004', 'agent-docs');
  // D005: definition-supplied full model ID (nothing sent for the model) and a matching observation.
  r.dispatch('D005', 'W-test', 'test-writer');
  r.finish('D005', 'agent-test');
  // D006: inherit, nothing sent, the observed model cannot be compared.
  r.dispatch('D006', 'W-review', 'code-reviewer');
  r.finish('D006', 'agent-review');
  r.events([
    start(1, 'agent-plan', 'planner'),
    agentCall(2, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low', observed_model: 'claude-sonnet-5-5', models_used: ['claude-sonnet-5-5'], configured_model: 'opus', configured_effort: 'high' }),
    api(3, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' }),
    api(4, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' }),
    stop(5, 'agent-plan', 'planner', 'medium'),
    start(11, 'agent-impl', 'implementer'),
    agentCall(12, 'agent-impl', 'implementer', { requested_model: 'opus', requested_effort: 'max', observed_model: 'claude-opus-5-5', models_used: ['claude-opus-5-5'], configured_model: 'haiku', configured_effort: 'max' }),
    api(13, 'agent-impl', { observed_model: 'claude-opus-5-5', observed_effort: 'high' }),
    stop(14, 'agent-impl', 'implementer', 'high'),
    start(21, 'agent-test', 'test-writer'),
    agentCall(22, 'agent-test', 'test-writer', { requested_model: null, requested_effort: 'high', observed_model: FULL_ID, models_used: [FULL_ID], configured_model: FULL_ID, configured_effort: 'high' }),
    api(23, 'agent-test', { observed_model: FULL_ID, observed_effort: 'high' }),
    stop(24, 'agent-test', 'test-writer', 'high'),
    start(31, 'agent-review', 'code-reviewer'),
    agentCall(32, 'agent-review', 'code-reviewer', { requested_model: null, requested_effort: 'xhigh', observed_model: 'claude-opus-5-5', models_used: ['claude-opus-5-5'], configured_model: 'inherit', configured_effort: 'xhigh' }),
    api(33, 'agent-review', { observed_model: 'claude-opus-5-5', observed_effort: 'xhigh' }),
    stop(34, 'agent-review', 'code-reviewer', 'xhigh')
  ]);
  const result = r.exportAll();
  const by = Object.fromEntries(result.report.dispatches.map(item => [item.dispatch_id, item]));
  return { r, result, by, json: r.json(), markdown: r.markdown() };
}

// ---------------------------------------------------------------------------------------------------------------
// Unconfigured and legacy exports are unchanged

// Pinned from tools/workflow/audit-report.mjs at the commit before this task: any change to aggregate(), toCsv() or
// toMarkdown() for a report without dispatches changes one of these.
const PINNED = { report_id: 'ce3d85b0c8f4d2d7a7c4', json: 'e3a7e8b3ec87369d', md: '34478f55c823c5c6', csv: '504b31226852fed0' };
const PINNED_COLUMNS = 'report_id,follow_up_id,measurement,source_generated_at,source_report_id,task_path,session_id,agent_id,scope,query_source,agent_types,configured_models,configured_efforts,'
  + 'requested_models,requested_efforts,observed_models,observed_request_efforts,stop_hook_effort_settings,status,activations,completed_activations,first_observed_at,last_observed_at,'
  + 'observed_span_ms,active_duration_ms,observed_closed_interval_ms,reported_completed_calls,reported_run_duration_ms,reported_tool_count,api_request_count,api_duration_ms,input_tokens,'
  + 'output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens,input_tokens_covered_requests,output_tokens_covered_requests,cache_read_tokens_covered_requests,'
  + 'cache_creation_tokens_covered_requests,duplicate_requests_discarded,conflicting_request_duplicates,requests_without_identity,coverage,warnings,observation_kind';
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const EXPORT_KEYS = ['agents', 'coverage', 'generated_at', 'is_provisional', 'notes', 'provenance', 'report_id', 'schema_version', 'scope', 'summary'];

test('REPORT (fixture) aggregate, CSV and Markdown of a report without dispatches are byte-identical to the pre-task output (pinned report_id)', () => {
  const taskPath = 'docs/tasks/2026-12-03-audit-test';
  const events = [
    { kind: 'hook', event: 'SubagentStart', session_id: 'session-1', agent_id: 'agent-1', timestamp: at(0), agent_type: 'kordrun:planner', configured_model: 'opus', configured_effort: 'high' },
    { kind: 'hook', event: 'PostToolUse', session_id: 'session-1', agent_id: 'agent-1', timestamp: at(1), agent_type: 'kordrun:planner', result_status: 'completed', tool_use_id: 'tool-1',
      requested_model: 'opus', requested_effort: 'high', observed_model: 'claude-opus-5-5', runtime_duration_ms: 900, tool_count: 2 },
    ...[2, 3].map(seconds => ({ kind: 'api_request', event: 'api_request', session_id: 'session-1', agent_id: 'agent-1', timestamp: at(seconds), request_id: 'request-' + seconds,
      observed_model: 'claude-opus-5-5', observed_effort: 'high', input_tokens: 10, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 0, duration_ms: 1000 })),
    { kind: 'hook', event: 'SubagentStop', session_id: 'session-1', agent_id: 'agent-1', timestamp: at(4), observed_effort: 'xhigh' }
  ];
  const report = aggregate(events, [{ session_id: 'session-1', task_path: taskPath, branch: 'feat/audit' }], { taskPath, now: new Date(at(10)) });
  assert.equal(report.report_id, PINNED.report_id);
  assert.equal(hash(JSON.stringify(report)), PINNED.json);
  assert.equal(hash(toMarkdown(report)), PINNED.md);
  assert.equal(hash(toCsv(report)), PINNED.csv);
  assert.equal(Object.hasOwn(report, 'dispatches'), false);
});

test('REPORT (fixture) unconfigured and legacy-only exports have no dispatches, no section and the previous top-level keys', async t => {
  await t.test('unconfigured task with a legacy profile dispatch', sub => {
    const r = project(sub, { bootstrap: true });
    r.bind();
    r.p.write(`${r.taskPath}/agents/D001-prompt.md`, 'Prompt.\n');
    r.record({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-plan', mode: 'new', role: 'kordrun:planner', prompt_path: 'agents/D001-prompt.md', profile: { model: 'opus', effort: 'high' } });
    r.finish('D001', 'agent-plan');
    r.events([agentCall(2, 'agent-plan', 'planner', { requested_model: 'opus', requested_effort: 'high' }), api(3, 'agent-plan', { observed_model: 'claude-opus-5-5', observed_effort: 'high' })]);
    const { report } = r.exportAll();
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(report))).sort(), EXPORT_KEYS);
    assert.equal(Object.hasOwn(r.json(), 'dispatches'), false);
    assert.doesNotMatch(r.markdown(), /Dispatch profiles/);
    assert.equal(toCsv(report).split('\n')[0].replaceAll('"', ''), PINNED_COLUMNS);
  });
  await t.test('a configured task whose dispatches are all legacy records', sub => {
    const r = project(sub, { config: defaultConfig() });
    r.bind();
    writeLegacyDispatch(r, 'D001', 'W-plan', 'kordrun:planner', 'agent-plan');
    r.events([agentCall(2, 'agent-plan', 'planner', { requested_model: 'opus', requested_effort: 'high' }), api(3, 'agent-plan', { observed_model: 'claude-opus-5-5', observed_effort: 'high' })]);
    const { report } = r.exportAll();
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(report))).sort(), EXPORT_KEYS);
    assert.equal(Object.hasOwn(r.json(), 'dispatches'), false);
    assert.doesNotMatch(r.markdown(), /Dispatch profiles/);
  });
});

/** An immutable pre-upgrade record pair written to disk directly (a configured kordrun dispatch with the old `profile`). */
function writeLegacyDispatch(r, id, worker, role, runtimeId) {
  const { p, taskPath } = r;
  const folder = join(p.root, taskPath);
  const existing = p.records(taskPath).length;
  const lf = bytes => createHash('sha256').update(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');
  const put = (sequence, event, path) => writeFileSync(join(folder, 'records', String(sequence).padStart(6, '0') + '.json'), JSON.stringify({
    schema_version: 1, sequence, recorded_at: new Date(Date.UTC(2026, 11, 6, 12, sequence)).toISOString(), event,
    evidence: { path, algorithm: 'sha256-utf8-lf-v1', sha256: lf(readFileSync(join(folder, path))) } }, null, 2) + '\n');
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
  p.write(`${taskPath}/agents/${id}-result.md`, 'Result.\n');
  put(existing + 1, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, runtime_id: null, profile: { model: 'opus', effort: 'high' }, phase: null, group: null,
    dependencies: [], ownership: [], snapshot: null, prompt_path: `agents/${id}-prompt.md`, reason: null }, `agents/${id}-prompt.md`);
  put(existing + 2, { type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, runtime_id: runtimeId }, `agents/${id}-result.md`);
}

// ---------------------------------------------------------------------------------------------------------------
// The section for configured tasks

test('REPORT (fixture) a configured export carries a dispatches array and a Dispatch profiles section; requests are labelled as not proof of cap enforcement', t => {
  const { result, json, markdown, by } = shared();
  assert.ok(Array.isArray(json.dispatches));
  assert.deepEqual(json.dispatches.map(item => item.dispatch_id), ['D001', 'D002', 'D003', 'D004', 'D005', 'D006']);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(result.report))).sort(), [...EXPORT_KEYS, 'dispatches'].sort());
  assert.match(markdown, /## Dispatch profiles/);
  assert.match(markdown, /not proof of cap enforcement/);
  assert.equal(by.D001.observed.requests_label, 'observed requests; not proof of cap enforcement');
  assert.equal(json.report_id, result.report.report_id);
  // The agent rows and the CSV are untouched by the section.
  assert.equal(toCsv(json).split('\n')[0].replaceAll('"', ''), PINNED_COLUMNS);
  assert.ok(!toCsv(json).includes('dispatches'));
});

test('REPORT (fixture) configured, to-send, installed-definition and sent values are separate columns with the mechanism named', t => {
  const { by, markdown } = shared();
  const planner = by.D001;
  assert.deepEqual([planner.mode, planner.worker_id, planner.role, planner.runtime_id, planner.record_sequence > 0], ['new', 'W-plan', 'kordrun:planner', 'agent-plan', true]);
  assert.equal(planner.config_record, 1);
  assert.deepEqual(planner.configured, { model: 'sonnet', effort: 'low', max_turns: 30 });
  assert.deepEqual(planner.to_send, { model: { value: 'sonnet', via: 'parameter' }, effort: { value: 'low', via: 'parameter' }, max_turns: { value: 30, via: 'definition' } });
  assert.deepEqual(planner.installed_definition_file, { model: 'opus', effort: 'high', max_turns: 30 });
  assert.deepEqual(planner.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true });
  assert.deepEqual(planner.observed.models, ['claude-sonnet-5-5']);
  assert.deepEqual(planner.observed.request_efforts, ['low']);
  assert.deepEqual(planner.observed.stop_hook_efforts, ['medium'], 'the stop-hook effort stays separate from the request effort');
  assert.equal(planner.observed.requests, 2);
  assert.equal(by.D005.to_send.model.via, 'definition');
  assert.deepEqual(by.D005.installed_definition_file.model, FULL_ID);
  assert.match(markdown, /To send \(runtime-computed\)/);
  assert.match(markdown, /Installed definition file/);
  assert.match(markdown, /Stop-hook effort/);
  assert.match(markdown, /model sonnet \(parameter\), effort low \(parameter\), maxTurns 30 \(installed definition file\)/);
});

test('REPORT (fixture) sent, observed-model and effort comparisons follow the stated rules and never invent a difference', t => {
  const { by, markdown } = shared();
  assert.deepEqual([by.D001.comparisons.sent_model, by.D001.comparisons.sent_effort], ['sent as prescribed', 'sent as prescribed']);
  assert.equal(by.D001.comparisons.observed_model, 'consistent (alias family)');
  assert.equal(by.D001.comparisons.observed_effort, 'matches');
  // Observed model and effort that differ from what was prescribed are flagged; a sent value that differs too.
  assert.deepEqual([by.D003.comparisons.sent_model, by.D003.comparisons.sent_effort], ['sent differs from prescribed', 'sent as prescribed']);
  assert.equal(by.D003.comparisons.observed_model, 'differs');
  assert.equal(by.D003.comparisons.observed_effort, 'differs');
  assert.deepEqual(by.D003.observed.request_efforts, ['high']);
  assert.deepEqual(by.D003.observed.stop_hook_efforts, ['high']);
  // A definition-supplied model: the hook's null requested_model is consistent, and an exact full ID is compared exactly.
  assert.equal(by.D005.comparisons.sent_model, 'consistent (nothing sent)');
  assert.equal(by.D005.comparisons.sent_effort, 'sent as prescribed');
  assert.equal(by.D005.comparisons.observed_model, 'matches');
  assert.equal(by.D005.comparisons.observed_effort, 'matches');
  // inherit is never comparable.
  assert.equal(by.D006.comparisons.sent_model, 'consistent (nothing sent)');
  assert.equal(by.D006.comparisons.observed_model, 'not comparable (inherit)');
  assert.equal(by.D006.comparisons.observed_effort, 'matches');
  for (const text of ['sent as prescribed', 'sent differs from prescribed', 'consistent (alias family)', 'consistent (nothing sent)', 'not comparable (inherit)', 'differs']) {
    assert.ok(markdown.includes(text), text);
  }
});

test('REPORT (fixture) a sent model on a definition-supplied dispatch, and an exact full-ID mismatch, are flagged', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-test', 'test-writer');
  r.finish('D001', 'agent-test');
  r.events([agentCall(2, 'agent-test', 'test-writer', { requested_model: 'sonnet', requested_effort: 'high', observed_model: 'claude-sonnet-5-5', models_used: ['claude-sonnet-5-5'] }),
    api(3, 'agent-test', { observed_model: 'claude-sonnet-5-5', observed_effort: 'high' })]);
  const [item] = r.exportAll().report.dispatches;
  assert.equal(item.comparisons.sent_model, 'sent differs from prescribed', 'a model was sent although the definition supplies it');
  assert.equal(item.comparisons.observed_model, 'differs', 'an alias-family model is not the exact full ID');
});

test('REPORT (fixture) missing telemetry is "not observed", never a pass or a failure', t => {
  const { by, markdown } = shared();
  const docs = by.D004;
  assert.deepEqual(docs.comparisons, { sent_model: 'not observed', sent_effort: 'not observed', observed_model: 'not observed', observed_effort: 'not observed' });
  assert.deepEqual([docs.observed.requests, docs.sent.agent_call_observed], [null, false]);
  assert.deepEqual(docs.observed.models, []);
  assert.ok(docs.notes.some(note => /no observed agent row/.test(note)), JSON.stringify(docs.notes));
  assert.match(markdown, /not observed/);
  // Without an Agent-call hook, only that comparison is missing: the rest still compare.
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([api(3, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' })]);
  const [only] = r.exportAll().report.dispatches;
  assert.deepEqual([only.comparisons.sent_model, only.comparisons.sent_effort], ['not observed', 'not observed']);
  assert.deepEqual([only.comparisons.observed_model, only.comparisons.observed_effort], ['consistent (alias family)', 'matches']);
});

test('REPORT (fixture) a resume shares its worker row: nothing sent, in effect from the anchor, and the sharing is noted without splitting observations', t => {
  const { by, json, markdown } = shared();
  const resume = by.D002;
  assert.equal(resume.mode, 'resume');
  assert.equal(resume.in_effect_from, 'D001');
  assert.equal(resume.to_send, null);
  assert.deepEqual(resume.in_effect, by.D001.to_send);
  assert.deepEqual([resume.comparisons.sent_model, resume.comparisons.sent_effort], ['not applicable (resume sends nothing)', 'not applicable (resume sends nothing)']);
  assert.equal(resume.comparisons.observed_model, 'consistent (alias family)', 'the in-effect model is the expected one');
  assert.deepEqual(resume.observed, by.D001.observed, 'observations are not split by dispatch or time');
  assert.ok(resume.notes.some(note => /shared with D001/.test(note)));
  assert.ok(by.D001.notes.some(note => /shared with D002/.test(note)));
  assert.match(markdown, /nothing sent \(resume\); in effect from D001/);
  assert.equal(json.agents.filter(row => row.agent_id === 'agent-plan').length, 1, 'one agent row for the shared runtime ID');
});

test('REPORT (fixture) a partial result is reported as partial with the hooks caveat, and the outcome is the recorded one', t => {
  const { by, markdown } = shared();
  assert.equal(by.D001.outcome, 'partial');
  assert.equal(by.D001.outcome_note, 'partial (reported); cap reach not established by hooks');
  assert.equal(by.D002.outcome, 'completed');
  assert.equal(by.D002.outcome_note, null);
  assert.match(markdown, /partial \(reported\); cap reach not established by hooks/);
});

test('REPORT (fixture) the hook-time configured values note appears only when they differ from the recorded configuration', t => {
  const { by, markdown } = shared();
  const note = /hook configured values reflect the resolution at hook time/;
  assert.ok(by.D001.notes.some(item => note.test(item)), 'hook configured opus/high against recorded sonnet/low');
  assert.ok(by.D001.hook_configured.models.includes('opus'));
  assert.ok(!by.D003.notes.some(item => note.test(item)), 'hook configured haiku/max equals the recorded configuration');
  assert.ok(!by.D005.notes.some(item => note.test(item)));
  assert.match(markdown, note);
});

test('REPORT (fixture) warnings, replacement reasons and profile changes are carried into the report', t => {
  const r = project(t, { config: mergeConfig(defaultConfig(), { agents: { profiles: { 'plan-critic': { max_turns: 30 }, planner: { effort: 'low' } } } }) });
  r.bind();
  r.dispatch('D001', 'W-crit', 'plan-critic');
  r.finish('D001', 'agent-crit');
  r.dispatch('D002', 'W-plan', 'planner');
  r.finish('D002', 'agent-plan');
  r.p.commitConfig(mergeConfig(defaultConfig(), { agents: { profiles: { 'plan-critic': { max_turns: 30 }, planner: { effort: 'xhigh' } } } }));
  const resolved = r.p.run(['resume', r.taskPath]);
  assert.equal(resolved.status, 0, resolved.out);
  const replacement = r.dispatch('D003', 'W-plan', 'planner');
  assert.equal(replacement.decision, 'replacement-required');
  r.finish('D003', 'agent-plan-2');
  r.events([api(3, 'agent-plan-2', { observed_model: 'claude-opus-5-5', observed_effort: 'xhigh' })]);
  const dispatches = Object.fromEntries(r.exportAll().report.dispatches.map(item => [item.dispatch_id, item]));
  assert.deepEqual(dispatches.D001.warnings, [{ code: 'max_turns.installed-lower', configured: 30, in_effect: 25 }]);
  assert.deepEqual(dispatches.D001.to_send.max_turns, { value: 25, via: 'definition' });
  assert.equal(dispatches.D001.configured.max_turns, 30);
  assert.equal(dispatches.D003.mode, 'replacement');
  assert.match(dispatches.D003.reason, /profile changed since D002/);
  assert.deepEqual(dispatches.D003.profile_change.map(change => change.field), ['effort']);
  assert.equal(dispatches.D003.comparisons.observed_effort, 'matches');
  const text = r.markdown();
  assert.match(text, /max_turns\.installed-lower/);
  assert.match(text, /reason: profile changed since D002/);
  assert.match(text, /changed effort/);
});

// ---------------------------------------------------------------------------------------------------------------
// Scope, snapshots, degradation

test('REPORT (fixture) a follow-up export covers only the dispatches recorded between that round\'s start and finish', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([agentCall(2, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low' })]);
  const round = (id, session = SESSION) => {
    r.p.write(`${r.taskPath}/follow-ups/${id}/prompt.md`, 'Follow-up.\n');
    r.record({ type: 'follow-up', action: 'start', follow_up_id: id, session_id: session, context_mode: 'continued', prompt_path: `follow-ups/${id}/prompt.md` });
  };
  const end = id => {
    r.p.write(`${r.taskPath}/follow-ups/${id}/evidence.md`, 'Done.\n');
    r.record({ type: 'follow-up', action: 'finish', follow_up_id: id, outcome: 'completed', evidence_path: `follow-ups/${id}/evidence.md` });
  };
  round('F001');
  r.dispatch('D002', 'W-plan', 'planner');
  r.finish('D002', 'agent-plan');
  end('F001');
  round('F002');
  r.dispatch('D003', 'W-plan', 'planner');
  r.finish('D003', 'agent-plan');

  assert.deepEqual(r.exportAll().report.dispatches.map(item => item.dispatch_id), ['D001', 'D002', 'D003'], 'the cumulative export covers every dispatch');
  const first = r.exportAll({ followUp: 'F001' });
  assert.deepEqual(first.report.dispatches.map(item => item.dispatch_id), ['D002'], 'closed round: between its start and finish records');
  assert.deepEqual(r.json('follow-ups/F001/metrics').dispatches.map(item => item.dispatch_id), ['D002']);
  assert.match(r.markdown('follow-ups/F001/metrics'), /Dispatch profiles/);
  const open = r.exportAll({ followUp: 'F002', now: new Date() });
  assert.deepEqual(open.report.dispatches.map(item => item.dispatch_id), ['D003'], 'an open round runs to the end of the records');
});

test('REPORT (fixture) a round without a profile_evidence dispatch has no section even in a configured task', t => {
  const r = project(t, { config: defaultConfig() });
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.p.write(`${r.taskPath}/follow-ups/F001/prompt.md`, 'Follow-up.\n');
  r.record({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: SESSION, context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  r.p.write(`${r.taskPath}/follow-ups/F001/evidence.md`, 'Done.\n');
  r.record({ type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/evidence.md' });
  const { report } = r.exportAll({ followUp: 'F001' });
  assert.equal(Object.hasOwn(report, 'dispatches'), false);
  assert.doesNotMatch(r.markdown('follow-ups/F001/metrics'), /Dispatch profiles/);
});

test('REPORT (fixture) the section is regenerated from the current records on every export and never merged from a saved snapshot', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([agentCall(2, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low' }), api(3, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' })]);
  assert.deepEqual(r.exportAll().report.dispatches.map(item => item.dispatch_id), ['D001']);
  // A stale or forged entry in the saved snapshot must not survive the next export.
  const file = join(r.p.root, r.taskPath, 'metrics/agents.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.dispatches.push({ ...saved.dispatches[0], dispatch_id: 'D099' });
  writeFileSync(file, JSON.stringify(saved, null, 2) + '\n');
  r.dispatch('D002', 'W-plan', 'planner');
  r.finish('D002', 'agent-plan');
  r.events([api(4, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' })]);
  assert.deepEqual(r.exportAll().report.dispatches.map(item => item.dispatch_id), ['D001', 'D002']);
  assert.deepEqual(r.json().dispatches.map(item => item.dispatch_id), ['D001', 'D002']);
});

test('REPORT (fixture) saved-snapshot aggregation and CSV ignore dispatches; snapshots from before this change still load', t => {
  const { r, json } = scenario(t);
  const { dispatches, ...older } = JSON.parse(JSON.stringify(json));
  assert.ok(dispatches.length > 0);
  const withSection = aggregateSaved([{ taskPath: r.taskPath, report: json }], { now: NOW });
  const without = aggregateSaved([{ taskPath: r.taskPath, report: older }], { now: NOW });
  assert.deepEqual(withSection, without);
  assert.equal(Object.hasOwn(withSection, 'dispatches'), false);
  assert.equal(toCsv(json), toCsv(older));
  const saved = exportSaved(r.p.root, { now: NOW, tasksRoot: TASKS_ROOT });
  assert.equal(Object.hasOwn(saved.report, 'dispatches'), false);
  assert.doesNotMatch(readFileSync(join(saved.output, 'saved-summary.md'), 'utf8'), /Dispatch profiles/);
  writeFileSync(join(r.p.root, r.taskPath, 'metrics/agents.json'), JSON.stringify(older, null, 2) + '\n');
  assert.doesNotThrow(() => exportSaved(r.p.root, { now: NOW, tasksRoot: TASKS_ROOT }));
});

test('REPORT (fixture) records that fail verification degrade the export with a note; follow-up exports still fail', t => {
  const r = project(t, { config: defaultConfig() });
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([api(3, 'agent-plan', { observed_model: 'claude-opus-5-5', observed_effort: 'high' })]);
  assert.ok(Array.isArray(r.exportAll().report.dispatches));
  // Tamper with the stored dispatch: its evidence names a configuration record that does not precede it.
  const file = join(r.p.root, r.taskPath, 'records/000002.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(stored.event.type, 'dispatch');
  stored.event.profile_evidence.config_record = 9;
  writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
  const degraded = r.exportAll();
  assert.equal(Object.hasOwn(degraded.report, 'dispatches'), false);
  const note = degraded.report.notes.find(item => item.startsWith('dispatch profiles unavailable: task records failed verification ('));
  assert.ok(note, JSON.stringify(degraded.report.notes));
  assert.match(note, /run record --render to investigate$/);
  assert.equal(note.split('\n').length, 1, 'first line only');
  for (const secret of r.p.absoluteSecrets()) assert.ok(!JSON.stringify(degraded.report.notes).includes(secret), 'the note scrubs the repository path');
  assert.equal(degraded.report.agents.length, 1, 'the telemetry export is still written');
  assert.doesNotMatch(r.markdown(), /Dispatch profiles/);
  assert.deepEqual(r.json().notes, degraded.report.notes);
  // A follow-up export needs verified records, as before.
  assert.throws(() => r.exportAll({ followUp: 'F001' }));
});

test('REPORT (fixture) the runtime report command writes the section for a configured task', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([agentCall(2, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low' }), api(3, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' })]);
  const output = r.p.run(['report', r.taskPath]);
  assert.equal(output.status, 0, output.out);
  assert.deepEqual(r.json().dispatches.map(item => item.dispatch_id), ['D001']);
  assert.match(r.markdown(), /## Dispatch profiles/);
});
