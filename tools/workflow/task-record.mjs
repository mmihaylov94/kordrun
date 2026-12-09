#!/usr/bin/env node
// Advisory task records. These observations do not grant publication or certify runtime/CI state.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, uptime } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { evaluateProfile, evaluationInput, PROFILE_ROLES, PROFILE_FIELDS, EFFORT_LEVELS } from './dispatch-profile.mjs';

const MARKER = '<!-- dayflow-generated-task-record:1 -->';
const MAX = 2 * 1024 * 1024;
const EVIDENCE_ALGORITHM = 'sha256-utf8-lf-v1';
const DEFAULT_TASKS_ROOT = 'docs/tasks';
const CONFIG_SOURCES = ['kordrun.config.json', 'shared', 'task-overrides'];
const CONFIG_PHASES = ['start', 'resume', 'override'];
const MAX_OVERRIDES = 999;
const ADDITIVE_POINTERS = new Set(['/task/extra_verification']);
export const LOCAL_COMMIT_ONLY = 'local-commit task: only local-complete delivery is allowed';
export const OVERRIDE_EVIDENCE_CHANGED = 'ERR_KORDRUN_OVERRIDE_EVIDENCE_CHANGED';
export const TASK_LOCKED = 'ERR_KORDRUN_TASK_LOCKED';
const CONFIG_KIND = 'kordrun-config-resolution';
const MAX_RESOLUTIONS = 999;
const resolutionPath = ordinal => 'config/' + String(ordinal).padStart(3, '0') + '-resolution.json';
const recordName = sequence => String(sequence).padStart(6, '0') + '.json';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const digest = value => createHash('sha256').update(value).digest('hex');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit = 2000) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value);
const sha = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const md = value => String(value ?? 'unavailable').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('`', "'");
const pathOK = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !/[\\:\0]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..' &&
    !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
function present(path) {
  try { lstatSync(path); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function keys(value, allowed, required = []) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) {
    throw new Error('Invalid audit record fields (timestamps are supplied by the recorder only).');
  }
}
function directory(root, relative, create = false) {
  if (!pathOK(relative)) throw new Error('Unsafe audit path.');
  let current = root;
  for (const part of relative.split('/')) {
    current = join(current, part);
    if (!present(current)) {
      if (!create) throw new Error('Audit directory does not exist.');
      mkdirSync(current);
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Audit directories must not be links.');
  }
  return current;
}
function file(root, relative, { missing = false } = {}) {
  if (!pathOK(relative)) throw new Error('Unsafe audit reference.');
  const parts = relative.split('/'), name = parts.pop();
  const parent = parts.length ? directory(root, parts.join('/')) : root;
  const path = join(parent, name);
  if (missing && !present(path)) return path;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX) throw new Error('Audit evidence/output must be a bounded regular file.');
  return path;
}
// The task directory is exactly one lowercase segment directly under the tasks root (default docs/tasks).
function taskLocation(taskPath, tasksRoot) {
  const base = tasksRoot ?? DEFAULT_TASKS_ROOT;
  if (!pathOK(base)) throw new Error('Unsafe tasks root.');
  const prefix = base + '/';
  if (typeof taskPath !== 'string' || !taskPath.startsWith(prefix) || !/^[a-z0-9][a-z0-9-]*$/.test(taskPath.slice(prefix.length)) ||
      !pathOK(taskPath)) throw new Error('Use a repository-relative ' + base + '/<task-id>.');
  return { tasksRoot: base, taskId: taskPath.slice(prefix.length) };
}
function taskDirectory(root, taskPath, tasksRoot) {
  taskLocation(taskPath, tasksRoot);
  const task = directory(realpathSync(root), taskPath);
  const metadata = JSON.parse(readFileSync(file(task, 'task.json'), 'utf8'));
  if (!object(metadata) || metadata.id !== taskPath.split('/').at(-1)) throw new Error('Task identity does not match its directory.');
  return task;
}
function optionalText(value) { return value === undefined || value === null ? null : value; }
function strings(value) { return value === undefined ? [] : value; }
function validStrings(value) { return Array.isArray(value) && value.length <= 100 && value.every(item => text(item)); }
const positiveInt = value => Number.isSafeInteger(value) && value >= 1;
const nullableText = value => value === null || text(value, 200);
// Progress records (plan 005 section 5.6). The vocabularies mirror the progress classifier module, which this module never imports.
const PROGRESS_STATES = ['idle', 'active', 'quiet', 'long-running', 'waiting-user', 'waiting-ci', 'usage-limit-pause', 'probable-stall'];
const PROGRESS_REASONS = ['no-pending-work', 'user-input-pending', 'usage-limit-declared', 'no-progress-after-usage-reset', 'ci-pending', 'ci-long-running',
  'in-declared-wait', 'wait-past-expected', 'wait-exceeded', 'recent-progress', 'quiet-period', 'no-progress', 'recovered', 'reclassified-by-declaration'];
const WAIT_KINDS = ['command', 'device', 'agent', 'user', 'ci', 'usage-limit'];
const THRESHOLD_BOUNDS = { quiet_minutes: [1, 1440], long_running_minutes: [1, 1440], agent_long_running_minutes: [1, 1440], stall_multiple: [2, 10],
  probable_stall_minutes: [1, 1440], usage_limit_grace_minutes: [1, 1440], ci_long_running_minutes: [1, 1440] };
