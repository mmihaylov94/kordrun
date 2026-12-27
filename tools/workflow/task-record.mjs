#!/usr/bin/env node
// Advisory task records. These observations do not grant publication or certify runtime/CI state.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { hostname, uptime } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { evaluateProfile, evaluateCodex, evaluationInput, agentChangeReason, anchorInstalled, PROFILE_ROLES, PROFILE_FIELDS, EFFORT_LEVELS } from './dispatch-profile.mjs';
import { pathOK, sha256Utf8Lf, EVIDENCE_ALGORITHM } from './audit-hash.mjs';
import { activeRun } from './verify-coordination.mjs';

const MARKER = '<!-- dayflow-generated-task-record:1 -->';
const MAX = 2 * 1024 * 1024;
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
function present(path) {
  try { lstatSync(path); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
// Durable writes for central audit trees only (plan revision 3 section 5.1: record and evidence writes in a tree are fsynced).
// A tree root is registered when a recorder call resolves a task-file root that holds the tree marker; repository roots are
// never registered, so repository tasks keep plain writes (no fsync, no extra file handles).
const durableRoots = new Set();
function registerTaskRoot(canonicalRoot) {
  if (!durableRoots.has(canonicalRoot) && auditTreeProject(canonicalRoot)) durableRoots.add(canonicalRoot);
}
function durableRoot(path) {
  if (!durableRoots.size) return null;
  for (const root of durableRoots) if (path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)) return root;
  return null;
}
const isDurable = path => durableRoot(path) !== null;
// Central trees only (F001 F2): the offline audit sync journals every revision the recorder writes. The observer is set by
// audit-sync.mjs; it is never called for repository roots, and its failures never fail the write (the sync scan catches up).
let writeObserver = null;
/** Set the central-tree write observer: fn(treeRoot, absolutePath) after a durable file lands at its final name. */
export function setTaskWriteObserver(fn) { writeObserver = typeof fn === 'function' ? fn : null; }
function observeWrite(path) {
  if (!writeObserver) return;
  const root = durableRoot(path);
  if (root === null) return;
  try { writeObserver(root, path); } catch { /* best effort; the sync scan journals the current bytes */ }
}
/** fsync a directory so a new or renamed entry survives a crash; skipped on Windows, where directories cannot be fsynced. */
function syncDirectory(path) {
  if (process.platform === 'win32') return;
  let fd;
  try { fd = openSync(path, 'r'); fsyncSync(fd); } catch { /* not supported by this filesystem */ } finally { if (fd !== undefined) closeSync(fd); }
}
/** Exclusive create; inside a central tree the bytes and the parent directory entry are flushed to disk. */
function writeNewFile(path, data, encoding = 'utf8') {
  if (!isDurable(path)) { writeFileSync(path, data, { ...(encoding ? { encoding } : {}), flag: 'wx' }); return; }
  const fd = openSync(path, 'wx');
  try { writeSync(fd, typeof data === 'string' ? Buffer.from(data, encoding ?? 'utf8') : data); fsyncSync(fd); } finally { closeSync(fd); }
  syncDirectory(dirname(path));
  observeWrite(path);
}
/** mkdir; inside a central tree the new entry is flushed in its parent directory. */
function makeDir(path) {
  mkdirSync(path);
  if (isDurable(path)) syncDirectory(dirname(path));
}
/** rename; inside a central tree the parent directory is flushed afterwards. */
function renameDurable(from, to) {
  renameSync(from, to);
  if (isDurable(to)) { syncDirectory(dirname(to)); observeWrite(to); }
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
      makeDir(current);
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
// taskRoot is the task-file root (task-files.mjs): the repository, or a central audit tree for opted-in projects.
function locateTask(taskRoot, taskPath, tasksRoot) {
  taskLocation(taskPath, tasksRoot);
  const canonicalRoot = realpathSync(taskRoot);
  registerTaskRoot(canonicalRoot);
  const task = directory(canonicalRoot, taskPath);
  const metadata = JSON.parse(readFileSync(file(task, 'task.json'), 'utf8'));
  return { task, metadata };
}
function taskDirectory(taskRoot, taskPath, tasksRoot) {
  const { task, metadata } = locateTask(taskRoot, taskPath, tasksRoot);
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
const RUNTIME_ONLY_TYPES = ['config-resolution', 'task-override', 'progress-state', 'provider-session'];
const batchId = ordinal => 'B' + String(ordinal).padStart(3, '0');
// Repair rounds and review coverage (issue #22; record-time rules only, replay never rejects on them).
const REPAIR_BUDGET = 2;
const MAX_FINDINGS = 50;
const MAX_REVIEW_AREAS = 30;
const COVERAGE_STATUSES = ['covered', 'partial', 'not-covered'];
// A recorded user decision: the task or follow-up prompts, or a question/answer file.
const AUTHORIZATION_PATH = /^(?:follow-ups\/F[0-9]{3,6}\/)?(?:prompt|question|answer)[^/]*(?:\/[^/]+)*$/;
const readOnly = event => event.ownership.length === 1 && event.ownership[0] === 'READ ONLY';
const overlaps = (a, b) => a.some(item => b.includes(item));
/** Input repair-round record, normalized; the optional fields are stored only when supplied. */
function repairRoundEvent(input) {
  const fields = ['type', 'scope', 'round', 'findings_path', 'finding_ids', 'findings_by_owner', 'reviewer', 'prior_rounds', 'prior_evidence_path', 'authorization'];
  keys(input, fields, ['type', 'scope', 'round', 'findings_path', 'finding_ids', 'findings_by_owner', 'reviewer']);
  const fail = message => { throw new Error('Invalid repair-round: ' + message + '.'); };
  if (input.scope !== null && (typeof input.scope !== 'string' || !FOLLOW_UP_ID.test(input.scope))) fail('scope must be null (the task) or a follow-up ID');
  if (!positiveInt(input.round)) fail('round must be a positive integer');
  if (!pathOK(input.findings_path)) fail('findings_path must be a task-relative file');
  if (!Array.isArray(input.finding_ids) || input.finding_ids.length < 1 || input.finding_ids.length > MAX_FINDINGS || !input.finding_ids.every(id) ||
      new Set(input.finding_ids).size !== input.finding_ids.length) fail('finding_ids must list 1 to ' + MAX_FINDINGS + ' distinct finding IDs');
  if (!id(input.reviewer)) fail('reviewer must be a worker ID');
  const owners = input.findings_by_owner;
  const ownerFail = message => { throw new Error('repair-owner-invalid: ' + message + '.'); };
  if (!object(owners) || !Object.keys(owners).length || Object.keys(owners).length > MAX_FINDINGS) ownerFail('findings_by_owner maps 1 to ' + MAX_FINDINGS + ' owner worker IDs to their finding IDs');
  const findingsByOwner = {};
  for (const [owner, list] of Object.entries(owners)) {
    if (!id(owner)) ownerFail('owner ' + JSON.stringify(owner) + ' is not a worker ID');
    if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(item => !input.finding_ids.includes(item))) {
      ownerFail('owner ' + owner + ' needs a non-empty list of distinct finding IDs from finding_ids');
    }
    findingsByOwner[owner] = [...list];
  }
  const unowned = input.finding_ids.filter(item => !Object.values(findingsByOwner).some(list => list.includes(item)));
  if (unowned.length) ownerFail('every finding needs an owner; unowned: ' + unowned.join(', '));
  if (Object.hasOwn(findingsByOwner, input.reviewer)) {
    throw new Error('repair-reviewer-not-independent: reviewer ' + input.reviewer + ' is also an owner of this round.');
  }
  const event = { type: 'repair-round', scope: input.scope, round: input.round, findings_path: input.findings_path, finding_ids: [...input.finding_ids],
    findings_by_owner: findingsByOwner, reviewer: input.reviewer };
  if (Object.hasOwn(input, 'prior_rounds')) {
    if (!Number.isSafeInteger(input.prior_rounds) || input.prior_rounds < 0 || input.prior_rounds > REPAIR_BUDGET) fail('prior_rounds must be an integer from 0 to ' + REPAIR_BUDGET);
    event.prior_rounds = input.prior_rounds;
  }
  if (Object.hasOwn(input, 'prior_evidence_path')) {
    if (!Object.hasOwn(event, 'prior_rounds')) fail('prior_evidence_path is recorded only with prior_rounds');
    if (!pathOK(input.prior_evidence_path)) fail('prior_evidence_path must be a task-relative file');
    event.prior_evidence_path = input.prior_evidence_path;
  }
  if (event.prior_rounds > 0 && !Object.hasOwn(event, 'prior_evidence_path')) fail('prior_rounds above 0 needs prior_evidence_path');
  if (Object.hasOwn(input, 'authorization')) {
    const authorization = input.authorization;
    const authFail = message => { throw new Error('authorization-invalid: ' + message + '.'); };
    if (!object(authorization) || Object.keys(authorization).some(key => !['evidence_path', 'quote'].includes(key)) ||
        !Object.hasOwn(authorization, 'evidence_path') || !Object.hasOwn(authorization, 'quote')) authFail('use exactly {evidence_path, quote}');
    if (!pathOK(authorization.evidence_path) || !AUTHORIZATION_PATH.test(authorization.evidence_path)) {
      authFail('evidence_path must be a task prompt, follow-up prompt or question/answer file');
    }
    if (!text(authorization.quote, 500)) authFail('quote must be text of 1 to 500 characters');
    event.authorization = { evidence_path: authorization.evidence_path, quote: authorization.quote };
  }
  return event;
}
/** The dispatch `review_areas`: 1 to 30 {id, description}; READ ONLY dispatches only. */
function reviewAreas(value, event) {
  const fail = message => { throw new Error('Invalid review_areas: ' + message + '.'); };
  if (!readOnly(event)) fail('review areas are requested only from a READ ONLY dispatch (ownership exactly ["READ ONLY"])');
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REVIEW_AREAS) fail('list 1 to ' + MAX_REVIEW_AREAS + ' areas');
  const areas = value.map(item => {
    if (!object(item) || Object.keys(item).some(key => !['id', 'description'].includes(key)) || !Object.hasOwn(item, 'id') || !Object.hasOwn(item, 'description')) {
      fail('each area is exactly {id, description}');
    }
    if (!id(item.id)) fail('area id must match ' + /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.source);
    if (!text(item.description, 500)) fail('area ' + item.id + ' needs a description of at most 500 characters');
    return { id: item.id, description: item.description };
  });
  if (new Set(areas.map(area => area.id)).size !== areas.length) fail('area ids must be unique');
  return areas;
}
/** The result `review_coverage`: {area, status: covered|partial|not-covered, note}; partial and not-covered need a note. */
function reviewCoverage(value) {
  const fail = message => { throw new Error('Invalid review_coverage: ' + message + '.'); };
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REVIEW_AREAS) fail('list 1 to ' + MAX_REVIEW_AREAS + ' areas');
  const entries = value.map(item => {
    if (!object(item) || Object.keys(item).some(key => !['area', 'status', 'note'].includes(key)) || ['area', 'status', 'note'].some(key => !Object.hasOwn(item, key))) {
      fail('each entry is exactly {area, status, note}');
    }
    if (!id(item.area)) fail('area must be a requested area id');
    if (!COVERAGE_STATUSES.includes(item.status)) fail('status is ' + COVERAGE_STATUSES.join(', '));
    if (item.note !== null && !text(item.note, 500)) fail('note is null or text of at most 500 characters');
    if (item.status !== 'covered' && item.note === null) fail('area ' + item.area + ' is ' + item.status + ' and needs a note');
    return { area: item.area, status: item.status, note: item.note };
  });
  if (new Set(entries.map(entry => entry.area)).size !== entries.length) fail('each area is reported once');
  return entries;
}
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
  // A project agent's evidence also names its definition file and hash (both or neither; plan revision 2 section 3.3).
  const projectInstalled = object(value.installed) && (Object.hasOwn(value.installed, 'definition') || Object.hasOwn(value.installed, 'definition_sha256'));
  const configured = profile(value.configured, 'configured'), effective = profile(value.effective, 'effective');
  let installed;
  if (projectInstalled) {
    const { definition, definition_sha256: hash, ...rest } = value.installed;
    if (!Object.hasOwn(value.installed, 'definition') || !Object.hasOwn(value.installed, 'definition_sha256') || typeof definition !== 'string' ||
        !/^\.claude\/agents\/[a-z][a-z0-9]*(-[a-z0-9]+)*\.md$/.test(definition) || typeof hash !== 'string' || !HEX64.test(hash)) fail('installed definition and definition_sha256');
    installed = { ...profile(rest, 'installed'), definition, definition_sha256: hash };
  } else installed = profile(value.installed, 'installed');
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
// Agent routing fields (plan revision 2 section 3.4). Shape only; the record-time rules are in enforceRouting.
const HEX64 = /^[a-f0-9]{64}$/;
const ROUTING_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// Skill names use the configuration id pattern, like agent names, so no name can act as a git pathspec glob (review m2).
const SKILL_NAME = /^(?=.{1,200}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MAX_ROUTING_ITEMS = 8;
export const ROUTING_REPOSITORY_REQUIRED = 'record dispatches with project agents or skills through the plugin runtime';
/** The dispatch `agent`: {source: project|builtin, name, definition, definition_sha256, tags, reason}. */
function agentField(value, event) {
  const fail = message => { throw new Error('Invalid dispatch agent: ' + message + '.'); };
  const fields = ['source', 'name', 'definition', 'definition_sha256', 'tags', 'reason'];
  if (!object(value) || Object.keys(value).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(value, key))) {
    fail('use exactly {source, name, definition, definition_sha256, tags, reason}');
  }
  if (!Array.isArray(value.tags) || value.tags.length > MAX_ROUTING_ITEMS || value.tags.some(tag => typeof tag !== 'string' || !ROUTING_ID.test(tag)) ||
      new Set(value.tags).size !== value.tags.length) fail('tags must list at most 8 unique tags matching ' + ROUTING_ID.source);
  if (!PROFILE_ROLE.test(event.role)) fail('agent is recorded only for kordrun:<role> dispatches');
  if (value.source === 'project') {
    if (typeof value.name !== 'string' || !ROUTING_ID.test(value.name) || value.name.startsWith('kordrun')) fail('a project agent name matches ' + ROUTING_ID.source + ' and does not start with kordrun');
    if (value.definition !== '.claude/agents/' + value.name + '.md') fail('a project agent definition is .claude/agents/' + value.name + '.md');
    if (typeof value.definition_sha256 !== 'string' || !HEX64.test(value.definition_sha256)) fail('a project agent records its definition_sha256');
    if (!value.tags.length) fail('a project agent records 1 to 8 tags');
    if (value.reason !== null && !text(value.reason, 400)) fail('reason is null or text of at most 400 characters');
  } else if (value.source === 'builtin') {
    if (value.name !== event.role) fail('a built-in agent names the dispatch role ' + event.role);
    if (value.definition !== null || value.definition_sha256 !== null) fail('a built-in agent records definition and definition_sha256 as null');
    if (!text(value.reason, 400)) fail('a built-in agent records its reason (a fallback code or text of at most 400 characters)');
  } else fail('source must be project or builtin');
  return { source: value.source, name: value.name, definition: value.definition, definition_sha256: value.definition_sha256, tags: [...value.tags], reason: value.reason };
}
/** The dispatch `skills`: 0 to 8 {name, path, purpose, sha256}; [] records "evaluated, none selected". */
function skillsField(value) {
  const fail = message => { throw new Error('Invalid dispatch skills: ' + message + '.'); };
  if (!Array.isArray(value) || value.length > MAX_ROUTING_ITEMS) fail('skills must list at most 8 skills');
  const skills = value.map(item => {
    const fields = ['name', 'path', 'purpose', 'sha256'];
    if (!object(item) || Object.keys(item).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(item, key))) fail('each skill is exactly {name, path, purpose, sha256}');
    if (typeof item.name !== 'string' || !SKILL_NAME.test(item.name)) fail('a skill name matches ' + ROUTING_ID.source);
    if (item.path !== '.claude/skills/' + item.name + '/SKILL.md') fail('skill ' + item.name + ' has the path .claude/skills/' + item.name + '/SKILL.md');
    if (!text(item.purpose, 200)) fail('skill ' + item.name + ' has a purpose of at most 200 characters');
    if (typeof item.sha256 !== 'string' || !HEX64.test(item.sha256)) fail('skill ' + item.name + ' records its sha256');
    return { name: item.name, path: item.path, purpose: item.purpose, sha256: item.sha256 };
  });
  if (new Set(skills.map(skill => skill.name)).size !== skills.length) fail('skill names must be unique');
  return skills;
}
/** The result `reported_application` (worker-reported): 1 to 8 {skill, status: applied|not-applied, note: null|text<=200}. */
function reportedApplication(value) {
  const fail = message => { throw new Error('Invalid reported_application: ' + message + '.'); };
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ROUTING_ITEMS) fail('list 1 to 8 skills');
  const entries = value.map(item => {
    const fields = ['skill', 'status', 'note'];
    if (!object(item) || Object.keys(item).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(item, key))) fail('each entry is exactly {skill, status, note}');
    if (typeof item.skill !== 'string' || !SKILL_NAME.test(item.skill)) fail('skill names one dispatched skill (matching ' + ROUTING_ID.source + ')');
    if (!['applied', 'not-applied'].includes(item.status)) fail('status is applied or not-applied');
    if (item.note !== null && !text(item.note, 200)) fail('note is null or text of at most 200 characters');
    return { skill: item.skill, status: item.status, note: item.note };
  });
  if (new Set(entries.map(entry => entry.skill)).size !== entries.length) fail('each skill is reported once');
  return entries;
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
  } else if (type === 'provider-session') {
    const fields = ['type', 'provider', 'session_id'];
    keys(input, fields, fields);
    if (input.provider !== 'codex' || !/^codex\.[A-Za-z0-9][A-Za-z0-9._-]{0,192}$/.test(input.session_id)) throw new Error('Invalid provider session.');
    event = { type, provider: input.provider, session_id: input.session_id };
  } else if (type === 'dispatch') {
    keys(input, ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'runtime_id', 'profile', 'profile_evidence', 'phase', 'group', 'dependencies', 'ownership', 'snapshot', 'prompt_path', 'reason',
      'agent', 'skills', 'repair_round', 'review_areas', 'codex_profile', ...(mode === 'stored' ? ['review_fingerprint'] : [])], ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'prompt_path']);
    event = { type, dispatch_id: input.dispatch_id, worker_id: input.worker_id, mode: input.mode, role: input.role,
      runtime_id: optionalText(input.runtime_id), profile: input.profile ?? null, phase: optionalText(input.phase), group: optionalText(input.group),
      dependencies: strings(input.dependencies), ownership: strings(input.ownership), snapshot: optionalText(input.snapshot), prompt_path: input.prompt_path, reason: optionalText(input.reason) };
    if (event.mode === 'replacement' && !text(event.reason)) throw new Error('Invalid dispatch: a replacement records its reason.');
    if (!id(event.dispatch_id) || !id(event.worker_id) || !['new', 'resume', 'replacement'].includes(event.mode) || !text(event.role, 200) ||
        !pathOK(event.prompt_path) || !validStrings(event.dependencies) || !validStrings(event.ownership) ||
        ['runtime_id', 'phase', 'group', 'snapshot', 'reason'].some(key => event[key] !== null && !text(event[key])) ||
        (event.mode === 'replacement' && !text(event.reason))) throw new Error('Invalid dispatch.');
    if (input.codex_profile !== undefined) {
      const profile = input.codex_profile;
      if (!object(profile) || profile.provider !== 'codex' || !text(profile.session_id, 200) ||
          event.role !== 'kordrun:' + profile.role || input.profile_evidence || event.profile !== null) throw new Error('Invalid Codex profile.');
      event.codex_profile = structuredClone(profile);
    }
    if (Object.hasOwn(input, 'review_fingerprint')) {
      if (event.role !== 'kordrun:code-reviewer' || !event.codex_profile || !HEX64.test(input.review_fingerprint)) throw new Error('Invalid Codex review fingerprint.');
      event.review_fingerprint = input.review_fingerprint;
    }
    if (event.profile !== null) {
      keys(event.profile, ['model', 'effort'], ['model', 'effort']);
      if ([event.profile.model, event.profile.effort].some(value => value !== null && !text(value, 200))) throw new Error('Invalid requested profile.');
    }
    // Optional; omitted when absent or null so unconfigured and historical records keep their exact shape.
    if (input.profile_evidence !== undefined && input.profile_evidence !== null) {
      if (event.profile !== null) throw new Error('profile_evidence and the legacy profile are mutually exclusive.');
      event.profile_evidence = profileEvidence(input.profile_evidence, event);
    }
    // Optional agent routing fields (plan revision 2 section 3.4); omitted when absent so records without them keep their exact shape.
    if (Object.hasOwn(input, 'agent')) event.agent = agentField(input.agent, event);
    if (Object.hasOwn(input, 'skills')) event.skills = skillsField(input.skills);
    // Optional repair-round and review fields (issue #22); omitted when absent so other records keep their exact shape.
    if (Object.hasOwn(input, 'repair_round')) {
      if (!positiveInt(input.repair_round)) throw new Error('Invalid dispatch: repair_round must be a positive round number.');
      event.repair_round = input.repair_round;
    }
    if (Object.hasOwn(input, 'review_areas')) event.review_areas = reviewAreas(input.review_areas, event);
  } else if (type === 'repair-round') {
    event = repairRoundEvent(input);
  } else if (type === 'result') {
    keys(input, ['type', 'dispatch_id', 'outcome', 'result_path', 'runtime_id', 'reported_application', 'review_coverage'], ['type', 'dispatch_id', 'outcome', 'result_path']);
    event = { type, dispatch_id: input.dispatch_id, outcome: input.outcome, result_path: input.result_path, runtime_id: optionalText(input.runtime_id) };
    if (!id(event.dispatch_id) || !['completed', 'partial', 'failed', 'cancelled'].includes(event.outcome) || !pathOK(event.result_path) ||
        (event.runtime_id !== null && !text(event.runtime_id))) throw new Error('Invalid result.');
    if (Object.hasOwn(input, 'reported_application')) event.reported_application = reportedApplication(input.reported_application);
    if (Object.hasOwn(input, 'review_coverage')) event.review_coverage = reviewCoverage(input.review_coverage);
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
    keys(input, ['type', 'state', 'evidence_path', 'head_sha', 'pr_url', 'open_items', 'verification_path',
      ...(mode === 'stored' ? ['verification_sha256'] : [])], ['type', 'state', 'evidence_path']);
    event = { type, state: input.state, evidence_path: input.evidence_path, head_sha: input.head_sha ?? null, pr_url: input.pr_url ?? null };
    if (Object.hasOwn(input, 'verification_path')) {
      if (event.state !== 'ready' || !pathOK(input.verification_path)) throw new Error('Invalid ready verification path.');
      event.verification_path = input.verification_path;
    }
    if (Object.hasOwn(input, 'verification_sha256')) {
      if (!event.verification_path || !HEX64.test(input.verification_sha256)) throw new Error('Invalid ready verification digest.');
      event.verification_sha256 = input.verification_sha256;
    }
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
function evidencePath(event) { return event.prompt_path ?? event.result_path ?? event.evidence_path ?? event.resolution_path ?? event.findings_path ?? null; }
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
  return { path, algorithm: EVIDENCE_ALGORITHM, sha256: sha256Utf8Lf(content) };
}
function stateFor(records) {
  const state = { workers: new Map(), dispatches: new Map(), checkpoint: null, delivery: null, open_items: [], reconciled: true, follow_ups: [], active_follow_up: null, outcomes: [],
    config_records: [], overrides: [], progress: { phase: null, open: new Map(), states: [] }, routes: [], repair_rounds: [], review: newReviewState() };
  // Repair rounds stay open until a later overlapping round, an outcome or a delivery in their scope (decision 002 item 2).
  const closeRounds = scope => { for (const round of state.repair_rounds) if (round.scope === scope) round.open = false; };
  for (const record of records) {
    const event = record.event;
    if (event.type === 'repair-round') {
      // Repair-round evidence only (no worker, follow-up, checkpoint or delivery transition). Its budget, owner, reviewer and
      // authorization rules are enforced when a record is written (enforceRepair), never on replay.
      for (const round of state.repair_rounds) if (overlaps(round.event.finding_ids, event.finding_ids)) round.open = false;
      state.repair_rounds.push({ sequence: record.sequence, recorded_at: record.recorded_at, scope: event.scope, event, sha256: record.evidence?.sha256 ?? null, open: true });
      continue;
    }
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
      // Effective agent and skills (plan revision 2 section 3.4): a new dispatch states them or means built-in / none; a resume
      // inherits them from the worker (a restatement must be equal, checked for new events only); a replacement states new values
      // or inherits the previous ones. `from` is the dispatch that stated the value.
      const effective = field => (event.mode !== 'resume' && Object.hasOwn(event, field) ? { value: event[field], from: event.dispatch_id }
        : event.mode === 'new' ? { value: null, from: null } : prior[field + '_state'] ?? { value: null, from: null });
      const agentState = effective('agent'), skillsState = effective('skills');
      // The anchor is the most recent new/replacement dispatch; a resume never moves it.
      const anchor = event.mode === 'resume' ? prior.anchor
        : { dispatch_id: event.dispatch_id, sequence: record.sequence, profile_evidence: evidence ?? null, legacy_profile: event.profile ?? null,
          ...(event.codex_profile ? { codex_profile: event.codex_profile } : {}), agent: agentState.value, skills: skillsState.value };
      // Runtime IDs retired by replacements accumulate; a resume or a result never clears them. Replay never rejects on them
      // (historical records stay readable); new events are checked in enforceRuntimeIdentity.
      const retired = [...(prior?.retired_runtime_ids ?? [])];
      if (event.mode === 'replacement' && prior.runtime_id !== null && !retired.includes(prior.runtime_id)) retired.push(prior.runtime_id);
      const worker = { ...event, active: true, outcome: null, runtime_session_id: event.codex_profile?.session_id ?? context?.session_id ?? null, anchor, retired_runtime_ids: retired,
        agent_state: agentState, skills_state: skillsState };
      state.workers.set(event.worker_id, worker);
      const scope = state.active_follow_up?.id ?? null;
      // Attribution only (never rejects): the latest open round of this number in the scope that names the worker.
      const round = Object.hasOwn(event, 'repair_round') ? state.repair_rounds.filter(item => item.open && item.scope === scope && item.event.round === event.repair_round &&
        (Object.hasOwn(item.event.findings_by_owner, event.worker_id) || item.event.reviewer === event.worker_id)).at(-1) ?? null : null;
      state.dispatches.set(event.dispatch_id, { event, result: null, scope, agent: agentState, skills: skillsState, round_sequence: round?.sequence ?? null });
      if (event.review_areas) reviewRequested(state.review, event);
      state.delivery = null;
    } else if (event.type === 'result') {
      const dispatch = state.dispatches.get(event.dispatch_id);
      if (!dispatch || dispatch.result) throw new Error('Result needs one unfinished dispatch.');
      const worker = state.workers.get(dispatch.event.worker_id);
      if (event.runtime_id !== null && worker.runtime_id !== null && event.runtime_id !== worker.runtime_id) throw new Error('Result runtime ID conflicts with dispatch.');
      // Worker-reported application names only the skills in effect for that dispatch (stated or inherited).
      if (event.reported_application) {
        const names = (dispatch.skills.value ?? []).map(skill => skill.name);
        const unknown = event.reported_application.filter(entry => !names.includes(entry.skill)).map(entry => entry.skill);
        if (unknown.length) throw new Error('reported_application names skills that dispatch ' + event.dispatch_id + ' did not carry: ' + unknown.join(', ') +
          ' (in effect: ' + (names.join(', ') || 'none') + ').');
      }
      worker.runtime_id = event.runtime_id ?? worker.runtime_id;
      worker.active = false; worker.outcome = event.outcome;
      dispatch.result = event;
      // Only a review dispatch's result sets coverage; a result without coverage leaves its areas outstanding.
      if (dispatch.event.review_areas) reviewReported(state.review, dispatch.event, event);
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
      closeRounds(scope);
    } else if (event.type === 'provider-session') {
      state.session = event;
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
      reviewDelivered(state.review, event);
      closeRounds(state.follow_ups.at(-1)?.id ?? null);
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
        ...(worker.anchor.codex_profile ? { codex_profile: structuredClone(worker.anchor.codex_profile) } : {}),
        legacy_profile: worker.anchor.legacy_profile ? { ...worker.anchor.legacy_profile } : null,
        agent: worker.anchor.agent ? structuredClone(worker.anchor.agent) : null, skills: worker.anchor.skills ? structuredClone(worker.anchor.skills) : null } : null,
      // Effective agent and skills (null: the built-in role / none) and the dispatch that stated them.
      agent: worker.agent_state.value ? structuredClone(worker.agent_state.value) : null, skills: worker.skills_state.value ? structuredClone(worker.skills_state.value) : null,
      agent_from: worker.agent_state.from, skills_from: worker.skills_state.from };
  }
  const context = state.active_follow_up?.continuations.at(-1)?.event ?? state.active_follow_up?.start.event ?? null;
  return { workers,
    reuse_context: { follow_up_id: state.active_follow_up?.id ?? null, session_id: context?.session_id ?? null, context_mode: context?.context_mode ?? null },
    config_records: [...state.config_records], latest_config_record: state.config_records.at(-1) ?? null };
}
/**
 * Effective agent and skills per dispatch (stated or inherited; null is the built-in role / none recorded) with the dispatch that
 * stated them, from already verified records: Map dispatch_id -> { agent, agent_from, skills, skills_from }. Used by the report.
 */
