#!/usr/bin/env node
// Export observed Claude agent activity. This is a provisional accounting snapshot, not proof of complete capture.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { projectStoreDir, readEvents, readBindings, userStoreDir } from './agent-audit.mjs';
import { openStore, pathKey } from './audit-store.mjs';
import { dispatchRouting, readFollowUp, readTaskRecords, withEvidenceLock } from './task-record.mjs';

const TOKEN_FIELDS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens'];
const finiteCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const finiteDuration = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
const sumDuration = values => {
  const known = values.map(finiteDuration).filter(value => value !== null);
  const total = known.reduce((sum, value) => sum + value, 0);
  return known.length && total <= Number.MAX_SAFE_INTEGER ? total : null;
};
const text = value => typeof value === 'string' && value.length ? value : null;
const millis = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const unique = values => [...new Set(values.filter(value => value !== null && value !== undefined))].sort();
const DEFAULT_TASKS_ROOT = 'docs/tasks';
// Generic safe relative path for saved bindings/snapshots: any root, last segment a lowercase task directory.
const safeRelative = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\\:\0-\x1f]/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part));
const safeTask = value => safeRelative(value) && value.includes('/') && /^[a-z0-9][a-z0-9-]*$/.test(value.slice(value.lastIndexOf('/') + 1));
function tasksRootOf(tasksRoot) {
  const base = tasksRoot ?? DEFAULT_TASKS_ROOT;
  if (!safeRelative(base)) throw new Error('Unsafe tasks root.');
  return base;
}
// A requested task must sit directly under the configured tasks root.
function requireTask(taskPath, tasksRoot) {
  const base = tasksRootOf(tasksRoot);
  if (!safeTask(taskPath) || taskPath.slice(0, taskPath.lastIndexOf('/')) !== base) {
    throw new Error('Use a repository-relative ' + base + '/<task-id> path.');
  }
}
const iso = value => new Date(value).toISOString();
const sumKnown = values => {
  const known = values.map(finiteCount).filter(value => value !== null);
  const sum = known.reduce((total, value) => total + value, 0);
  return known.length && Number.isSafeInteger(sum) ? sum : null;
};

function tokenSummary(requests) {
  const tokens = {}, coverage = {};
  for (const field of TOKEN_FIELDS) {
    coverage[field] = requests.filter(event => finiteCount(event[field]) !== null).length;
    tokens[field] = sumKnown(requests.map(event => event[field]));
  }
  const completeFields = requests.length > 0 && TOKEN_FIELDS.every(field => coverage[field] === requests.length);
  const total = completeFields ? sumKnown(Object.values(tokens)) : null;
  return { tokens, token_field_coverage: coverage, total_tokens: total };
}

function requestIdentity(event) {
  if (text(event.request_id)) return 'request:' + event.request_id;
  if (text(event.client_request_id)) return 'client:' + event.client_request_id;
  return null;
}

function requestMeasurement(event) {
  return JSON.stringify([event.observed_model, event.observed_effort, event.duration_ms, event.query_source,
    ...TOKEN_FIELDS.map(field => event[field])]);
}

function deduplicateRequests(events) {
  const seen = new Map(), requests = [];
  let duplicates = 0, conflicts = 0, withoutIdentity = 0;
  for (const event of events) {
    const identity = requestIdentity(event);
    if (!identity) { withoutIdentity++; requests.push(event); continue; }
    if (seen.has(identity)) {
      duplicates++;
      if (requestMeasurement(seen.get(identity)) !== requestMeasurement(event)) conflicts++;
      continue;
    }
    seen.set(identity, event);
    requests.push(event);
  }
  return { requests, duplicates, conflicts, withoutIdentity };
}

// Derived display evidence only. Raw identities, scopes and token measurements are never reassigned.
export function observationKind(row) {
  return row.scope === 'agent' && row.status === 'stopped' && row.agent_types.length === 0 &&
    row.api_request_count === 0 && row.activations === 0 && row.reported_completed_calls === 0
    ? 'unidentified_lifecycle' : row.scope;
}

function rowFor(taskPath, sessionId, agentId, scope, querySource, events) {
  const ordered = [...events].sort((a, b) =>
    (millis(a.timestamp) ?? millis(a.recorded_at) ?? 0) - (millis(b.timestamp) ?? millis(b.recorded_at) ?? 0));
  const usage = deduplicateRequests(ordered.filter(event => event.kind === 'api_request'));
  const api = usage.requests;
  const hooks = ordered.filter(event => event.kind === 'hook');
  const times = ordered.map(event => millis(event.timestamp)).filter(time => time !== null);
  let open = null, activations = 0, closed = 0, unmatchedStops = 0, duplicateStarts = 0;
  const closedDurations = [];
  for (const event of hooks) {
    const time = millis(event.timestamp);
    if (event.event === 'SubagentStart') {
      activations++;
      if (open !== null) { duplicateStarts++; continue; }
      open = time;
    } else if (event.event === 'SubagentStop') {
      if (open === null || time === null || time < open) unmatchedStops++;
      else { closed++; closedDurations.push(time - open); open = null; }
    }
  }
  // Agent results may be emitted twice. A tool ID identifies a completed invocation.
  const calls = new Map();
  let anonymousCall = 0;
  for (const event of hooks.filter(event => event.event === 'PostToolUse' && event.result_status === 'completed')) {
    const key = text(event.tool_use_id) ?? text(event.event_id) ?? 'anonymous-' + anonymousCall++;
    if (!calls.has(key)) calls.set(key, event);
  }
  const warnings = [];
  if (!api.length) warnings.push('No per-request token telemetry captured; token values are unavailable.');
  if (api.some(event => TOKEN_FIELDS.some(field => finiteCount(event[field]) === null))) {
    warnings.push('Some request token fields are missing; field totals are observed subtotals.');
  }
  if (usage.withoutIdentity) warnings.push('Requests without IDs are retained separately; duplicate delivery cannot be ruled out.');
  if (usage.conflicts) warnings.push('Conflicting measurements share a request ID; the first observation is retained.');
  if (scope === 'unattributed') warnings.push('No agent ID or recognized coordinator source; usage is not assigned by timing.');
  if (scope === 'agent' && (!activations || open !== null || unmatchedStops || duplicateStarts)) {
    warnings.push('Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.');
  }
  const stopped = hooks.some(event => event.event === 'SubagentStop') || calls.size > 0;
  const status = scope !== 'agent' ? 'request_observations'
    : open !== null ? 'incomplete'
      : stopped ? 'stopped' : 'lifecycle_missing';
  const row = {
    task_path: taskPath, session_id: sessionId, agent_id: agentId, scope, query_source: querySource,
    agent_types: unique(events.map(event => text(event.agent_type))),
    configured_models: unique(hooks.map(event => text(event.configured_model))),
    configured_efforts: unique(hooks.map(event => text(event.configured_effort))),
    requested_models: unique(hooks.map(event => text(event.requested_model))),
    requested_efforts: unique(hooks.map(event => text(event.requested_effort))),
    observed_models: unique(events.flatMap(event => [
      text(event.observed_model), ...(Array.isArray(event.models_used) ? event.models_used.map(text) : []),
    ])),
    observed_request_efforts: unique(api.map(event => text(event.observed_effort))),
    stop_hook_effort_settings: unique(hooks.filter(event => event.event === 'SubagentStop')
      .map(event => text(event.observed_effort))),
    status, activations, completed_activations: closed,
    first_observed_at: times.length ? iso(Math.min(...times)) : null,
    last_observed_at: times.length ? iso(Math.max(...times)) : null,
    observed_span_ms: times.length > 1 ? Math.max(...times) - Math.min(...times) : null,
    active_duration_ms: activations > 0 && closed === activations && open === null &&
      !unmatchedStops && !duplicateStarts ? sumKnown(closedDurations) : null,
    observed_closed_interval_ms: sumKnown(closedDurations),
    reported_completed_calls: calls.size,
    reported_run_duration_ms: sumDuration([...calls.values()].map(event => event.runtime_duration_ms)),
    reported_tool_count: sumKnown([...calls.values()].map(event => event.tool_count)),
    api_request_count: api.length, api_duration_ms: sumDuration(api.map(event => event.duration_ms)),
    ...tokenSummary(api),
    duplicate_requests_discarded: usage.duplicates,
    conflicting_request_duplicates: usage.conflicts,
    requests_without_identity: usage.withoutIdentity,
    coverage: api.length ? 'observed_requests_only' : 'unavailable',
    warnings,
  };
  return { ...row, observation_kind: observationKind(row) };
}

// Claude Code main-thread labels: 'sdk' (SDK/VS Code stream-json) and 'repl_main_thread[:<variant>]' (terminal).
const isCoordinatorSource = source => source === 'sdk' || source === 'repl_main_thread' || source?.startsWith('repl_main_thread:') === true;