const MEASURE_FIELDS = ['elapsed_ms', 'wait_ms', 'declared_work_ms', 'observed_activity_ms', 'unobserved_ms'];
const FREQUENCY_RULE = 'progress records are limited to phase changes and wait start/end';
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
/** A canonical UTC instant (toISOString) from an ISO 8601 date-time with an explicit offset; throws otherwise. */
function instant(value, label) {
  if (typeof value !== 'string' || !ISO_TIME.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('Invalid progress record: ' + label + ' must be an ISO 8601 time with a time zone.');
  return new Date(Date.parse(value)).toISOString();
}
const nonNegativeInt = value => Number.isSafeInteger(value) && value >= 0;
const waitKey = wait => wait.kind + ' ' + (wait.ref ?? '(no ref)');
// Route records (schema revision 1): the coordinator chooses the route; the recorder validates codes and transitions.
const ROUTES = ['lightweight', 'full'];
const ROUTE_SOURCES = ['default', 'user-opt-in', 'escalation'];
export const ROUTE_TRIGGERS = ['scope-breadth', 'ambiguity', 'risk-audit', 'risk-gate', 'risk-security', 'risk-config-contract', 'risk-public-interface',
  'repair-exhausted', 'reviewer-escalation'];
const FOLLOW_UP_ID = /^F[0-9]{3,6}$/;
// Roles allowed while a scope's latest route is lightweight, with the number of distinct worker identities per scope.
const LIGHTWEIGHT_ROLES = {
  feature: { 'kordrun:implementer': 1, 'kordrun:code-reviewer': Infinity },
  bug: { 'kordrun:bug-investigator': Infinity, 'kordrun:test-writer': 1, 'kordrun:implementer': 1, 'kordrun:code-reviewer': Infinity },
};
const WORKFLOWS = Object.keys(LIGHTWEIGHT_ROLES);
// Batched recording: one input file, one immutable record per event, all validated before anything is written.
const BATCH_ID = /^B[0-9]{3,6}$/;
const MAX_BATCH_EVENTS = 50;
const RUNTIME_ONLY_TYPES = ['config-resolution', 'task-override', 'progress-state'];
const batchId = ordinal => 'B' + String(ordinal).padStart(3, '0');
/** Input route record: { type, scope, route, source, triggers?, reason?, evidence_path, quote? } normalized with explicit values. */
function routeEvent(input) {
  keys(input, ['type', 'scope', 'route', 'source', 'triggers', 'reason', 'evidence_path', 'quote'], ['type', 'scope', 'route', 'source', 'evidence_path']);
  const fail = message => { throw new Error('Invalid route record: ' + message + '.'); };
  const event = { type: 'route', scope: input.scope, route: input.route, source: input.source, triggers: input.triggers ?? [],
    reason: optionalText(input.reason), evidence_path: input.evidence_path, quote: optionalText(input.quote) };
  if (event.scope !== null && (typeof event.scope !== 'string' || !FOLLOW_UP_ID.test(event.scope))) fail('scope must be null (the task) or a follow-up ID');
  if (!ROUTES.includes(event.route)) fail('route must be lightweight or full');
  if (!ROUTE_SOURCES.includes(event.source)) fail('source must be one of ' + ROUTE_SOURCES.join(', '));
  if (!Array.isArray(event.triggers) || event.triggers.some(code => !ROUTE_TRIGGERS.includes(code)) || new Set(event.triggers).size !== event.triggers.length) {
    fail('triggers must be distinct codes from ' + ROUTE_TRIGGERS.join(', '));
  }
  event.triggers = [...event.triggers];
  if (event.reason !== null && !text(event.reason, 400)) fail('reason must be null or text of at most 400 characters');
  if (event.quote !== null && !text(event.quote, 200)) fail('quote must be null or text of at most 200 characters');
  if (!pathOK(event.evidence_path)) fail('evidence_path must be a task-relative file');
  if (event.route === 'lightweight') {
    if (event.source !== 'default' || event.triggers.length || event.quote !== null) fail('lightweight is recorded only with source default, no triggers and no quote');
    const expected = event.scope === null ? /^prompts\/[0-9]{3}\.md$/.test(event.evidence_path) : event.evidence_path.startsWith('follow-ups/' + event.scope + '/');
    if (!expected) fail('a default route cites the task prompt (prompts/NNN.md) or the follow-up\'s own prompt');
  } else if (event.source === 'user-opt-in') {
    if (event.triggers.length || event.quote === null) fail('a user opt-in records the verbatim quote and no triggers');
  } else if (event.source === 'escalation') {
    if (!event.triggers.length || event.reason === null || event.quote !== null) fail('an escalation records at least one trigger code, a reason and no quote');
  } else fail('full is recorded only as a user opt-in or an escalation');
  return event;
}
/** Input-mode progress record: { type, phase, step?, counter?, wait?, note? } normalized with explicit nulls. */
function progressEvent(input) {
  keys(input, ['type', 'phase', 'step', 'counter', 'wait', 'note'], ['type', 'phase']);
  const fail = message => { throw new Error('Invalid progress record: ' + message + '.'); };
  const event = { type: 'progress', phase: input.phase, step: optionalText(input.step), counter: null, wait: null, note: optionalText(input.note) };
  if (!text(event.phase, 200)) fail('phase must be text of at most 200 characters');
  if (event.step !== null && !text(event.step, 400)) fail('step must be null or text of at most 400 characters');
  if (event.note !== null && !text(event.note, 400)) fail('note must be null or text of at most 400 characters');
  if (input.counter !== undefined && input.counter !== null) {
    keys(input.counter, ['done', 'total'], ['done', 'total']);
    if (!nonNegativeInt(input.counter.done) || !positiveInt(input.counter.total) || input.counter.done > input.counter.total) fail('counter needs 0 <= done <= total and total >= 1');
    event.counter = { done: input.counter.done, total: input.counter.total };
  }
  if (input.wait !== undefined && input.wait !== null) {
    const wait = input.wait;
    keys(wait, ['kind', 'action', 'ref', 'expected_minutes', 'resets_at', 'declared_after_fact', 'started_at'], ['kind', 'action']);
    if (!WAIT_KINDS.includes(wait.kind)) fail('wait.kind must be one of ' + WAIT_KINDS.join(', '));
    if (!['start', 'end'].includes(wait.action)) fail('wait.action must be start or end');
    const normalized = { kind: wait.kind, action: wait.action, ref: wait.ref ?? null, expected_minutes: wait.expected_minutes ?? null,
      resets_at: wait.resets_at ?? null, declared_after_fact: wait.declared_after_fact ?? false, started_at: wait.started_at ?? null };
    // A command ID or a head SHA; never a session ID, agent ID or model.
    if (normalized.ref !== null && (!text(normalized.ref, 200) || (!id(normalized.ref) && !sha(normalized.ref)))) fail('wait.ref must be null, a command ID or a head SHA');
    if (typeof normalized.declared_after_fact !== 'boolean') fail('wait.declared_after_fact must be a boolean');
    const starting = normalized.action === 'start';
    if (normalized.expected_minutes !== null) {
      if (!starting || !['command', 'device'].includes(normalized.kind)) fail('wait.expected_minutes is declared only when a command or device wait starts');
      if (!Number.isSafeInteger(normalized.expected_minutes) || normalized.expected_minutes < 1 || normalized.expected_minutes > 1440) fail('wait.expected_minutes must be an integer from 1 to 1440');
    }
    if (normalized.resets_at !== null) {
      if (!starting || normalized.kind !== 'usage-limit') fail('wait.resets_at is declared only when a usage-limit wait starts');
      normalized.resets_at = instant(normalized.resets_at, 'wait.resets_at');
    }
    if (normalized.declared_after_fact && (!starting || normalized.kind !== 'usage-limit')) fail('only a usage-limit wait start can be declared after the fact');
    if (normalized.declared_after_fact !== (normalized.started_at !== null)) fail('wait.started_at is required with, and allowed only with, declared_after_fact');
    if (normalized.started_at !== null) normalized.started_at = instant(normalized.started_at, 'wait.started_at');
    event.wait = normalized;
  }
  return event;
}
/** Stored-mode progress-state record (runtime only). Exact keys: no session IDs, agent IDs or models can be stored. */
function progressStateEvent(input) {
  const fields = ['type', 'state', 'previous_state', 'phase', 'reason_code', 'reason', 'recovery_action', 'last_progress', 'interval', 'detected_at',
    'detected_after_fact', 'supersedes', 'thresholds', 'thresholds_source', 'collector', 'measures'];
  keys(input, fields, fields);
  const fail = message => { throw new Error('Invalid progress-state record: ' + message + '.'); };
  if (!PROGRESS_STATES.includes(input.state) || (input.previous_state !== null && !PROGRESS_STATES.includes(input.previous_state))) fail('state');
  if (input.phase !== null && !text(input.phase, 200)) fail('phase');
  if (!PROGRESS_REASONS.includes(input.reason_code) || !text(input.reason) || (input.recovery_action !== null && !text(input.recovery_action))) fail('reason');
  let lastProgress = null;
  if (input.last_progress !== null) {
    keys(input.last_progress, ['sequence', 'at', 'source', 'timestamp_source'], ['sequence', 'at', 'source', 'timestamp_source']);
    const item = input.last_progress;
    if ((item.sequence !== null && !positiveInt(item.sequence)) || !['record', 'progress', 'collector'].includes(item.source) ||
        !['recorded', 'event', 'received'].includes(item.timestamp_source)) fail('last_progress');
    lastProgress = { sequence: item.sequence, at: instant(item.at, 'last_progress.at'), source: item.source, timestamp_source: item.timestamp_source };
  }
  let interval = null;
  if (input.interval !== null) {
    keys(input.interval, ['from', 'to'], ['from', 'to']);
    interval = { from: instant(input.interval.from, 'interval.from'), to: instant(input.interval.to, 'interval.to') };
    if (Date.parse(interval.from) > Date.parse(interval.to)) fail('interval must not end before it starts');
  }
  if (typeof input.detected_after_fact !== 'boolean' || (input.detected_after_fact && interval === null)) fail('a state detected after the fact needs its interval');
  if (input.supersedes !== null && !positiveInt(input.supersedes)) fail('supersedes');
  keys(input.thresholds, Object.keys(THRESHOLD_BOUNDS), Object.keys(THRESHOLD_BOUNDS));
  keys(input.thresholds_source, Object.keys(THRESHOLD_BOUNDS), Object.keys(THRESHOLD_BOUNDS));
  for (const [key, [min, max]] of Object.entries(THRESHOLD_BOUNDS)) {
    const value = input.thresholds[key];
    if (!Number.isSafeInteger(value) || value < min || value > max || !['default', 'project'].includes(input.thresholds_source[key])) fail('thresholds');
  }
  if (!['available', 'unbound', 'unavailable'].includes(input.collector)) fail('collector');
  keys(input.measures, MEASURE_FIELDS, MEASURE_FIELDS);
  if (MEASURE_FIELDS.some(key => !nonNegativeInt(input.measures[key])) ||
      input.measures.elapsed_ms !== input.measures.wait_ms + input.measures.declared_work_ms + input.measures.observed_activity_ms + input.measures.unobserved_ms) {
    fail('measures must be non-negative integers whose parts add up to elapsed_ms');
  }
  return { type: 'progress-state', state: input.state, previous_state: input.previous_state, phase: input.phase, reason_code: input.reason_code, reason: input.reason,
    recovery_action: input.recovery_action, last_progress: lastProgress, interval, detected_at: instant(input.detected_at, 'detected_at'),
    detected_after_fact: input.detected_after_fact, supersedes: input.supersedes,
    thresholds: Object.fromEntries(Object.keys(THRESHOLD_BOUNDS).map(key => [key, input.thresholds[key]])),
    thresholds_source: Object.fromEntries(Object.keys(THRESHOLD_BOUNDS).map(key => [key, input.thresholds_source[key]])),
    collector: input.collector, measures: Object.fromEntries(MEASURE_FIELDS.map(key => [key, input.measures[key]])) };
}
// Canonical JSON (sorted keys) for the deep-equality check between supplied and recomputed profile evidence.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function settings(value) {
  const fail = () => { throw new Error('Invalid profile_evidence settings.'); };
  keys(value, PROFILE_FIELDS, PROFILE_FIELDS);
  for (const field of PROFILE_FIELDS) keys(value[field], ['value', 'via'], ['value', 'via']);
  if (!text(value.model.value, 200) || !['parameter', 'definition'].includes(value.model.via)) fail();
  if (!EFFORT_LEVELS.includes(value.effort.value) || value.effort.via !== 'parameter') fail();
  if (!positiveInt(value.max_turns.value) || value.max_turns.via !== 'definition') fail();
  return Object.fromEntries(PROFILE_FIELDS.map(field => [field, { value: value[field].value, via: value[field].via }]));
}
/** Shape-only checks of the optional dispatch profile_evidence fragment (no record context). */
function profileEvidence(value, event) {
  const fail = message => { throw new Error('Invalid profile_evidence: ' + message + '.'); };
  const fields = ['schema', 'role', 'config_record', 'configured', 'effective', 'installed', 'requested', 'in_effect_from', 'in_effect', 'warnings', 'profile_change'];
  keys(value, fields, fields);
  if (!/^kordrun:/.test(event.role)) fail('it is recorded only for kordrun: roles');
  if (value.schema !== 1) fail('unknown schema');
  if (!PROFILE_ROLES.includes(value.role) || 'kordrun:' + value.role !== event.role) fail('role must equal the dispatch role without kordrun:');
  if (!positiveInt(value.config_record)) fail('config_record must be a record sequence');
  const profile = (entry, label) => {
    keys(entry, PROFILE_FIELDS, PROFILE_FIELDS);
    if (!nullableText(entry.model) || !nullableText(entry.effort) || (entry.max_turns !== null && !positiveInt(entry.max_turns))) fail(label + ' values');
    return { model: entry.model, effort: entry.effort, max_turns: entry.max_turns };
  };
  const configured = profile(value.configured, 'configured'), effective = profile(value.effective, 'effective'), installed = profile(value.installed, 'installed');
  if (!positiveInt(installed.max_turns)) fail('installed max_turns must be a verified integer');
  if (!Array.isArray(value.warnings) || value.warnings.length > 10) fail('warnings');
  const warnings = value.warnings.map(item => {
    keys(item, ['code', 'configured', 'in_effect'], ['code', 'configured', 'in_effect']);
    if (item.code !== 'max_turns.installed-lower' || !positiveInt(item.configured) || !positiveInt(item.in_effect)) fail('warnings');
    return { code: item.code, configured: item.configured, in_effect: item.in_effect };
  });
  let change = null;
  if (value.profile_change !== null) {
    if (event.mode !== 'replacement' || !Array.isArray(value.profile_change) || !value.profile_change.length || value.profile_change.length > 3) fail('profile_change is recorded only on a replacement');
    change = value.profile_change.map(item => {
      keys(item, ['field', 'from', 'to'], ['field', 'from', 'to']);
      if (!PROFILE_FIELDS.includes(item.field) || [item.from, item.to].some(v => v !== null && !text(v, 200) && !positiveInt(v))) fail('profile_change');
      return { field: item.field, from: item.from, to: item.to };
    });
  }
  const resume = event.mode === 'resume';
  if (resume ? (value.requested !== null || !id(value.in_effect_from) || value.in_effect === null)
    : (value.requested === null || value.in_effect_from !== null || value.in_effect !== null)) {
    fail(resume ? 'a resume records requested null with in_effect_from and in_effect' : 'a new or replacement dispatch records requested and no in_effect');
  }
  return { schema: 1, role: value.role, config_record: value.config_record, configured, effective, installed,
    requested: resume ? null : settings(value.requested), in_effect_from: resume ? value.in_effect_from : null, in_effect: resume ? settings(value.in_effect) : null,
    warnings, profile_change: change };
}
// Input mode validates coordinator-supplied events; stored mode also accepts runtime-only event types.
function normalize(input, mode = 'input') {
  if (!object(input)) throw new Error('Supply one structured audit event.');
  const type = input.type;
  let event;
  if (type === 'config-resolution') {
    if (mode !== 'stored') throw new Error('Configuration evidence is written only by the runtime.');
    const fields = ['type', 'phase', 'project_id', 'task_id', 'changed_sources', 'note', 'resolution_path'];
    keys(input, fields, fields);
    event = { type, phase: input.phase, project_id: input.project_id, task_id: input.task_id,
      changed_sources: input.changed_sources, note: input.note, resolution_path: input.resolution_path };
    if (!CONFIG_PHASES.includes(event.phase) || !text(event.project_id, 200) ||
        typeof event.task_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,199}$/.test(event.task_id) ||
        !Array.isArray(event.changed_sources) || event.changed_sources.some(label => !CONFIG_SOURCES.includes(label)) ||
        new Set(event.changed_sources).size !== event.changed_sources.length ||
        (event.note !== null && !text(event.note)) ||
        typeof event.resolution_path !== 'string' || !/^config\/[0-9]{3}-resolution\.json$/.test(event.resolution_path)) {
      throw new Error('Invalid configuration resolution record.');
    }
    event.changed_sources = [...event.changed_sources];
  } else if (type === 'task-override') {
    if (mode !== 'stored') throw new Error('Task overrides are written only by the runtime.');
    const fields = ['type', 'override_id', 'pointer', 'value', 'source', 'evidence_path', 'quote_sha256', 'supersedes'];
    keys(input, fields, fields);
    event = { type, override_id: input.override_id, pointer: input.pointer, value: structuredClone(input.value), source: input.source,
      evidence_path: input.evidence_path, quote_sha256: input.quote_sha256, supersedes: input.supersedes };
    if (!/^O[0-9]{3}$/.test(event.override_id ?? '') || typeof event.pointer !== 'string' || !/^\/[^\u0000]{1,199}$/.test(event.pointer) ||
        event.value === null || event.value === undefined || event.source !== 'user-instruction' || !pathOK(event.evidence_path) ||
        typeof event.quote_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(event.quote_sha256) ||
        (event.supersedes !== null && !/^O[0-9]{3}$/.test(event.supersedes))) {
      throw new Error('Invalid task override record.');
    }
  } else if (type === 'dispatch') {
    keys(input, ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'runtime_id', 'profile', 'profile_evidence', 'phase', 'group', 'dependencies', 'ownership', 'snapshot', 'prompt_path', 'reason'],
      ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'prompt_path']);
    event = { type, dispatch_id: input.dispatch_id, worker_id: input.worker_id, mode: input.mode, role: input.role,
      runtime_id: optionalText(input.runtime_id), profile: input.profile ?? null, phase: optionalText(input.phase), group: optionalText(input.group),
      dependencies: strings(input.dependencies), ownership: strings(input.ownership), snapshot: optionalText(input.snapshot), prompt_path: input.prompt_path, reason: optionalText(input.reason) };
    if (!id(event.dispatch_id) || !id(event.worker_id) || !['new', 'resume', 'replacement'].includes(event.mode) || !text(event.role, 200) ||
        !pathOK(event.prompt_path) || !validStrings(event.dependencies) || !validStrings(event.ownership) ||
        ['runtime_id', 'phase', 'group', 'snapshot', 'reason'].some(key => event[key] !== null && !text(event[key])) ||
        (event.mode === 'replacement' && !text(event.reason))) throw new Error('Invalid dispatch.');
    if (event.profile !== null) {
      keys(event.profile, ['model', 'effort'], ['model', 'effort']);
      if ([event.profile.model, event.profile.effort].some(value => value !== null && !text(value, 200))) throw new Error('Invalid requested profile.');
    }
    // Optional; omitted when absent or null so unconfigured and historical records keep their exact shape.
    if (input.profile_evidence !== undefined && input.profile_evidence !== null) {
      if (event.profile !== null) throw new Error('profile_evidence and the legacy profile are mutually exclusive.');
      event.profile_evidence = profileEvidence(input.profile_evidence, event);
    }
  } else if (type === 'result') {
    keys(input, ['type', 'dispatch_id', 'outcome', 'result_path', 'runtime_id'], ['type', 'dispatch_id', 'outcome', 'result_path']);
    event = { type, dispatch_id: input.dispatch_id, outcome: input.outcome, result_path: input.result_path, runtime_id: optionalText(input.runtime_id) };
    if (!id(event.dispatch_id) || !['completed', 'partial', 'failed', 'cancelled'].includes(event.outcome) || !pathOK(event.result_path) ||
        (event.runtime_id !== null && !text(event.runtime_id))) throw new Error('Invalid result.');
  } else if (type === 'follow-up') {
    const starting = input.action === 'start' || input.action === 'continue';
    const allowed = starting
      ? ['type', 'action', 'follow_up_id', 'session_id', 'context_mode', 'prompt_path']
      : ['type', 'action', 'follow_up_id', 'outcome', 'evidence_path'];
    keys(input, allowed, allowed);
    event = { ...input };
    if (!/^F[0-9]{3,6}$/.test(event.follow_up_id ?? '') ||
        !['start', 'continue', 'finish'].includes(event.action)) throw new Error('Invalid follow-up identity/action.');
    if (starting ? (!text(event.session_id, 200) || !['continued', 'reconstructed'].includes(event.context_mode) || !pathOK(event.prompt_path))
      : (!['completed', 'blocked', 'cancelled'].includes(event.outcome) || !pathOK(event.evidence_path))) throw new Error('Invalid follow-up evidence/context.');
    const reference = starting ? event.prompt_path : event.evidence_path;
    if (!reference.startsWith('follow-ups/' + event.follow_up_id + '/')) throw new Error('Follow-up evidence must live in its numbered folder.');
  } else if (type === 'outcome') {
    keys(input, ['type', 'follow_up_id', 'outcome', 'evidence_path'], ['type', 'follow_up_id', 'outcome', 'evidence_path']);
    event = { ...input };
    if ((event.follow_up_id !== null && !/^F[0-9]{3,6}$/.test(event.follow_up_id)) ||
        !['completed', 'blocked', 'cancelled'].includes(event.outcome) || !pathOK(event.evidence_path)) {
      throw new Error('Invalid final outcome.');
    }
    const prefix = event.follow_up_id === null ? '' : 'follow-ups/' + event.follow_up_id + '/';
    if (!new RegExp('^' + prefix + 'outcomes/[0-9]{3}\\.md$').test(event.evidence_path)) {
      throw new Error('Final outcomes must use numbered files in their task or follow-up outcomes folder.');
    }
  } else if (type === 'checkpoint') {
    keys(input, ['type', 'stage', 'next_action', 'open_items', 'summary'], ['type', 'stage', 'next_action']);
    event = { type, stage: input.stage, next_action: input.next_action, open_items: strings(input.open_items), summary: optionalText(input.summary) };
    if (!text(event.stage, 200) || !text(event.next_action) || !validStrings(event.open_items) || (event.summary !== null && !text(event.summary))) throw new Error('Invalid checkpoint.');
  } else if (type === 'delivery') {
    keys(input, ['type', 'state', 'evidence_path', 'head_sha', 'pr_url', 'open_items'], ['type', 'state', 'evidence_path']);
    event = { type, state: input.state, evidence_path: input.evidence_path, head_sha: input.head_sha ?? null, pr_url: input.pr_url ?? null };
    // Old immutable records omitted this field; retain that distinction when reading history.
    if (Object.hasOwn(input, 'open_items')) {
      if (!validStrings(input.open_items)) throw new Error('Delivery open_items must be an explicit list.');
      event.open_items = input.open_items;
    }
    if (!['local-complete', 'published', 'ready', 'merged'].includes(event.state) || !pathOK(event.evidence_path)) throw new Error('Invalid delivery.');
    if (event.state !== 'local-complete') {
      if (!sha(event.head_sha) || typeof event.pr_url !== 'string' || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9]\d*$/.test(event.pr_url)) throw new Error('Remote delivery needs the observed head SHA and GitHub PR URL.');
    } else if (event.head_sha !== null || event.pr_url !== null) throw new Error('Local completion must not imply publication.');
  } else if (type === 'progress') {
    event = progressEvent(input);
  } else if (type === 'route') {
    event = routeEvent(input);
  } else if (type === 'progress-state') {
    if (mode !== 'stored') throw new Error('Progress states are written only by the runtime (runtime progress --record or resume).');
    event = progressStateEvent(input);
  } else throw new Error('Unknown audit event type.');
  return event;
}
function evidencePath(event) { return event.prompt_path ?? event.result_path ?? event.evidence_path ?? event.resolution_path ?? null; }
function filesystemKey(path) {
  // Native realpath expands Windows 8.3 aliases; case folding is Windows-only.
  const canonical = realpathSync.native(path);
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}
function rejectManagedEvidence(task, source) {
  const candidate = filesystemKey(source);
  for (const relative of ['status.md', 'agents/execution.md', 'records']) {
    const managedPath = join(task, relative);
    if (!present(managedPath)) continue;
    const managed = filesystemKey(managedPath);
    if (candidate === managed || (relative === 'records' && candidate.startsWith(managed + sep))) {
      throw new Error('Evidence must not reference generated audit views or record storage, including filesystem aliases.');
    }
  }
}
function evidence(task, event) {
  const path = evidencePath(event);
  if (path === 'status.md' || path === 'agents/execution.md' || path?.startsWith('records/')) throw new Error('Evidence must not reference generated audit views or record storage.');
  if (!path) return null;
  const source = file(task, path);
  rejectManagedEvidence(task, source);
  // Git may change text line endings on checkout. Preserve the evidence file; hash portable text.
  let content;
  try { content = utf8.decode(readFileSync(source)); } catch (error) {
    if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') throw new Error('Audit evidence must be valid UTF-8 text.');
    throw error;
  }
  if (event.type === 'outcome' && !content.trim()) throw new Error('Final outcome report must not be empty.');
  return { path, algorithm: EVIDENCE_ALGORITHM, sha256: digest(content.replaceAll('\r\n', '\n')) };
}
function stateFor(records) {
  const state = { workers: new Map(), dispatches: new Map(), checkpoint: null, delivery: null, open_items: [], reconciled: true, follow_ups: [], active_follow_up: null, outcomes: [],
    config_records: [], overrides: [], progress: { phase: null, open: new Map(), states: [] }, routes: [] };
  for (const record of records) {
    const event = record.event;
    if (event.type === 'route') {
      // Route only (no worker, follow-up, checkpoint or delivery transition; valid during active work). Its transition and
      // dispatch rules are enforced when a record is written (enforceRoute), never on replay.
      state.routes.push({ sequence: record.sequence, recorded_at: record.recorded_at, event });
      continue;
    }
    if (event.type === 'progress') {
      // Progress only (no worker, follow-up, checkpoint or delivery transition; valid during active work).
      const wait = event.wait, key = wait ? waitKey(wait) : null;
      if (!wait && state.progress.phase === event.phase) throw new Error(FREQUENCY_RULE);
      if (wait?.action === 'start') {
        if (state.progress.open.has(key)) throw new Error('A ' + key + ' wait is already open; record its end first (at most one open wait per kind and ref).');
        if (wait.declared_after_fact && (Date.parse(wait.started_at) > Date.parse(record.recorded_at) ||
            (wait.resets_at !== null && Date.parse(wait.resets_at) < Date.parse(wait.started_at)))) {
          throw new Error('A usage-limit wait declared after the fact must start before it is recorded and reset after it starts.');
        }
        // A pause declared after the fact whose reset had already passed is complete and never stays open.
        if (!(wait.declared_after_fact && wait.resets_at !== null && Date.parse(wait.resets_at) <= Date.parse(record.recorded_at))) {
          state.progress.open.set(key, { kind: wait.kind, ref: wait.ref, since: wait.declared_after_fact ? wait.started_at : record.recorded_at,
            declared_after_fact: wait.declared_after_fact, resets_at: wait.resets_at, sequence: record.sequence });
        }
      } else if (wait?.action === 'end') {
        if (!state.progress.open.has(key)) throw new Error('A wait end needs an open wait of the same kind and ref (' + key + ').');
        state.progress.open.delete(key);
      }
      state.progress.phase = event.phase;
      continue;
    }
    if (event.type === 'progress-state') {
      // Runtime evaluations only: a chained previous_state, and supersedes names an earlier recorded probable stall.
      const last = state.progress.states.at(-1);
      if (event.previous_state !== (last?.event.state ?? null)) throw new Error('A progress state must name the previous recorded state.');
      if (event.supersedes !== null) {
        const target = state.progress.states.find(item => item.sequence === event.supersedes);
        if (!target || target.event.state !== 'probable-stall' || event.reason_code !== 'reclassified-by-declaration') {
          throw new Error('A progress state may supersede only an earlier recorded probable stall, as a reclassification by declaration.');
        }
      } else if (event.reason_code === 'reclassified-by-declaration') throw new Error('A reclassification must name the probable stall it supersedes.');
      state.progress.states.push({ sequence: record.sequence, recorded_at: record.recorded_at, event });
      continue;
    }
    if (event.type === 'follow-up') {
      if (state.delivery?.state === 'merged') throw new Error('Merged work needs a new linked task and branch.');
      if ([...state.workers.values()].some(worker => worker.active)) throw new Error('Join active dispatches before a follow-up transition.');
      if (event.action === 'start') {
        const expected = 'F' + String(state.follow_ups.length + 1).padStart(3, '0');
        if (state.active_follow_up || event.follow_up_id !== expected) throw new Error('Follow-ups must be sequential and cannot overlap.');
        state.active_follow_up = { id: event.follow_up_id, start: record, continuations: [], finish: null };
        state.follow_ups.push(state.active_follow_up);
        state.delivery = null;
        state.checkpoint = { stage: 'Follow-up ' + event.follow_up_id, next_action: 'Reconcile scope, context and previous evidence before work.' };
      } else {
        if (state.active_follow_up?.id !== event.follow_up_id) throw new Error('Follow-up transition needs its active round.');
        if (event.action === 'continue') state.active_follow_up.continuations.push(record);
        else {
          state.active_follow_up.finish = record;
          state.active_follow_up = null;
        }
      }
    } else if (event.type === 'dispatch') {
      if (state.delivery?.state === 'merged') throw new Error('A merged task cannot dispatch more work.');
      if (state.follow_ups.length && !state.active_follow_up) throw new Error('Start the next follow-up before dispatching more work.');
      if (state.active_follow_up && event.mode === 'resume' && !event.runtime_id) throw new Error('Follow-up reuse needs the actual known runtime ID.');
      if (state.dispatches.has(event.dispatch_id)) throw new Error('Duplicate dispatch ID.');
      const prior = state.workers.get(event.worker_id);
      if (event.mode === 'new' ? Boolean(prior) : !prior || prior.active) throw new Error('Invalid worker creation/resume/replacement.');
      if (event.mode !== 'new' && prior.role !== event.role) throw new Error('A worker must retain its role.');
      if (event.mode === 'resume' && prior.runtime_id !== null && event.runtime_id !== prior.runtime_id) throw new Error('Resume must retain the known runtime ID.');
      if (event.mode === 'replacement' && event.runtime_id !== null && event.runtime_id === prior.runtime_id) throw new Error('A replacement must not reuse the previous runtime ID.');
      const context = state.active_follow_up?.continuations.at(-1)?.event ?? state.active_follow_up?.start.event;
      if (event.mode === 'resume' && context && (prior.runtime_session_id ? prior.runtime_session_id !== context.session_id : context.context_mode === 'reconstructed')) {
        throw new Error('Agent reuse across parent sessions is not established; record a replacement.');
      }
      // Structure only (never required here): evidence names the latest preceding resolution, and a resume names the tracked anchor.
      const evidence = event.profile_evidence;
      if (evidence) {
        if (evidence.config_record !== state.config_records.at(-1)) throw new Error('profile_evidence must name the latest preceding configuration resolution record.');
        if (event.mode === 'resume' && (evidence.in_effect_from !== prior.anchor?.dispatch_id || !prior.anchor?.profile_evidence ||
            canonical(evidence.in_effect) !== canonical(prior.anchor.profile_evidence.requested))) {
          throw new Error('A resume must name the settings in effect from the worker\'s anchor dispatch.');
        }
      }
      // The anchor is the most recent new/replacement dispatch; a resume never moves it.
      const anchor = event.mode === 'resume' ? prior.anchor
        : { dispatch_id: event.dispatch_id, sequence: record.sequence, profile_evidence: evidence ?? null, legacy_profile: event.profile ?? null };
      // Runtime IDs retired by replacements accumulate; a resume or a result never clears them. Replay never rejects on them
      // (historical records stay readable); new events are checked in enforceRuntimeIdentity.
      const retired = [...(prior?.retired_runtime_ids ?? [])];
      if (event.mode === 'replacement' && prior.runtime_id !== null && !retired.includes(prior.runtime_id)) retired.push(prior.runtime_id);
      const worker = { ...event, active: true, outcome: null, runtime_session_id: context?.session_id ?? null, anchor, retired_runtime_ids: retired };
      state.workers.set(event.worker_id, worker);
      state.dispatches.set(event.dispatch_id, { event, result: null, scope: state.active_follow_up?.id ?? null });
      state.delivery = null;
    } else if (event.type === 'result') {
      const dispatch = state.dispatches.get(event.dispatch_id);
      if (!dispatch || dispatch.result) throw new Error('Result needs one unfinished dispatch.');
      const worker = state.workers.get(dispatch.event.worker_id);
      if (event.runtime_id !== null && worker.runtime_id !== null && event.runtime_id !== worker.runtime_id) throw new Error('Result runtime ID conflicts with dispatch.');
      worker.runtime_id = event.runtime_id ?? worker.runtime_id;
      worker.active = false; worker.outcome = event.outcome;
      dispatch.result = event;
    } else if (event.type === 'outcome') {
      if ([...state.workers.values()].some(worker => worker.active)) throw new Error('Join active dispatches before recording a final outcome.');
      const scope = state.follow_ups.at(-1)?.id ?? null;
      if (event.follow_up_id !== scope) throw new Error('Final outcome must name the current task or latest follow-up.');
      const ordinal = state.outcomes.filter(item => item.follow_up_id === scope).length + 1;
      const prefix = scope === null ? '' : 'follow-ups/' + scope + '/';
      if (ordinal > 999 || event.evidence_path !== prefix + 'outcomes/' + String(ordinal).padStart(3, '0') + '.md') {
        throw new Error('Final outcomes must be sequential, immutable reports within their scope.');
      }
      state.outcomes.push(event); // Evidence only: does not confer completion, CI readiness or merge permission.
    } else if (event.type === 'checkpoint') {
      state.checkpoint = event;
      state.open_items = event.open_items;
      state.reconciled = true;
    } else if (event.type === 'config-resolution') {
      // Provenance only: no worker, follow-up, checkpoint or delivery transition, and valid during active work.
      state.config_records.push(record.sequence);
    } else if (event.type === 'task-override') {
      // Provenance only (runtime-written): sequential identities; supersedes names an earlier override of the same pointer.
      const expected = 'O' + String(state.overrides.length + 1).padStart(3, '0');
      const earlier = state.overrides.find(item => item.override_id === event.supersedes);
      if (event.override_id !== expected || (event.supersedes !== null && (!earlier || earlier.pointer !== event.pointer))) {
        throw new Error('Task overrides must be sequential and may supersede only an earlier override of the same pointer.');
      }
      state.overrides.push(event);
    } else {
      if ([...state.workers.values()].some(worker => worker.active)) throw new Error('Join active dispatches before recording delivery.');
      if (event.state === 'ready' || event.state === 'merged') {
        const allowed = event.state === 'ready' ? ['published', 'ready'] : ['ready', 'merged'];
        if (!state.delivery || !allowed.includes(state.delivery.state) || state.delivery.head_sha !== event.head_sha || state.delivery.pr_url !== event.pr_url) {
          throw new Error('Delivery transition needs matching prior publication/readiness evidence.');
        }
      } else if (state.delivery?.state === 'merged') throw new Error('A merged task cannot reopen delivery.');
      if (event.state === 'local-complete' && state.delivery && state.delivery.state !== 'local-complete') throw new Error('Published work cannot be described as unpublished local completion.');
      state.delivery = event;
      state.reconciled = Object.hasOwn(event, 'open_items');
      if (state.reconciled) state.open_items = event.open_items;
    }
  }
  return state;
}
function recordNames(task) {
  if (!present(join(task, 'records'))) return [];
  const folder = directory(task, 'records');
  const names = readdirSync(folder).filter(name => name !== 'legacy').sort();
  if (names.length > 10000) throw new Error('Audit record limit exceeded.');
  names.forEach((name, index) => {
    if (name !== recordName(index + 1)) throw new Error('Audit records must be sequential JSON files.');
  });
  return names;
}
function parseRecord(task, name, sequence) {
  const record = JSON.parse(readFileSync(file(task, 'records/' + name), 'utf8'));
  keys(record, ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence', 'batch'], ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence']);
  if (record.schema_version !== 1 || record.sequence !== sequence || typeof record.recorded_at !== 'string' ||
      !Number.isFinite(Date.parse(record.recorded_at)) || new Date(record.recorded_at).toISOString() !== record.recorded_at) throw new Error('Invalid stored record identity/time.');
  // Optional envelope field of batched records only (single records never carry it, so their stored shape is unchanged).
  if (Object.hasOwn(record, 'batch')) {
    const batch = record.batch;
    keys(batch, ['id', 'index', 'count', 'sha256'], ['id', 'index', 'count', 'sha256']);
    if (typeof batch.id !== 'string' || !BATCH_ID.test(batch.id) || !Number.isSafeInteger(batch.count) || batch.count < 1 || batch.count > MAX_BATCH_EVENTS ||
        !Number.isSafeInteger(batch.index) || batch.index < 1 || batch.index > batch.count || typeof batch.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(batch.sha256)) {
      throw new Error('Invalid stored batch identity in record ' + sequence + '.');
    }
  }
  record.event = normalize(record.event, 'stored');
  if (record.event.type === 'config-resolution' && record.event.task_id !== basename(task)) {
    throw new Error('Configuration resolution record ' + sequence + ' names a different task.');
  }
  return record;
}
function verifyEvidence(task, record) {
  let actual;
  try { actual = evidence(task, record.event); } catch (error) {
    if (record.event?.type === 'task-override') throw changedEvidence(record);
    throw error;
  }
  if (actual === null ? record.evidence !== null : !object(record.evidence) || record.evidence.path !== actual.path || record.evidence.algorithm !== EVIDENCE_ALGORITHM || record.evidence.sha256 !== actual.sha256 || Object.keys(record.evidence).length !== 3) {
    throw changedEvidence(record);
  }
}
function changedEvidence(record) {
  const error = new Error('Missing or changed audit evidence for record ' + record.sequence + '. Preserve the original evidence; do not silently replace it.');
  // A user-instruction override whose instruction file changed is a precondition failure for configured consumers.
  if (record.event?.type === 'task-override') {
    error.code = OVERRIDE_EVIDENCE_CHANGED;
    error.message = 'The instruction file of task override ' + record.event.override_id + ' (record ' + record.sequence + ', ' + record.event.evidence_path +
      ') is missing or changed; restore it from git. Overrides keep their original evidence.';
  }
  return error;
}
function readRecords(task) {
  let resolutions = 0;
  const records = recordNames(task).map((name, index) => {
    const record = parseRecord(task, name, index + 1);
    if (record.event.type === 'config-resolution' && record.event.resolution_path !== resolutionPath(++resolutions)) {
      throw new Error('Configuration resolution record ' + record.sequence + ' must reference ' + resolutionPath(resolutions) + '.');
    }
    verifyEvidence(task, record);
    return record;
  });
  stateFor(records);
  return records;
}
// Parse one verified evidence file and require one consistent project/task identity.
function resolutionEvidence(task, record) {
  let value;
  try { value = JSON.parse(utf8.decode(readFileSync(file(task, record.event.resolution_path))).replace(/^\uFEFF/, '')); } catch (error) {
    throw new Error('Configuration evidence for record ' + record.sequence + ' is not valid UTF-8 JSON.');
  }
  keys(value, ['schema_version', 'kind', 'resolution', 'warnings'], ['schema_version', 'kind', 'resolution', 'warnings']);
  if (value.schema_version !== 1 || value.kind !== CONFIG_KIND || !object(value.resolution) || !Array.isArray(value.warnings)) {
    throw new Error('Invalid configuration evidence for record ' + record.sequence + '.');
  }
  if (value.resolution.task_id !== record.event.task_id || value.resolution.task_id !== basename(task) ||
      value.resolution.project_id !== record.event.project_id) {
    throw new Error('Configuration evidence for record ' + record.sequence + ' does not match the recorded project/task identity.');
  }
  return { sequence: record.sequence, recorded_at: record.recorded_at, event: record.event, resolution: value.resolution, warnings: value.warnings };
}
export function readTaskRecords(root, taskPath, { tasksRoot } = {}) { return readRecords(taskDirectory(root, taskPath, tasksRoot)); }
/**
 * Latest open items after a verified read (the same rules as the status view): items, whether the latest
 * delivery reconciled them (old delivery records without open_items do not), and the record they come from.
 */