export function dispatchRouting(records) {
  const routing = new Map();
  for (const [dispatchId, entry] of stateFor(records).dispatches) {
    routing.set(dispatchId, { agent: entry.agent.value ? structuredClone(entry.agent.value) : null, agent_from: entry.agent.from,
      skills: entry.skills.value ? structuredClone(entry.skills.value) : null, skills_from: entry.skills.from });
  }
  return routing;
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
const roundLabel = round => 'round ' + round.event.round + ' (record ' + round.sequence + ', ' + (round.scope ?? 'task') + ')';
const lf = value => value.replaceAll('\r\n', '\n');
/**
 * New-event-only repair-round and review-coverage rules (issue #22; never applied on replay, so historical records stay readable).
 * Repair rounds are counted per overlapping finding set across all scopes plus declared prior_rounds; worker identity, mode,
 * session, follow-up and escalation never reset the count. A round beyond the budget of two needs its own verbatim user
 * authorization. While a round is open, a writer dispatch to one of its owners names it in repair_round. A `ready` delivery
 * needs every requested review area of its scope covered by the latest review result.
 */
function enforceRepair(task, records, event) {
  if (!['repair-round', 'dispatch', 'result', 'delivery', 'route'].includes(event.type)) return;
  const state = stateFor(records);
  const scope = state.active_follow_up?.id ?? null;
  if (event.type === 'repair-round') {
    if (state.follow_ups.length && !state.active_follow_up) throw new Error('Start the next follow-up before recording a repair round.');
    if (event.scope !== scope) {
      throw new Error('Invalid repair-round: scope must name ' + (scope === null ? 'the task (null) before any follow-up starts' : 'the active follow-up ' + scope) + '.');
    }
    const writer = [...state.dispatches.values()].find(item => item.event.worker_id === event.reviewer && !readOnly(item.event));
    if (writer) {
      throw new Error('repair-reviewer-not-independent: reviewer ' + event.reviewer + ' had a writer dispatch (' + writer.event.dispatch_id + '); name a reviewer that never wrote in this task.');
    }
    const earlier = state.repair_rounds.filter(round => overlaps(round.event.finding_ids, event.finding_ids));
    if (Object.hasOwn(event, 'prior_rounds') && earlier.length) {
      throw new Error('Invalid repair-round: prior_rounds is declared only on the first round of a finding set; these findings already have ' + earlier.map(roundLabel).join(', ') + '.');
    }
    if (Object.hasOwn(event, 'prior_evidence_path')) {
      try { file(task, event.prior_evidence_path); } catch { throw new Error('Invalid repair-round: prior_evidence_path must name an existing task file (' + event.prior_evidence_path + ').'); }
    }
    const used = (event.prior_rounds ?? 0) + earlier.length + earlier.reduce((sum, round) => sum + (round.event.prior_rounds ?? 0), 0);
    const expected = used + 1;
    const history = earlier.length ? ' (overlapping ' + earlier.map(roundLabel).join(', ') + ')' : '';
    if (expected > REPAIR_BUDGET && !Object.hasOwn(event, 'authorization')) {
      throw new Error('repair-budget-exhausted: these findings have used ' + used + ' of ' + REPAIR_BUDGET + ' repair rounds' + history +
        '; record a checkpoint with the unresolved evidence and ask the user. Another round needs authorization {evidence_path, quote} citing the user\'s recorded decision verbatim.');
    }
    if (event.round !== expected) throw new Error('repair-round-mismatch: the next round of these findings is ' + expected + ', not ' + event.round + history + '.');
    if (Object.hasOwn(event, 'authorization')) {
      const { evidence_path: path, quote } = event.authorization;
      if (expected <= REPAIR_BUDGET) throw new Error('authorization-invalid: an authorization is recorded only for a round beyond the budget of ' + REPAIR_BUDGET + '.');
      let content;
      try { content = utf8.decode(readFileSync(file(task, path))); } catch { throw new Error('authorization-invalid: ' + path + ' is not a readable UTF-8 task file.'); }
      if (!lf(content).includes(lf(quote))) throw new Error('authorization-invalid: the quote does not occur verbatim in ' + path + '.');
      const reused = state.repair_rounds.find(round => round.event.authorization?.evidence_path === path && lf(round.event.authorization.quote) === lf(quote));
      if (reused) {
        throw new Error('authorization-invalid: this authorization already allowed ' + roundLabel(reused) + '; each round beyond the budget needs its own recorded user decision.');
      }
    }
    const latest = earlier.at(-1);
    if (latest?.sha256 && latest.sha256 === evidence(task, event)?.sha256) {
      throw new Error('repair-no-new-evidence: ' + event.findings_path + ' has the same content as the findings of ' + roundLabel(latest) + '; record the new review findings first.');
    }
    return;
  }
  if (event.type === 'route') {
    if (event.source !== 'escalation' || !event.triggers.includes('repair-exhausted')) return;
    const rounds = state.repair_rounds.filter(round => round.scope === scope);
    if (rounds.length && !rounds.some(round => round.event.round >= REPAIR_BUDGET)) {
      throw new Error('repair-not-exhausted: ' + (scope ?? 'the task') + ' records repair rounds but no round ' + REPAIR_BUDGET + ' (' + rounds.map(roundLabel).join(', ') +
        '); record the repair rounds actually run. An escalation adds no repair budget.');
    }
    return;
  }
  if (event.type === 'result') {
    const dispatch = state.dispatches.get(event.dispatch_id);
    if (!dispatch || dispatch.result || !event.review_coverage) return; // the replay reports structural errors
    const requested = dispatch.event.review_areas?.map(area => area.id);
    if (!requested) throw new Error('Invalid review_coverage: dispatch ' + event.dispatch_id + ' requested no review_areas.');
    const reported = event.review_coverage.map(entry => entry.area);
    if (requested.length !== reported.length || requested.some(area => !reported.includes(area))) {
      throw new Error('Invalid review_coverage: list exactly the areas requested by dispatch ' + event.dispatch_id + ' (' + requested.join(', ') + '); reported: ' + reported.join(', ') + '.');
    }
    return;
  }
  if (event.type === 'delivery') {
    if (event.state !== 'ready') return;
    const outstanding = reviewOutstandingFor(state.review, event.pr_url);
    if (outstanding.length) {
      throw new Error('review-coverage-outstanding: ' + outstanding.map(([area, entry]) => area + ' (' + entry.status + ' by ' + entry.dispatch_id + ')').join(', ') + ' in ' +
        'the delivery of ' + event.pr_url + '; dispatch a READ ONLY re-review with review_areas and record its review_coverage before ready.');
    }
    return;
  }
  // Dispatch. The replay reports structural errors (duplicate IDs, invalid creation, resume or replacement) with its own messages.
  if (state.dispatches.has(event.dispatch_id)) return;
  const prior = state.workers.get(event.worker_id);
  if (event.mode === 'new' ? Boolean(prior) : !prior || prior.active) return;
  const open = state.repair_rounds.filter(round => round.open && round.scope === scope);
  const owning = open.filter(round => Object.hasOwn(round.event.findings_by_owner, event.worker_id));
  if (!Object.hasOwn(event, 'repair_round')) {
    if (owning.length && !readOnly(event)) {
      const round = owning.at(-1);
      throw new Error('repair-round-required: ' + event.worker_id + ' owns findings of open repair ' + roundLabel(round) + '; record this dispatch with repair_round ' + round.event.round + '.');
    }
    return;
  }
  const candidate = open.filter(round => round.event.round === event.repair_round &&
    (Object.hasOwn(round.event.findings_by_owner, event.worker_id) || round.event.reviewer === event.worker_id)).at(-1);
  if (!candidate) {
    throw new Error('repair-round-mismatch: no open repair round ' + event.repair_round + ' in ' + (scope ?? 'the task') + ' names ' + event.worker_id + ' as an owner or its reviewer' +
      (open.length ? ' (open: ' + open.map(roundLabel).join(', ') + ').' : ' (no round is open).'));
  }
  if (owning.length) {
    if (owning.at(-1) !== candidate) throw new Error('repair-round-mismatch: ' + event.worker_id + ' owns findings of open repair ' + roundLabel(owning.at(-1)) + '; use repair_round ' + owning.at(-1).event.round + '.');
  } else if (!readOnly(event)) {
    throw new Error('repair-round-mismatch: ' + event.worker_id + ' is the reviewer of ' + roundLabel(candidate) + '; a reviewer dispatch is READ ONLY.');
  }
  const earlier = [...state.dispatches.values()].filter(item => item.round_sequence === candidate.sequence && item.event.worker_id === event.worker_id);
  const replacing = earlier.length === 1 && event.mode === 'replacement' && ['failed', 'cancelled'].includes(earlier[0].result?.outcome);
  if (earlier.length && !replacing) {
    throw new Error('repair-round-mismatch: ' + event.worker_id + ' already has a dispatch in ' + roundLabel(candidate) + ' (' + earlier.map(item => item.event.dispatch_id).join(', ') +
      '); each worker gets one dispatch per round, plus one replacement after a failed or cancelled result.');
  }
}
// ---------------------------------------------------------------------------------------------------------
// Review coverage (issue #22; follow-up F001 RF3). One rule for the ready gate, status.md and `verify stats` (through the
// runtime's injected reviewOutstanding): a requested area belongs to the delivery, identified by its PR (pr_url), of the first
// delivery record (published, ready or merged) after the dispatch that requested it; until then it is unbound and belongs to
// the next PR delivered. The head does not matter, so new commits of the same PR are the same delivery. Areas therefore
// carry forward across follow-ups, `continue`, worker replacements, sessions and escalations. The latest reported status of
// an area decides, and only a later review result that reports it `covered` resolves it. Ready of PR X is blocked by the
// areas of X, unbound areas included; areas of another PR never block it. Records without review_areas add nothing.

function newReviewState() {
  return { unbound: new Map(), bound: new Map(), requests: new Map(), latest_pr: null };
}
/** A review dispatch requests its areas again: they become unbound (requested) until the next delivery. */
function reviewRequested(review, dispatch) {
  for (const area of dispatch.review_areas) review.unbound.set(area.id, { status: 'requested', dispatch_id: dispatch.dispatch_id, note: null });
  review.requests.set(dispatch.dispatch_id, null);
}
/** A review result sets the status of each requested area where it now lives (unbound, or bound to its PR). */
function reviewReported(review, dispatch, result) {
  const pr = review.requests.get(dispatch.dispatch_id) ?? null;
  const target = pr === null ? review.unbound : review.bound.get(pr);
  for (const area of dispatch.review_areas) {
    const entry = result.review_coverage?.find(item => item.area === area.id);
    target.set(area.id, { status: entry?.status ?? 'not-reported', dispatch_id: result.dispatch_id, note: entry?.note ?? null });
  }
}
/** A published, ready or merged delivery binds every unbound area (and its requesting dispatches) to its PR. */
function reviewDelivered(review, delivery) {
  if (!['published', 'ready', 'merged'].includes(delivery.state) || typeof delivery.pr_url !== 'string') return;
  const pr = delivery.pr_url;
  if (!review.bound.has(pr)) review.bound.set(pr, new Map());
  for (const [id, entry] of review.unbound) review.bound.get(pr).set(id, entry);
  review.unbound.clear();
  for (const [id, bound] of review.requests) if (bound === null) review.requests.set(id, pr);
  review.latest_pr = pr;
}
/** [area, entry] pairs outstanding for PR `pr` (null: unbound areas only): its bound areas, then the unbound ones, latest first. */
function reviewOutstandingFor(review, pr) {
  const areas = new Map(pr === null ? [] : review.bound.get(pr) ?? []);
  for (const [id, entry] of review.unbound) areas.set(id, entry);
  return [...areas].filter(([, entry]) => entry.status !== 'covered');
}
/**
 * The review areas outstanding for the task's latest delivery PR (all unbound areas before any delivery), sorted: the rule the
 * ready gate and status.md use, for `verify stats`. Replays the records; structural errors throw like every other reader.
 */
export function outstandingReviewAreas(records) {
  const review = stateFor(records).review;
  return reviewOutstandingFor(review, review.latest_pr).map(([id]) => id).sort();
}
/**
 * New-event-only writer-dispatch gate (live state outside the records; never applied on replay): with the plugin runtime's injected
 * verifyLiveness {list(rel), read(rel), alive(pid, opts)}, relative to the task directory, a writer dispatch (ownership not exactly
 * ["READ ONLY"]) is refused while a verify run of the task is active or its status is unknown. Without injection (the legacy CLI or a
 * direct recordTask call) the check is skipped.
 */
function enforceVerifyRun(event, verifyLiveness) {
  if (event.type !== 'dispatch' || readOnly(event) || verifyLiveness === undefined || verifyLiveness === null) return;
  if (!object(verifyLiveness) || ['list', 'read', 'alive'].some(key => typeof verifyLiveness[key] !== 'function')) {
    throw new Error('verifyLiveness must supply list, read and alive functions.');
  }
  const run = activeRun({ list: verifyLiveness.list, read: verifyLiveness.read }, verifyLiveness.alive);
  if (!run) return;
  const where = run.run_dir + (run.command_id ? ' (' + run.command_id + ')' : '');
  if (run.unknown) {
    throw new Error('verify-run-status-unknown: ' + where + ' may still be running (its command status could not be determined); make sure it has ended before recording a writer dispatch, or dispatch READ ONLY.');
  }
  throw new Error('verify-run-active: ' + where + ' is running; record writer dispatches after it publishes its evidence, or dispatch READ ONLY.');
}
/**
 * Writer-dispatch admission (follow-up F001 RF2). With the plugin runtime's injected writerAdmission {acquire(), owns(token), release(token)}
 * (the verify run admission lock, evidence/verify-run.lock), a batch or single record that adds a writer dispatch takes that
 * lock after every event is validated, checks verify run liveness again under it, and keeps it until its records are
 * written, so no verify run can pass its writer check in between. acquire() returns a token or throws (the lock is held by
 * a live verify run beyond the short wait). READ ONLY dispatches and other events never take it. Lock order: the task write
 * lock (already held here), then the admission lock; verify run never takes the task write lock. Without injection (the legacy
 * CLI or a direct recordTask call) nothing is taken, as before. Returns { confirm, release } (no-ops when nothing was taken):
 * confirm() is called immediately before the record files are written and refuses with verify-run-admission when the lock is no
 * longer ours (follow-up F001 N5, mirroring verify run's check before its claim), so nothing is written then.
 */
function admitWriters(events, { writerAdmission, verifyLiveness }) {
  const writers = events.filter(event => event.type === 'dispatch' && !readOnly(event));
  if (!writers.length || writerAdmission === undefined || writerAdmission === null) return { confirm: () => {}, release: () => {} };
  if (!object(writerAdmission) || ['acquire', 'owns', 'release'].some(key => typeof writerAdmission[key] !== 'function')) {
    throw new Error('writerAdmission must supply acquire, owns and release functions.');
  }
  const token = writerAdmission.acquire();
  try {
    for (const event of writers) enforceVerifyRun(event, verifyLiveness);
  } catch (error) {
    writerAdmission.release(token);
    throw error;
  }
  return {
    confirm() {
      if (!writerAdmission.owns(token)) {
        throw new Error('verify-run-admission: the admission lock of this task was taken over while this writer dispatch was being recorded; nothing was written. Record it again.');
      }
    },
    release: () => writerAdmission.release(token),
  };
}
const PROFILE_ROLE = new RegExp('^kordrun:(' + PROFILE_ROLES.join('|') + ')$');
/**
 * New-event-only enforcement for configured tasks (never applied to historical records): kordrun:<role> dispatches need
 * profile_evidence equal to the runtime recomputation from the latest resolution, the worker's anchor and the installed definitions.
 */
/** The effective agent of a dispatch about to be recorded: stated, or inherited on a resume or replacement; null is the built-in role. */
function dispatchAgent(prior, event) {
  if (event.mode !== 'resume' && Object.hasOwn(event, 'agent')) return event.agent;
  return event.mode === 'new' ? null : prior?.agent ?? null;
}
/**
 * New-event-only agent and skill rules (plan revision 2 section 3.4; never applied on replay). A resume restating agent or skills
 * must equal the worker's effective values and checks no repository file. A new or replacement dispatch whose effective agent is a
 * project agent, or whose effective skills are not empty, needs the repository dependency (plugin runtime) and: a configured task, the
 * specialist declared for the bare role in the latest resolution, tags among its declared tags, an ok definition with an equal hash;
 * each skill eligible with an equal hash and its path in the dispatch prompt. "Only path and purpose" beyond that is protocol.
 */
function enforceRouting(task, records, event, repository) {
  if (event.type !== 'dispatch') return;
  // Without either field only a replacement can carry routing (inherited from its worker), so other dispatches skip the replay.
  if (!Object.hasOwn(event, 'agent') && !Object.hasOwn(event, 'skills') && (event.mode === 'new' || event.mode === 'resume')) return;
  if (records.some(record => record.event.type === 'dispatch' && record.event.dispatch_id === event.dispatch_id)) return;
  const state = workerState(records);
  const prior = Object.hasOwn(state.workers, event.worker_id) ? state.workers[event.worker_id] : null;
  // The replay reports structural errors (resume or replacement without a worker, new on an existing one) with its own messages.
  if ((event.mode === 'new') === Boolean(prior)) return;
  if (event.mode === 'resume') {
    for (const field of ['agent', 'skills']) {
      if (Object.hasOwn(event, field) && canonical(event[field]) !== canonical(prior[field])) {
        throw new Error('A resume inherits ' + field + ' from ' + (prior[field + '_from'] ?? 'its anchor (none recorded)') + '; omit ' + field +
          ' or restate it exactly, and record a replacement to change it.');
      }
    }
    return;
  }
  const agent = dispatchAgent(prior, event);
  const skills = Object.hasOwn(event, 'skills') ? event.skills : event.mode === 'replacement' ? prior?.skills ?? null : null;
  const project = agent?.source === 'project';
  if (!project && !skills?.length) return;
  if (!object(repository) || typeof repository.agent !== 'function' || typeof repository.skill !== 'function') throw new Error(ROUTING_REPOSITORY_REQUIRED);
  if (project) {
    const resolutions = records.filter(record => record.event.type === 'config-resolution');
    if (!resolutions.length) throw new Error('project agent ' + agent.name + ' is recorded only for configured tasks with declared specialists (no configuration resolution record exists).');
    const role = event.role.slice('kordrun:'.length);
    const specialists = resolutionEvidence(task, resolutions.at(-1)).resolution.effective?.agents?.specialists ?? [];
    const declared = specialists.find(item => item.agent === agent.name);
    if (!declared || !declared.roles.includes(role)) throw new Error('project agent ' + agent.name + ' is not a specialist declared for ' + role + ' in the latest configuration resolution.');
    const outside = agent.tags.filter(tag => !declared.tags.includes(tag));
    if (outside.length) throw new Error('project agent ' + agent.name + ' tags must be among its declared tags (' + declared.tags.join(', ') + '); not declared: ' + outside.join(', ') + '.');
    const now = repository.agent(agent.name);
    if (now.status === 'description-missing') {
      throw new Error('project agent ' + agent.name + ' definition ' + agent.definition + ' is description-missing: its frontmatter description is missing or blank; commit a non-empty description and rerun dispatch-profile.');
    }
    if (now.status !== 'ok') throw new Error('project agent ' + agent.name + ' definition ' + agent.definition + ' is ' + now.status + '; commit an unmodified definition and rerun dispatch-profile.');
    if (now.definition_sha256 !== agent.definition_sha256) {
      throw new Error('project agent ' + agent.name + ' definition hash differs from the current ' + agent.definition + ' (' + now.definition_sha256 + '); rerun routing and record the current hash.');
    }
  }
  if (skills?.length) {
    let prompt;
    try { prompt = utf8.decode(readFileSync(file(task, event.prompt_path))).replaceAll('\r\n', '\n'); } catch { prompt = null; }
    for (const skill of skills) {
      const now = repository.skill(skill.name);
      if (now.status === 'manual-only') throw new Error('skill ' + skill.name + ' is manual-only (disable-model-invocation: true).');
      if (now.status === 'manual-only-unparsed') {
        throw new Error('skill ' + skill.name + ' is not eligible (manual-only-unparsed): its invocation setting cannot be determined; write disable-model-invocation: true or false on one plain frontmatter line, or select another skill.');
      }
      if (now.status !== 'eligible') throw new Error('skill ' + skill.name + ' is not eligible (' + now.status + '); select only skills listed as eligible by runtime routing.');
      if (now.sha256 !== skill.sha256) throw new Error('skill ' + skill.name + ' changed: its sha256 differs from the current ' + skill.path + ' (' + now.sha256 + '); rerun routing.');
      if (prompt === null || !prompt.includes(skill.path)) throw new Error('skill ' + skill.name + ': its path ' + skill.path + ' must occur in the dispatch prompt ' + event.prompt_path + '.');
    }
  }
}
/** `installed` for the profile evaluation: the built-in definition, a project agent's live definition, or on a resume the anchor's snapshot. */
function installedFor(prior, event, installedProfiles, repository, role) {
  const agent = dispatchAgent(prior, event);
  if (agent?.source !== 'project') return { installed: installedProfiles[role] ?? null, definition: null };
  if (event.mode === 'resume') {
    const snapshot = anchorInstalled(prior?.anchor);
    if (snapshot) return { installed: snapshot, definition: { definition: snapshot.definition, definition_sha256: snapshot.definition_sha256 } };
  }
  if (!object(repository) || typeof repository.agent !== 'function') throw new Error(ROUTING_REPOSITORY_REQUIRED);
  const now = repository.agent(agent.name);
  return { installed: { model: now.model, effort: now.effort, max_turns: now.max_turns, max_turns_raw: now.max_turns_raw },
    definition: { definition: now.definition, definition_sha256: now.definition_sha256 } };
}
const withDefinition = (evidence, definition) => (evidence && definition ? { ...evidence, installed: { ...evidence.installed, ...definition } } : evidence);
// Codex task names are lowercase identifiers under /root. Relative targets are valid
// for messaging, but accepting them as identities would let one worker use aliases.
const codexPath = /^\/root(?:\/[a-z0-9_]+)+$/;
const codexUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function enforceCodexIdentity(records, dispatch, runtimeId) {
  const parent = dispatch.codex_profile?.session_id;
  const raw = runtimeId.slice(parent?.length + 1);
  const uuid = codexUuid.test(raw);
  if (!parent || !runtimeId.startsWith(parent + ':') || !(codexPath.test(raw) || uuid)) {
    throw new Error('Use a session-qualified Codex subagent ID with a canonical /root/name path or lowercase UUID.');
  }
  // Paths are local to the parent thread. UUIDs retain their identity across sessions.
  const owners = new Map();
  for (const { event } of records) {
    if (event.type === 'provider-session' && uuid && event.session_id.toLowerCase() === 'codex.' + raw) {
      throw new Error('A Codex coordinator cannot be its own subagent.');
    }
    if (event.type === 'dispatch') owners.set(event.dispatch_id, event.worker_id);
    if (event.runtime_id === runtimeId && owners.get(event.dispatch_id) !== dispatch.worker_id) {
      throw new Error('Codex runtime ID already belongs to a different worker. Review must be independent.');
    }
    if (uuid && event.runtime_id !== runtimeId && event.runtime_id?.endsWith(':' + raw)) {
      throw new Error('A Codex worker UUID cannot be reused under another session.');
    }
  }
}

// Only the installed runtime can attest the live checkout. In particular a caller's
// descriptive snapshot (also present in older histories) is never an approval.
function reviewFingerprint(repository, readyHeads) {
  const value = repository?.reviewFingerprint?.(readyHeads);
  if (!HEX64.test(value)) throw new Error('Use the plugin runtime to capture independent Codex review content.');
  return value;
}

// A binding is an explicit opt-in. Provider and session come from the task history under
// the same lock as the dispatch, never from an untrusted event's choice of profile.
const bindingPermit = Symbol('provider-session');
export function codexCaller() {
  const thread = process.env.CODEX_THREAD_ID;
  if (!thread || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,192}$/.test(thread)) {
    throw new Error('Codex requires the actual thread ID in CODEX_THREAD_ID.');
  }
  return 'codex.' + thread;
}