/** Pure aggregation. Binding is explicit; never infer task or agent ownership by time. */
export function aggregate(events, bindings, { taskPath, now = new Date(), tasksRoot, provider } = {}) {
  if (taskPath !== undefined) requireTask(taskPath, tasksRoot);
  const generatedAt = new Date(now).toISOString();
  const bySession = new Map();
  for (const binding of bindings) {
    if (!text(binding.session_id) || !safeTask(binding.task_path)) throw new Error('Invalid audit session binding.');
    const previous = bySession.get(binding.session_id);
    if (previous && previous.task_path !== binding.task_path) throw new Error('A session is bound to more than one task.');
    bySession.set(binding.session_id, binding);
  }
  const selectedBindings = [...bySession.values()].filter(binding => !taskPath || binding.task_path === taskPath);
  const selectedSessions = new Set(selectedBindings.map(binding => binding.session_id));
  const seenEvents = new Set(), selected = [];
  let duplicateEvents = 0, unboundEvents = 0;
  for (const event of events) {
    if (!bySession.has(event.session_id)) { unboundEvents++; continue; }
    if (!selectedSessions.has(event.session_id)) continue;
    if (event.event_id && seenEvents.has(event.event_id)) { duplicateEvents++; continue; }
    if (event.event_id) seenEvents.add(event.event_id);
    if (event.kind === 'hook' || event.kind === 'api_request') selected.push(event);
  }
  const groups = new Map(), requestGroups = new Map();
  for (const event of selected) {
    // Session hooks establish the observed session span, but are not agent/API usage.
    if (!event.agent_id && ['SessionStart', 'SessionEnd'].includes(event.event)) continue;
    let scope, groupName, source = text(event.query_source);
    if (text(event.agent_id)) { scope = 'agent'; groupName = 'agent:' + event.agent_id; }
    else if (isCoordinatorSource(source)) { scope = 'coordinator'; groupName = 'coordinator:' + source; }
    else if (source === 'compact') { scope = 'compaction'; groupName = 'compaction'; }
    else { scope = 'unattributed'; groupName = 'unattributed:' + (source ?? 'unknown'); }
    let key = JSON.stringify([event.session_id, groupName]);
    // Duplicate request deliveries with inconsistent source labels must not enter two buckets.
    const identity = event.kind === 'api_request' ? requestIdentity(event) : null;
    if (identity) {
      const requestKey = JSON.stringify([event.session_id, text(event.agent_id), identity]);
      if (requestGroups.has(requestKey)) key = requestGroups.get(requestKey);
      else requestGroups.set(requestKey, key);
    }
    if (!groups.has(key)) groups.set(key, { sessionId: event.session_id, agentId: text(event.agent_id), scope, source, events: [] });
    groups.get(key).events.push(event);
  }
  const agents = [...groups.values()].map(group => rowFor(
    bySession.get(group.sessionId).task_path, group.sessionId, group.agentId, group.scope, group.source, group.events,
  )).sort((a, b) => [a.task_path, a.session_id, a.scope, a.agent_id ?? a.query_source ?? ''].join('|')
    .localeCompare([b.task_path, b.session_id, b.scope, b.agent_id ?? b.query_source ?? ''].join('|')));
  const times = selected.map(event => millis(event.timestamp)).filter(time => time !== null);
  const totalRequests = agents.reduce((total, row) => total + row.api_request_count, 0);
  const totals = {}, fieldCoverage = {};
  for (const field of TOKEN_FIELDS) {
    totals[field] = sumKnown(agents.map(row => row.tokens[field]));
    fieldCoverage[field] = agents.reduce((total, row) => total + row.token_field_coverage[field], 0);
  }
  const notes = [
    'Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.',
    'Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.',
    'Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.',
    'Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.',
    'Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.',
  ];
  if (!selectedBindings.length) notes.push('No sessions are explicitly bound to this task; no historical usage was invented.');
  if (provider === 'codex') notes.push('Codex usage and model telemetry are unknown. See the task ledger for recorded assignments and results.');
  else if (!totalRequests) notes.push('No API-request telemetry captured. Enable the local receiver and export environment before starting Claude.');
  if (unboundEvents) notes.push(unboundEvents + ' unbound event records are excluded; bind their actual sessions before exporting.');
  const report = {
    schema_version: 1, generated_at: generatedAt, is_provisional: true,
    scope: { task_path: taskPath ?? null, task_paths: unique(selectedBindings.map(binding => binding.task_path)) },
    coverage: { bound_sessions: selectedBindings.length, event_records: selected.length,
      unbound_event_records_excluded: unboundEvents, identical_event_records_discarded: duplicateEvents },
    summary: {
      agent_rows: agents.filter(row => row.scope === 'agent').length,
      unidentified_lifecycle_rows: agents.filter(row => observationKind(row) === 'unidentified_lifecycle').length,
      coordinator_rows: agents.filter(row => row.scope === 'coordinator').length,
      other_rows: agents.filter(row => !['agent', 'coordinator'].includes(row.scope)).length,
      api_request_count: totalRequests, tokens: totals, token_field_coverage: fieldCoverage,
      total_tokens: totalRequests > 0 && TOKEN_FIELDS.every(field => fieldCoverage[field] === totalRequests)
        ? sumKnown(Object.values(totals)) : null,
      observed_event_span_ms: times.length > 1 ? Math.max(...times) - Math.min(...times) : null,
      api_duration_ms: sumDuration(agents.map(row => row.api_duration_ms)),
      duplicate_requests_discarded: agents.reduce((total, row) => total + row.duplicate_requests_discarded, 0),
      conflicting_request_duplicates: agents.reduce((total, row) => total + row.conflicting_request_duplicates, 0),
      requests_without_identity: agents.reduce((total, row) => total + row.requests_without_identity, 0),
    }, notes, agents,
  };
  report.report_id = createHash('sha256').update(JSON.stringify(report)).digest('hex').slice(0, 20);
  return report;
}

function csvCell(value) {
  let content = value === null || value === undefined ? '' : Array.isArray(value) ? value.join('; ') : String(value);
  // A quoted CSV cell may still execute as a spreadsheet formula.
  if (/^[\s]*[=+@-]/.test(content) || /^[\t\r\n]/.test(content)) content = "'" + content;
  return '"' + content.replaceAll('"', '""') + '"';
}

export function toCsv(report) {
  const columns = ['report_id', 'follow_up_id', 'measurement', 'source_generated_at', 'source_report_id', 'task_path', 'session_id', 'agent_id', 'scope', 'query_source', 'agent_types',
    'configured_models', 'configured_efforts', 'requested_models', 'requested_efforts', 'observed_models',
    'observed_request_efforts', 'stop_hook_effort_settings', 'status', 'activations', 'completed_activations',
    'first_observed_at', 'last_observed_at', 'observed_span_ms', 'active_duration_ms', 'observed_closed_interval_ms',
    'reported_completed_calls', 'reported_run_duration_ms', 'reported_tool_count', 'api_request_count',
    'api_duration_ms', ...TOKEN_FIELDS, 'total_tokens', ...TOKEN_FIELDS.map(field => field + '_covered_requests'),
    'duplicate_requests_discarded', 'conflicting_request_duplicates', 'requests_without_identity', 'coverage', 'warnings', 'observation_kind'];
  const rows = report.agents.map(row => {
    const flat = { ...row, report_id: report.report_id, follow_up_id: report.scope.follow_up?.id ?? null, measurement: report.scope.follow_up?.measurement ?? 'cumulative_observations', ...row.tokens, observation_kind: observationKind(row) };
    for (const field of TOKEN_FIELDS) flat[field + '_covered_requests'] = row.token_field_coverage[field];
    return columns.map(column => csvCell(flat[column])).join(',');
  });
  return columns.map(csvCell).join(',') + '\n' + rows.join('\n') + (rows.length ? '\n' : '');
}

