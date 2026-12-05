#!/usr/bin/env node
// Advisory task records. These observations do not grant publication or certify runtime/CI state.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const MARKER = '<!-- dayflow-generated-task-record:1 -->';
const MAX = 2 * 1024 * 1024;
const EVIDENCE_ALGORITHM = 'sha256-utf8-lf-v1';
const DEFAULT_TASKS_ROOT = 'docs/tasks';
const CONFIG_SOURCES = ['kordrun.config.json', 'shared'];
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
    if (!['start', 'resume'].includes(event.phase) || !text(event.project_id, 200) ||
        typeof event.task_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,199}$/.test(event.task_id) ||
        !Array.isArray(event.changed_sources) || event.changed_sources.some(label => !CONFIG_SOURCES.includes(label)) ||
        new Set(event.changed_sources).size !== event.changed_sources.length ||
        (event.note !== null && !text(event.note)) ||
        typeof event.resolution_path !== 'string' || !/^config\/[0-9]{3}-resolution\.json$/.test(event.resolution_path)) {
      throw new Error('Invalid configuration resolution record.');
    }
    event.changed_sources = [...event.changed_sources];
  } else if (type === 'dispatch') {
    keys(input, ['type', 'dispatch_id', 'worker_id', 'mode', 'role', 'runtime_id', 'profile', 'phase', 'group', 'dependencies', 'ownership', 'snapshot', 'prompt_path', 'reason'],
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
  const state = { workers: new Map(), dispatches: new Map(), checkpoint: null, delivery: null, open_items: [], reconciled: true, follow_ups: [], active_follow_up: null, outcomes: [] };
  for (const record of records) {
    const event = record.event;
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
      const worker = { ...event, active: true, outcome: null, runtime_session_id: context?.session_id ?? null };
      state.workers.set(event.worker_id, worker);
      state.dispatches.set(event.dispatch_id, { event, result: null });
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
  keys(record, ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence'], ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence']);
  if (record.schema_version !== 1 || record.sequence !== sequence || typeof record.recorded_at !== 'string' ||
      !Number.isFinite(Date.parse(record.recorded_at)) || new Date(record.recorded_at).toISOString() !== record.recorded_at) throw new Error('Invalid stored record identity/time.');
  record.event = normalize(record.event, 'stored');
  if (record.event.type === 'config-resolution' && record.event.task_id !== basename(task)) {
    throw new Error('Configuration resolution record ' + sequence + ' names a different task.');
  }
  return record;
}
function verifyEvidence(task, record) {
  const actual = evidence(task, record.event);
  if (actual === null ? record.evidence !== null : !object(record.evidence) || record.evidence.path !== actual.path || record.evidence.algorithm !== EVIDENCE_ALGORITHM || record.evidence.sha256 !== actual.sha256 || Object.keys(record.evidence).length !== 3) {
    throw new Error('Missing or changed audit evidence for record ' + record.sequence + '. Preserve the original evidence; do not silently replace it.');
  }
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
function views(records) {
  const state = stateFor(records);
  const last = records.at(-1);
  const ledger = [MARKER, '# Execution ledger', '', 'Generated from immutable records. Recording times are not runtime start/finish times; profiles and outcomes are coordinator-reported.', '',
    '| Recorded at (UTC) | Event | Dispatch / worker | Details |', '| --- | --- | --- | --- |'];
  for (const record of records) {
    const e = record.event, reference = evidencePath(e);
    let detail = e.type === 'dispatch' ? e.mode + ' / ' + e.role + ' / runtime ' + (e.runtime_id ?? 'unavailable')
      : e.type === 'result' ? e.outcome : e.type === 'checkpoint' ? e.stage : e.type === 'follow-up' ? e.follow_up_id + ' / ' + e.action + ' / ' + (e.context_mode ?? e.outcome)
        : e.type === 'outcome' ? (e.follow_up_id ?? 'task') + ' / ' + e.outcome
        : e.type === 'config-resolution' ? e.phase + ' / project ' + e.project_id + ' / changed: ' + (e.changed_sources.join(', ') || 'none') : e.state;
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
  status.push('', '| Worker | Role | Runtime ID | Reported state |', '| --- | --- | --- | --- |');
  for (const worker of state.workers.values()) status.push('| ' + [worker.worker_id, worker.role, worker.runtime_id, worker.active ? 'active / awaiting result' : worker.outcome].map(md).join(' | ') + ' |');
  if (state.follow_ups.length) {
    status.push('', '## Follow-ups', '', '| Round | Context | Recorded start | Recorded finish | Outcome |', '| --- | --- | --- | --- | --- |');
    for (const round of state.follow_ups) status.push('| ' + [round.id, round.start.event.context_mode,
      round.start.recorded_at, round.finish?.recorded_at, round.finish?.event.outcome ?? 'in progress'].map(md).join(' | ') + ' |');
    status.push('', 'Round boundaries are recording times, not agent active time. Prompt/results remain in the common ledger.');
  }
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
export function recordTask(root, taskPath, input, { adoptLegacy = false, tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), records = readRecords(task), event = normalize(input);
  if (event.type === 'delivery' && !Object.hasOwn(event, 'open_items')) {
    throw new Error('New delivery records require explicit open_items; use [] only when no gates remain.');
  }
  const record = { schema_version: 1, sequence: records.length + 1, recorded_at: new Date().toISOString(), event, evidence: evidence(task, event) };
  stateFor([...records, record]);
  const targets = viewTargets(task, adoptLegacy);
  directory(task, 'records', true);
  writeFileSync(join(task, 'records', recordName(record.sequence)), JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  records.push(record);
  // If a generated view write is interrupted, --render rebuilds from the durable record.
  return { record, records, ...writeViews(task, records, targets) };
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
    throw new Error('Changed configuration sources are limited to ' + CONFIG_SOURCES.join(' and ') + '.');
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

/** Append one immutable resolution (resume or C2 adoption). Earlier records and evidence are never rewritten. */
export function appendConfigResolution(root, taskPath, { phase = 'resume', resolution, warnings = [], changedSources = [], note = null, adoptLegacy = false, tasksRoot } = {}) {
  const task = taskDirectory(root, taskPath, tasksRoot), taskId = taskLocation(taskPath, tasksRoot).taskId, records = readRecords(task);
  const content = resolutionText(root, taskId, resolution, warnings);
  const ordinal = records.filter(record => record.event.type === 'config-resolution').length + 1;
  const event = configEvent(phase, resolution.project_id, taskId, changedSources, note, ordinal);
  const targets = viewTargets(task, adoptLegacy);
  directory(task, 'config', true);
  const target = file(task, event.resolution_path, { missing: true });
  if (present(target)) {
    throw new Error('Unreferenced configuration evidence already exists at ' + taskPath + '/' + event.resolution_path + '; inspect it. Evidence is never replaced.');
  }
  writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
  const sequence = records.length + 1;
  let record, recordFile = null;
  try {
    record = { schema_version: 1, sequence, recorded_at: new Date().toISOString(), event, evidence: evidence(task, event) };
    stateFor([...records, record]);
    recordFile = join(directory(task, 'records', true), recordName(sequence));
    writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    // Remove the new evidence only while no record can reference it.
    if (recordFile === null || !present(recordFile)) unlinkSync(target);
    throw scrub(error, root);
  }
  records.push(record);
  return { record, records, evidencePath: taskPath + '/' + event.resolution_path, ...writeViews(task, records, targets) };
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

export function main(argv = process.argv.slice(2), cwd = process.cwd(), { tasksRoot } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    input: { type: 'string' }, render: { type: 'boolean' }, 'adopt-legacy': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/task-record.mjs <docs/tasks/task-id> (--input <event.json> | --render) [--adopt-legacy]');
    console.log('Event types: dispatch, result, checkpoint, delivery, follow-up, outcome. Clock times are recording times, not execution measurements.');
    console.log('config-resolution records are written only by the runtime. Configured tasks live under tasks.root.');
    return;
  }
  if (positionals.length !== 1 || Boolean(values.input) === Boolean(values.render)) throw new Error('Supply one task and exactly one of --input or --render.');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
  const options = { adoptLegacy: Boolean(values['adopt-legacy']), tasksRoot };
  if (values.render) renderTask(root, positionals[0], options);
  else {
    const source = resolve(cwd, values.input), stat = lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX) throw new Error('Event input must be a bounded regular JSON file.');
    recordTask(root, positionals[0], JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, '')), options);
  }
  console.log('Recorded audit views: ' + positionals[0]);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