// Check the durable binding, including explicit adoption of a pre-provider task.
// Call under the task lock or the evidence lock, both of which exclude a rebind.
function requireOwner(task, records) {
  const session = records.findLast(r => r.event.type === 'provider-session')?.event.session_id;
  if (!session && JSON.parse(readFileSync(file(task, 'task.json'), 'utf8')).provider !== 'codex') return;
  if (codexCaller() !== session) throw new Error('Bind the current Codex session before modifying this task.');
  return session;
}

function enforceProvider(task, records, event, installedProfiles, repository) {
  const session = records.findLast(r => r.event.type === 'provider-session')?.event.session_id;
  const metadata = JSON.parse(readFileSync(file(task, 'task.json'), 'utf8'));
  if (event.type === 'provider-session') {
    if (repository?.[bindingPermit] !== event.session_id) throw new Error('Use runtime bind to record a provider session.');
    if (!session && metadata.provider !== 'codex' && (!repository.adopt || metadata.provider || metadata.session_id ||
        records.some(r => ['dispatch', 'delivery', 'follow-up'].includes(r.event.type)))) {
      throw new Error('Cannot adopt a task with a previous provider or worker history.');
    }
    return;
  }
  if (!session && metadata.provider !== 'codex') {
    if (event.verification_path) throw new Error('A ready verification path requires a Codex task.');
    if (event.codex_profile) throw new Error('Codex dispatch requires a Codex task.');
    if (event.type === 'dispatch') enforceProfile(task, records, event, installedProfiles, repository);
    return;
  }
  if (event.type === 'follow-up' && event.action !== 'finish' && (!session || event.session_id !== session)) {
    throw new Error('Follow-up requires the current Codex session.');
  }
  if (event.type === 'delivery' && event.state === 'ready') {
    const writers = new Set(records.filter(r => r.event.type === 'dispatch' && !readOnly(r.event)).map(r => r.event.dispatch_id));
    // A follow-up changes the scope even if it has no writer. Check results too so a
    // review begun before a writer finished cannot certify a previously recorded run.
    const boundary = records.findLast(r => writers.has(r.event.dispatch_id) ||
      (r.event.type === 'follow-up' && r.event.action !== 'finish'));
    const review = records.findLast(r => r.event.type === 'dispatch' && r.event.role === 'kordrun:code-reviewer');
    if (!review || review.sequence <= (boundary?.sequence ?? 0) || !records.some(r => r.event.type === 'result' &&
        r.event.dispatch_id === review.event.dispatch_id && r.event.outcome === 'completed' && r.event.review_coverage?.every(c => c.status === 'covered'))) {
      throw new Error('Ready requires completed independent Codex review of the latest scope after all writers finish.');
    }
    const { review: areas, dispatches } = stateFor(records);
    // Re-requesting just one area cannot carry forward coverage from a different tree.
    const current = new Map([...(areas.bound.get(event.pr_url) ?? []), ...areas.unbound]);
    // Include carried-forward areas until each has been independently reviewed again.
    const reliedOn = new Set([review.event.dispatch_id, ...[...current.values()].map(area => area.dispatch_id)]);
    const first = records.find(r => r.event.type === 'dispatch' && reliedOn.has(r.event.dispatch_id));
    const readyHeads = new Set(records.filter(r => r.sequence > first.sequence && r.event.type === 'delivery' &&
      r.event.state === 'ready').map(r => r.event.head_sha));
    const fingerprint = reviewFingerprint(repository, readyHeads);
    if (review.event.review_fingerprint !== fingerprint || [...current.values()].some(area => {
      const request = dispatches.get(area.dispatch_id);
      return request.event.review_fingerprint !== fingerprint || request.result?.outcome !== 'completed';
    })) throw new Error('Ready requires independent Codex review of the final content for all requested areas.');
    if (!repository.checkReady) throw new Error('Use the plugin runtime to verify the reviewed delivery head.');
    const verified = repository.checkReady(event);
    if (verified) event.verification_sha256 = verified;
  }
  if (!['dispatch', 'result'].includes(event.type)) return;
  const dispatch = event.type === 'dispatch' ? event : records.find(r => r.event.type === 'dispatch' && r.event.dispatch_id === event.dispatch_id)?.event;
  if (!dispatch) throw new Error('Unknown Codex dispatch.');
  if (event.type === 'result' && dispatch.codex_profile?.session_id !== session && !['failed', 'cancelled'].includes(event.outcome)) {
    throw new Error('Dispatch belongs to an earlier Codex session. Cancel or fail it and dispatch a replacement.');
  }
  if (event.runtime_id !== null) enforceCodexIdentity(records, dispatch, event.runtime_id);
  if (event.type === 'result') {
    if (event.outcome === 'completed' && !event.runtime_id && !dispatch.runtime_id) throw new Error('Completed Codex result requires an actual worker ID.');
    if (event.outcome === 'completed' && dispatch.role === 'kordrun:code-reviewer' &&
        dispatch.review_fingerprint !== reviewFingerprint(repository)) {
      throw new Error('Review content changed or was never captured. Record an interrupted result and request independent review again.');
    }
    return;
  }
  const role = PROFILE_ROLE.exec(event.role)?.[1];
  if (!session || !event.codex_profile || !PROFILE_ROLES.includes(role) || repository?.codexSession?.() !== session) {
    throw new Error('Bind the current Codex session and supply codex_profile from dispatch-profile.');
  }
  if (!records.some(r => r.event.type === 'route')) throw new Error('Record a route before a Codex dispatch.');
  if (role === 'code-reviewer' && !event.review_areas) throw new Error('Independent review requires review_areas and READ ONLY ownership.');
  if (role === 'code-reviewer' && [...stateFor(records).workers.values()].some(worker => worker.active && !readOnly(worker))) {
    throw new Error('Join active writers before dispatching an independent Codex review.');
  }
  if (role !== 'code-reviewer' && event.review_areas) throw new Error('Only the independent reviewer can cover review areas.');
  if (role === 'code-reviewer') event.review_fingerprint = reviewFingerprint(repository);
  if (['implementer', 'test-writer'].includes(role) && (!event.ownership.length || readOnly(event))) throw new Error('Codex writers need explicit file ownership.');
  const state = workerState(records);
  const { anchor, reuseContext } = evaluationInput(state, event.worker_id);
  if (reuseContext.follow_up_id && reuseContext.session_id !== session) throw new Error('Record follow-up continuation in this session first.');
  const agent = dispatchAgent(state.workers[event.worker_id], event);
  const installed = agent?.source === 'project' ? repository.agent(agent.name) : null;
  const last = records.findLast(r => r.event.type === 'config-resolution');
  const latest = last && resolutionEvidence(task, last).resolution;
  const resolution = latest ? { ...latest, explicit_profiles: latest.explicit_profiles ?? repository.explicitProfiles(latest) } : null;
  if (agent?.source === 'project' && !resolution?.effective?.agents?.specialists?.some(s => s.agent === agent.name && s.roles.includes(role))) {
    throw new Error('The previous Codex specialist is no longer declared for this role. Select a replacement.');
  }
  const decision = evaluateCodex({ role, resolution, session, anchor, reuseContext, installed });
  if (decision.decision === 'blocked') throw new Error(decision.diagnostics.map(d => d.message).join(' '));
  const from = anchor?.agent?.name ?? event.role, to = agent?.name ?? event.role;
  const reason = anchor && from !== to ? agentChangeReason(anchor.dispatch_id, from, to) : decision.reason;
  if (canonical(event.codex_profile) !== canonical(decision.codex_profile) ||
      (reason && event.reason !== reason) || (event.mode !== decision.mode && !(event.mode === 'replacement' && decision.mode === 'resume')) ||
      (event.mode === 'resume' && (reason || event.runtime_id !== decision.runtime_id))) {
    throw new Error('Codex profile, mode or replacement reason differs from dispatch-profile. Recompute before dispatch.');
  }
}
function enforceProfile(task, records, event, installedProfiles, repository) {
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
  // A project agent's definition supplies `installed` (enforceRouting has checked it for new and replacement dispatches).
  const { installed, definition } = installedFor(prior, event, installedProfiles, repository, role);
  const result = evaluateProfile({ role, configured: latest.configured_profiles?.[role] ?? null, effective: latest.effective?.profiles?.effective?.[role] ?? {},
    installed, anchor, reuseContext });
  if (result.decision === 'blocked') {
    throw new Error(event.role + ' is blocked by its profile: ' + result.diagnostics.filter(item => item.severity === 'error').map(item => item.message).join(' ') +
      ' Do not dispatch; record a checkpoint with this diagnostic.');
  }
  // A replacement that changes the agent is required, with the generated reason naming both agents (decision 004 item 3).
  const fromName = prior?.agent?.name ?? event.role, toName = dispatchAgent(prior, event)?.name ?? event.role;
  const agentReason = prior && event.mode === 'replacement' && fromName !== toName ? agentChangeReason(prior.anchor?.dispatch_id ?? 'the previous dispatch', fromName, toName) : null;
  const decision = agentReason ? 'replacement-required' : result.decision;
  const allowed = { new: ['dispatch'], resume: ['resume'], replacement: ['resume', 'replacement-required'] }[event.mode];
  if (!allowed.includes(decision)) {
    throw new Error('Dispatch mode ' + event.mode + ' does not match the runtime decision ' + decision + (result.reason ? ' (' + result.reason + ')' : '') + '.');
  }
  const expected = withDefinition(event.mode === 'replacement' ? result.fresh_profile_evidence : result.profile_evidence, definition);
  if (canonical(event.profile_evidence) !== canonical(expected)) {
    throw new Error('profile_evidence differs from the runtime-computed profile; rerun dispatch-profile (the configuration or installed definitions may have changed) and record its output verbatim.');
  }
  // A required replacement records the generated reason verbatim; a replacement chosen for another reason keeps free text.
  const requiredReason = agentReason ?? (result.decision === 'replacement-required' ? result.reason : null);
  if (event.mode === 'replacement' && requiredReason !== null && event.reason !== requiredReason) {
    throw new Error('A required replacement must record the generated reason from dispatch-profile verbatim: ' + requiredReason);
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
  if (e.codex_profile) return ['Codex ' + e.codex_profile.session_id + ' requested ' + JSON.stringify(e.codex_profile.requested) + ' / see the task report for observed usage coverage'];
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
/** Ledger dispatch detail for the agent routing fields; empty without them, so other ledgers stay byte-identical. */
function routingDetail(e, entry) {
  const parts = [];
  if (Object.hasOwn(e, 'agent')) parts.push(e.agent.source === 'project' ? 'agent project:' + e.agent.name + ' (tags ' + e.agent.tags.join(', ') + ')' : 'agent built-in (' + e.agent.reason + ')');
  else if (e.mode !== 'new' && entry?.agent.value) parts.push('agent inherited from ' + entry.agent.from);
  if (Object.hasOwn(e, 'skills')) parts.push(e.skills.length ? 'skills: ' + e.skills.map(skill => skill.name).join(', ') : 'skills: none selected');
  else if (e.mode !== 'new' && entry?.skills.value) parts.push('skills inherited from ' + entry.skills.from);
  return parts;
}
/** Ledger result detail for worker-reported skill application. */
function applicationDetail(e) {
  if (!e.reported_application) return [];
  const names = status => e.reported_application.filter(entry => entry.status === status).map(entry => entry.skill).join(', ');
  const applied = names('applied'), skipped = names('not-applied');
  return [[...(applied ? ['applied: ' + applied] : []), ...(skipped ? ['not applied: ' + skipped] : [])].join('; ') + ' (worker-reported)'];
}
/** Status Agent cell: the worker's effective agent. */
const agentCell = worker => (worker.agent_state.value?.source === 'project' ? 'project:' + worker.agent_state.value.name : 'built-in');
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
/** Ledger dispatch detail for the repair-round and review fields; empty without them, so other ledgers stay byte-identical. */
function reviewDispatchDetail(e) {
  return [...(Object.hasOwn(e, 'repair_round') ? ['repair round ' + e.repair_round] : []),
    ...(e.review_areas ? ['review areas: ' + e.review_areas.map(area => area.id).join(', ')] : [])];
}
function coverageDetail(e) {
  return e.review_coverage ? ['coverage: ' + e.review_coverage.map(entry => entry.area + ' ' + entry.status).join(', ')] : [];
}
function repairRoundDetail(e) {
  return [e.scope ?? 'task', 'round ' + e.round + '/' + REPAIR_BUDGET, 'findings: ' + e.finding_ids.join(', '), 'owners: ' + Object.keys(e.findings_by_owner).join(', '),
    'reviewer: ' + e.reviewer, ...(e.prior_rounds ? ['prior rounds: ' + e.prior_rounds] : []), ...(e.authorization ? ['authorized: ' + e.authorization.evidence_path] : [])].join(' / ');
}
/** Status section: repair rounds per scope (recorded, n of the budget), owners, reviewer and findings. */
function repairStatus(state) {
  const lines = ['', '## Repair rounds', '', 'Budget: ' + REPAIR_BUDGET + ' rounds per set of findings, counted across follow-ups; a further round needs a recorded user authorization.', '',
    '| Scope | Round | Findings | Owners | Reviewer | State | Record |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const round of state.repair_rounds) {
    const e = round.event;
    const owners = Object.entries(e.findings_by_owner).map(([owner, list]) => owner + ': ' + list.join(', ')).join('; ');
    const label = e.round + '/' + REPAIR_BUDGET + (e.prior_rounds ? ' (' + e.prior_rounds + ' prior)' : '') + (e.authorization ? ' (authorized)' : '');
    lines.push('| ' + [e.scope ?? 'task', label, e.finding_ids.join(', '), owners, e.reviewer, round.open ? 'open' : 'closed', String(round.sequence)].map(md).join(' | ') +
      ' ' + link(e.findings_path) + ' |');
  }
  return lines;
}
/** Status section: the review areas outstanding for the latest delivery's PR (or all unbound areas before any delivery). */
function reviewStatus(state) {
  const pr = state.review.latest_pr;
  const outstanding = reviewOutstandingFor(state.review, pr);
  const label = pr === null ? 'not yet delivered' : 'delivery ' + pr;
  const lines = ['', '## Review coverage', ''];
  if (!outstanding.length) return [...lines, 'Outstanding review areas (' + label + '): none.'];
  lines.push('Outstanding review areas (' + label + '; a ready delivery is refused until a review covers them):');
  for (const [area, entry] of outstanding) lines.push('- ' + md(area) + ': ' + md(entry.status) + ' (' + md(entry.dispatch_id) + ')' + (entry.note ? ' — ' + md(entry.note) : ''));
  return lines;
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
    let detail = e.type === 'dispatch' ? [e.mode + ' / ' + e.role + ' / runtime ' + (e.runtime_id ?? 'unavailable'), ...(configured ? profileDetail(e) : []),
      ...routingDetail(e, state.dispatches.get(e.dispatch_id)), ...reviewDispatchDetail(e)].join(' · ')
      : e.type === 'result' ? [e.outcome, ...applicationDetail(e), ...coverageDetail(e)].join(' · ') : e.type === 'checkpoint' ? e.stage : e.type === 'follow-up' ? e.follow_up_id + ' / ' + e.action + ' / ' + (e.context_mode ?? e.outcome)
        : e.type === 'outcome' ? (e.follow_up_id ?? 'task') + ' / ' + e.outcome
        : e.type === 'progress' ? progressDetail(e) : e.type === 'progress-state' ? progressStateDetail(e) : e.type === 'route' ? routeDetail(e)
        : e.type === 'provider-session' ? e.provider + ' / ' + e.session_id
        : e.type === 'repair-round' ? repairRoundDetail(e)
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
  // An Agent column only when some dispatch carries `agent`, so every other status view stays byte-identical.
  const agentColumn = records.some(record => record.event.type === 'dispatch' && Object.hasOwn(record.event, 'agent'));
  if (agentColumn) {
    status.push('', '| Worker | Role | Agent | Runtime ID | Reported state' + (configured ? ' | Settings in effect |' : ' |'), configured ? '| --- | --- | --- | --- | --- | --- |' : '| --- | --- | --- | --- | --- |');
    for (const worker of state.workers.values()) {
      status.push('| ' + [worker.worker_id, worker.role, agentCell(worker), worker.runtime_id, worker.active ? 'active / awaiting result' : worker.outcome,
        ...(configured ? [settingsInEffect(worker)] : [])].map(md).join(' | ') + ' |');
    }
  } else if (configured) {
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
  // Only tasks with repair-round records or requested review areas get these sections, so every other status view stays byte-identical.
  if (state.repair_rounds.length) status.push(...repairStatus(state));
  if (state.review.requests.size) status.push(...reviewStatus(state));
  status.push('', 'Full history: [execution ledger](agents/execution.md). Token/runtime measurements are separate; missing telemetry is unavailable.', '');
  return { ledger: ledger.join('\n') + '\n', status: status.join('\n') };
}
function writeViews(task, records, targets) {
  directory(task, 'agents', true); directory(task, 'records', true);
  for (const target of targets) if (target.legacy) {
    directory(task, 'records/legacy', true);
    if (!present(join(task, target.backup))) writeNewFile(join(task, target.backup), target.bytes, null);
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
      writeNewFile(temporary, output[target.relative === 'status.md' ? 'status' : 'ledger']);
      renameDurable(temporary, target.path);
    } finally { if (present(temporary)) unlinkSync(temporary); }
  }
  return output;
}
export function renderTask(root, taskPath, { adoptLegacy = false, tasksRoot } = {}) {
  return withRecorderLock(root, taskPath, tasksRoot, task => {
    const records = readRecords(task);
    requireOwner(task, records);
    return { records, ...writeViews(task, records, viewTargets(task, adoptLegacy)) };
  });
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
  return withRecorderLock(root, taskPath, options.tasksRoot, () => object(input) && input.type === 'batch'
    ? recordBatchLocked(root, taskPath, input, options) : recordTaskLocked(root, taskPath, input, options));
}
function withRecorderLock(root, taskPath, tasksRoot, write) {
  const task = taskDirectory(root, taskPath, tasksRoot);
  let started = false;
  try {
    return withTaskLock(root, taskPath, () => { started = true; return write(task); });
  } catch (error) {
    // The lock lives in git's worktree directory. The runtime and CLI always pass a git top level; only a direct API caller
    // with a legacy task outside any git repository writes without it. Codex requires a lock for every mutation.
    if (!started && error?.code !== TASK_LOCKED && /not a git repository/i.test(String(error?.stderr ?? '') + ' ' + String(error?.message ?? '')) &&
        !requireOwner(task, readRecords(task))) return write(task);
    throw error;
  }
}
/** Validate one input event against the accumulated records (every record-time rule) and build its record; writes nothing. */
function newRecord(task, records, input, { installedProfiles, workflow, fixedTime, repository, verifyLiveness }, batch = null) {
  const event = normalize(input);
  if (event.type === 'delivery' && !Object.hasOwn(event, 'open_items')) {
    throw new Error('New delivery records require explicit open_items; use [] only when no gates remain.');
  }
  enforceRuntimeIdentity(records, event);
  enforceRoute(task, records, event, workflow);
  enforceRouting(task, records, event, repository);
  enforceProvider(task, records, event, installedProfiles, repository);
  enforceConfiguredRules(task, records, event);
  enforceRepair(task, records, event);
  enforceVerifyRun(event, verifyLiveness);
  const record = { schema_version: 1, sequence: records.length + 1, recorded_at: fixedTime ?? new Date().toISOString(), event, evidence: evidence(task, event) };
  if (batch) record.batch = batch;
  stateFor([...records, record]);
  return record;
}
function recordTaskLocked(root, taskPath, input, { adoptLegacy = false, tasksRoot, installedProfiles, now, workflow, repository, verifyLiveness, writerAdmission, recordHold } = {}) {
  const fixedTime = now === undefined || now === null ? null : recordingTime(now);
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  if (!repository?.[bindingPermit]) requireOwner(task, records);
  const record = newRecord(task, records, input, { installedProfiles, workflow, fixedTime, repository, verifyLiveness });
  const targets = viewTargets(task, adoptLegacy);
  const admission = admitWriters([record.event], { writerAdmission, verifyLiveness });
  try {
    // TEST-ONLY (KORDRUN_TEST_RECORD_HOLD through the runtime; inert otherwise): after every check, before the first write.
    if (typeof recordHold === 'function') recordHold();
    admission.confirm();
    directory(task, 'records', true);
    writeNewFile(join(task, 'records', recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n');
  } finally {
    admission.release();
  }
  records.push(record);
  // If a generated view write is interrupted, --render rebuilds from the durable record.
  return { record, records, ...writeViews(task, records, targets) };
}
/**
 * A batch: shape checks, then the batch identity (an already recorded ID is a retry of the same canonical events; a new ID
 * must be the next sequential one), then every remaining event validated in order against the accumulated records before
 * the first record is written. Interrupted writes are completed by retrying the same input.
 */
function recordBatchLocked(root, taskPath, input, { adoptLegacy = false, tasksRoot, installedProfiles, now, workflow, repository, verifyLiveness, writerAdmission, recordHold } = {}) {
  const fixedTime = now === undefined || now === null ? null : recordingTime(now);
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task);
  requireOwner(task, records);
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
      record = newRecord(task, accumulated, events[index], { installedProfiles, workflow, fixedTime, repository, verifyLiveness }, { id, index: index + 1, count, sha256 });
    } catch (error) {
      if (error && typeof error.message === 'string') error.message = 'Batch ' + id + ' event ' + (index + 1) + ': ' + error.message + ' Nothing was written.';
      throw error;
    }
    accumulated.push(record);
    appended.push(record);
  }
  const targets = viewTargets(task, adoptLegacy);
  const admission = admitWriters(appended.map(record => record.event), { writerAdmission, verifyLiveness });
  try {
    // TEST-ONLY (KORDRUN_TEST_RECORD_HOLD through the runtime; inert otherwise): after every check, before the first write.
    if (typeof recordHold === 'function') recordHold();
    admission.confirm();
    const folder = directory(task, 'records', true);
    for (const record of appended) writeNewFile(join(folder, recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n');
  } finally {
    admission.release();
  }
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
  if (metadata.provider === 'codex') codexCaller();
  const content = resolutionText(root, taskId, resolution, warnings);
  const event = configEvent('start', resolution.project_id, taskId, [], null, 1);
  const canonical = realpathSync(root);
  registerTaskRoot(canonical);
  const created = [];
  const makeDirectory = path => {
    if (!present(path)) { makeDir(path); created.push({ path, folder: true }); }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Audit directories must not be links.');
  };
  try {
    let current = canonical;
    for (const part of location.tasksRoot.split('/')) makeDirectory(current = join(current, part));
    const task = join(current, taskId);
    try { makeDir(task); } catch (error) {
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
      writeNewFile(path, data);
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
  requireOwner(task, records);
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
    writeNewFile(recordFile, JSON.stringify(record, null, 2) + '\n');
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
/** The marker file at the root of a central audit tree (audit-sync.mjs); a repository never contains it. */
export const AUDIT_TREE_MARKER = 'kordrun-audit-tree.json';
/** The project folder of a central audit tree rooted at `root` (its parent), or null for a repository root. */
export function auditTreeProject(root) {
  try {
    const stat = lstatSync(join(root, AUDIT_TREE_MARKER));
    return stat.isFile() && !stat.isSymbolicLink() ? dirname(resolve(root)) : null;
  } catch { return null; }
}
function lockLocation(root, taskPath) {
  // A central audit tree keeps its task locks beside the tree (<store>/projects/<id>/locks), labelled without machine paths.
  const project = auditTreeProject(root);
  if (project) {
    const name = digest(taskPath).slice(0, 24) + '.lock';
    const forms = new Set([project]);
    for (const real of [realpathSync, realpathSync.native]) { try { forms.add(real(project)); } catch { /* not resolvable */ } }
    for (const form of [...forms]) forms.add(form.replaceAll('\\', '/'));
    const ordered = [...forms].filter(form => form.length > 1).sort((a, b) => b.length - a.length);
    const clean = value => { let result = value; for (const form of ordered) result = result.split(form).join('<audit-store>'); return result; };
    const redact = error => {
      if (error && typeof error === 'object') for (const key of ['message', 'path', 'dest']) if (typeof error[key] === 'string') error[key] = clean(error[key]);
      return error;
    };
    return { lock: join(project, 'locks', name), label: '<audit-store>/locks/' + name, redact };
  }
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

// Verification can hold its admission lock while publishing evidence. Never ask
// for the recorder lock there (writer admission takes them in the other order).
// Bind takes both locks, while a synchronous evidence write takes only this one.
function withSessionLock(root, taskPath, write) {
  // Independent evidence writers (including verify joiners) may overlap. Wait
  // briefly for publication, never retry a callback that has already started.
  const until = Date.now() + 2000;
  let started = false;
  for (;;) {
    try {
      return withTaskLock(root, taskPath + ':provider', () => {
        started = true;
        return { value: write() };
      }).value;
    } catch (error) {
      if (started || error?.code !== TASK_LOCKED || Date.now() >= until) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

export function withEvidenceLock(root, taskPath, tasksRoot, write) {
  const { task, metadata } = locateTask(root, taskPath, tasksRoot);
  // Legacy reports can predate task IDs. An unassigned bootstrap, however,
  // can be adopted by Codex without rewriting task.json.
  if (metadata.provider !== 'codex' && (metadata.provider || metadata.session_id || metadata.runtime !== 'kordrun-bootstrap-v1')) return write();
  if (metadata.id !== basename(task)) throw new Error('Task identity does not match its directory.');
  return withSessionLock(root, taskPath, () => {
    const records = recordNames(task).map((name, i) => parseRecord(task, name, i + 1));
    return write(Boolean(requireOwner(task, records)));
  });
}

export function bindCodexSession(root, taskPath, { tasksRoot, workflow, session, adopt, bind }) {
  const task = taskDirectory(root, taskPath, tasksRoot);
  return withTaskLock(root, taskPath, () => withSessionLock(root, taskPath, () => {
    if (session !== codexCaller()) throw new Error('Supply the actual Codex thread ID.');
    const records = readRecords(task);
    const sessions = records.filter(r => r.event.type === 'provider-session').map(r => r.event.session_id);
    const previous = sessions.at(-1);
    if (session !== previous && sessions.includes(session)) throw new Error('Cannot rebind a superseded Codex session.');
    const binding = bind(records, previous);
    if (session !== previous) recordTaskLocked(root, taskPath, { type: 'provider-session', provider: 'codex', session_id: session },
      { tasksRoot, workflow, repository: { [bindingPermit]: session, adopt } });
    return { binding };
  })).binding;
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
    renameDurable(target, file(task, setAside, { missing: true }));
  }
  writeNewFile(target, content);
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
  requireOwner(task, records);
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
    writeNewFile(join(folder, recordName(overrideRecord.sequence)), JSON.stringify(overrideRecord, null, 2) + '\n');
    resolutionFile = join(folder, recordName(resolutionRecord.sequence));
    writeNewFile(resolutionFile, JSON.stringify(resolutionRecord, null, 2) + '\n');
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
  requireOwner(task, records);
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
    writeNewFile(join(folder, recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n');
    records.push(record);
  }
  return { appended, records, ...writeViews(task, records, targets) };
}

/** One verified record list and its configuration history, including evidence, ordinals and project/task identities. */
export function readTaskHistory(root, taskPath, { tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot);
  const records = readRecords(task);
  const history = records.filter(record => record.event.type === 'config-resolution').map(record => resolutionEvidence(task, record));
  return { records, history };
}

export function configResolutions(root, taskPath, options) {
  return readTaskHistory(root, taskPath, options).history;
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

/**
 * CLI (also the runtime `record` command). `repository` ({agent(name), skill(name)} from routing.repositoryDeps) is passed only by the
 * plugin runtime; without it, dispatches with a project agent or non-empty skills are refused (fail closed).
 */
export function main(argv = process.argv.slice(2), cwd = process.cwd(), { tasksRoot, installedProfiles, workflow, repository, files, verifyLiveness, writerAdmission, recordHold } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    input: { type: 'string' }, render: { type: 'boolean' }, 'adopt-legacy': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/task-record.mjs <docs/tasks/task-id> (--input <event.json> | --render) [--adopt-legacy]');
    console.log('Event types: dispatch, result, checkpoint, delivery, follow-up, outcome, progress, route, repair-round. Clock times are recording times, not execution measurements.');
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
  // The runtime passes its task-file root (task-files.mjs): the repository, or a central audit tree for opted-in projects.
  const root = files ? files.auditRoot : execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
  const options = { adoptLegacy: Boolean(values['adopt-legacy']), tasksRoot, installedProfiles, workflow, repository, verifyLiveness, writerAdmission, recordHold };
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