const md = value => String(value ?? 'unavailable').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('`', "'");
const number = value => value === null ? 'unavailable' : String(value);
const FIELD_LABELS = { model: 'model', effort: 'effort', max_turns: 'maxTurns' };
const shown = value => value === null || value === undefined ? 'not declared' : String(value);
const tripleText = value => value ? PROFILE_FIELDS.map(field => FIELD_LABELS[field] + ' ' + shown(value[field])).join(', ') : null;
// Null means unknown (not attributable); an empty list means joined but nothing observed.
const listText = values => values === null || values === undefined ? 'unknown' : values.length ? values.join(', ') : 'not observed';
function toSendText(item) {
  if (item.to_send) {
    return PROFILE_FIELDS.filter(field => item.to_send[field]).map(field => FIELD_LABELS[field] + ' ' + shown(item.to_send[field].value) +
      ' (' + (item.to_send[field].via === 'parameter' ? 'parameter' : 'installed definition file') + ')').join(', ');
  }
  if (item.in_effect_from) return 'nothing sent (resume); in effect from ' + item.in_effect_from;
  if (item.legacy_profile) return 'profile (coordinator-reported, legacy): model ' + shown(item.legacy_profile.model) + ', effort ' + shown(item.legacy_profile.effort);
  return null;
}
function warningText(warning) {
  if (!plain(warning)) return String(warning);
  const details = Object.entries(warning).filter(([key]) => key !== 'code').map(([key, value]) => key + ' ' + JSON.stringify(value));
  return String(warning.code ?? 'warning') + (details.length ? ' (' + details.join(', ') + ')' : '');
}
function dispatchMarkdown(dispatches, shared = []) {
  const lines = ['', '## Dispatch profiles', '',
    'Configured values come from the recorded profile evidence. "To send" values are runtime-computed; maxTurns and full model IDs are installed-definition-file values read from disk. ' +
    'Sent values are the Agent call input observed by the hook. Observed models and request effort come from telemetry; stop-hook effort is shown separately. ' +
    'Observed requests are not proof of cap enforcement. Telemetry is attributed to a dispatch only when its runtime ID belongs to that dispatch alone; ' +
    'a runtime ID used by several dispatches (an original call and its resumes) or by a resume is reported once under Shared runtime telemetry and is never split by dispatch or time. ' +
    'Several activations under one runtime ID, such as an automatic continuation without a dispatch record, are likewise reported once there and never split by activation or time. ' +
    'Unknown means not attributable.', '',
    '| Dispatch | Worker | Mode | Role | Config record | Configured | To send (runtime-computed) | Installed definition file | Sent (hook) | Observed models | Observed request effort | Stop-hook effort | Observed requests (not proof of cap enforcement) | Outcome |',
    '| --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- | ---: | --- |'];
  for (const item of dispatches) {
    const sent = item.mode === 'resume' ? 'nothing sent (resume)'
      : item.sent.models === null || item.sent.efforts === null ? 'unknown'
        : item.sent.agent_call_observed
          ? 'model ' + (item.sent.models.join(', ') || 'none') + ', effort ' + (item.sent.efforts.join(', ') || 'none') : 'not observed';
    lines.push('| ' + [item.dispatch_id, item.worker_id, item.mode, item.role, item.config_record,
      tripleText(item.configured), toSendText(item), tripleText(item.installed_definition_file), sent,
      listText(item.observed.models), listText(item.observed.request_efforts), listText(item.observed.stop_hook_efforts),
      item.observed.requests ?? 'unknown', item.outcome_note ?? item.outcome ?? 'not recorded'].map(md).join(' | ') + ' |');
  }
  lines.push('', '| Dispatch | Sent vs prescribed: model | Sent vs prescribed: effort | Observed vs expected model | Prescribed vs observed request effort | Warnings, reason and notes |',
    '| --- | --- | --- | --- | --- | --- |');
  for (const item of dispatches) {
    const remarks = [...item.warnings.map(warningText),
      ...(item.reason ? ['reason: ' + item.reason] : []),
      ...(item.profile_change ?? []).map(change => plain(change)
        ? 'changed ' + String(change.field) + ': ' + JSON.stringify(change.from) + ' to ' + JSON.stringify(change.to) : String(change)),
      ...item.notes];
    lines.push('| ' + [item.dispatch_id, item.comparisons.sent_model, item.comparisons.sent_effort,
      item.comparisons.observed_model, item.comparisons.observed_effort, remarks.join('; ') || 'none'].map(md).join(' | ') + ' |');
  }
  if (shared.length) {
    lines.push('', '### Shared runtime telemetry', '',
      'Each runtime row below is used by several dispatches, by a resume or by several activations (for example an automatic continuation). ' +
      'Its values are counted once and are not split by dispatch, activation or time; activations are task-wide, requests follow the export scope; ' +
      'a recorded dispatch or result does not establish what ran.', '',
      '| Runtime ID | Dispatches | In scope | Activations | Observed models | Observed request effort | Stop-hook effort | Observed requests (not proof of cap enforcement) | Hook configured |',
      '| --- | --- | --- | ---: | --- | --- | --- | ---: | --- |');
    for (const entry of shared) {
      const hook = entry.hook_configured
        ? 'model ' + (entry.hook_configured.models.join(', ') || 'none') + ', effort ' + (entry.hook_configured.efforts.join(', ') || 'none') : 'unknown';
      lines.push('| ' + [entry.runtime_id, entry.dispatch_ids.join(', '), entry.in_scope_dispatch_ids.join(', '),
        entry.activations ?? 'unknown', listText(entry.observed.models), listText(entry.observed.request_efforts), listText(entry.observed.stop_hook_efforts),
        entry.observed.requests ?? 'unknown', hook].map(md).join(' | ') + ' |');
    }
  }
  return lines;
}
function usageMarkdown(usage) {
  const lines = [
    '## Codex usage · ' + usage.status, '',
    md(usage.source) + ' · ' + md(usage.scope) + ' · captured ' + md(usage.captured_at ?? 'unknown'), '',
    '**Observed provider total** ' + number(usage.totals.total_tokens) + ' tokens. ' + usage.coverage,
    'Cached input and reasoning output are subsets. Thread settings are separate from requested profiles. Request counts and cost are unknown.', '',
    '| Scope | Worker / role | Instance | Dispatch / repair | Thread model / effort | Input | Cached | Cache write | Output | Reasoning | Provider total | Through | Coverage |',
    '| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
  ];
  for (const row of usage.rows) {
    const u = row.usage;
    lines.push('| ' + [row.scope ?? 'original', [row.worker_id, row.role].filter(Boolean).join(' / ') || row.attribution,
      row.instance.slice(0, 12), [row.dispatch_id, row.repair_round].filter(Boolean).join(' / ') || row.attribution,
      [row.thread_model, row.thread_effort].filter(Boolean).join(' / ') || 'unknown',
      ...[u.input_tokens, u.cached_input_tokens, u.cache_write_input_tokens, u.output_tokens,
        u.reasoning_output_tokens, u.total_tokens].map(number), row.cutoff ?? 'unknown',
      [row.status, ...row.issues].join(', ')].map(md).join(' | ') + ' |');
  }
  for (const group of usage.by_scope) lines.push('', (group.scope ?? 'Original task') + ' subtotal · ' + number(group.totals.total_tokens));
  if (usage.issues.length) lines.push('', 'Limitations · ' + usage.issues.map(md).join(', '));
  return [...lines, '', usage.next_action, ''];
}

export function toMarkdown(report) {
  const unidentified = report.agents.filter(row => observationKind(row) === 'unidentified_lifecycle');
  const ordinary = report.agents.filter(row => observationKind(row) !== 'unidentified_lifecycle');
  const lines = [
    '# Agent execution and token snapshot', '',
    'Generated: ' + report.generated_at + '. Report: ' + report.report_id + '. **Provisional.**', '',
    'Observed API requests: ' + report.summary.api_request_count +
      '. Total tokens with all fields present: ' + number(report.summary.total_tokens) + '.', '',
    'Observed event span: ' + number(report.summary.observed_event_span_ms) +
      ' ms. API-request time: ' + number(report.summary.api_duration_ms) + ' ms. These are not summed agent/task wall time.', '',
    '| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
  ];
  if (report.codex_usage) lines.splice(4, lines.length - 4, ...usageMarkdown(report.codex_usage));
  if (report.scope.follow_up && !report.codex_usage) {
    const round = report.scope.follow_up;
    lines.splice(4, 0, 'Follow-up: ' + md(round.id) + '. Window [' + round.start_inclusive + ', ' + round.end_exclusive + '). Recorded elapsed: ' + round.recorded_elapsed_ms + ' ms. **Observed window only; not exact round attribution or active time.**', '');
  }
  for (const row of ordinary) {
    lines.push('| ' + [row.task_path + ' / ' + (row.agent_types.join(', ') || row.scope),
      row.observed_models.join(', ') || null, row.observed_request_efforts.join(', ') || null,
      row.active_duration_ms, row.api_request_count, ...TOKEN_FIELDS.map(field => row.tokens[field]),
      row.status, row.query_source].map(md).join(' | ') + ' |');
  }
  if (!report.codex_usage && !report.agents.length) lines.push('', 'No bound agent/request observations are available.');
  if (unidentified.length) {
    lines.push('', '## Unidentified lifecycle observations', '',
      unidentified.length + ' stop-only rows have no role, start, completed-call evidence or captured API requests. ' +
      'They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. ' +
      'The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.', '',
      '| Task | Session | Observed agent ID | Last observed | Tokens / active duration |',
      '| --- | --- | --- | --- | --- |');
    for (const row of unidentified) lines.push('| ' + [row.task_path, row.session_id, row.agent_id,
      row.last_observed_at, 'unavailable'].map(md).join(' | ') + ' |');
  }
  if (Array.isArray(report.dispatches) && report.dispatches.length) lines.push(...dispatchMarkdown(report.dispatches, Array.isArray(report.dispatch_shared_runtime) ? report.dispatch_shared_runtime : []));
  if (Array.isArray(report.routing) && report.routing.length) lines.push(...routingMarkdown(report.routing));
  if (report.progress && Array.isArray(report.progress.transitions) && report.progress.transitions.length) lines.push(...progressMarkdown(report.progress));
  if (!report.codex_usage) lines.push('', 'Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.', '');
  for (const note of report.notes) lines.push('- ' + md(note));
  for (const row of report.agents) {
    for (const warning of row.warnings) lines.push('- ' + md(row.agent_id ?? row.scope) + ': ' + md(warning));
  }
  lines.push('', 'Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.', '');
  return lines.join('\n');
}