export function openItems(root, taskPath, { tasksRoot } = {}) {
  const records = readTaskRecords(root, taskPath, { tasksRoot });
  const state = stateFor(records);
  let source = 'none', sequence = null;
  for (const record of records) {
    if (record.event.type === 'checkpoint' || record.event.type === 'delivery') { source = record.event.type; sequence = record.sequence; }
  }
  return { items: [...state.open_items], reconciled: state.reconciled, source, sequence };
}
export function readFollowUp(root, taskPath, followUpId, { tasksRoot } = {}) {
  const state = stateFor(readTaskRecords(root, taskPath, { tasksRoot }));
  const round = state.follow_ups.find(item => item.id === followUpId);
  if (!round) throw new Error('Unknown follow-up round.');
  return round;
}
/**
 * Worker map with explicit anchors, the active follow-up reuse context and the configuration record sequences,
 * from already verified records (readTaskRecords). Used by dispatch-profile and the recorder.
 */
export function workerState(records) {
  const state = stateFor(records);
  const workers = {};
  for (const [workerId, worker] of state.workers) {
    workers[workerId] = { role: worker.role, runtime_id: worker.runtime_id, active: worker.active, outcome: worker.outcome, runtime_session_id: worker.runtime_session_id,
      retired_runtime_ids: [...worker.retired_runtime_ids],
      anchor:worker.anchor ? { dispatch_id: worker.anchor.dispatch_id, sequence: worker.anchor.sequence,
        profile_evidence: worker.anchor.profile_evidence ? structuredClone(worker.anchor.profile_evidence) : null,
        legacy_profile: worker.anchor.legacy_profile ? { ...worker.anchor.legacy_profile } : null } : null };
  }
  const context = state.active_follow_up?.continuations.at(-1)?.event ?? state.active_follow_up?.start.event ?? null;
  return { workers,
    reuse_context: { follow_up_id: state.active_follow_up?.id ?? null, session_id: context?.session_id ?? null, context_mode: context?.context_mode ?? null },
    config_records: [...state.config_records], latest_config_record: state.config_records.at(-1) ?? null };
}
/**
 * New-event-only runtime identity check (configured and unconfigured tasks; never applied to historical records): a runtime ID
 * retired by an earlier replacement of the same worker may not be supplied by a later replacement or resume dispatch, or by a result.
 */
