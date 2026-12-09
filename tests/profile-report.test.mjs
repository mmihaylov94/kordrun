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
import { aggregate, aggregateSaved, dispatchProfiles, exportReport, exportSaved, toCsv, toMarkdown } from '../tools/workflow/audit-report.mjs';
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
    // The test writer's prescribed effort is the shared default medium (task 2026-12-09-project-skills-agents-testing, decision 003).
    agentCall(22, 'agent-test', 'test-writer', { requested_model: null, requested_effort: 'medium', observed_model: FULL_ID, models_used: [FULL_ID], configured_model: FULL_ID, configured_effort: 'medium' }),
    api(23, 'agent-test', { observed_model: FULL_ID, observed_effort: 'medium' }),
    stop(24, 'agent-test', 'test-writer', 'medium'),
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
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(result.report))).sort(), [...EXPORT_KEYS, 'dispatches', 'dispatch_shared_runtime'].sort());
  assert.ok(Array.isArray(json.dispatch_shared_runtime), 'always present next to dispatches');
  assert.deepEqual(json.dispatch_shared_runtime.map(entry => entry.runtime_id), ['agent-plan'], 'only the runtime ID used by D001 and D002 is shared');
  assert.match(markdown, /## Dispatch profiles/);
  assert.match(markdown, /not proof of cap enforcement/);
  assert.equal(by.D001.observed.requests_label, 'observed requests; not proof of cap enforcement');
  assert.equal(json.report_id, result.report.report_id);
  // The agent rows and the CSV are untouched by the section.
  assert.equal(toCsv(json).split('\n')[0].replaceAll('"', ''), PINNED_COLUMNS);
  assert.ok(!toCsv(json).includes('dispatches'));
});

test('REPORT (fixture) configured, to-send, installed-definition and sent values are separate columns with the mechanism named', t => {
  const { by, json, markdown } = shared();
  const planner = by.D001;
  assert.deepEqual([planner.mode, planner.worker_id, planner.role, planner.runtime_id, planner.record_sequence > 0], ['new', 'W-plan', 'kordrun:planner', 'agent-plan', true]);
  assert.equal(planner.config_record, 1);
  assert.deepEqual(planner.configured, { model: 'sonnet', effort: 'low', max_turns: 30 });
  assert.deepEqual(planner.to_send, { model: { value: 'sonnet', via: 'parameter' }, effort: { value: 'low', via: 'parameter' }, max_turns: { value: 30, via: 'definition' } });
  assert.deepEqual(planner.installed_definition_file, { model: 'opus', effort: 'high', max_turns: 30 });
  assert.deepEqual(planner.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true });
  // D001 shares its runtime ID with the resume D002: its per-dispatch observations are unknown and the values live once in the shared entry.
  assert.deepEqual([planner.observed.models, planner.observed.request_efforts, planner.observed.stop_hook_efforts, planner.observed.requests], [null, null, null, null]);
  const [entry] = json.dispatch_shared_runtime;
  assert.equal(entry.runtime_id, 'agent-plan');
  assert.deepEqual(entry.observed.models, ['claude-sonnet-5-5']);
  assert.deepEqual(entry.observed.request_efforts, ['low']);
  assert.deepEqual(entry.observed.stop_hook_efforts, ['medium'], 'the stop-hook effort stays separate from the request effort');
  assert.equal(entry.observed.requests, 2);
  // An attributable dispatch keeps all of them per dispatch (D003: its own runtime ID, opus/high observed).
  assert.deepEqual(by.D003.observed.models, ['claude-opus-5-5']);
  assert.deepEqual(by.D003.observed.request_efforts, ['high']);
  assert.deepEqual(by.D003.observed.stop_hook_efforts, ['high']);
  assert.equal(by.D003.observed.requests, 1);
  assert.equal(by.D005.to_send.model.via, 'definition');
  assert.deepEqual(by.D005.installed_definition_file.model, FULL_ID);
  assert.match(markdown, /To send \(runtime-computed\)/);
  assert.match(markdown, /Installed definition file/);
  assert.match(markdown, /Stop-hook effort/);
  assert.match(markdown, /model sonnet \(parameter\), effort low \(parameter\), maxTurns 30 \(installed definition file\)/);
});