// Reject symlink/junction components for both existing tasks and generated output.
function directoryWithin(root, relative, create = false) {
  const canonicalRoot = realpathSync(root);
  if (!relative || relative.includes('\\') || relative.startsWith('/') ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe audit path.');
  let current = canonicalRoot;
  for (const part of relative.split('/')) {
    current = join(current, part);
    if (!existsSync(current)) {
      if (!create) throw new Error('Audit directory does not exist.');
      mkdirSync(current);
    }
    const info = lstatSync(current);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Audit paths must be real directories, not links.');
    if (realpathSync(current) !== current) throw new Error('Audit directory resolves outside its expected path.');
  }
  return current;
}

function atomicWrite(directory, filename, content) {
  const target = join(directory, filename);
  if (existsSync(target) && (!lstatSync(target).isFile() || lstatSync(target).isSymbolicLink())) {
    throw new Error('Audit output must be a regular file.');
  }
  const temporary = join(directory, '.' + filename + '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
  renameSync(temporary, target);
}

function readSnapshot(file) {
  const info = lstatSync(file);
  if (info.isSymbolicLink() || !info.isFile() || info.size > 8 * 1024 * 1024) {
    throw new Error('Saved audit snapshot must be a bounded regular file.');
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

function snapshotSessions(report) {
  const result = new Map();
  for (const entry of report.provenance?.sessions ?? []) {
    if (!text(entry.session_id) || millis(entry.source_generated_at) === null ||
        !text(entry.source_report_id) || (entry.source_event_ids !== null &&
        (!Array.isArray(entry.source_event_ids) || entry.source_event_ids.some(id => !text(id) || id.length > 256)))) {
      throw new Error('Invalid saved session provenance.');
    }
    if (result.has(entry.session_id)) throw new Error('Duplicate saved session provenance.');
    result.set(entry.session_id, {
      session_id: entry.session_id, source_generated_at: entry.source_generated_at,
      source_report_id: entry.source_report_id,
      source_event_ids: entry.source_event_ids === null ? null : unique(entry.source_event_ids),
      first_observed_at: millis(entry.first_observed_at) === null ? null : entry.first_observed_at,
      last_observed_at: millis(entry.last_observed_at) === null ? null : entry.last_observed_at,
    });
  }
  // Old snapshots still retain their rows, but cannot prove a compatible overlapping refresh.
  for (const row of report.agents) {
    if (!result.has(row.session_id)) result.set(row.session_id, {
      session_id: row.session_id,
      source_generated_at: row.source_generated_at ?? report.generated_at,
      source_report_id: row.source_report_id ?? report.report_id,
      source_event_ids: null, first_observed_at: null, last_observed_at: null,
    });
  }
  return result;
}

function localSessions(events, bindings, taskPath, report) {
  const selected = new Set(bindings.filter(binding => binding.task_path === taskPath).map(binding => binding.session_id));
  const result = new Map();
  for (const sessionId of selected) {
    const source = events.filter(event => event.session_id === sessionId &&
      ['hook', 'api_request'].includes(event.kind));
    if (!source.length) continue;
    const times = source.map(event => millis(event.timestamp)).filter(time => time !== null);
    result.set(sessionId, {
      session_id: sessionId, source_generated_at: report.generated_at, source_report_id: report.report_id,
      source_event_ids: source.every(event => text(event.event_id))
        ? unique(source.map(event => event.event_id)) : null,
      first_observed_at: times.length ? iso(Math.min(...times)) : null,
      last_observed_at: times.length ? iso(Math.max(...times)) : null,
    });
  }
  return result;
}

function snapshotWithHistory(current, previous, local) {
  const prior = previous ? snapshotSessions(previous) : new Map();
  for (const [sessionId, source] of local) {
    if (!prior.has(sessionId)) continue;
    const earlier = prior.get(sessionId);
    if (!earlier.source_event_ids?.length || !source.source_event_ids?.length ||
        earlier.source_event_ids.some(id => !source.source_event_ids.includes(id))) {
      throw new Error('Cannot refresh overlapping session: earlier source events are unavailable or incomplete. Preserve the existing snapshot and export from its original capture.');
    }
  }
  const retained = previous ? previous.agents.filter(row => !local.has(row.session_id)) : [];
  const report = retained.length
    ? aggregateSaved([
      { taskPath: current.scope.task_path, report: { ...previous, agents: retained } },
      { taskPath: current.scope.task_path, report: current },
    ], { now: current.generated_at })
    : current;
  const preservedSessions = [...prior.values()].filter(entry => !local.has(entry.session_id));
  const snapshotId = randomUUID();
  const sessions = [...preservedSessions, ...[...local.values()].map(entry => ({ ...entry, source_report_id: snapshotId }))]
    .sort((a, b) => a.session_id.localeCompare(b.session_id));
  report.scope = { ...current.scope, mode: preservedSessions.length ? 'preserved_sessions_and_local_capture' : 'local_capture' };
  report.provenance = {
    sessions,
    preserved_session_ids: preservedSessions.map(entry => entry.session_id),
  };
  report.coverage = {
    ...current.coverage, bound_sessions: sessions.length,
    event_records: sessions.every(entry => entry.source_event_ids !== null)
      ? sessions.reduce((sum, entry) => sum + entry.source_event_ids.length, 0) : null,
    preserved_sessions: preservedSessions.length,
  };
  const boundaries = sessions.flatMap(entry => [millis(entry.first_observed_at), millis(entry.last_observed_at)])
    .filter(time => time !== null);
  report.summary.observed_event_span_ms = sessions.every(entry => entry.first_observed_at !== null && entry.last_observed_at !== null) && boundaries.length > 1
    ? Math.max(...boundaries) - Math.min(...boundaries) : null;
  report.notes = [...current.notes];
  if (preservedSessions.length) report.notes.push('Earlier sessions absent locally are preserved at their original cutoffs. Their raw events are not reconstructed or added twice.');
  if (sessions.some(entry => entry.source_event_ids === null)) {
    report.notes.push('Some saved sessions lack source event identities; an overlapping local refresh will be refused.');
  }
  for (const row of report.agents) {
    const evidence = sessions.find(entry => entry.session_id === row.session_id);
    row.source_generated_at = evidence?.source_generated_at ?? row.source_generated_at ?? current.generated_at;
    row.source_report_id = evidence?.source_report_id ?? row.source_report_id ?? current.report_id;
  }
  // A snapshot identity is assigned independently of its contents so its provenance can name it.
  report.report_id = snapshotId;
  return report;
}

/**
 * Checkout bindings plus legacy checkout events, plus user-store events of each bound session whose
 * registered worktree root is this checkout. Bound sessions registered to another root contribute only
 * their legacy events and are listed in `excluded.foreign_root_sessions`. No dataDir => legacy only.
 * `storeDir` is the repository-relative project store (default: projectStoreDir(root)).
 */
export function collectSources(root, { dataDir, storeDir } = {}) {
  const checkoutStore = storeDir ?? projectStoreDir(root).dir;
  const bindings = readBindings(root, { storeDir: checkoutStore });
  const events = readEvents(root, { storeDir: checkoutStore });
  const excluded = { foreign_root_sessions: [] };
  const store = dataDir ? openStore(dataDir, { create: false }) : null;
  if (!store) return { events, bindings, excluded };
  const checkout = pathKey(root);
  for (const sessionId of unique(bindings.map(binding => text(binding.session_id)))) {
    const record = store.sessionRecord(sessionId);
    if (!record) continue;
    if (typeof record.worktree_root === 'string' && pathKey(record.worktree_root) === checkout) {
      events.push(...store.readSessionEvents(sessionId));
    } else excluded.foreign_root_sessions.push(sessionId);
  }
  return { events, bindings, excluded };
}

// This is an observed window, not inferred task/agent ownership. Binding remains mandatory.
export function followUpWindow(events, round, now = new Date()) {
  const start = millis(round.start.recorded_at), end = millis(round.finish?.recorded_at ?? new Date(now).toISOString());
  if (start === null || end === null || end < start) throw new Error('Follow-up recording clock is inconsistent; no interval can be reported.');
  const sessions = new Set([round.start, ...round.continuations].map(record => record.event.session_id));
  let missingTimestamps = 0;
  const selected = events.filter(event => {
    if (!sessions.has(event.session_id)) return false;
    const time = millis(event.timestamp);
    if (time === null) { missingTimestamps++; return false; }
    return time >= start && time < end;
  });
  return { events: selected, sessions, metadata: {
    id: round.id, measurement: 'observed_time_window_not_exact_round_attribution',
    start_inclusive: iso(start), end_exclusive: iso(end), closed: Boolean(round.finish),
    recorded_elapsed_ms: end - start, missing_timestamp_events_excluded: missingTimestamps,
    session_ids: [...sessions],
  } };
}

// Dispatch profiles: recorded profile evidence joined to observed agent rows by runtime ID. Built only
// when at least one dispatch in scope carries profile_evidence, so unconfigured and legacy exports keep
// their exact previous shape. Recorded values are runtime-computed or installed-definition-file values;
// hook "sent" values and telemetry observations are reported beside them, never merged into them.
const SENDABLE_ALIASES = ['sonnet', 'opus', 'haiku', 'fable'];
const PROFILE_FIELDS = ['model', 'effort', 'max_turns'];
const REQUESTS_LABEL = 'observed requests; not proof of cap enforcement';
const PARTIAL_NOTE = 'partial (reported); cap reach not established by hooks';
const RESUME_SENDS_NOTHING = 'not applicable (resume sends nothing)';
const NO_EVIDENCE = 'not applicable (no profile evidence)';
const HOOK_CONFIGURED_NOTE = 'hook configured values reflect the resolution at hook time';
const UNKNOWN_SHARED = 'unknown (shared runtime telemetry)';
const UNKNOWN_NONE = 'unknown (no attributable telemetry)';
const SHARED_NOTE = 'one runtime row used by several dispatches, by a resume or by several activations (for example an automatic continuation); values are not split by dispatch, activation or time, and a recorded dispatch or result does not establish what ran';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const scalar = value => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? value : null;
const copy = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const profileTriple = value => plain(value) ? Object.fromEntries(PROFILE_FIELDS.map(field => [field, scalar(value[field])])) : null;
const settingsOf = value => plain(value) ? Object.fromEntries(PROFILE_FIELDS.map(field => [field, plain(value[field])
  ? { value: scalar(value[field].value), via: text(value[field].via) } : null])) : null;

function sentComparison(prescribed, sent, callObserved) {
  if (!prescribed || prescribed.value === null) return 'not applicable (nothing prescribed)';
  if (!callObserved) return 'not observed';
  if (prescribed.via === 'parameter') {
    return sent.length === 1 && sent[0] === String(prescribed.value) ? 'sent as prescribed' : 'sent differs from prescribed';
  }
  return sent.length === 0 ? 'consistent (nothing sent)' : 'sent differs from prescribed';
}

function observedModelComparison(expected, observed) {
  if (expected === 'inherit') return 'not comparable (inherit)';
  if (expected === null || expected === undefined || !observed.length) return 'not observed';
  if (SENDABLE_ALIASES.includes(expected)) {
    return observed.every(id => id.includes('-' + expected + '-')) ? 'consistent (alias family)' : 'differs';
  }
  return observed.every(id => id === String(expected)) ? 'matches' : 'differs';
}

function observedEffortComparison(expected, observed) {
  if (expected === null || expected === undefined || !observed.length) return 'not observed';
  return observed.every(level => level === String(expected)) ? 'matches' : 'differs';
}

const differsFromHook = (configured, hook) => configured !== null && hook.length > 0 && !(hook.length === 1 && hook[0] === String(configured));

// Observations attach to a dispatch only when its runtime ID belongs to exactly one dispatch in the whole
// task (any export scope) and task-wide lifecycle evidence shows at most one activation. A shared runtime ID
// (an original call and its resumes, an automatic continuation, or historical reuse) is reported once in
// `dispatch_shared_runtime`; it is never split by timing, record order or lifecycle counts, and a recorded
// dispatch or result does not establish what ran. `lifecycleEvents`/`lifecycleBindings` are the unwindowed
// task events and bindings (activation counts); `events`/`agents` stay windowed (requests and observations).
export function dispatchProfiles({ records, agents, events = [], bindings = [], lifecycleEvents = events,
  lifecycleBindings = bindings, taskPath, round = null }) {
  const results = new Map();
  for (const record of records) if (record.event.type === 'result') results.set(record.event.dispatch_id, record.event);
  const allDispatches = records.filter(record => record.event.type === 'dispatch');
  // A follow-up export covers only dispatches recorded inside that round (by record sequence).
  const inScope = record => !round ||
    (record.sequence > round.start.sequence && (!round.finish || record.sequence < round.finish.sequence));
  const dispatches = allDispatches.filter(inScope);
  if (!dispatches.some(record => plain(record.event.profile_evidence))) return null;
  const sessions = new Set(bindings.filter(binding => binding.task_path === taskPath).map(binding => binding.session_id));
  const agentCalls = new Set(events.filter(event => event.kind === 'hook' && sessions.has(event.session_id) &&
    ['PostToolUse', 'PostToolUseFailure'].includes(event.event) && text(event.agent_id)).map(event => event.agent_id));
  const runtimeOf = event => text(event.runtime_id) ?? text(results.get(event.dispatch_id)?.runtime_id) ?? null;
  const users = new Map(); // runtime ID -> every dispatch record of the task using it, in record order
  for (const record of allDispatches) {
    const runtimeId = runtimeOf(record.event);
    if (runtimeId) users.set(runtimeId, [...(users.get(runtimeId) ?? []), record]);
  }
  const rowsOf = runtimeId => runtimeId ? agents.filter(row => row.scope === 'agent' && row.agent_id === runtimeId) : [];
  const mergedOf = rows => field => unique(rows.flatMap(row => Array.isArray(row[field]) ? row[field] : []));
  // Task-wide activations: distinct SubagentStart hooks in the task's bound sessions, or the export rows'
  // activations when larger (rows cover preserved sessions whose raw events are absent). Null: no evidence.
  const lifecycleSessions = new Set(lifecycleBindings.filter(binding => binding.task_path === taskPath).map(binding => binding.session_id));
  const starts = new Map();
  let anonymousStart = 0;
  for (const event of lifecycleEvents) {
    if (event.kind !== 'hook' || event.event !== 'SubagentStart' || !text(event.agent_id) || !lifecycleSessions.has(event.session_id)) continue;
    if (!starts.has(event.agent_id)) starts.set(event.agent_id, new Set());
    starts.get(event.agent_id).add(text(event.event_id) ?? 'anonymous-' + anonymousStart++);
  }
  const activationsOf = runtimeId => {
    if (!runtimeId) return null;
    const count = Math.max(starts.get(runtimeId)?.size ?? 0, sumKnown(rowsOf(runtimeId).map(row => row.activations)) ?? 0);
    return count > 0 ? count : null;
  };
  const items = dispatches.map(record => {
    const event = record.event;
    const evidence = plain(event.profile_evidence) ? event.profile_evidence : null;
    const runtimeId = runtimeOf(event);
    const rows = rowsOf(runtimeId);
    const merged = mergedOf(rows);
    const sharers = runtimeId ? users.get(runtimeId) : [];
    const resume = event.mode === 'resume';
    const activations = activationsOf(runtimeId);
    // A resume continues an earlier run on the same row, so it is never attributable, even as the only
    // dispatch that recorded the runtime ID. Several activations (for example an automatic continuation,
    // which has no dispatch record) make the row shared even with a single dispatch.
    const attribution = sharers.length > 1 || activations > 1 ? 'shared_runtime' : !runtimeId || !rows.length ? 'not_joined'
      : resume ? 'shared_runtime' : 'dispatch';
    const unknown = attribution === 'shared_runtime' ? UNKNOWN_SHARED : UNKNOWN_NONE;
    const result = results.get(event.dispatch_id) ?? null;
    const configured = evidence ? profileTriple(evidence.configured) : null;
    const toSend = evidence ? settingsOf(evidence.requested) : null;
    const inEffect = evidence ? settingsOf(evidence.in_effect) : null;
    const expected = toSend ?? inEffect;
    const attributed = attribution === 'dispatch';
    const hookConfigured = attributed ? { models: merged('configured_models'), efforts: merged('configured_efforts') } : null;
    // Hook-sent values come from the Agent call itself: attributable to the single non-resume user of the ID.
    // Without a runtime ID nothing can be joined to the hook, so they are unknown. A resume's "nothing sent"
    // follows from the mechanism (SendMessage carries no model or effort parameter), not from an observation.
    const callers = sharers.filter(user => user.event.mode !== 'resume');
    const sentKnown = !resume && Boolean(runtimeId) && (sharers.length <= 1 || callers.length === 1);
    const sent = resume ? { models: [], efforts: [], agent_call_observed: false }
      : sentKnown ? {
        models: merged('requested_models'), efforts: merged('requested_efforts'),
        agent_call_observed: Boolean(runtimeId) && (agentCalls.has(runtimeId) || rows.some(row =>
          row.requested_models?.length || row.requested_efforts?.length || row.reported_completed_calls > 0)),
      } : { models: null, efforts: null, agent_call_observed: null };
    const observed = attributed ? {
      models: merged('observed_models'), request_efforts: merged('observed_request_efforts'),
      stop_hook_efforts: merged('stop_hook_effort_settings'),
      requests: sumKnown(rows.map(row => row.api_request_count)), requests_label: REQUESTS_LABEL,
    } : { models: null, request_efforts: null, stop_hook_efforts: null, requests: null, requests_label: REQUESTS_LABEL };
    const sentComparisonOf = field => resume ? RESUME_SENDS_NOTHING
      : sentKnown ? sentComparison(toSend?.[field], sent[field === 'model' ? 'models' : 'efforts'], sent.agent_call_observed)
        : runtimeId ? UNKNOWN_SHARED : UNKNOWN_NONE;
    const comparisons = evidence ? {
      sent_model: sentComparisonOf('model'),
      sent_effort: sentComparisonOf('effort'),
      observed_model: attributed ? observedModelComparison(expected?.model?.value, observed.models) : unknown,
      observed_effort: attributed ? observedEffortComparison(expected?.effort?.value, observed.request_efforts) : unknown,
    } : { sent_model: NO_EVIDENCE, sent_effort: NO_EVIDENCE, observed_model: NO_EVIDENCE, observed_effort: NO_EVIDENCE };
    const notes = [];
    if (!evidence) notes.push(event.profile ? 'profile (coordinator-reported, legacy)' : 'no profile evidence recorded');
    if (configured && hookConfigured && (differsFromHook(configured.model, hookConfigured.models) ||
        differsFromHook(configured.effort, hookConfigured.efforts))) notes.push(HOOK_CONFIGURED_NOTE);
    if (!runtimeId) notes.push('runtime ID not recorded; observations cannot be joined');
    else if (!rows.length) notes.push('no observed agent row for this runtime ID');
    const others = sharers.map(user => user.event.dispatch_id).filter(id => id !== event.dispatch_id);
    if (others.length) notes.push('runtime ID shared with ' + others.join(', ') + '; telemetry is reported once under Shared runtime telemetry, not split by dispatch or time');
    else if (activations > 1) notes.push(activations + ' activations under one runtime ID (for example an automatic continuation); telemetry is reported once under Shared runtime telemetry, not split by activation or time');
    else if (resume && attribution === 'shared_runtime') notes.push('a resume continues an earlier run on this row; telemetry is reported once under Shared runtime telemetry, not split by dispatch or time');
    if (attributed && !activations) notes.push('no lifecycle evidence; an automatic continuation cannot be ruled out');
    return {
      dispatch_id: event.dispatch_id, worker_id: event.worker_id, mode: event.mode, role: event.role,
      record_sequence: record.sequence, runtime_id: runtimeId,
      profile_evidence: Boolean(evidence), legacy_profile: evidence ? null : copy(event.profile ?? null),
      config_record: evidence ? scalar(evidence.config_record) : null,
      configured, to_send: toSend,
      in_effect_from: evidence ? text(evidence.in_effect_from) : null, in_effect: inEffect,
      installed_definition_file: evidence ? profileTriple(evidence.installed) : null,
      warnings: evidence && Array.isArray(evidence.warnings) ? copy(evidence.warnings) : [],
      reason: text(event.reason), profile_change: evidence && Array.isArray(evidence.profile_change) ? copy(evidence.profile_change) : null,
      hook_configured: hookConfigured, sent, observed, observation_attribution: attribution, lifecycle_activations: activations,
      outcome: result?.outcome ?? null, outcome_note: result?.outcome === 'partial' ? PARTIAL_NOTE : null,
      comparisons, notes,
    };
  });
  const shared = [];
  for (const [runtimeId, sharers] of users) {
    const inScopeIds = sharers.filter(inScope).map(user => user.event.dispatch_id);
    // Reported once for an ID used by several dispatches, by any resume (a resume never owns its row) or by
    // several activations (for example an automatic continuation).
    const activations = activationsOf(runtimeId);
    if ((sharers.length < 2 && !sharers.some(user => user.event.mode === 'resume') && !(activations > 1)) || !inScopeIds.length) continue;
    const rows = rowsOf(runtimeId), merged = mergedOf(rows);
    shared.push({
      runtime_id: runtimeId, dispatch_ids: sharers.map(user => user.event.dispatch_id), in_scope_dispatch_ids: inScopeIds, activations,
      observed: rows.length ? {
        models: merged('observed_models'), request_efforts: merged('observed_request_efforts'),
        stop_hook_efforts: merged('stop_hook_effort_settings'), requests: sumKnown(rows.map(row => row.api_request_count)),
      } : { models: null, request_efforts: null, stop_hook_efforts: null, requests: null },
      hook_configured: rows.length ? { models: merged('configured_models'), efforts: merged('configured_efforts') } : null,
      note: SHARED_NOTE,
    });
  }
  return { dispatches: items, shared };
}

/**
 * "Agent routing and skills" (plan revision 2 section 3.4, M3): per in-scope dispatch the logical role, the recorded agent (stated or
 * inherited) and skills, the worker-reported application, and the agent types observed through the same runtime-ID join and
 * attribution rules as dispatchProfiles. A shared runtime ID, a resume or a missing join gives observed_agent_types null and
 * agent_match unknown. Null when no dispatch carries agent or skills and no result carries reported_application, so every other
 * export keeps its exact previous shape.
 */
export function routingSection({ records, agents, lifecycleEvents = [], lifecycleBindings = [], taskPath, round = null }) {
  const list = Array.isArray(records) ? records : [];
  const dispatchRecords = list.filter(record => record.event.type === 'dispatch');
  const resultEvents = new Map(list.filter(record => record.event.type === 'result').map(record => [record.event.dispatch_id, record.event]));
  const carries = dispatchRecords.some(record => Object.hasOwn(record.event, 'agent') || Object.hasOwn(record.event, 'skills')) ||
    [...resultEvents.values()].some(event => Object.hasOwn(event, 'reported_application'));
  if (!carries) return null;
  const inScope = record => !round || (record.sequence > round.start.sequence && (!round.finish || record.sequence < round.finish.sequence));
  const effective = dispatchRouting(list);
  const runtimeOf = event => text(event.runtime_id) ?? text(resultEvents.get(event.dispatch_id)?.runtime_id) ?? null;
  const users = new Map();
  for (const record of dispatchRecords) {
    const runtimeId = runtimeOf(record.event);
    if (runtimeId) users.set(runtimeId, [...(users.get(runtimeId) ?? []), record]);
  }
  const sessions = new Set(lifecycleBindings.filter(binding => binding.task_path === taskPath).map(binding => binding.session_id));
  const starts = new Map();
  let anonymous = 0;
  for (const event of lifecycleEvents) {
    if (event.kind !== 'hook' || event.event !== 'SubagentStart' || !text(event.agent_id) || !sessions.has(event.session_id)) continue;
    if (!starts.has(event.agent_id)) starts.set(event.agent_id, new Set());
    starts.get(event.agent_id).add(text(event.event_id) ?? 'anonymous-' + anonymous++);
  }
  const rowsOf = runtimeId => (runtimeId ? (agents ?? []).filter(row => row.scope === 'agent' && row.agent_id === runtimeId) : []);
  return dispatchRecords.filter(inScope).map(record => {
    const event = record.event, routing = effective.get(event.dispatch_id);
    const agent = routing?.agent ?? null;
    const runtimeId = runtimeOf(event), rows = rowsOf(runtimeId), sharers = runtimeId ? users.get(runtimeId) : [];
    const activations = runtimeId ? Math.max(starts.get(runtimeId)?.size ?? 0, sumKnown(rows.map(row => row.activations)) ?? 0) : 0;
    const attributed = Boolean(runtimeId) && rows.length > 0 && sharers.length <= 1 && activations <= 1 && event.mode !== 'resume';
    const observed = attributed ? unique(rows.flatMap(row => (Array.isArray(row.agent_types) ? row.agent_types : []))) : null;
    const recordedType = agent?.source === 'project' ? agent.name : event.role;
    const match = !observed || !observed.length ? 'unknown' : observed.length === 1 && observed[0] === recordedType ? 'match' : 'differs';
    const reported = resultEvents.get(event.dispatch_id)?.reported_application ?? null;
    return { dispatch_id: event.dispatch_id, worker_id: event.worker_id, role: event.role, agent_source: agent?.source ?? 'builtin', agent_name: agent?.name ?? event.role,
      agent_from: routing?.agent_from ?? null, skills: routing?.skills ? routing.skills.map(skill => skill.name) : null, skills_from: routing?.skills_from ?? null,
      reported_application: reported ? copy(reported) : null, observed_agent_types: observed, agent_match: match };
  });
}
function routingMarkdown(routing) {
  const lines = ['', '## Agent routing and skills', '',
    'Recorded agent and skills per dispatch (inherited values name the dispatch that stated them). Observed agent types come from the runtime-ID join; a shared runtime or a missing join is unknown. Skill application is worker-reported, not observed.', '',
    '| Dispatch | Worker | Role | Agent | Skills | Reported application (worker-reported) | Observed agent type | Match |', '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const row of routing) {
    const agent = (row.agent_source === 'project' ? 'project:' + row.agent_name : 'built-in') + (row.agent_from && row.agent_from !== row.dispatch_id ? ' (from ' + row.agent_from + ')' : '');
    const skills = row.skills === null ? 'none recorded' : (row.skills.join(', ') || 'none selected') + (row.skills_from && row.skills_from !== row.dispatch_id ? ' (from ' + row.skills_from + ')' : '');
    const reported = row.reported_application ? row.reported_application.map(entry => entry.skill + ' ' + entry.status).join(', ') : '—';
    lines.push('| ' + [row.dispatch_id, row.worker_id, row.role, agent, skills, reported, row.observed_agent_types ? row.observed_agent_types.join(', ') || 'none' : 'unknown', row.agent_match].map(md).join(' | ') + ' |');
  }
  return lines;
}
/**
 * "Progress measures" from recorded progress-state records only (never a live classification): every recorded transition
 * and the measures of the last record. Null when the task has no progress-state record.
 */
export function progressSection(records) {
  const states = (Array.isArray(records) ? records : []).filter(record => record?.event?.type === 'progress-state');
  if (!states.length) return null;
  const last = states.at(-1).event;
  return {
    source: 'recorded progress-state records only; not a live classification',
    transitions: states.map(record => ({
      sequence: record.sequence, recorded_at: record.recorded_at, state: record.event.state, previous_state: record.event.previous_state,
      reason_code: record.event.reason_code, detected_at: record.event.detected_at, detected_after_fact: record.event.detected_after_fact,
      interval: copy(record.event.interval), supersedes: record.event.supersedes, collector: record.event.collector,
    })),
    last_measures: { sequence: states.at(-1).sequence, detected_at: last.detected_at, ...copy(last.measures) },
    thresholds: copy(last.thresholds), thresholds_source: copy(last.thresholds_source),
  };
}
function progressMarkdown(progress) {
  const lines = ['', '## Progress measures', '',
    'From recorded progress-state records only; this is not a live classification. Times are recording and evaluation times, not measured work time.', '',
    '| Record | Evaluated at | State | Previous | Reason | After the fact | Supersedes | Collector |', '| ---: | --- | --- | --- | --- | --- | ---: | --- |'];
  for (const item of progress.transitions) {
    lines.push('| ' + [item.sequence, item.detected_at, item.state, item.previous_state ?? 'none', item.reason_code,
      item.detected_after_fact ? item.interval.from + ' to ' + item.interval.to : 'no', item.supersedes ?? '—', item.collector].map(md).join(' | ') + ' |');
  }
  const m = progress.last_measures;
  lines.push('', 'Measures of record ' + m.sequence + ' (evaluated ' + md(m.detected_at) + '): elapsed ' + m.elapsed_ms + ' ms = wait ' + m.wait_ms +
    ' + declared work ' + m.declared_work_ms + ' + observed activity ' + m.observed_activity_ms + ' + unobserved ' + m.unobserved_ms + ' ms.');
  return lines;
}

function scrubRoot(root, message) {
  let value = String(message).split(/\r?\n/)[0];
  const forms = [root, resolve(root)];
  try { forms.push(realpathSync.native(root), realpathSync(root)); } catch { /* the root may be unreadable */ }
  for (const form of new Set(forms.flatMap(path => [path, path.replaceAll('\\', '/')]))) {
    if (form) value = value.split(form).join('<repository>');
  }
  return value;
}

/**
 * taskRoot is the task-file root (task-files.mjs): the repository (default) or a central audit tree. Telemetry sources come from
 * the repository's stores (collectSources) unless the runtime supplies them (`sources`, a central task's bound sessions).
 */
export function exportReport(root, taskPath, options = {}) {
  const { all = false, followUp, tasksRoot, taskRoot = root } = options;
  if (followUp && all) throw new Error('Follow-up export needs one task, not --all.');
  if (all && taskPath) throw new Error('Choose a task path or --all, not both.');
  if (!all) {
    requireTask(taskPath, tasksRoot);
    const taskDirectory = directoryWithin(taskRoot, taskPath);
    const taskFile = join(taskDirectory, 'task.json');
    if (!existsSync(taskFile) || !lstatSync(taskFile).isFile() || lstatSync(taskFile).isSymbolicLink()) {
      throw new Error('Task record is missing or is not a regular file.');
    }
    return withEvidenceLock(taskRoot, taskPath, tasksRoot, codex => writeReport(root, taskPath, options, codex));
  }
  return writeReport(root, taskPath, options);
}
function writeReport(root, taskPath, { all = false, now, dataDir, followUp, tasksRoot, storeDir, taskRoot = root, sources: supplied }, codex) {
  const usage = supplied?.usage;
  let records = null;
  if (!all && (codex || supplied?.provider === 'codex')) {
    records = readTaskRecords(taskRoot, taskPath, { tasksRoot });
    const bindings = records
      .filter(r => r.event.type === 'provider-session')
      .map(r => ({ task_path: taskPath, session_id: r.event.session_id }));
    supplied = { provider: 'codex', bindings, events: [], excluded: { foreign_root_sessions: [] } };
  }
  const store = storeDir ?? projectStoreDir(root).dir;
  const sources = supplied ?? collectSources(root, { dataDir, storeDir: store });
  let { events, bindings } = sources;
  const { excluded } = sources;
  const round = followUp ? readFollowUp(taskRoot, taskPath, followUp, { tasksRoot }) : null;
  const window = round ? followUpWindow(events, round, now) : null;
  if (window) {
    events = window.events;
    bindings = bindings.filter(binding => binding.task_path === taskPath && window.sessions.has(binding.session_id));
  }
  let report = aggregate(events, bindings, { taskPath: all ? undefined : taskPath, now, tasksRoot, provider: sources.provider });
  const foreign = excluded.foreign_root_sessions.filter(sessionId =>
    all || bindings.some(binding => binding.session_id === sessionId && binding.task_path === taskPath));
  if (foreign.length) {
    // Added only when it applies, so legacy-only exports keep their exact previous shape.
    report.coverage.foreign_root_sessions_excluded = foreign.length;
    report.notes.push(foreign.length + ' bound sessions are registered to another worktree in the user audit store; their user-store events are excluded.');
    delete report.report_id;
    report.report_id = createHash('sha256').update(JSON.stringify(report)).digest('hex').slice(0, 20);
  }
  const output = all ? directoryWithin(root, store + '/reports', true) : directoryWithin(taskRoot, taskPath + (followUp ? '/follow-ups/' + followUp : '') + '/metrics', true);
  if (!all) {
    const priorFile = join(output, 'agents.json');
    const previous = existsSync(priorFile) ? readSnapshot(priorFile) : null;
    if (previous && (previous.scope?.follow_up?.id ?? null) !== (followUp ?? null)) throw new Error('Existing snapshot belongs to a different follow-up scope.');
    if (previous) aggregateSaved([{ taskPath, report: previous }], { now: report.generated_at });
    const local = localSessions(events, bindings, taskPath, report);
    if (previous && !local.size && (!usage || previous.agents.length)) return { report: previous, output, preserved: true };
    if (previous && !previous.agents.length && previous.coverage?.event_records > 0 &&
        !previous.provenance?.sessions?.length) {
      throw new Error('Existing snapshot has observations without session provenance; refusing to replace it.');
    }
    report = snapshotWithHistory(report, previous, local);
  }
  if (window) {
    report.scope.follow_up = window.metadata;
    report.notes.push('Follow-up ' + followUp + ': observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.');
    report.notes.push('Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.');
  }
  if (!all) {
    // Regenerated from the current verified records on each export; never merged from a saved snapshot.
    try { records ??= readTaskRecords(taskRoot, taskPath, { tasksRoot }); } catch (error) {
      if (followUp) throw error;
      report.notes.push('dispatch profiles unavailable: task records failed verification (' + scrubRoot(root, error.message) +
        '); run record --render to investigate');
    }
    // The three files form a single snapshot. Even a CSV-only evidence link
    // freezes the whole set, independently for each follow-up and the task.
    if (records?.length) {
      const targets = new Set(['agents.json', 'agents.csv', 'summary.md'].map(name => pathKey(join(output, name))));
      const linked = records.some(({ evidence, event }) =>
        [evidence?.path, event.verification_path, event.prior_evidence_path].some(path =>
          path && targets.has(pathKey(join(taskRoot, taskPath, path)))));
      if (linked) {
        const prior = join(output, 'agents.json');
        if (!existsSync(prior)) throw new Error('Referenced metrics are immutable. Cannot refresh a partial export.');
        return { report: readSnapshot(prior), output, preserved: true, referenced: true };
      }
    }
    // Activations are counted task-wide (unwindowed events and the original bindings); requests stay windowed.
    const profiles = records ? dispatchProfiles({ records, agents: report.agents, events, bindings,
      lifecycleEvents: sources.events, lifecycleBindings: sources.bindings, taskPath, round }) : null;
    if (profiles) {
      report.dispatches = profiles.dispatches;
      report.dispatch_shared_runtime = profiles.shared;
    }
    // Added only when dispatches carry agent or skills (or results reported_application) and the round has rows, so every other export keeps its shape.
    const routing = records ? routingSection({ records, agents: report.agents, lifecycleEvents: sources.events, lifecycleBindings: sources.bindings, taskPath, round }) : null;
    if (routing?.length) report.routing = routing;
    // Added only when progress-state records exist, so every other export keeps its exact previous shape.
    const progress = records ? progressSection(records) : null;
    if (progress) report.progress = progress;
    if (records && usage && sources.provider === 'codex') {
      report.codex_usage = usage(records, followUp);
      report.notes = ['Codex model request counts are unknown. Request rows and CSV cover the separate API request feed only.'];
    }
  }
  atomicWrite(output, 'agents.json', JSON.stringify(report, null, 2) + '\n');
  atomicWrite(output, 'agents.csv', toCsv(report));
  atomicWrite(output, 'summary.md', toMarkdown(report));
  return { report, output, preserved: false };
}

function savedRow(row, taskPath) {
  if (!row || row.task_path !== taskPath || !text(row.session_id) ||
      !['agent', 'coordinator', 'compaction', 'unattributed'].includes(row.scope)) {
    throw new Error('Invalid saved audit row identity.');
  }
  const result = {};
  const stringFields = ['task_path', 'session_id', 'agent_id', 'scope', 'query_source', 'status',
    'first_observed_at', 'last_observed_at', 'coverage'];
  const arrayFields = ['agent_types', 'configured_models', 'configured_efforts', 'requested_models',
    'requested_efforts', 'observed_models', 'observed_request_efforts', 'stop_hook_effort_settings', 'warnings'];
  const numberFields = ['activations', 'completed_activations', 'observed_span_ms', 'active_duration_ms',
    'observed_closed_interval_ms', 'reported_completed_calls', 'reported_run_duration_ms', 'reported_tool_count',
    'api_request_count', 'api_duration_ms', 'total_tokens', 'duplicate_requests_discarded',
    'conflicting_request_duplicates', 'requests_without_identity'];
  for (const field of stringFields) {
    if (row[field] !== null && (typeof row[field] !== 'string' || row[field].length > 4096)) {
      throw new Error('Invalid saved audit string field: ' + field);
    }
    result[field] = row[field];
  }
  for (const field of arrayFields) {
    if (!Array.isArray(row[field]) || row[field].some(value => typeof value !== 'string' || value.length > 4096)) {
      throw new Error('Invalid saved audit list: ' + field);
    }
    result[field] = [...row[field]];
  }
  for (const field of numberFields) {
    if (row[field] !== null && (field.endsWith('_ms') ? finiteDuration(row[field]) : finiteCount(row[field])) === null) throw new Error('Invalid saved audit count: ' + field);
    result[field] = row[field];
  }
  result.tokens = {}; result.token_field_coverage = {};
  for (const field of TOKEN_FIELDS) {
    const value = row.tokens?.[field], covered = row.token_field_coverage?.[field];
    if ((value !== null && finiteCount(value) === null) || finiteCount(covered) === null ||
        covered > row.api_request_count) throw new Error('Invalid saved token coverage.');
    result.tokens[field] = value;
    result.token_field_coverage[field] = covered;
  }
  for (const field of ['source_generated_at', 'source_report_id']) {
    if (row[field] !== undefined) {
      if (!text(row[field]) || row[field].length > 256 ||
          (field === 'source_generated_at' && millis(row[field]) === null)) throw new Error('Invalid saved source provenance.');
      result[field] = row[field];
    }
  }
  result.observation_kind = observationKind(result);
  return result;
}

/** Combine exported task snapshots, never raw local events. Latest row per task/session/agent wins. */
export function aggregateSaved(snapshots, { now = new Date() } = {}) {
  const sources = [], rows = new Map();
  let duplicates = 0;
  for (const { taskPath, report } of snapshots) {
    if (!safeTask(taskPath) || report?.schema_version !== 1 || report.scope?.task_path !== taskPath ||
        millis(report.generated_at) === null || !text(report.report_id) || !Array.isArray(report.agents)) {
      throw new Error('Invalid saved task audit snapshot.');
    }
    sources.push({ task_path: taskPath, generated_at: report.generated_at, report_id: report.report_id });
    for (const original of report.agents) {
      const row = savedRow(original, taskPath);
      const identity = JSON.stringify([taskPath, row.session_id, row.scope, row.agent_id ?? row.query_source]);
      const previous = rows.get(identity);
      if (previous) duplicates++;
      const sourceCutoff = row.source_generated_at ?? report.generated_at;
      if (!previous || millis(sourceCutoff) > millis(previous.source_generated_at)) {
        rows.set(identity, { ...row, source_generated_at: sourceCutoff, source_report_id: row.source_report_id ?? report.report_id });
      }
    }
  }
  const agents = [...rows.values()].sort((a, b) =>
    JSON.stringify([a.task_path, a.session_id, a.scope, a.agent_id]).localeCompare(
      JSON.stringify([b.task_path, b.session_id, b.scope, b.agent_id])));
  const totalRequests = agents.reduce((total, row) => total + row.api_request_count, 0);
  const tokens = {}, fieldCoverage = {};
  for (const field of TOKEN_FIELDS) {
    tokens[field] = sumKnown(agents.map(row => row.tokens[field]));
    fieldCoverage[field] = agents.reduce((total, row) => total + row.token_field_coverage[field], 0);
  }
  const times = agents.flatMap(row => [millis(row.first_observed_at), millis(row.last_observed_at)])
    .filter(value => value !== null);
  const result = {
    schema_version: 1, generated_at: new Date(now).toISOString(), is_provisional: true,
    scope: { task_path: null, task_paths: unique(sources.map(source => source.task_path)), mode: 'saved_snapshots' },
    provenance: { sources },
    coverage: { source_snapshots: snapshots.length, duplicate_rows_discarded: duplicates },
    summary: {
      agent_rows: agents.filter(row => row.scope === 'agent').length,
      unidentified_lifecycle_rows: agents.filter(row => observationKind(row) === 'unidentified_lifecycle').length,
      coordinator_rows: agents.filter(row => row.scope === 'coordinator').length,
      other_rows: agents.filter(row => !['agent', 'coordinator'].includes(row.scope)).length,
      api_request_count: totalRequests, tokens, token_field_coverage: fieldCoverage,
      total_tokens: totalRequests > 0 && TOKEN_FIELDS.every(field => fieldCoverage[field] === totalRequests)
        ? sumKnown(Object.values(tokens)) : null,
      observed_event_span_ms: times.length > 1 ? Math.max(...times) - Math.min(...times) : null,
      api_duration_ms: sumDuration(agents.map(row => row.api_duration_ms)),
      duplicate_requests_discarded: agents.reduce((total, row) => total + row.duplicate_requests_discarded, 0),
      conflicting_request_duplicates: agents.reduce((total, row) => total + row.conflicting_request_duplicates, 0),
      requests_without_identity: agents.reduce((total, row) => total + row.requests_without_identity, 0),
    },
    notes: [
      'Saved snapshots only; this report does not merge local raw telemetry.',
      'Each source retains its own cutoff and coverage. Missing, late or dropped telemetry remains unknown.',
      'When snapshots overlap, the newest cutoff for each task/session/agent row is selected, never added twice.',
      'Agent active time, observed span and API-request time remain different measures; parallel durations are not task wall time.',
    ], agents,
  };
  if (!snapshots.length) result.notes.push('No committed per-task metric snapshots were found.');
  result.report_id = createHash('sha256').update(JSON.stringify(result)).digest('hex').slice(0, 20);
  return result;
}

export function exportSaved(root, { now, tasksRoot, storeDir, taskRoot = root } = {}) {
  const base = tasksRootOf(tasksRoot);
  const tasksDirectory = directoryWithin(taskRoot, base);
  const snapshots = [];
  for (const entry of readdirSync(tasksDirectory, { withFileTypes: true })) {
    const taskPath = base + '/' + entry.name;
    if (!safeTask(taskPath)) continue;
    if (entry.isSymbolicLink()) throw new Error('Saved task directories must not be links.');
    if (!entry.isDirectory()) continue;
    const taskDirectory = directoryWithin(taskRoot, taskPath);
    if (!existsSync(join(taskDirectory, 'metrics'))) continue;
    const metrics = directoryWithin(taskRoot, taskPath + '/metrics');
    const file = join(metrics, 'agents.json');
    if (!existsSync(file)) continue;
    const info = lstatSync(file);
    if (info.isSymbolicLink() || !info.isFile() || info.size > 8 * 1024 * 1024) {
      throw new Error('Saved audit snapshot must be a bounded regular file.');
    }
    snapshots.push({ taskPath, report: JSON.parse(readFileSync(file, 'utf8')) });
  }
  const report = aggregateSaved(snapshots, { now });
  const output = directoryWithin(root, (storeDir ?? projectStoreDir(root).dir) + '/reports', true);
  atomicWrite(output, 'saved-agents.json', JSON.stringify(report, null, 2) + '\n');
  atomicWrite(output, 'saved-agents.csv', toCsv(report));
  atomicWrite(output, 'saved-summary.md', toMarkdown(report));
  return { report, output };
}

export function main(argv = process.argv.slice(2), root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), { tasksRoot, taskRoot = root, sources } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    all: { type: 'boolean' }, saved: { type: 'boolean' }, 'follow-up': { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/audit-report.mjs docs/tasks/<task-id> [--follow-up F001] | --all | --saved');
    return;
  }
  if ((values['follow-up'] && (values.all || values.saved)) || (values.all && values.saved) || ((values.all || values.saved) ? positionals.length !== 0 : positionals.length !== 1)) {
    throw new Error('Supply one task directory, --all or --saved. See --help.');
  }
  // User store through machine-local resolution (agent-audit userStoreDir): coded conflicts, a split store and
  // invalid machine-local input stop the export; under the test guard only an explicit override counts.
  const dataDir = values.saved || sources?.provider === 'codex' ? undefined : userStoreDir(process.env) ?? undefined;
  const { report, output, preserved, referenced } = values.saved ? exportSaved(root, { tasksRoot, taskRoot })
    : exportReport(root, positionals[0], { all: Boolean(values.all), dataDir, followUp: values['follow-up'], tasksRoot, taskRoot, ...(sources ? { sources } : {}) });
  if (referenced) console.log('Referenced metrics preserved unchanged. Use separate evidence for newer observations.');
  else if (preserved) console.log('No local observations: existing task snapshot preserved unchanged.');
  console.log('Audit snapshot: ' + output + (report.codex_usage
    ? '\nCodex ' + report.codex_usage.status + ' · provider tokens ' + number(report.codex_usage.totals.total_tokens)
    : '\nObserved API requests: ' + report.summary.api_request_count) +
    '\nCapture: provisional; inspect coverage and warnings.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