function enforceRuntimeIdentity(records, event) {
  if (!['dispatch', 'result'].includes(event.type) || event.runtime_id === null) return;
  const state = stateFor(records);
  if (event.type === 'dispatch') {
    const prior = state.workers.get(event.worker_id);
    // Every non-new dispatch (replacement and resume). The current ID is exempt: the replay reports a replacement reusing it
    // ('A replacement must not reuse the previous runtime ID.'), and a resume of it only continues a pre-fix stored history.
    if (event.mode !== 'new' && prior && !state.dispatches.has(event.dispatch_id) && event.runtime_id !== prior.runtime_id &&
        prior.retired_runtime_ids.includes(event.runtime_id)) {
      throw new Error(event.mode === 'resume'
        ? 'A resume must not reuse a previous runtime ID of ' + event.worker_id + ' (' + event.runtime_id + '); a replaced runtime is not resumable.'
        : 'A replacement must not reuse a previous runtime ID of ' + event.worker_id + ' (' + event.runtime_id + '); record the replacement\'s own runtime ID.');
    }
    return;
  }
  const dispatch = state.dispatches.get(event.dispatch_id);
  if (!dispatch || dispatch.result) return; // the replay reports the existing error
  const worker = state.workers.get(dispatch.event.worker_id);
  if (event.runtime_id !== worker.runtime_id && worker.retired_runtime_ids.includes(event.runtime_id)) {
    throw new Error('A ' + (dispatch.event.mode === 'replacement' ? 'replacement ' : '') + 'result must not reuse a previous runtime ID of ' + worker.worker_id +
      ' (' + event.runtime_id + '); record the replacement\'s own runtime ID.');
  }
}
/**
 * New-event-only route rules (never applied on replay, so historical records stay readable; table 2.1 of the plan).
 * Route records: the scope is the task (null) before any follow-up starts and otherwise the active follow-up; the first
 * route in a scope is lightweight/default, full/user-opt-in (the quote occurs verbatim in its evidence) or full/escalation;
 * the only second route is an escalation from lightweight to full. Dispatches (new, resume and replacement): with a known
 * workflow and any route record in the task, a scope whose latest route is lightweight allows only its workflow's roles and
 * identity limits, and a follow-up scope without its own route refuses every dispatch. A task without route records, or
 * without a workflow, stays unrestricted (it cannot be told apart from a legacy task).
 */
function enforceRoute(task, records, event, workflow) {
  if (event.type !== 'route' && event.type !== 'dispatch') return;
  const state = stateFor(records);
  const scope = state.active_follow_up?.id ?? null;
  if (event.type === 'route') {
    if (state.follow_ups.length && !state.active_follow_up) throw new Error('Start the next follow-up before recording its route.');
    if (event.scope !== scope) {
      throw new Error('A route record must name ' + (scope === null ? 'the task (scope null) before any follow-up starts' : 'the active follow-up ' + scope) + '.');
    }
    const prior = state.routes.filter(item => item.event.scope === scope);
    if (prior.length >= 2) throw new Error('A scope records at most two routes (a first route and one escalation to full).');
    if (prior.length === 1 && !(prior[0].event.route === 'lightweight' && event.route === 'full' && event.source === 'escalation')) {
      throw new Error('The only valid second route in a scope is an escalation from lightweight to full.');
    }
    if (event.source === 'default' && scope !== null) {
      const round = state.active_follow_up;
      const prompts = [round.start.event.prompt_path, ...round.continuations.map(item => item.event.prompt_path)];
      if (!prompts.includes(event.evidence_path)) throw new Error('A follow-up default route cites that follow-up\'s own recorded prompt (' + prompts[0] + ').');
    }
    if (event.source === 'user-opt-in') {
      let content;
      try { content = utf8.decode(readFileSync(file(task, event.evidence_path))); } catch (error) {
        if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') throw new Error('Audit evidence must be valid UTF-8 text.');
        throw error;
      }
      if (!content.replaceAll('\r\n', '\n').includes(event.quote.replaceAll('\r\n', '\n'))) {
        throw new Error('A user opt-in quote must occur verbatim in its evidence file (' + event.evidence_path + ').');
      }
    }
    return;
  }
  if (workflow === undefined || workflow === null || !state.routes.length) return;
  // The replay reports structural errors (duplicate dispatch IDs) with its own messages.
  if (state.dispatches.has(event.dispatch_id)) return;
  const latest = state.routes.filter(item => item.event.scope === scope).at(-1);
  if (!latest) {
    if (scope !== null) throw new Error('Record the follow-up route first: ' + scope + ' has no route record, and this task records routes.');
    return;
  }
  if (latest.event.route === 'full') return;
  const limits = LIGHTWEIGHT_ROLES[workflow];
  const refuse = () => { throw new Error('route lightweight: record an escalation to full before dispatching ' + event.role); };
  if (!Object.hasOwn(limits, event.role)) refuse();
  const identities = new Set([...state.dispatches.values()].filter(item => item.scope === scope && item.event.role === event.role).map(item => item.event.worker_id));
  identities.add(event.worker_id);
  if (identities.size > limits[event.role]) refuse();
}
const PROFILE_ROLE = new RegExp('^kordrun:(' + PROFILE_ROLES.join('|') + ')$');
/**
 * New-event-only enforcement for configured tasks (never applied to historical records): kordrun:<role> dispatches need
 * profile_evidence equal to the runtime recomputation from the latest resolution, the worker's anchor and the installed definitions.
 */
function enforceProfile(task, records, event, installedProfiles) {
  const resolutions = records.filter(record => record.event.type === 'config-resolution');
  if (!resolutions.length) {
    if (event.profile_evidence) throw new Error('profile_evidence is recorded only for configured tasks (no configuration resolution record exists).');
    return;
  }
  const match = PROFILE_ROLE.exec(event.role);
  if (!match) return;
  const role = match[1];
  if (!object(installedProfiles)) throw new Error('record configured-task dispatches through the plugin runtime (installed agent definitions are needed to verify profile_evidence).');
  if (!event.profile_evidence) throw new Error('Configured-task dispatches of ' + event.role + ' need profile_evidence from runtime dispatch-profile; record before the Agent or SendMessage call.');
  const state = workerState(records);
  const prior = Object.hasOwn(state.workers, event.worker_id) ? state.workers[event.worker_id] : null;
  // The replay below reports the existing structural error (active worker, role change, new on an existing worker, duplicate ID).
  if (prior && (prior.active || prior.role !== event.role || event.mode === 'new')) return;
  if (records.some(record => record.event.type === 'dispatch' && record.event.dispatch_id === event.dispatch_id)) return;
  const latest = resolutionEvidence(task, resolutions.at(-1)).resolution;
  const { anchor, reuseContext } = evaluationInput(state, event.worker_id);
  const result = evaluateProfile({ role, configured: latest.configured_profiles?.[role] ?? null, effective: latest.effective?.profiles?.effective?.[role] ?? {},
    installed: installedProfiles[role] ?? null, anchor, reuseContext });
  if (result.decision === 'blocked') {
    throw new Error(event.role + ' is blocked by its profile: ' + result.diagnostics.filter(item => item.severity === 'error').map(item => item.message).join(' ') +
      ' Do not dispatch; record a checkpoint with this diagnostic.');
  }
  const allowed = { new: ['dispatch'], resume: ['resume'], replacement: ['resume', 'replacement-required'] }[event.mode];
  if (!allowed.includes(result.decision)) {
    throw new Error('Dispatch mode ' + event.mode + ' does not match the runtime decision ' + result.decision + (result.reason ? ' (' + result.reason + ')' : '') + '.');
  }
  const expected = event.mode === 'replacement' ? result.fresh_profile_evidence : result.profile_evidence;
  if (canonical(event.profile_evidence) !== canonical(expected)) {
    throw new Error('profile_evidence differs from the runtime-computed profile; rerun dispatch-profile (the configuration or installed definitions may have changed) and record its output verbatim.');
  }
  // A required replacement records the generated reason verbatim; a replacement chosen for another reason keeps free text.
  if (event.mode === 'replacement' && result.decision === 'replacement-required' && event.reason !== result.reason) {
    throw new Error('A required replacement must record the generated reason from dispatch-profile verbatim: ' + result.reason);
  }
}
const IMPLEMENTER = /(^|:)implementer$/;
/**
 * New-event-only rules for configured tasks from the latest resolution's effective settings (never applied on replay, so
 * historical records stay readable): concurrency caps for dispatches, and local-commit delivery (explicit user instruction).
 */