test('REPORT (fixture) sent, observed-model and effort comparisons follow the stated rules and never invent a difference', t => {
  const { by, markdown } = shared();
  assert.deepEqual([by.D001.comparisons.sent_model, by.D001.comparisons.sent_effort], ['sent as prescribed', 'sent as prescribed'], 'the hook-sent values stay with the single new dispatch');
  // The original call shares its runtime row with the resume D002: the observed comparisons are unknown, not a pass.
  assert.equal(by.D001.comparisons.observed_model, 'unknown (shared runtime telemetry)');
  assert.equal(by.D001.comparisons.observed_effort, 'unknown (shared runtime telemetry)');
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
  for (const text of ['sent as prescribed', 'sent differs from prescribed', 'unknown (shared runtime telemetry)', 'consistent (nothing sent)', 'not comparable (inherit)', 'differs']) {
    assert.ok(markdown.includes(text), text);
  }
  // The alias-family rule is still exercised, on an attributable single-dispatch call.
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events(originalCall());
  const [only] = r.exportAll().report.dispatches;
  assert.equal(only.observation_attribution, 'dispatch');
  assert.deepEqual([only.comparisons.observed_model, only.comparisons.observed_effort], ['consistent (alias family)', 'matches']);
  assert.match(r.markdown(), /consistent \(alias family\)/);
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

test('REPORT (fixture) missing telemetry is "unknown" for the observed values and "not observed" for the hook-sent values, never a pass or a failure', t => {
  const { by, json, markdown } = shared();
  const docs = by.D004;
  assert.deepEqual(docs.comparisons, { sent_model: 'not observed', sent_effort: 'not observed', observed_model: 'unknown (no attributable telemetry)', observed_effort: 'unknown (no attributable telemetry)' });
  assert.deepEqual([docs.observed.requests, docs.sent.agent_call_observed], [null, false]);
  assert.deepEqual([docs.observed.models, docs.observed.request_efforts, docs.observed.stop_hook_efforts], [null, null, null], 'null is unknown; there is no row to have seen nothing in');
  assert.equal(docs.observation_attribution, 'not_joined');
  assert.ok(docs.notes.some(note => /no observed agent row/.test(note)), JSON.stringify(docs.notes));
  assert.ok(!json.dispatch_shared_runtime.some(entry => entry.dispatch_ids.includes('D004')), 'an unjoined dispatch is not a shared-runtime entry');
  assert.match(markdown, /not observed/);
  assert.ok(linesOf(markdown, 'D004').join('\n').includes('unknown (no attributable telemetry)'));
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
  const entry = json.dispatch_shared_runtime.find(item => item.runtime_id === 'agent-plan');
  const resume = by.D002;
  assert.equal(resume.mode, 'resume');
  assert.equal(resume.in_effect_from, 'D001');
  assert.equal(resume.to_send, null);
  assert.deepEqual(resume.in_effect, by.D001.to_send);
  assert.deepEqual([resume.comparisons.sent_model, resume.comparisons.sent_effort], ['not applicable (resume sends nothing)', 'not applicable (resume sends nothing)']);
  // The in-effect model is expected, but what ran is unknown: the shared row is not split and not copied to either dispatch.
  assert.equal(resume.comparisons.observed_model, 'unknown (shared runtime telemetry)');
  assert.equal(resume.comparisons.observed_effort, 'unknown (shared runtime telemetry)');
  assert.deepEqual(resume.observed, by.D001.observed, 'neither dispatch is given any observation');
  assert.deepEqual([resume.observed.models, resume.observed.requests], [null, null]);
  assert.deepEqual(entry.dispatch_ids, ['D001', 'D002']);
  assert.deepEqual([entry.observed.models, entry.observed.requests], [['claude-sonnet-5-5'], 2], 'the shared values are reported once');
  assert.ok(resume.notes.some(note => /runtime ID shared with D001/.test(note) && /Shared runtime telemetry/.test(note)), JSON.stringify(resume.notes));
  assert.ok(by.D001.notes.some(note => /runtime ID shared with D002/.test(note) && /Shared runtime telemetry/.test(note)), JSON.stringify(by.D001.notes));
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
  const { by, json } = shared();
  const note = /hook configured values reflect the resolution at hook time/;
  // D001 shares its runtime row: the hook-configured opus/high is shared evidence, reported once, not a per-dispatch value.
  assert.equal(by.D001.hook_configured, null);
  assert.ok(!by.D001.notes.some(item => note.test(item)), 'no per-dispatch note for a shared row');
  const entry = json.dispatch_shared_runtime.find(item => item.runtime_id === 'agent-plan');
  assert.ok(entry.hook_configured.models.includes('opus'), JSON.stringify(entry.hook_configured));
  assert.ok(entry.hook_configured.efforts.includes('high'), JSON.stringify(entry.hook_configured));
  assert.ok(!by.D003.notes.some(item => note.test(item)), 'hook configured haiku/max equals the recorded configuration');
  assert.ok(!by.D005.notes.some(item => note.test(item)));
  // The note itself is still produced for an attributable dispatch: hook configured opus/high against recorded sonnet/low.
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events([start(1, 'agent-plan', 'planner'),
    agentCall(2, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low', observed_model: 'claude-sonnet-5-5', models_used: ['claude-sonnet-5-5'], configured_model: 'opus', configured_effort: 'high' }),
    api(3, 'agent-plan', { observed_model: 'claude-sonnet-5-5', observed_effort: 'low' })]);
  const [only] = r.exportAll().report.dispatches;
  assert.equal(only.observation_attribution, 'dispatch');
  assert.ok(only.notes.some(item => note.test(item)), JSON.stringify(only.notes));
  assert.deepEqual(only.hook_configured, { models: ['opus'], efforts: ['high'] });
  assert.match(r.markdown(), note);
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

// ---------------------------------------------------------------------------------------------------------------
// F001 F2: shared runtime telemetry is shared evidence, never a per-dispatch observation

const UNKNOWN_SHARED = 'unknown (shared runtime telemetry)';
const UNKNOWN_NONE = 'unknown (no attributable telemetry)';
const byId = report => Object.fromEntries(report.dispatches.map(item => [item.dispatch_id, item]));
/** The Markdown table lines of one dispatch (both Dispatch profiles tables start with the dispatch ID). */
const linesOf = (markdown, id) => markdown.split('\n').filter(line => line.startsWith(`| ${id} |`));
const cellsOf = line => line.slice(1, -1).split(' | ').map(cell => cell.trim());
/** From a heading matching `heading` to the next heading of any level (or the end). */
function sectionOf(markdown, heading) {
  const start = markdown.search(heading);
  if (start < 0) return '';
  const rest = markdown.slice(start + 1);
  const next = rest.search(/\n#{1,6} /);
  return next < 0 ? markdown.slice(start) : markdown.slice(start, start + 1 + next);
}
const SHARED_HEADING = /^#{2,4} Shared runtime telemetry/m;
const MODEL = 'claude-sonnet-5-5';
/** The telemetry of one original planner call: one start, the Agent-call hook, two API requests and a stop. */
const originalCall = (agent = 'agent-plan') => [
  start(1, agent, 'planner'),
  agentCall(2, agent, 'planner', { requested_model: 'sonnet', requested_effort: 'low', observed_model: MODEL, models_used: [MODEL], configured_model: 'sonnet', configured_effort: 'low' }),
  api(3, agent, { observed_model: MODEL, observed_effort: 'low' }),
  api(4, agent, { observed_model: MODEL, observed_effort: 'low' }),
  stop(5, agent, 'planner', 'medium')
];
/** D001 (new planner call) and D002 (a resume of the same worker, therefore of the same runtime ID); telemetry exists for D001's call only. */
function resumedPlanner(t, { finishResume }) {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  const resume = r.dispatch('D002', 'W-plan', 'planner');
  assert.equal(resume.decision, 'resume');
  if (finishResume) r.finish('D002', 'agent-plan');
  r.events(originalCall());
  r.exportAll();
  return r;
}
const NULL_OBSERVATIONS = { models: null, request_efforts: null, stop_hook_efforts: null, requests: null };
function assertUnattributed(item, comparison = UNKNOWN_SHARED, attribution = 'shared_runtime') {
  const id = item.dispatch_id;
  assert.deepEqual({ models: item.observed.models, request_efforts: item.observed.request_efforts, stop_hook_efforts: item.observed.stop_hook_efforts, requests: item.observed.requests },
    NULL_OBSERVATIONS, `${id}: null means unknown, an empty array would mean joined but nothing seen`);
  assert.deepEqual([item.comparisons.observed_model, item.comparisons.observed_effort], [comparison, comparison], id);
  if (attribution === 'shared_runtime') assert.equal(item.hook_configured, null, `${id}: hook-configured values are runtime telemetry too`);
  assert.equal(item.observation_attribution, attribution, id);
}

test('F001 F2 (a) (fixture) a recorded resume that never ran does not inherit the original call\'s model, effort or requests (JSON and Markdown)', t => {
  const r = resumedPlanner(t, { finishResume: false });
  const json = r.json(), markdown = r.markdown();
  const by = byId(json);
  assert.equal(by.D002.mode, 'resume');
  assert.equal(by.D002.outcome, null, 'no result was recorded for the resume');
  assertUnattributed(by.D002);
  assert.ok(!JSON.stringify(by.D002).includes(MODEL), 'no observed model of the original call appears on the resume row');
  assert.ok(!by.D002.sent.models?.length && !by.D002.sent.efforts?.length, 'a resume sends nothing; the original call\'s sent values are not copied');
  assert.equal(by.D002.comparisons.sent_model, 'not applicable (resume sends nothing)');
  // The original dispatch shares the runtime ID with the resume, so its row is not attributable either.
  assertUnattributed(by.D001);
  assert.deepEqual(by.D001.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true }, 'hook-sent values stay with the single new dispatch');
  assert.deepEqual([by.D001.comparisons.sent_model, by.D001.comparisons.sent_effort], ['sent as prescribed', 'sent as prescribed']);

  // The shared evidence stays visible, once.
  assert.equal(json.dispatch_shared_runtime.length, 1);
  const [shared] = json.dispatch_shared_runtime;
  assert.equal(shared.runtime_id, 'agent-plan');
  assert.deepEqual(shared.dispatch_ids, ['D001', 'D002']);
  assert.deepEqual(shared.observed.models, [MODEL]);
  assert.deepEqual(shared.observed.request_efforts, ['low']);
  assert.deepEqual(shared.observed.stop_hook_efforts, ['medium']);
  assert.equal(shared.observed.requests, 2);
  assert.equal(json.agents.filter(row => row.scope === 'agent' && row.agent_id === 'agent-plan').length, 1);

  // Markdown: the resume's rows carry no observation, the shared table carries it.
  const rows = linesOf(markdown, 'D002').join('\n');
  assert.ok(rows.includes(UNKNOWN_SHARED), rows);
  assert.doesNotMatch(rows, new RegExp(MODEL + '|matches|consistent \\(alias family\\)'));
  const table = sectionOf(markdown, SHARED_HEADING);
  assert.ok(table, 'a Shared runtime telemetry section');
  assert.ok(table.includes('agent-plan') && table.includes('D001, D002') && table.includes(MODEL), table);
});

test('F001 F2 (b) (fixture) a completed resume with telemetry only for the original call shows unknown observations and comparisons, never an effort match', t => {
  const r = resumedPlanner(t, { finishResume: true });
  const json = r.json(), markdown = r.markdown();
  const by = byId(json);
  assert.equal(by.D002.outcome, 'completed', 'a recorded completion alone does not establish what ran');
  assertUnattributed(by.D002);
  assertUnattributed(by.D001);
  for (const item of [by.D001, by.D002]) {
    assert.ok(!['matches', 'consistent (alias family)', 'differs'].includes(item.comparisons.observed_model), item.dispatch_id);
    assert.ok(!['matches', 'differs'].includes(item.comparisons.observed_effort), item.dispatch_id);
  }
  assert.deepEqual(json.dispatch_shared_runtime.map(entry => [entry.runtime_id, entry.dispatch_ids]), [['agent-plan', ['D001', 'D002']]]);
  // The configured, to-send and installed values are unchanged by the attribution rule.
  assert.deepEqual(by.D001.to_send.effort, { value: 'low', via: 'parameter' });
  assert.deepEqual(by.D002.in_effect, by.D001.to_send);
  assert.deepEqual(by.D002.configured, { model: 'sonnet', effort: 'low', max_turns: 30 });
  for (const id of ['D001', 'D002']) {
    const rows = linesOf(markdown, id).join('\n');
    assert.ok(rows.includes(UNKNOWN_SHARED), id);
    assert.doesNotMatch(rows, new RegExp(MODEL + '|matches|consistent \\(alias family\\)'), id);
  }
  assert.match(sectionOf(markdown, SHARED_HEADING), new RegExp(MODEL));
});

test('F001 F2 (c) (fixture) a call whose runtime ID belongs to one dispatch keeps its observations, comparisons and hook values', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.events(originalCall());
  r.exportAll();
  const json = r.json(), markdown = r.markdown();
  const item = byId(json).D001;
  assert.equal(item.observation_attribution, 'dispatch');
  assert.deepEqual(item.observed.models, [MODEL]);
  assert.deepEqual(item.observed.request_efforts, ['low']);
  assert.deepEqual(item.observed.stop_hook_efforts, ['medium'], 'the stop-hook effort stays separate from the request effort');
  assert.equal(item.observed.requests, 2);
  assert.deepEqual(item.hook_configured, { models: ['sonnet'], efforts: ['low'] });
  assert.deepEqual(item.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true });
  assert.deepEqual(item.comparisons, { sent_model: 'sent as prescribed', sent_effort: 'sent as prescribed', observed_model: 'consistent (alias family)', observed_effort: 'matches' });
  assert.deepEqual(json.dispatch_shared_runtime, []);
  const rows = linesOf(markdown, 'D001').join('\n');
  assert.ok(rows.includes(MODEL) && rows.includes('consistent (alias family)') && rows.includes('matches'), rows);
  assert.ok(!markdown.includes(UNKNOWN_SHARED));
});

test('F001 F2 (d) (fixture) shared request counts are reported once: the attributable dispatch counts plus the shared counts equal the agent-row total', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.dispatch('D002', 'W-plan', 'planner');
  r.finish('D002', 'agent-plan');
  r.dispatch('D003', 'W-impl', 'implementer');
  r.finish('D003', 'agent-impl');
  r.events([...originalCall(),
    start(11, 'agent-impl', 'implementer'),
    agentCall(12, 'agent-impl', 'implementer', { requested_model: 'haiku', requested_effort: 'max', observed_model: 'claude-haiku-5-5', models_used: ['claude-haiku-5-5'], configured_model: 'haiku', configured_effort: 'max' }),
    api(13, 'agent-impl', { observed_model: 'claude-haiku-5-5', observed_effort: 'max' }),
    stop(14, 'agent-impl', 'implementer', 'max')]);
  r.exportAll();
  const json = r.json(), markdown = r.markdown();
  const by = byId(json);
  assert.equal(by.D003.observation_attribution, 'dispatch');
  assert.equal(by.D003.observed.requests, 1);
  assert.deepEqual([by.D001.observed.requests, by.D002.observed.requests], [null, null]);
  const rowTotal = json.agents.filter(row => row.scope === 'agent').reduce((sum, row) => sum + row.api_request_count, 0);
  assert.equal(rowTotal, 3);
  const perDispatch = json.dispatches.reduce((sum, item) => sum + (item.observed.requests ?? 0), 0);
  const shared = json.dispatch_shared_runtime.reduce((sum, entry) => sum + entry.observed.requests, 0);
  assert.equal(perDispatch + shared, rowTotal, 'no request is counted twice and none is lost');
  assert.deepEqual(json.dispatch_shared_runtime.map(entry => [entry.runtime_id, entry.observed.requests]), [['agent-plan', 2]]);
  // Markdown: the shared table holds the count once; the dispatch rows do not repeat it.
  const table = sectionOf(markdown, SHARED_HEADING).split('\n').filter(line => line.includes('agent-plan'));
  assert.equal(table.length, 1, 'one shared-runtime row');
  assert.ok(cellsOf(table[0]).includes('2'), table[0]);
  for (const id of ['D001', 'D002']) {
    for (const line of linesOf(markdown, id)) assert.ok(!cellsOf(line).includes('2'), line);
  }
  assert.ok(linesOf(markdown, 'D003').some(line => cellsOf(line).includes('1')));
});

/** Start (and optionally end) a recorded follow-up round on a project. */
function startRound(r, id) {
  r.p.write(`${r.taskPath}/follow-ups/${id}/prompt.md`, 'Follow-up.\n');
  r.record({ type: 'follow-up', action: 'start', follow_up_id: id, session_id: SESSION, context_mode: 'continued', prompt_path: `follow-ups/${id}/prompt.md` });
}
/** Seconds after BASE that correspond to "now plus offset": follow-up windows use the real recording clock. */
const live = offset => (Date.now() - BASE) / 1000 + offset;

test('F001 F2 (e) (fixture) a follow-up export of a resume whose runtime ID an earlier dispatch also used treats it as shared, with or without in-window telemetry', async t => {
  const rounds = (sub, windowEvents) => {
    const r = project(sub);
    r.bind();
    r.dispatch('D001', 'W-plan', 'planner');
    r.finish('D001', 'agent-plan');
    r.events(originalCall()); // before the round: outside its window
    startRound(r, 'F001');
    const resume = r.dispatch('D002', 'W-plan', 'planner');
    assert.equal(resume.decision, 'resume');
    r.finish('D002', 'agent-plan');
    r.events(windowEvents());
    const exported = r.exportAll({ followUp: 'F001', now: new Date(Date.now() + 60_000) });
    assert.deepEqual(exported.report.dispatches.map(item => item.dispatch_id), ['D002'], 'only the resume is in scope');
    return { r, json: r.json('follow-ups/F001/metrics'), markdown: r.markdown('follow-ups/F001/metrics') };
  };
  await t.test('no telemetry inside the window', sub => {
    const { json, markdown } = rounds(sub, () => []);
    const [item] = json.dispatches;
    assertUnattributed(item);
    assert.ok(linesOf(markdown, 'D002').join('\n').includes(UNKNOWN_SHARED));
  });
  await t.test('telemetry for the shared runtime ID inside the window', sub => {
    const { json, markdown } = rounds(sub, () => [api(live(1), 'agent-plan', { observed_model: MODEL, observed_effort: 'low', request_id: 'in-window' })]);
    const [item] = json.dispatches;
    assertUnattributed(item);
    assert.ok(!JSON.stringify(item).includes(MODEL));
    const entry = json.dispatch_shared_runtime.find(candidate => candidate.runtime_id === 'agent-plan');
    assert.ok(entry, JSON.stringify(json.dispatch_shared_runtime));
    assert.ok(entry.dispatch_ids.includes('D002'));
    assert.deepEqual(entry.observed.models, [MODEL]);
    assert.equal(entry.observed.requests, 1);
    const rows = linesOf(markdown, 'D002').join('\n');
    assert.ok(rows.includes(UNKNOWN_SHARED), rows);
    assert.doesNotMatch(rows, new RegExp(MODEL + '|matches'));
    assert.match(sectionOf(markdown, SHARED_HEADING), new RegExp(MODEL));
  });
});

test('F001 F2 (f) (fixture) when several new or replacement dispatches share one runtime ID (historical data), the hook-sent values are unknown as well', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  r.p.commitConfig(mergeConfig(CONFIG, { agents: { profiles: { planner: { effort: 'xhigh' } } } }));
  assert.equal(r.p.run(['resume', r.taskPath]).status, 0);
  assert.equal(r.dispatch('D002', 'W-plan', 'planner').decision, 'replacement-required');
  r.finish('D002', 'agent-plan-2');
  // The pre-fix shape: the stored replacement result reused the original runtime ID.
  const sequence = r.p.records(r.taskPath).find(record => record.event.type === 'result' && record.event.dispatch_id === 'D002').sequence;
  const file = join(r.p.root, r.taskPath, 'records', String(sequence).padStart(6, '0') + '.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  stored.event.runtime_id = 'agent-plan';
  writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
  r.events(originalCall());
  r.exportAll();
  const json = r.json();
  const by = byId(json);
  for (const id of ['D001', 'D002']) {
    assertUnattributed(by[id]);
    assert.equal(by[id].sent.models, null, `${id}: which call sent what cannot be told`);
    assert.equal(by[id].sent.efforts, null, id);
    assert.match(by[id].comparisons.sent_model, /^unknown/, id);
    assert.match(by[id].comparisons.sent_effort, /^unknown/, id);
  }
  assert.deepEqual(json.dispatch_shared_runtime.map(entry => [entry.runtime_id, entry.dispatch_ids]), [['agent-plan', ['D001', 'D002']]]);
  assert.equal(by.D002.mode, 'replacement');
});

test('F001 F2 (g) (fixture) a dispatch without a runtime ID or without an observed row has unknown observations and keeps its join notes', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', null); // the result did not report a runtime ID
  r.dispatch('D002', 'W-impl', 'implementer');
  r.finish('D002', 'agent-impl'); // a runtime ID, but no telemetry at all for it
  r.events([...originalCall('agent-other')]);
  r.exportAll();
  const json = r.json(), markdown = r.markdown();
  const by = byId(json);
  for (const id of ['D001', 'D002']) {
    assertUnattributed(by[id], UNKNOWN_NONE, 'not_joined');
    assert.ok(linesOf(markdown, id).join('\n').includes(UNKNOWN_NONE), id);
  }
  // D-37: a dispatch without a runtime ID cannot be joined to the Agent-call hook, so what it sent is unknown (null), not "nothing seen".
  assert.deepEqual(by.D001.sent, { models: null, efforts: null, agent_call_observed: null });
  assert.deepEqual([by.D001.comparisons.sent_model, by.D001.comparisons.sent_effort], [UNKNOWN_NONE, UNKNOWN_NONE]);
  // A runtime ID with no observed row stays "not observed": the join key exists, nothing was seen.
  assert.deepEqual(by.D002.sent, { models: [], efforts: [], agent_call_observed: false });
  assert.deepEqual([by.D002.comparisons.sent_model, by.D002.comparisons.sent_effort], ['not observed', 'not observed'], 'hook-sent comparisons are unchanged');
  assert.ok(by.D001.notes.some(note => /runtime ID not recorded/.test(note)), JSON.stringify(by.D001.notes));
  assert.ok(by.D002.notes.some(note => /no observed agent row/.test(note)), JSON.stringify(by.D002.notes));
  assert.deepEqual(json.dispatch_shared_runtime, []);
});

// ---------------------------------------------------------------------------------------------------------------
// F001 repair round 1 (m2, m3)

test('F001 R1 m2 (fixture) a resume is never attributable, even when it is the only dispatch with a recorded runtime ID (the original call has none)', t => {
  const r = project(t);
  r.bind();
  // A configured kordrun dispatch makes the section appear; the worker under test uses a non-kordrun role (no profile evidence).
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  const general = (id, mode) => {
    r.p.write(`${r.taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
    r.record({ type: 'dispatch', dispatch_id: id, worker_id: 'W-gen', mode, role: 'reviewer-x', prompt_path: `agents/${id}-prompt.md` });
  };
  general('D002', 'new');
  r.finish('D002', null); // neither the dispatch nor its result recorded a runtime ID
  general('D003', 'resume');
  r.finish('D003', 'agent-gen'); // the resume's result carries R
  r.events(originalCall('agent-gen')); // telemetry exists for R: it belongs to the original call that nobody linked to R
  r.exportAll();
  const json = r.json(), markdown = r.markdown();
  const by = byId(json);
  assert.deepEqual([by.D003.mode, by.D003.runtime_id, by.D003.profile_evidence], ['resume', 'agent-gen', false]);
  assert.deepEqual([by.D003.observed.models, by.D003.observed.request_efforts, by.D003.observed.stop_hook_efforts, by.D003.observed.requests], [null, null, null, null]);
  assert.equal(by.D003.hook_configured, null);
  assert.equal(by.D003.observation_attribution, 'shared_runtime');
  assert.ok(!JSON.stringify(by.D003).includes(MODEL), 'the original call\'s model is not copied to the resume');
  assert.equal(by.D002.observation_attribution, 'not_joined', 'the original dispatch has no runtime ID to join on');
  // The row is reported once, as shared evidence listing the resume.
  assert.equal(json.dispatch_shared_runtime.length, 1);
  const [entry] = json.dispatch_shared_runtime;
  assert.equal(entry.runtime_id, 'agent-gen');
  assert.ok(entry.dispatch_ids.includes('D003'), JSON.stringify(entry.dispatch_ids));
  assert.deepEqual(entry.observed.models, [MODEL]);
  assert.equal(entry.observed.requests, 2);
  // Markdown: unknown on the resume rows, the values in the shared table.
  const rows = linesOf(markdown, 'D003').join('\n');
  assert.match(rows, /unknown/);
  assert.ok(!rows.includes(MODEL), rows);
  const table = sectionOf(markdown, SHARED_HEADING);
  assert.ok(table.includes('agent-gen') && table.includes('D003') && table.includes(MODEL), table);
  assert.ok(cellsOf(table.split('\n').find(line => line.includes('agent-gen'))).includes('2'));
});

test('F001 R1 m3 (fixture) a resume still reports "nothing sent" from the mechanism, not from an observation', t => {
  const r = resumedPlanner(t, { finishResume: true });
  const json = r.json(), markdown = r.markdown();
  const resume = byId(json).D002;
  assert.deepEqual(resume.sent, { models: [], efforts: [], agent_call_observed: false });
  assert.deepEqual([resume.comparisons.sent_model, resume.comparisons.sent_effort], ['not applicable (resume sends nothing)', 'not applicable (resume sends nothing)']);
  assert.ok(linesOf(markdown, 'D002').join('\n').includes('nothing sent (resume)'));
  // The original call keeps its hook-sent values (its runtime ID is recorded and the Agent-call hook is joined).
  assert.deepEqual(byId(json).D001.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true });
});

test('F001 R1 m3 (fixture) a non-resume dispatch without a runtime ID has unknown hook-sent values in JSON and Markdown', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', null);
  r.events(originalCall('agent-other'));
  r.exportAll();
  const item = byId(r.json()).D001;
  assert.deepEqual(item.sent, { models: null, efforts: null, agent_call_observed: null });
  assert.deepEqual([item.comparisons.sent_model, item.comparisons.sent_effort], [UNKNOWN_NONE, UNKNOWN_NONE]);
  const rows = linesOf(r.markdown(), 'D001').join('\n');
  assert.ok(rows.includes(UNKNOWN_NONE), rows);
  assert.ok(!cellsOf(linesOf(r.markdown(), 'D001')[0]).includes('not observed'), 'the Sent (hook) cell does not claim "not observed"');
});

// ---------------------------------------------------------------------------------------------------------------
// F002: an automatic continuation (two activations under one runtime ID, no dispatch record for the second)

/**
 * O6: the original call (start, stop, the Agent call's PostToolUse with what was sent) and, much later, a second
 * SubagentStart for the same agent ID with nothing recorded for it; the only API requests come after that second start.
 */
const continued = (agent = 'agent-plan', requests = 3, { first = [1, 3, 4], second = [20, 30], requestAt = 21 } = {}) => [
  start(first[0], agent, 'planner'),
  stop(first[1], agent, 'planner', 'medium'),
  agentCall(first[2], agent, 'planner', { requested_model: 'sonnet', requested_effort: 'low', configured_model: 'sonnet', configured_effort: 'low' }),
  start(second[0], agent, 'planner'),
  ...Array.from({ length: requests }, (_, index) => api(requestAt + index, agent, { observed_model: MODEL, observed_effort: 'low' })),
  stop(second[1], agent, 'planner', 'medium')
];
const agentRow = (json, id) => json.agents.find(row => row.scope === 'agent' && row.agent_id === id);

test('F002 (a) (fixture) an automatic continuation under one runtime ID is shared runtime telemetry, not the original dispatch\'s observation (JSON and Markdown)', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan', 'partial');
  r.events(continued());
  r.exportAll();
  const json = r.json(), markdown = r.markdown();
  const item = byId(json).D001;
  assert.equal(agentRow(json, 'agent-plan').activations, 2, 'the fixture has two activations and three requests, all after the second start');
  assert.equal(agentRow(json, 'agent-plan').api_request_count, 3);
  assert.deepEqual([item.mode, item.outcome], ['new', 'partial']);
  // Observations: unknown, with the shared values reported once.
  assert.deepEqual([item.observed.models, item.observed.request_efforts, item.observed.stop_hook_efforts, item.observed.requests], [null, null, null, null]);
  assert.equal(item.hook_configured, null);
  assert.deepEqual([item.comparisons.observed_model, item.comparisons.observed_effort], [UNKNOWN_SHARED, UNKNOWN_SHARED]);
  assert.equal(item.observation_attribution, 'shared_runtime');
  assert.equal(item.lifecycle_activations, 2);
  // D-31: what the original Agent call sent stays with the single new dispatch.
  assert.deepEqual(item.sent, { models: ['sonnet'], efforts: ['low'], agent_call_observed: true });
  assert.deepEqual([item.comparisons.sent_model, item.comparisons.sent_effort], ['sent as prescribed', 'sent as prescribed']);
  assert.ok(!JSON.stringify(item.observed).includes(MODEL));
  // No dispatch record is manufactured for the continuation.
  assert.deepEqual(json.dispatches.map(entry => entry.dispatch_id), ['D001']);
  assert.equal(json.dispatch_shared_runtime.length, 1);
  const [entry] = json.dispatch_shared_runtime;
  assert.equal(entry.runtime_id, 'agent-plan');
  assert.deepEqual(entry.dispatch_ids, ['D001']);
  assert.equal(entry.activations, 2);
  assert.deepEqual([entry.observed.models, entry.observed.request_efforts, entry.observed.requests], [[MODEL], ['low'], 3], 'the request count appears once, in the shared entry');
  assert.match(entry.note, /continuation/i);
  // Markdown: the dispatch rows say unknown and carry no model or match; the shared table has the runtime ID and the activation count.
  const rows = linesOf(markdown, 'D001').join('\n');
  assert.ok(rows.includes(UNKNOWN_SHARED), rows);
  assert.doesNotMatch(rows, new RegExp(MODEL + '|matches|consistent \\(alias family\\)'));
  const table = sectionOf(markdown, SHARED_HEADING);
  const line = table.split('\n').find(candidate => candidate.includes('agent-plan'));
  assert.ok(line, table);
  assert.ok(cellsOf(line).includes('2'), 'the activation count: ' + line);
  assert.ok(cellsOf(line).includes('3'), 'the request count, once: ' + line);
  assert.ok(table.includes(MODEL));
});

test('F002 (b) (fixture) a single activation stays attributable to its dispatch with its values and comparisons; without lifecycle evidence it stays attributable with a limitation note', async t => {
  await t.test('one start/stop pair with requests', sub => {
    const r = project(sub);
    r.bind();
    r.dispatch('D001', 'W-plan', 'planner');
    r.finish('D001', 'agent-plan');
    r.events(originalCall());
    r.exportAll();
    const json = r.json(), markdown = r.markdown();
    const item = byId(json).D001;
    assert.equal(agentRow(json, 'agent-plan').activations, 1);
    assert.equal(item.lifecycle_activations, 1);
    assert.equal(item.observation_attribution, 'dispatch');
    assert.deepEqual([item.observed.models, item.observed.request_efforts, item.observed.stop_hook_efforts, item.observed.requests], [[MODEL], ['low'], ['medium'], 2]);
    assert.deepEqual(item.hook_configured, { models: ['sonnet'], efforts: ['low'] });
    assert.deepEqual([item.comparisons.observed_model, item.comparisons.observed_effort], ['consistent (alias family)', 'matches']);
    assert.deepEqual(json.dispatch_shared_runtime, []);
    assert.ok(linesOf(markdown, 'D001').join('\n').includes(MODEL));
  });
  await t.test('requests but no lifecycle hooks at all', sub => {
    const r = project(sub);
    r.bind();
    r.dispatch('D001', 'W-plan', 'planner');
    r.finish('D001', 'agent-plan');
    r.events([api(3, 'agent-plan', { observed_model: MODEL, observed_effort: 'low' })]);
    r.exportAll();
    const item = byId(r.json()).D001;
    assert.equal(item.lifecycle_activations, null, 'no lifecycle evidence is null, not zero');
    assert.equal(item.observation_attribution, 'dispatch', 'a continuation cannot be ruled out, but nothing shows one: a limitation, not a downgrade');
    assert.deepEqual(item.observed.models, [MODEL]);
    assert.ok(item.notes.some(note => /lifecycle evidence/i.test(note)), JSON.stringify(item.notes));
    assert.deepEqual(r.json().dispatch_shared_runtime, []);
  });
});

test('F002 (c) (fixture) a shared entry with a recorded resume carries the observed activation count, counting a continuation as well', async t => {
  const resumed = (sub, events) => {
    const r = project(sub);
    r.bind();
    r.dispatch('D001', 'W-plan', 'planner');
    r.finish('D001', 'agent-plan');
    r.dispatch('D002', 'W-plan', 'planner');
    r.finish('D002', 'agent-plan');
    r.events(events);
    r.exportAll();
    return r.json();
  };
  await t.test('one activation', sub => {
    const json = resumed(sub, originalCall());
    const [entry] = json.dispatch_shared_runtime;
    assert.deepEqual([entry.runtime_id, entry.dispatch_ids, entry.activations, entry.observed.requests], ['agent-plan', ['D001', 'D002'], 1, 2]);
    assert.deepEqual(json.dispatches.map(item => item.lifecycle_activations), [1, 1]);
    assert.ok(json.dispatches.every(item => item.observation_attribution === 'shared_runtime'));
  });
  await t.test('a recorded resume and an automatic continuation', sub => {
    const json = resumed(sub, continued());
    const [entry] = json.dispatch_shared_runtime;
    assert.deepEqual([entry.dispatch_ids, entry.activations, entry.observed.requests], [['D001', 'D002'], 2, 3]);
    assert.deepEqual(json.dispatches.map(item => item.lifecycle_activations), [2, 2]);
  });
});

test('F002 (d) (fixture) a follow-up window cannot hide an earlier activation: sharing and the activation count are task-wide, request counts stay in the window', t => {
  // The in-scope dispatch is a resume recorded inside the round (D002). A new dispatch cannot honestly be recorded inside the round
  // for an activation that ran before it, and no dispatch is manufactured for the continuation.
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  // Before the round (outside its window): the first activation, its Agent call and one request.
  r.events([start(1, 'agent-plan', 'planner'), api(2, 'agent-plan', { observed_model: MODEL, observed_effort: 'low' }),
    stop(3, 'agent-plan', 'planner', 'medium'), agentCall(4, 'agent-plan', 'planner', { requested_model: 'sonnet', requested_effort: 'low', configured_model: 'sonnet', configured_effort: 'low' })]);
  startRound(r, 'F001');
  assert.equal(r.dispatch('D002', 'W-plan', 'planner').decision, 'resume');
  r.finish('D002', 'agent-plan');
  // Inside the window: a second activation with three requests.
  r.events([start(live(1), 'agent-plan', 'planner'), ...[2, 3, 4].map(offset => api(live(offset), 'agent-plan', { observed_model: MODEL, observed_effort: 'low', request_id: 'in-window-' + offset })),
    stop(live(5), 'agent-plan', 'planner', 'medium')]);
  const exported = r.exportAll({ followUp: 'F001', now: new Date(Date.now() + 60_000) });
  assert.deepEqual(exported.report.dispatches.map(item => item.dispatch_id), ['D002']);
  const json = r.json('follow-ups/F001/metrics'), markdown = r.markdown('follow-ups/F001/metrics');
  // The windowed row alone sees one activation and only the in-window requests.
  assert.deepEqual([agentRow(json, 'agent-plan').activations, agentRow(json, 'agent-plan').api_request_count], [1, 3]);
  const item = byId(json).D002;
  assert.equal(item.observation_attribution, 'shared_runtime');
  assert.equal(item.lifecycle_activations, 2, 'task-wide: the earlier activation is outside the window');
  assert.deepEqual([item.observed.models, item.observed.requests, item.hook_configured], [null, null, null]);
  const [entry] = json.dispatch_shared_runtime;
  assert.equal(entry.runtime_id, 'agent-plan');
  assert.equal(entry.activations, 2, 'task-wide');
  assert.equal(entry.observed.requests, 3, 'only the in-window requests; the earlier request is not counted');
  const line = sectionOf(markdown, SHARED_HEADING).split('\n').find(candidate => candidate.includes('agent-plan'));
  assert.ok(line, 'a Shared runtime telemetry row');
  assert.ok(cellsOf(line).includes('2') && cellsOf(line).includes('3') && !cellsOf(line).includes('4'), line);
  assert.ok(!linesOf(markdown, 'D002').join('\n').includes('matches'));
});

test('F002 (e) (fixture) request counts are not counted twice next to an automatic continuation', t => {
  const r = project(t);
  r.bind();
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan', 'partial');
  r.dispatch('D002', 'W-impl', 'implementer');
  r.finish('D002', 'agent-impl');
  r.events([...continued(), start(11, 'agent-impl', 'implementer'),
    agentCall(12, 'agent-impl', 'implementer', { requested_model: 'haiku', requested_effort: 'max', observed_model: 'claude-haiku-5-5', models_used: ['claude-haiku-5-5'], configured_model: 'haiku', configured_effort: 'max' }),
    api(13, 'agent-impl', { observed_model: 'claude-haiku-5-5', observed_effort: 'max' }), stop(14, 'agent-impl', 'implementer', 'max')]);
  r.exportAll();
  const json = r.json();
  const by = byId(json);
  assert.equal(by.D002.observation_attribution, 'dispatch');
  assert.equal(by.D002.observed.requests, 1);
  assert.equal(by.D001.observed.requests, null);
  const rowTotal = json.agents.filter(row => row.scope === 'agent').reduce((sum, row) => sum + row.api_request_count, 0);
  const perDispatch = json.dispatches.reduce((sum, item) => sum + (item.observed.requests ?? 0), 0);
  const shared = json.dispatch_shared_runtime.reduce((sum, entry) => sum + entry.observed.requests, 0);
  assert.equal(rowTotal, 4);
  assert.equal(perDispatch + shared, rowTotal, 'the continuation\'s requests appear once, in the shared entry');
  assert.deepEqual(json.dispatch_shared_runtime.map(entry => [entry.runtime_id, entry.observed.requests]), [['agent-plan', 3]]);
});

test('F002 (f) (fixture) dispatchProfiles takes its activation count from the unwindowed lifecycle input, not from the windowed events or a constant', t => {
  // Real, verified records from the recorder: one new configured planner dispatch D001 and its result carrying runtime ID R.
  const r = project(t);
  r.dispatch('D001', 'W-plan', 'planner');
  r.finish('D001', 'agent-plan');
  const records = readTaskRecords(r.p.root, r.taskPath, { tasksRoot: TASKS_ROOT });
  // The windowed export row sees one activation and three requests; the task has two distinct SubagentStart hooks for R.
  const row = { scope: 'agent', agent_id: 'agent-plan', activations: 1, api_request_count: 3, observed_models: [MODEL], observed_request_efforts: ['low'],
    stop_hook_effort_settings: ['medium'], configured_models: ['sonnet'], configured_efforts: ['low'], requested_models: ['sonnet'], requested_efforts: ['low'], reported_completed_calls: 1 };
  const bindings = [{ session_id: SESSION, task_path: r.taskPath }];
  const first = { ...start(1, 'agent-plan', 'planner'), event_id: 'start-first' };
  const second = { ...start(20, 'agent-plan', 'planner'), event_id: 'start-second' };
  const windowed = [first];
  const run = lifecycle => dispatchProfiles({ records, agents: [row], events: windowed, bindings, taskPath: r.taskPath, ...lifecycle });

  const wide = run({ lifecycleEvents: [first, second], lifecycleBindings: bindings });
  const [item] = wide.dispatches;
  assert.equal(item.dispatch_id, 'D001');
  assert.equal(item.observation_attribution, 'shared_runtime', 'two task-wide activations make the only dispatch shared');
  assert.equal(item.lifecycle_activations, 2);
  assert.deepEqual([item.observed.models, item.observed.request_efforts, item.observed.stop_hook_efforts, item.observed.requests], [null, null, null, null]);
  assert.equal(item.hook_configured, null);
  assert.deepEqual([item.comparisons.observed_model, item.comparisons.observed_effort], [UNKNOWN_SHARED, UNKNOWN_SHARED]);
  assert.equal(wide.shared.length, 1);
  assert.deepEqual([wide.shared[0].runtime_id, wide.shared[0].dispatch_ids, wide.shared[0].activations, wide.shared[0].observed.requests],
    ['agent-plan', ['D001'], 2, 3], 'the windowed request count, once');

  // The same input with the lifecycle set equal to the windowed set: one activation, attributable.
  const narrow = run({ lifecycleEvents: windowed, lifecycleBindings: bindings });
  const [single] = narrow.dispatches;
  assert.equal(single.observation_attribution, 'dispatch');
  assert.equal(single.lifecycle_activations, 1);
  assert.deepEqual([single.observed.models, single.observed.requests], [[MODEL], 3]);
  assert.deepEqual(narrow.shared, []);
  // Omitting the lifecycle input falls back to the windowed set (the default), so the behaviour is unchanged for callers that pass nothing.
  assert.deepEqual(run({}).dispatches[0].lifecycle_activations, 1);
  // Duplicate delivery of one start (same event ID) is one activation; a start outside the bound sessions is not counted.
  const duplicated = run({ lifecycleEvents: [first, { ...first }, { ...second, session_id: 'other-session' }], lifecycleBindings: bindings });
  assert.equal(duplicated.dispatches[0].lifecycle_activations, 1);
});