function enforceConfiguredRules(task, records, event) {
  if (event.type !== 'dispatch' && event.type !== 'delivery') return;
  const resolutions = records.filter(record => record.event.type === 'config-resolution');
  if (!resolutions.length) return;
  const effective = resolutionEvidence(task, resolutions.at(-1)).resolution.effective ?? {};
  if (event.type === 'delivery') {
    if (effective.task?.delivery_mode === 'local-commit' && event.state !== 'local-complete') throw new Error(LOCAL_COMMIT_ONLY);
    return;
  }
  const state = stateFor(records);
  const prior = state.workers.get(event.worker_id);
  // The replay reports structural errors (duplicate IDs, active workers, role changes) with its own messages.
  if (state.dispatches.has(event.dispatch_id) || (prior && prior.active)) return;
  const active = [...state.workers.values()].filter(worker => worker.active);
  const caps = effective.concurrency ?? {};
  const agents = active.length + 1;
  if (positiveInt(caps.max_active_agents) && agents > caps.max_active_agents) {
    throw new Error('concurrency cap: ' + agents + ' active agents exceed max_active_agents ' + caps.max_active_agents);
  }
  if (IMPLEMENTER.test(event.role)) {
    const implementers = active.filter(worker => IMPLEMENTER.test(worker.role)).length + 1;
    if (positiveInt(caps.max_implementers) && implementers > caps.max_implementers) {
      throw new Error('concurrency cap: ' + implementers + ' active implementers exceed max_implementers ' + caps.max_implementers);
    }
  }
}

function viewTargets(task, adoptLegacy) {
  // Preflight every existing component/output before preserving or replacing any view.
  for (const relative of ['agents', 'records', 'records/legacy']) {
    if (present(join(task, relative))) directory(task, relative);
  }
  const targets = ['status.md', 'agents/execution.md'].map(relative => {
    const path = relative.includes('/') && !present(join(task, 'agents')) ? join(task, relative) : file(task, relative, { missing: true });
    const bytes = present(path) ? readFileSync(file(task, relative)) : null;
    const content = bytes === null ? null : bytes.toString('utf8');
    const legacy = content !== null && !content.startsWith(MARKER + '\n') && !content.startsWith(MARKER + '\r\n');
    const backup = 'records/legacy/' + (relative === 'status.md' ? 'status.md' : 'execution.md');
    if (legacy && !adoptLegacy) throw new Error('Handwritten audit views exist; use --adopt-legacy to preserve them explicitly.');
    if (present(join(task, backup))) {
      const previous = readFileSync(file(task, backup));
      if (legacy && !previous.equals(bytes)) throw new Error('Legacy backup already exists with different content.');
    }
    return { relative, path, content, bytes, legacy, backup };
  });
  return targets;
}
function link(path, fromLedger = false) { return '[' + md(path) + '](' + (fromLedger ? '../' : '') + path.split('/').map(encodeURIComponent).join('/') + ')'; }
const settingText = (field, setting) => (field === 'max_turns' ? 'maxTurns ' : field + ' ') + setting.value;
/** Ledger detail for a configured task's dispatch: runtime-computed values to send, installed definition file values, anchor, reason. */
function profileDetail(e) {
  const evidence = e.profile_evidence;
  if (!evidence) return e.profile ? ['profile (coordinator-reported, legacy): model ' + (e.profile.model ?? 'unavailable') + ', effort ' + (e.profile.effort ?? 'unavailable')] : [];
  const parts = ['config r' + evidence.config_record];
  if (evidence.requested) {
    const send = PROFILE_FIELDS.filter(field => evidence.requested[field].via === 'parameter').map(field => settingText(field, evidence.requested[field]));
    const definition = ['max_turns', 'model'].filter(field => evidence.requested[field].via === 'definition').map(field => settingText(field, evidence.requested[field]));
    parts.push('to send (runtime-computed): ' + (send.join(', ') || 'nothing'), 'installed definition file: ' + definition.join(', '));
  } else parts.push('nothing sent (resume); in effect from ' + evidence.in_effect_from);
  for (const warning of evidence.warnings) {
    parts.push('warning: installed maxTurns ' + warning.in_effect + ' lower than configured ' + warning.configured + ' (cap in effect ' + warning.in_effect + ')');
  }
  if (evidence.profile_change) parts.push('profile change: ' + evidence.profile_change.map(item => item.field + ' ' + (item.from ?? 'none') + '→' + (item.to ?? 'none')).join(', '));
  if (e.mode === 'replacement' && e.reason) parts.push('replacement reason: ' + e.reason);
  return parts;
}
/** Status "Settings in effect" for a configured task's worker, from its anchor. */
function settingsInEffect(worker) {
  const anchor = worker.anchor;
  if (anchor?.profile_evidence?.requested) {
    const requested = anchor.profile_evidence.requested;
    return PROFILE_FIELDS.map(field => settingText(field, requested[field]) + ' (' + (requested[field].via === 'parameter' ? 'to send, runtime-computed' : 'installed definition file') + ')').join(', ') +
      ' — from ' + anchor.dispatch_id + ', config r' + anchor.profile_evidence.config_record;
  }
  if (anchor?.legacy_profile) return 'profile (coordinator-reported, legacy): model ' + (anchor.legacy_profile.model ?? 'unavailable') + ', effort ' + (anchor.legacy_profile.effort ?? 'unavailable');
  return 'not recorded';
}
function progressDetail(e) {
  const parts = [e.phase];
  if (e.step) parts.push(e.step);
  if (e.counter) parts.push(e.counter.done + '/' + e.counter.total);
  if (e.wait) {
    parts.push('wait ' + e.wait.kind + ' ' + e.wait.action + (e.wait.ref ? ' ' + e.wait.ref : '') +
      (e.wait.expected_minutes ? ' (expected ' + e.wait.expected_minutes + ' min)' : '') + (e.wait.resets_at ? ' (resets ' + e.wait.resets_at + ')' : '') +
      (e.wait.declared_after_fact ? ' (declared after the fact; started ' + e.wait.started_at + ')' : ''));
  }
  return parts.join(' / ');
}
function progressStateDetail(e) {
  return e.state + ' / ' + e.reason_code + (e.detected_after_fact ? ' / after the fact ' + e.interval.from + ' to ' + e.interval.to : '') +
    (e.supersedes ? ' / supersedes record ' + e.supersedes : '');
}
function routeDetail(e) {
  return [e.scope ?? 'task', e.route, e.source, ...(e.triggers.length ? ['triggers: ' + e.triggers.join(', ')] : []), ...(e.reason ? ['reason: ' + e.reason] : [])].join(' / ');
}
/** Status Route lines: one per scope in first-recorded order, the latest route with any earlier one it escalated from. */
function routeStatus(state) {
  const scopes = [...new Set(state.routes.map(item => item.event.scope))];
  const lines = [''];
  for (const scope of scopes) {
    const routes = state.routes.filter(item => item.event.scope === scope), latest = routes.at(-1), e = latest.event;
    const parts = [e.source, ...(e.triggers.length ? ['triggers: ' + e.triggers.join(', ')] : []), ...(e.reason ? ['reason: ' + md(e.reason)] : [])];
    const earlier = routes.slice(0, -1).map(item => item.event.route + ' (' + item.event.source + ', record ' + item.sequence + ')');
    lines.push('Route: ' + (scope ?? 'task') + ' ' + e.route + ' (' + parts.join('; ') + '), record ' + latest.sequence + ': ' + link(e.evidence_path) +
      (earlier.length ? '; escalated from ' + earlier.join(', ') : '') + '.');
  }
  return lines;
}
/** Status section: the last recorded state and the declared waits still open. Never a live classification. */
function progressStatus(state) {
  const lines = ['', '## Progress (recorded)', '', 'Recorded state, not live; run `runtime progress <task>`.', ''];
  const last = state.progress.states.at(-1);
  if (last) {
    const e = last.event;
    lines.push('Last recorded state: ' + md(e.state) + ' (' + md(e.reason_code) + '), evaluated at ' + md(e.detected_at) + ' in record ' + last.sequence +
      (e.detected_after_fact ? '; detected after the fact for ' + md(e.interval.from) + ' to ' + md(e.interval.to) : '') + '. Collector: ' + md(e.collector) + '.');
    if (e.last_progress) lines.push('', 'Last progress: ' + md(e.last_progress.at) + ' (' + md(e.last_progress.source) + ', ' + md(e.last_progress.timestamp_source) + ' time).');
    const m = e.measures;
    lines.push('', 'Recorded measures: elapsed ' + m.elapsed_ms + ' ms = wait ' + m.wait_ms + ' + declared work ' + m.declared_work_ms + ' + observed activity ' +
      m.observed_activity_ms + ' + unobserved ' + m.unobserved_ms + ' ms.');
  } else lines.push('Last recorded state: none.');
  const open = [...state.progress.open.values()];
  lines.push('', open.length ? 'Open declared waits:' : 'Open declared waits: none.');
  for (const wait of open) {
    lines.push('- ' + md(wait.kind) + (wait.ref ? ' ' + md(wait.ref) : '') + ' since ' + md(wait.since) +
      (wait.declared_after_fact ? ' (declared after the fact)' : ' (recording time)') + (wait.resets_at ? '; declared reset ' + md(wait.resets_at) : '') + ' — record ' + wait.sequence);
  }
  return lines;
}
function views(records) {
  const state = stateFor(records);
  const last = records.at(-1);
  const configured = records.some(record => record.event.type === 'config-resolution');
  const caveat = 'Generated from immutable records. Recording times are not runtime start/finish times; profiles and outcomes are coordinator-reported.' +
    (configured ? ' Profile values are runtime-computed to send or read from the installed definition file; the act of sending is coordinator-reported; hook-observed sent values are in the report.' : '');
  const ledger = [MARKER, '# Execution ledger', '', caveat, '',
    '| Recorded at (UTC) | Event | Dispatch / worker | Details |', '| --- | --- | --- | --- |'];
  for (const record of records) {
    const e = record.event, reference = evidencePath(e);
    let detail = e.type === 'dispatch' ? [e.mode + ' / ' + e.role + ' / runtime ' + (e.runtime_id ?? 'unavailable'), ...(configured ? profileDetail(e) : [])].join(' · ')
      : e.type === 'result' ? e.outcome : e.type === 'checkpoint' ? e.stage : e.type === 'follow-up' ? e.follow_up_id + ' / ' + e.action + ' / ' + (e.context_mode ?? e.outcome)
        : e.type === 'outcome' ? (e.follow_up_id ?? 'task') + ' / ' + e.outcome
        : e.type === 'progress' ? progressDetail(e) : e.type === 'progress-state' ? progressStateDetail(e) : e.type === 'route' ? routeDetail(e)
        : e.type === 'config-resolution' ? e.phase + ' / project ' + e.project_id + ' / changed: ' + (e.changed_sources.join(', ') || 'none')
          : e.type === 'task-override' ? e.override_id + ' / ' + e.pointer + ' / user instruction' + (e.supersedes ? ' / supersedes ' + e.supersedes : '') : e.state;
    // Batched records only, so single-record ledgers stay byte-identical.
    if (record.batch) detail += ' · batch ' + record.batch.id + ' ' + record.batch.index + '/' + record.batch.count;
    ledger.push('| ' + [record.recorded_at, e.type, [e.dispatch_id, e.worker_id].filter(Boolean).join(' / ') || '—', detail].map(md).join(' | ') +
      ' ' + link('records/' + String(record.sequence).padStart(6, '0') + '.json', true) + (reference ? ' · ' + link(reference, true) : '') + ' |');
  }
  const delivery = state.delivery;
  const resolutions = records.filter(record => record.event.type === 'config-resolution');
  const initializedOnly = records.length > 0 && resolutions.length === records.length;
  const stage = initializedOnly ? 'Initialized; configuration recorded'
    : delivery ? (delivery.state === 'local-complete' ? 'Local work complete; not published' : 'Delivery observed: ' + delivery.state) : state.checkpoint?.stage ?? 'In progress';
  const next = initializedOnly ? 'Begin the workflow from prompts/001.md.'
    : delivery ? (delivery.state === 'local-complete' ? 'Await owner review or explicit publication instructions.' :
      'See the linked PR for current-head CI and readiness; this saved observation does not certify later changes.') : state.checkpoint?.next_action ?? 'Collect outstanding worker results and record the next checkpoint.';
  const status = [MARKER, '# Task status', '', 'Recorded through: ' + (last?.recorded_at ?? 'no records') + '.', '',
    'Stage: ' + md(stage), '', 'Next: ' + md(next)];
  if (resolutions.length) {
    const latest = resolutions.at(-1), first = resolutions[0];
    status.push('', 'Configuration: project ' + md(latest.event.project_id) + '; ' + resolutions.length + ' recorded resolution' + (resolutions.length === 1 ? '' : 's') +
      ', latest in record ' + latest.sequence + ' (' + latest.event.phase + '; changed: ' + md(latest.event.changed_sources.join(', ') || 'none') + '): ' +
      link(latest.event.resolution_path) + '.' + (first.sequence > 1 ? ' Records before ' + first.sequence + ': configuration not recorded.' : ''));
  }
  // Only tasks with route records get Route lines, so every other status view stays byte-identical.
  if (state.routes.length) status.push(...routeStatus(state));
  const outcomeScope = state.follow_ups.at(-1)?.id ?? null;
  const latestOutcome = state.outcomes.filter(item => item.follow_up_id === outcomeScope).at(-1);
  status.push('', latestOutcome
    ? 'Final outcome (' + (outcomeScope ?? 'task') + ', reported ' + latestOutcome.outcome + '): ' + link(latestOutcome.evidence_path) + '. This is not a delivery or acceptance gate.'
    : 'Final outcome: not recorded for ' + (outcomeScope ?? 'task') + '.');
  if (delivery) status.push('', 'Evidence: ' + link(delivery.evidence_path), ...(delivery.pr_url ? ['', 'PR: ' + delivery.pr_url, 'Observed head: ' + delivery.head_sha] : []));
  else if (state.checkpoint?.summary) status.push('', md(state.checkpoint.summary));
  if (!state.reconciled) status.push('', 'Historical open items (not reconciled at delivery); inspect the evidence and PR:');
  else status.push('', state.open_items.length ? 'Recorded open items:' : 'Recorded open items: none.');
  status.push(...state.open_items.map(item => '- ' + md(item)));
  if (configured) {
    status.push('', '| Worker | Role | Runtime ID | Reported state | Settings in effect |', '| --- | --- | --- | --- | --- |');
    for (const worker of state.workers.values()) {
      status.push('| ' + [worker.worker_id, worker.role, worker.runtime_id, worker.active ? 'active / awaiting result' : worker.outcome, settingsInEffect(worker)].map(md).join(' | ') + ' |');
    }
  } else {
    status.push('', '| Worker | Role | Runtime ID | Reported state |', '| --- | --- | --- | --- |');
    for (const worker of state.workers.values()) status.push('| ' + [worker.worker_id, worker.role, worker.runtime_id, worker.active ? 'active / awaiting result' : worker.outcome].map(md).join(' | ') + ' |');
  }
  if (state.follow_ups.length) {
    status.push('', '## Follow-ups', '', '| Round | Context | Recorded start | Recorded finish | Outcome |', '| --- | --- | --- | --- | --- |');
    for (const round of state.follow_ups) status.push('| ' + [round.id, round.start.event.context_mode,
      round.start.recorded_at, round.finish?.recorded_at, round.finish?.event.outcome ?? 'in progress'].map(md).join(' | ') + ' |');
    status.push('', 'Round boundaries are recording times, not agent active time. Prompt/results remain in the common ledger.');
  }
  // Only tasks with progress records get this section, so every other status view stays byte-identical.
  if (records.some(record => record.event.type === 'progress' || record.event.type === 'progress-state')) status.push(...progressStatus(state));
  status.push('', 'Full history: [execution ledger](agents/execution.md). Token/runtime measurements are separate; missing telemetry is unavailable.', '');
  return { ledger: ledger.join('\n') + '\n', status: status.join('\n') };
}
function writeViews(task, records, targets) {
  directory(task, 'agents', true); directory(task, 'records', true);
  for (const target of targets) if (target.legacy) {
    directory(task, 'records/legacy', true);
    if (!present(join(task, target.backup))) writeFileSync(join(task, target.backup), target.bytes, { flag: 'wx' });
  }
  const output = views(records);
  const historical = targets.filter(target => present(join(task, target.backup)));
  if (historical.length) {
    output.ledger += '\nPreserved handwritten history (not reconstructed as measured events): ' + historical.map(target => link(target.backup, true)).join(', ') + '.\n';
    output.status += '\nPreserved prior views: ' + historical.map(target => link(target.backup)).join(', ') + '.\n';
  }
  for (const target of targets) {
    const temporary = target.path + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temporary, output[target.relative === 'status.md' ? 'status' : 'ledger'], { encoding: 'utf8', flag: 'wx' });
      renameSync(temporary, target.path);
    } finally { if (present(temporary)) unlinkSync(temporary); }
  }
  return output;
}
export function renderTask(root, taskPath, { adoptLegacy = false, tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  return { records, ...writeViews(task, records, viewTargets(task, adoptLegacy)) };
}
/** The recording time; `now` (a Date, epoch milliseconds or an ISO time) is for tests with fixed clocks only. */
function recordingTime(now) {
  if (now === undefined || now === null) return new Date().toISOString();
  const value = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(value)) throw new Error('Invalid recording time.');
  return new Date(value).toISOString();
}
/**
 * Record one input event, or a batch ({type: 'batch', batch_id, events}), under the task write lock (withTaskLock; a held
 * lock throws an error whose code is TASK_LOCKED and nothing is written). `workflow` is the task's task.json workflow
 * (feature or bug; omitted or null for a legacy task, which keeps routes unrestricted), passed by the runtime `record` command.
 * A single record returns { record, records, ledger, status, staleLock }; a batch returns
 * { batch: {kind: 'kordrun-record-batch', batch_id, status, appended, existing}, appended, records, ledger, status, staleLock }.
 */
export function recordTask(root, taskPath, input, options = {}) {
  if (options.workflow !== undefined && options.workflow !== null && !WORKFLOWS.includes(options.workflow)) {
    throw new Error('Unknown task workflow; use feature or bug (or omit it for a legacy task).');
  }
  taskDirectory(root, taskPath, options.tasksRoot);
  const write = () => (object(input) && input.type === 'batch'
    ? recordBatchLocked(root, taskPath, input, options) : recordTaskLocked(root, taskPath, input, options));
  let started = false;
  try {
    return withTaskLock(root, taskPath, () => { started = true; return write(); });
  } catch (error) {
    // The lock lives in git's worktree directory. The runtime and CLI always pass a git top level; only a direct API caller
    // with a root outside any git repository (which no other checkout can share) writes without it, as before.
    if (!started && error?.code !== TASK_LOCKED && /not a git repository/i.test(String(error?.stderr ?? '') + ' ' + String(error?.message ?? ''))) return write();
    throw error;
  }
}
/** Validate one input event against the accumulated records (every record-time rule) and build its record; writes nothing. */
function newRecord(task, records, input, { installedProfiles, workflow, fixedTime }, batch = null) {
  const event = normalize(input);
  if (event.type === 'delivery' && !Object.hasOwn(event, 'open_items')) {
    throw new Error('New delivery records require explicit open_items; use [] only when no gates remain.');
  }
  enforceRuntimeIdentity(records, event);
  enforceRoute(task, records, event, workflow);
  if (event.type === 'dispatch') enforceProfile(task, records, event, installedProfiles);
  enforceConfiguredRules(task, records, event);
  const record = { schema_version: 1, sequence: records.length + 1, recorded_at: fixedTime ?? new Date().toISOString(), event, evidence: evidence(task, event) };
  if (batch) record.batch = batch;
  stateFor([...records, record]);
  return record;
}
function recordTaskLocked(root, taskPath, input, { adoptLegacy = false, tasksRoot, installedProfiles, now, workflow } = {}) {
  const fixedTime = now === undefined || now === null ? null : recordingTime(now);
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  const record = newRecord(task, records, input, { installedProfiles, workflow, fixedTime });
  const targets = viewTargets(task, adoptLegacy);
  directory(task, 'records', true);
  writeFileSync(join(task, 'records', recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  records.push(record);
  // If a generated view write is interrupted, --render rebuilds from the durable record.
  return { record, records, ...writeViews(task, records, targets) };
}
/**
 * A batch: shape checks, then the batch identity (an already recorded ID is a retry of the same canonical events; a new ID
 * must be the next sequential one), then every remaining event validated in order against the accumulated records before
 * the first record is written. Interrupted writes are completed by retrying the same input.
 */
function recordBatchLocked(root, taskPath, input, { adoptLegacy = false, tasksRoot, installedProfiles, now, workflow } = {}) {
  const fixedTime = now === undefined || now === null ? null : recordingTime(now);
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  const fail = message => { throw new Error('Invalid batch: ' + message + '.'); };
  if (!object(input) || Object.keys(input).some(key => !['type', 'batch_id', 'events'].includes(key)) || !Object.hasOwn(input, 'batch_id') || !Object.hasOwn(input, 'events')) {
    fail('supply exactly {type: "batch", batch_id, events}');
  }
  const { batch_id: id, events } = input;
  if (typeof id !== 'string' || !BATCH_ID.test(id)) fail('batch_id must be B followed by 3 to 6 digits');
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_BATCH_EVENTS) fail('events must list 1 to ' + MAX_BATCH_EVENTS + ' audit events');
  const dispatched = new Set();
  events.forEach((item, index) => {
    if (!object(item)) fail('event ' + (index + 1) + ' is not an audit event object');
    if (item.type === 'batch') fail('batches cannot be nested (event ' + (index + 1) + ')');
    if (RUNTIME_ONLY_TYPES.includes(item.type)) fail('event ' + (index + 1) + ' (' + item.type + ') is written only by the runtime');
    if (item.type === 'dispatch') dispatched.add(item.dispatch_id);
  });
  events.forEach((item, index) => {
    if (item.type === 'result' && dispatched.has(item.dispatch_id)) {
      throw new Error('batch-dispatch-result: event ' + (index + 1) + ' records the result of dispatch ' + item.dispatch_id +
        ' from the same batch; record the dispatch before the Agent call and its result in a later record or batch.');
    }
  });
  const sha256 = digest(canonical(events)), count = events.length;
  const byId = new Map();
  for (const record of records) if (record.batch) byId.set(record.batch.id, [...(byId.get(record.batch.id) ?? []), record]);
  const path = record => taskPath + '/records/' + recordName(record.sequence);
  const existing = byId.get(id) ?? [];
  if (existing.length) {
    if (existing.some(record => record.batch.sha256 !== sha256 || record.batch.count !== count)) {
      throw new Error('batch-conflict: ' + id + ' was recorded with different events; nothing was written. Record new events under the next batch ID.');
    }
    if (existing.some((record, index) => record.batch.index !== index + 1 || record.sequence !== existing[0].sequence + index)) {
      throw new Error('batch-conflict: the recorded events of ' + id + ' are not one contiguous, ordered prefix; nothing was written.');
    }
    if (existing.length === count) {
      const output = { kind: 'kordrun-record-batch', batch_id: id, status: 'already-recorded', appended: [], existing: existing.map(path) };
      return { batch: output, appended: [], records, ...writeViews(task, records, viewTargets(task, adoptLegacy)) };
    }
    if (existing.at(-1).sequence !== records.length) {
      throw new Error('batch-superseded: other records follow the interrupted prefix of ' + id + '; nothing was written. Record the remaining events under the next batch ID.');
    }
  } else {
    const expected = batchId(byId.size + 1);
    if (id !== expected) fail(id + ' is neither already recorded nor the next batch ID (' + expected + ')');
  }
  if (records.length + count - existing.length > 10000) throw new Error('Audit record limit exceeded.');
  const accumulated = [...records], appended = [];
  for (let index = existing.length; index < count; index++) {
    let record;
    try {
      record = newRecord(task, accumulated, events[index], { installedProfiles, workflow, fixedTime }, { id, index: index + 1, count, sha256 });
    } catch (error) {
      if (error && typeof error.message === 'string') error.message = 'Batch ' + id + ' event ' + (index + 1) + ': ' + error.message + ' Nothing was written.';
      throw error;
    }
    accumulated.push(record);
    appended.push(record);
  }
  const targets = viewTargets(task, adoptLegacy);
  const folder = directory(task, 'records', true);
  for (const record of appended) writeFileSync(join(folder, recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  const output = { kind: 'kordrun-record-batch', batch_id: id, status: existing.length ? 'completed-retry' : 'recorded', appended: appended.map(path), existing: existing.map(path) };
  return { batch: output, appended, records: accumulated, ...writeViews(task, accumulated, targets) };
}

// ---------------------------------------------------------------------------------------------------------
// Configuration provenance. Written by the runtime only; `record --input` rejects this event type.

function escapedForms(path) {
  return [...new Set([path, path.replaceAll('\\', '/')])].filter(Boolean).map(form => JSON.stringify(form).slice(1, -1));
}
// Serialize the evidence and refuse obvious leaks: raw config, machine values or this checkout's absolute path.
function resolutionText(root, taskId, resolution, warnings) {
  if (!object(resolution) || !Array.isArray(warnings)) throw new Error('Configuration evidence needs the loader resolution and its warnings.');
  if (Object.hasOwn(resolution, 'config')) throw new Error('Configuration evidence must not contain the raw configuration.');
  if (resolution.task_id !== taskId) throw new Error('Configuration resolution names a different task.');
  if (!text(resolution.project_id, 200)) throw new Error('Configuration resolution has no project ID.');
  const machine = resolution.effective?.machine;
  if (object(machine) && Object.values(machine).some(value => value !== null && value !== '<redacted>')) {
    throw new Error('Configuration evidence must not contain machine-local values.');
  }
  const content = JSON.stringify({ schema_version: 1, kind: CONFIG_KIND, resolution, warnings }, null, 2) + '\n';
  const roots = new Set([root, realpathSync(root), realpathSync.native(root)]);
  if ([...roots].flatMap(escapedForms).some(form => form.length > 1 && content.includes(form))) {
    throw new Error('Configuration evidence must not contain absolute repository paths.');
  }
  return content;
}
function configEvent(phase, projectId, taskId, changedSources, note, ordinal) {
  if (!Array.isArray(changedSources) || changedSources.some(label => !CONFIG_SOURCES.includes(label))) {
    throw new Error('Changed configuration sources are limited to ' + CONFIG_SOURCES.join(', ') + '.');
  }
  if (ordinal > MAX_RESOLUTIONS) throw new Error('Configuration resolution limit exceeded.');
  return normalize({ type: 'config-resolution', phase, project_id: projectId, task_id: taskId,
    changed_sources: CONFIG_SOURCES.filter(label => changedSources.includes(label)), note: note ?? null, resolution_path: resolutionPath(ordinal) }, 'stored');
}
function scrub(error, root) {
  if (error && typeof error.message === 'string') {
    for (const path of new Set([realpathSync.native(root), realpathSync(root), resolve(root)])) error.message = error.message.replaceAll(path, '<repository>');
  }
  return error;
}

/**
 * Create a configured task. The directory is created exclusively; task.json is written last as the commit
 * point. On failure only the files and directories this call created are removed.
 */
export function initializeTask(root, taskPath, { taskBytes, prompt, resolution, warnings = [], tasksRoot } = {}) {
  const location = taskLocation(taskPath, tasksRoot);
  const { taskId } = location;
  if (typeof taskBytes !== 'string' && !Buffer.isBuffer(taskBytes)) throw new Error('Supply the proposed task.json bytes.');
  if (typeof prompt !== 'string') throw new Error('Supply the initial prompt text.');
  let metadata;
  try { metadata = JSON.parse(utf8.decode(Buffer.from(taskBytes))); } catch { throw new Error('Proposed task.json must be UTF-8 JSON.'); }
  if (!object(metadata) || metadata.id !== taskId) throw new Error('Task identity does not match its directory.');
  const content = resolutionText(root, taskId, resolution, warnings);
  const event = configEvent('start', resolution.project_id, taskId, [], null, 1);
  const canonical = realpathSync(root);
  const created = [];
  const makeDirectory = path => {
    if (!present(path)) { mkdirSync(path); created.push({ path, folder: true }); }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Audit directories must not be links.');
  };
  try {
    let current = canonical;
    for (const part of location.tasksRoot.split('/')) makeDirectory(current = join(current, part));
    const task = join(current, taskId);
    try { mkdirSync(task); } catch (error) {
      if (error.code === 'EEXIST') throw new Error('Task directory already exists: ' + taskPath + '.');
      throw error;
    }
    created.push({ path: task, folder: true });
    const write = (relative, data) => {
      const parts = relative.split('/'), name = parts.pop();
      let parent = task;
      for (const part of parts) makeDirectory(parent = join(parent, part));
      const path = join(parent, name);
      created.push({ path, folder: false });
      writeFileSync(path, data, { encoding: 'utf8', flag: 'wx' });
    };
    write('prompts/001.md', prompt);
    write(event.resolution_path, content);
    const record = { schema_version: 1, sequence: 1, recorded_at: new Date().toISOString(), event, evidence: evidence(task, event) };
    stateFor([record]);
    write('records/' + recordName(1), JSON.stringify(record, null, 2) + '\n');
    makeDirectory(join(task, 'agents'));
    created.push({ path: join(task, 'status.md'), folder: false }, { path: join(task, 'agents', 'execution.md'), folder: false });
    writeViews(task, [record], viewTargets(task, false));
    write('task.json', taskBytes);
    return { record, evidencePath: taskPath + '/' + event.resolution_path, recordPath: taskPath + '/records/' + recordName(1) };
  } catch (error) {
    for (const entry of created.reverse()) {
      try { if (entry.folder) rmdirSync(entry.path); else if (present(entry.path)) unlinkSync(entry.path); } catch { /* keep anything not provably ours */ }
    }
    throw scrub(error, root);
  }
}

/**
 * Append one immutable resolution (resume or C2 adoption). Earlier records and evidence are never rewritten. The records are
 * read, and the evidence and record written, under the task's write lock (withTaskLock); the result carries staleLock.
 */
export function appendConfigResolution(root, taskPath, options = {}) {
  taskDirectory(root, taskPath, options.tasksRoot);
  return withTaskLock(root, taskPath, () => appendConfigResolutionLocked(root, taskPath, options));
}
function appendConfigResolutionLocked(root, taskPath, { phase = 'resume', resolution, warnings = [], changedSources = [], note = null, adoptLegacy = false, tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), taskId = taskLocation(taskPath, tasksRoot).taskId, records = readRecords(task);
  const content = resolutionText(root, taskId, resolution, warnings);
  const ordinal = records.filter(record => record.event.type === 'config-resolution').length + 1;
  const event = configEvent(phase, resolution.project_id, taskId, changedSources, note, ordinal);
  const targets = viewTargets(task, adoptLegacy);
  directory(task, 'config', true);
  const target = file(task, event.resolution_path, { missing: true });
  const { created, setAside } = writeNewEvidence(task, event.resolution_path, content);
  const sequence = records.length + 1;
  let record, recordFile = null;
  try {
    record = { schema_version: 1, sequence, recorded_at: new Date().toISOString(), event, evidence: evidence(task, event) };
    stateFor([...records, record]);
    recordFile = join(directory(task, 'records', true), recordName(sequence));
    writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    // Remove the new evidence only while no record can reference it.
    if (created && (recordFile === null || !present(recordFile))) { try { unlinkSync(target); } catch { /* identical bytes are reused next time */ } }
    throw scrub(error, root);
  }
  records.push(record);
  return { record, records, evidencePath: taskPath + '/' + event.resolution_path, setAside: setAside && taskPath + '/' + setAside, ...writeViews(task, records, targets) };
}

/** Recorded task-override events in record order (after a verified read), applied or not; they own the O00n identities. */
export function taskOverrideRecords(records) {
  return records.filter(record => record.event.type === 'task-override');
}
/**
 * Applied task overrides: a task-override record counts only when the record immediately after it is its config-resolution
 * with phase override. A trailing or interrupted override (the resolution record was never written) stays in the immutable
 * history but is never applied; a retried `runtime override` records a new one and `resume` ignores it.
 */
export function appliedTaskOverrides(records) {
  return records.filter((record, index) => record.event.type === 'task-override' &&
    records[index + 1]?.event.type === 'config-resolution' && records[index + 1].event.phase === 'override');
}

/**
 * The task's write lock (SF-1). It lives in git's per-worktree directory, never in the working tree: git never tracks it,
 * so it cannot be committed, shown by git status, fingerprinted, reported or read as task evidence. One worktree holds one
 * physical copy of the task directory, which is exactly what concurrent writers share. Messages never print this path; they
 * name the lock by its label `<git-dir>/kordrun/locks/<name>.lock` (lockLocation).
 */
export function taskWriteLockPath(root, taskPath) {
  return lockLocation(root, taskPath).lock;
}
const LOCK_KIND = 'kordrun-task-write-lock';
const LOCK_SCHEMA = 2;
const BOOT_TOLERANCE_SECONDS = 120;
const PID_NAMESPACE = /^pid:\[\d+\]$/;
/**
 * The lock path, its label for messages (`<git-dir>/kordrun/locks/<name>.lock`, <name> the 24-hex digest of the task path,
 * never a machine value) and a redactor that replaces every form of the git directory (native, forward-slash, realpath and
 * the raw `git rev-parse --git-dir` output when absolute) with `<git-dir>`. A linked worktree's git directory is outside its
 * checkout, so scrubbing the checkout root alone would miss it.
 */
function lockLocation(root, taskPath) {
  const raw = execFileSync('git', ['rev-parse', '--git-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const gitDir = resolve(root, raw);
  const name = digest(taskPath).slice(0, 24) + '.lock';
  const forms = new Set([gitDir]);
  if (isAbsolute(raw)) forms.add(raw);
  for (const real of [realpathSync, realpathSync.native]) { try { forms.add(real(gitDir)); } catch { /* not resolvable: the other forms remain */ } }
  for (const form of [...forms]) forms.add(form.replaceAll('\\', '/'));
  const ordered = [...forms].filter(form => form.length > 1).sort((a, b) => b.length - a.length);
  const clean = value => { let result = value; for (const form of ordered) result = result.split(form).join('<git-dir>'); return result; };
  const redact = error => {
    if (error && typeof error === 'object') for (const key of ['message', 'path', 'dest']) if (typeof error[key] === 'string') error[key] = clean(error[key]);
    return error;
  };
  return { lock: join(gitDir, 'kordrun', 'locks', name), label: '<git-dir>/kordrun/locks/' + name, redact };
}
/**
 * The caller's process space (F-D1), recorded in the lock so a later writer can tell whether its PID check answers for the
 * owner. linux: the kernel boot ID and the PID namespace (they differ between WSL distributions, containers, boots and
 * Windows); win32 and darwin: the host and the boot instant in seconds; null where neither is available, and on other
 * platforms. A null space never allows a takeover.
 */
export function lockProcessSpace() {
  const platform = process.platform, host = hostname();
  if (platform === 'linux') {
    let bootId, pidNamespace;
    try {
      bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
      pidNamespace = readlinkSync('/proc/self/ns/pid');
    } catch { return null; }
    if (!bootId || typeof pidNamespace !== 'string' || !PID_NAMESPACE.test(pidNamespace)) return null;
    return { platform, host, boot_id: bootId, pid_namespace: pidNamespace };
  }
  if (platform === 'win32' || platform === 'darwin') {
    const bootedAt = Math.round(Date.now() / 1000 - uptime());
    return Number.isSafeInteger(bootedAt) ? { platform, host, booted_at: bootedAt } : null;
  }
  return null;
}
/**
 * Whether two process spaces are the same, so that a PID check by one answers for the other. Both must be objects with
 * equal platform and host; linux also needs equal boot_id and pid_namespace; win32 and darwin need booted_at values (finite
 * integers) at most 120 s apart. Anything else, including other platforms, is not the same space.
 */
export function sameProcessSpace(a, b) {
  if (!object(a) || !object(b) || typeof a.platform !== 'string' || a.platform !== b.platform || typeof a.host !== 'string' || a.host !== b.host) return false;
  if (a.platform === 'linux') {
    return typeof a.boot_id === 'string' && a.boot_id.length > 0 && a.boot_id === b.boot_id &&
      typeof a.pid_namespace === 'string' && PID_NAMESPACE.test(a.pid_namespace) && a.pid_namespace === b.pid_namespace;
  }
  if (a.platform === 'win32' || a.platform === 'darwin') {
    return Number.isSafeInteger(a.booted_at) && Number.isSafeInteger(b.booted_at) && Math.abs(a.booted_at - b.booted_at) <= BOOT_TOLERANCE_SECONDS;
  }
  return false;
}
const createLock = (lock, content) => {
  try { writeFileSync(lock, content, { encoding: 'utf8', flag: 'wx' }); return true; } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
};
const lockPid = info => (object(info) && Number.isSafeInteger(info.pid) && info.pid > 0 ? info.pid : null);
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
/**
 * The task-locked refusal (F-D4). It names the task, the holder (PID and created_at when the record gives them), says
 * nothing was changed, gives the reason when the holder is not confirmed alive, and the recovery. The lock is named only by
 * its label: never a host name, the absolute lock path, the git directory or the checkout root.
 */
function lockedError(taskPath, label, info, reason) {
  const pid = lockPid(info);
  const since = pid !== null && typeof info.created_at === 'string' && ISO_INSTANT.test(info.created_at) ? ' since ' + info.created_at : '';
  const holder = pid !== null ? 'process ' + pid + since : 'an unidentified process';
  const message = 'Another Kordrun command ' + (reason ? 'may be' : 'is') + ' writing to task ' + taskPath + ' (write lock held by ' + holder +
    '); nothing was changed.' + (reason ? ' This command cannot check that holder: ' + reason + '.' : '') +
    ' Retry when it has finished. If you are sure no Kordrun command is running on this task in any environment that shares this checkout' +
    ' (another terminal, WSL distribution, container or machine), remove ' + label + ' (and ' + label + '.takeover if it exists) and retry;' +
    ' <git-dir> is the output of git rev-parse --git-dir.';
  return Object.assign(new Error(message), { code: TASK_LOCKED, lock: label });
}
/**
 * The lock as found: { text, info (an object or null) }, or null when it is gone. A lock path that is not a small regular
 * file (a link, a directory, too big) or that cannot be read is an invalid lock file: task-locked, never taken over.
 */
function readLock(lock, label, taskPath) {
  let stat;
  try { stat = lstatSync(lock); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) throw lockedError(taskPath, label, null, 'the lock path is not a small regular file (an invalid lock file)');
  let text;
  try { text = readFileSync(lock, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw lockedError(taskPath, label, null, 'the lock file cannot be read (an invalid lock file)');
  }
  let info = null;
  try { info = JSON.parse(text); } catch { /* malformed or partly written: never reclaimed */ }
  return { text, info: object(info) ? info : null };
}
/**
 * The decision for an existing lock (F-D1 to F-D3), using no file age: { stale: true } only when the record is schema 2
 * with a process space equal to the caller's and process.kill(pid, 0) reports ESRCH; { alive: true } on success or EPERM;
 * otherwise { reason } (malformed or older record, unknown own space, another space, or an inconclusive check).
 */
function judgeLock(info) {
  if (info === null) return { reason: 'the lock record is not a JSON object (it may be malformed or partly written)' };
  if (info.kind !== LOCK_KIND || info.schema_version !== LOCK_SCHEMA || !object(info.process_space) || lockPid(info) === null) {
    return { reason: 'the lock record does not identify its process space (an older or malformed lock record)' };
  }
  const own = lockProcessSpace();
  if (own === null) return { reason: 'this command cannot identify its own process space on this platform' };
  if (!sameProcessSpace(own, info.process_space)) {
    return { reason: 'it ran in another process space (another OS, WSL distribution, container, machine or boot), where this command cannot check its process' };
  }
  try { process.kill(info.pid, 0); return { alive: true }; } catch (error) {
    if (error?.code === 'ESRCH') return { stale: true };
    if (error?.code === 'EPERM') return { alive: true };
    return { reason: 'its process could not be checked' + (typeof error?.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code) ? ' (' + error.code + ')' : '') };
  }
}
const CHANGED_WHILE_CHECKING = 'the lock changed while this command was checking it';
const CLAIM_KIND = 'kordrun-task-write-lock-takeover';
/** The current bytes of a regular lock file, or null when it is absent or not a regular file. */
function currentLockText(lock) {
  let stat;
  try { stat = lstatSync(lock); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) return null;
  try { return readFileSync(lock, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
/** Refuse after the lock could not be created: re-read it and report its holder (never taken over at this point). */
function refuseExisting(lock, label, taskPath) {
  const again = readLock(lock, label, taskPath);
  const verdict = again === null ? { reason: CHANGED_WHILE_CHECKING } : judgeLock(again.info);
  return lockedError(taskPath, label, again?.info ?? null, verdict.stale ? CHANGED_WHILE_CHECKING : verdict.reason ?? null);
}
/**
 * Take over a lock judged stale (F2), race-free through an exclusive claim file `<lock>.takeover` (wx). Only the claimant
 * may remove the stale lock: under the claim it re-reads the lock, unlinks it only while its bytes still equal the text
 * that was judged stale, then creates its own lock (wx). The lock is never renamed away, so nothing has to be put back. An
 * existing claim, or a claim path that is not a regular file, refuses. The claim is released in finally, only while it
 * still holds our bytes. Returns the stale note; throws task-locked on refusal.
 */
function takeOverLock(lock, label, taskPath, held, content) {
  const claim = lock + '.takeover';
  const claimContent = JSON.stringify({ kind: CLAIM_KIND, schema_version: 1, task: taskPath, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  if (!createLock(claim, claimContent)) {
    let stat = null;
    try { stat = lstatSync(claim); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat !== null && (!stat.isFile() || stat.size > 4096)) {
      throw lockedError(taskPath, label, held.info, 'the takeover claim path is not a small regular file (an invalid claim file)');
    }
    throw lockedError(taskPath, label, held.info, 'another Kordrun command is taking over this lock');
  }
  try {
    if (currentLockText(lock) !== held.text) throw lockedError(taskPath, label, held.info, CHANGED_WHILE_CHECKING);
    unlinkSync(lock);
    if (!createLock(lock, content)) throw refuseExisting(lock, label, taskPath);
  } finally {
    try { if (readFileSync(claim, 'utf8') === claimContent) unlinkSync(claim); } catch { /* already gone */ }
  }
  return 'a stale write lock of task ' + taskPath + ' was taken over (its process ' + held.info.pid + ' has exited; checked in the same process space)';
}
/** Create the lock or decide about the existing one; returns the stale note (or null). Throws task-locked on refusal. */
function acquireLock(lock, label, taskPath, content) {
  mkdirSync(dirname(lock), { recursive: true });
  if (createLock(lock, content)) return null;
  const held = readLock(lock, label, taskPath);
  if (held === null) {
    // Released between our attempt and the read: one more exclusive create, never a loop.
    if (createLock(lock, content)) return null;
    throw refuseExisting(lock, label, taskPath);
  }
  const verdict = judgeLock(held.info);
  if (!verdict.stale) throw lockedError(taskPath, label, held.info, verdict.reason ?? null);
  return takeOverLock(lock, label, taskPath, held, content);
}
/**
 * Run `write` under the task's exclusive write lock (schema 2), created atomically (wx). A held, uncertain or invalid lock
 * refuses at once with ERR_KORDRUN_TASK_LOCKED (no waiting, so a hook can never hang; no file age is ever used). Only a lock
 * whose owner is proven dead in the caller's own process space is taken over, once, under an exclusive claim file
 * (takeOverLock), and reported in staleLock. Other
 * filesystem errors on the lock keep their meaning with the git directory redacted to <git-dir>. The lock is released in
 * finally, only while it is still ours. Evidence and records are never deleted or rewritten to recover.
 */
export function withTaskLock(root, taskPath, write) {
  const { lock, label, redact } = lockLocation(root, taskPath);
  const content = JSON.stringify({ kind: LOCK_KIND, schema_version: LOCK_SCHEMA, task: taskPath, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  let staleLock;
  try { staleLock = acquireLock(lock, label, taskPath, content); } catch (error) { throw error?.code === TASK_LOCKED ? error : redact(error); }
  try {
    return { ...write(), staleLock };
  } finally {
    try { if (readFileSync(lock, 'utf8') === content) unlinkSync(lock); } catch { /* already gone */ }
  }
}

/**
 * Write the next resolution evidence exclusively, under the task write lock. `relative` is config/NNN-resolution.json for the next ordinal, which no
 * verified record references (record N's resolution_path is checked against its ordinal). A file already there was left by
 * an interrupted or killed earlier write: identical bytes are reused; different bytes are set aside unchanged as
 * config/NNN-resolution.orphaned-<k>.json (never deleted or rewritten) and reported to the caller.
 * Returns { created, setAside: task-relative path | null }.
 */
function writeNewEvidence(task, relative, content) {
  const target = file(task, relative, { missing: true });
  let setAside = null;
  if (present(target)) {
    file(task, relative); // a regular bounded file, never a link or directory
    if (readFileSync(target, 'utf8') === content) return { created: false, setAside };
    const stem = relative.replace(/\.json$/, '');
    for (let k = 1; k <= 999 && setAside === null; k++) {
      if (!present(file(task, stem + '.orphaned-' + k + '.json', { missing: true }))) setAside = stem + '.orphaned-' + k + '.json';
    }
    if (setAside === null) throw new Error('Too many set-aside configuration evidence files for ' + relative + '; inspect them.');
    renameSync(target, file(task, setAside, { missing: true }));
  }
  writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
  return { created: true, setAside };
}

/**
 * Record one explicit user-instruction override (runtime `override` command only): an immutable task-override record whose
 * evidence hashes the instruction file, followed by a config-resolution (phase override, changed task-overrides) holding the
 * resolution the caller computed with every override applied. The caller has already dry-run the loader and checked the quote.
 * override: { pointer (loader-normalized), value, evidence_path (task-relative), quote }.
 */
export function appendTaskOverride(root, taskPath, options = {}) {
  taskDirectory(root, taskPath, options.tasksRoot);
  return withTaskLock(root, taskPath, () => appendTaskOverrideLocked(root, taskPath, options));
}
function appendTaskOverrideLocked(root, taskPath, { override, resolution, warnings = [], tasksRoot, note = null } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), taskId = taskLocation(taskPath, tasksRoot).taskId, records = readRecords(task);
  if (!object(override) || typeof override.quote !== 'string') throw new Error('Supply the override and its quote.');
  const previous = taskOverrideRecords(records);
  if (previous.length >= MAX_OVERRIDES) throw new Error('Task override limit exceeded.');
  // Only applied overrides can be superseded; an interrupted one keeps its identity but was never in effect.
  const supersedes = ADDITIVE_POINTERS.has(override.pointer) ? null
    : appliedTaskOverrides(records).filter(record => record.event.pointer === override.pointer).at(-1)?.event.override_id ?? null;
  const overrideEvent = normalize({ type: 'task-override', override_id: 'O' + String(previous.length + 1).padStart(3, '0'), pointer: override.pointer,
    value: override.value, source: 'user-instruction', evidence_path: override.evidence_path, quote_sha256: digest(override.quote.replaceAll('\r\n', '\n')),
    supersedes }, 'stored');
  const content = resolutionText(root, taskId, resolution, warnings);
  const ordinal = records.filter(record => record.event.type === 'config-resolution').length + 1;
  const configEventValue = configEvent('override', resolution.project_id, taskId, ['task-overrides'], note, ordinal);
  const targets = viewTargets(task, false);
  const overrideRecord = { schema_version: 1, sequence: records.length + 1, recorded_at: new Date().toISOString(), event: overrideEvent, evidence: evidence(task, overrideEvent) };
  stateFor([...records, overrideRecord]);
  directory(task, 'config', true);
  const target = file(task, configEventValue.resolution_path, { missing: true });
  const { created, setAside } = writeNewEvidence(task, configEventValue.resolution_path, content);
  const folder = directory(task, 'records', true);
  let resolutionFile = null, resolutionRecord;
  try {
    resolutionRecord = { schema_version: 1, sequence: records.length + 2, recorded_at: new Date().toISOString(), event: configEventValue, evidence: evidence(task, configEventValue) };
    stateFor([...records, overrideRecord, resolutionRecord]);
    writeFileSync(join(folder, recordName(overrideRecord.sequence)), JSON.stringify(overrideRecord, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    resolutionFile = join(folder, recordName(resolutionRecord.sequence));
    writeFileSync(resolutionFile, JSON.stringify(resolutionRecord, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    // The resolution evidence is referenced only by the resolution record: while that record is missing the evidence is
    // removed, so nothing unreferenced blocks the next append. An override record written without its resolution stays
    // (records are immutable) but is never applied (appliedTaskOverrides); a retried override or resume continues normally.
    if (created && (resolutionFile === null || !present(resolutionFile))) { try { unlinkSync(target); } catch { /* identical bytes are reused next time */ } }
    throw scrub(error, root);
  }
  records.push(overrideRecord, resolutionRecord);
  return { overrideRecord, resolutionRecord, records, evidencePath: taskPath + '/' + configEventValue.resolution_path, setAside: setAside && taskPath + '/' + setAside,
    ...writeViews(task, records, targets) };
}

/**
 * Append runtime-computed progress-state records (runtime `progress --record` and resume) under the task write lock
 * (withTaskLock; a held lock throws ERR_KORDRUN_TASK_LOCKED and nothing is written). `events` is an array of progress-state
 * events, or a function that receives the verified records read under the lock and returns them, so the plan is computed
 * from exactly the records it extends. Nothing is written for an empty list. `now` (tests only) fixes the recording time.
 * Returns { appended: [records], records: [all records], staleLock } (plus the regenerated views when something was written).
 */
export function appendProgressStates(root, taskPath, events, options = {}) {
  taskDirectory(root, taskPath, options.tasksRoot);
  return withTaskLock(root, taskPath, () => appendProgressStatesLocked(root, taskPath, events, options));
}
function appendProgressStatesLocked(root, taskPath, events, { tasksRoot, now } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  const planned = typeof events === 'function' ? events(records.map(record => structuredClone(record))) : events;
  if (!Array.isArray(planned)) throw new Error('Supply a list of progress-state events.');
  if (!planned.length) return { appended: [], records };
  const fixedTime = now === undefined || now === null ? null : recordingTime(now);
  const appended = planned.map((input, index) => {
    if (input?.type !== 'progress-state') throw new Error('Only progress-state events are appended here.');
    const event = normalize(input, 'stored');
    return { schema_version: 1, sequence: records.length + index + 1, recorded_at: fixedTime ?? new Date().toISOString(), event, evidence: null };
  });
  if (records.length + appended.length > 10000) throw new Error('Audit record limit exceeded.');
  stateFor([...records, ...appended]);
  const targets = viewTargets(task, false);
  const folder = directory(task, 'records', true);
  for (const record of appended) {
    writeFileSync(join(folder, recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    records.push(record);
  }
  return { appended, records, ...writeViews(task, records, targets) };
}

/** Every resolution, with all record evidence, ordinals and project/task identities verified. */
export function configResolutions(root, taskPath, { tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot);
  return readRecords(task).filter(record => record.event.type === 'config-resolution').map(record => resolutionEvidence(task, record));
}

/** The latest resolution only; verifies that record and its evidence, not the full history. Null when none. */
export function latestConfigResolution(root, taskPath, { tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), names = recordNames(task);
  for (let index = names.length - 1; index >= 0; index--) {
    const record = parseRecord(task, names[index], index + 1);
    if (record.event.type !== 'config-resolution') continue;
    verifyEvidence(task, record);
    return resolutionEvidence(task, record);
  }
  return null;
}

export function main(argv = process.argv.slice(2), cwd = process.cwd(), { tasksRoot, installedProfiles, workflow } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    input: { type: 'string' }, render: { type: 'boolean' }, 'adopt-legacy': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/task-record.mjs <docs/tasks/task-id> (--input <event.json> | --render) [--adopt-legacy]');
    console.log('Event types: dispatch, result, checkpoint, delivery, follow-up, outcome, progress, route. Clock times are recording times, not execution measurements.');
    console.log('A batch input {"type":"batch","batch_id":"B001","events":[1..50 events]} appends one record per event, all validated first; it prints');
    console.log('  kordrun-record-batch JSON (status recorded, completed-retry or already-recorded). Retrying the same batch input is safe.');
    console.log('route records: lightweight/default, full/user-opt-in (verbatim quote) or full/escalation (trigger codes and a reason); the runtime');
    console.log('  record command passes the task workflow, and a lightweight scope refuses full-route roles until an escalation is recorded.');
    console.log('Writes take the task write lock; a held lock refuses with ' + TASK_LOCKED + ' and changes nothing.');
    console.log('config-resolution and task-override records are written only by the runtime (runtime override). Configured tasks live under tasks.root.');
    console.log('progress records only at phase changes and wait start/end; progress-state records are written only by the runtime (runtime progress --record, resume).');
    return;
  }
  if (positionals.length !== 1 || Boolean(values.input) === Boolean(values.render)) throw new Error('Supply one task and exactly one of --input or --render.');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
  const options = { adoptLegacy: Boolean(values['adopt-legacy']), tasksRoot, installedProfiles, workflow };
  if (values.render) renderTask(root, positionals[0], options);
  else {
    const source = resolve(cwd, values.input), stat = lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX) throw new Error('Event input must be a bounded regular JSON file.');
    const result = recordTask(root, positionals[0], JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, '')), options);
    // A batch prints its JSON result only (P3); a single record keeps the existing line.
    if (result.batch) { console.log(JSON.stringify(result.batch, null, 2)); return; }
  }
  console.log('Recorded audit views: ' + positionals[0]);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
