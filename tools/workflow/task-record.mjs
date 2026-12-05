#!/usr/bin/env node
// Advisory task records. These observations do not grant publication or certify runtime/CI state.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const MARKER = '<!-- dayflow-generated-task-record:1 -->';
const MAX = 2 * 1024 * 1024;
const EVIDENCE_ALGORITHM = 'sha256-utf8-lf-v1';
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
function taskDirectory(root, taskPath) {
  if (typeof taskPath !== 'string' || !/^docs\/tasks\/[a-z0-9][a-z0-9-]*$/.test(taskPath)) throw new Error('Use a repository-relative docs/tasks/<task-id>.');
  const task = directory(realpathSync(root), taskPath);
  const metadata = JSON.parse(readFileSync(file(task, 'task.json'), 'utf8'));
  if (!object(metadata) || metadata.id !== taskPath.split('/').at(-1)) throw new Error('Task identity does not match its directory.');
  return task;
}
function optionalText(value) { return value === undefined || value === null ? null : value; }
function strings(value) { return value === undefined ? [] : value; }
function validStrings(value) { return Array.isArray(value) && value.length <= 100 && value.every(item => text(item)); }
function normalize(input) {
  if (!object(input)) throw new Error('Supply one structured audit event.');
  const type = input.type;
  let event;
  if (type === 'dispatch') {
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
function evidencePath(event) { return event.prompt_path ?? event.result_path ?? event.evidence_path ?? null; }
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
  return { path, algorithm: EVIDENCE_ALGORITHM, sha256: digest(content.replaceAll('\r\n', '\n')) };
}
function stateFor(records) {
  const state = { workers: new Map(), dispatches: new Map(), checkpoint: null, delivery: null, open_items: [], reconciled: true, follow_ups: [], active_follow_up: null };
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
    } else if (event.type === 'checkpoint') {
      state.checkpoint = event;
      state.open_items = event.open_items;
      state.reconciled = true;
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
function readRecords(task) {
  if (!present(join(task, 'records'))) return [];
  const folder = directory(task, 'records');
  const names = readdirSync(folder).filter(name => name !== 'legacy').sort();
  if (names.length > 10000) throw new Error('Audit record limit exceeded.');
  const records = names.map((name, index) => {
    if (name !== String(index + 1).padStart(6, '0') + '.json') throw new Error('Audit records must be sequential JSON files.');
    const record = JSON.parse(readFileSync(file(task, 'records/' + name), 'utf8'));
    keys(record, ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence'], ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence']);
    if (record.schema_version !== 1 || record.sequence !== index + 1 || typeof record.recorded_at !== 'string' ||
        !Number.isFinite(Date.parse(record.recorded_at)) || new Date(record.recorded_at).toISOString() !== record.recorded_at) throw new Error('Invalid stored record identity/time.');
    record.event = normalize(record.event);
    const actual = evidence(task, record.event);
    if (actual === null ? record.evidence !== null : !object(record.evidence) || record.evidence.path !== actual.path || record.evidence.algorithm !== EVIDENCE_ALGORITHM || record.evidence.sha256 !== actual.sha256 || Object.keys(record.evidence).length !== 3) {
      throw new Error('Missing or changed audit evidence for record ' + record.sequence + '. Preserve the original evidence; do not silently replace it.');
    }
    return record;
  });
  stateFor(records);
  return records;
}
export function readTaskRecords(root, taskPath) { return readRecords(taskDirectory(root, taskPath)); }
export function readFollowUp(root, taskPath, followUpId) {
  const state = stateFor(readTaskRecords(root, taskPath));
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
      : e.type === 'result' ? e.outcome : e.type === 'checkpoint' ? e.stage : e.type === 'follow-up' ? e.follow_up_id + ' / ' + e.action + ' / ' + (e.context_mode ?? e.outcome) : e.state;
    ledger.push('| ' + [record.recorded_at, e.type, [e.dispatch_id, e.worker_id].filter(Boolean).join(' / ') || '—', detail].map(md).join(' | ') +
      ' ' + link('records/' + String(record.sequence).padStart(6, '0') + '.json', true) + (reference ? ' · ' + link(reference, true) : '') + ' |');
  }
  const delivery = state.delivery;
  const stage = delivery ? (delivery.state === 'local-complete' ? 'Local work complete; not published' : 'Delivery observed: ' + delivery.state) : state.checkpoint?.stage ?? 'In progress';
  const next = delivery ? (delivery.state === 'local-complete' ? 'Await owner review or explicit publication instructions.' :
    'See the linked PR for current-head CI and readiness; this saved observation does not certify later changes.') : state.checkpoint?.next_action ?? 'Collect outstanding worker results and record the next checkpoint.';
  const status = [MARKER, '# Task status', '', 'Recorded through: ' + (last?.recorded_at ?? 'no records') + '.', '',
    'Stage: ' + md(stage), '', 'Next: ' + md(next)];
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
export function renderTask(root, taskPath, { adoptLegacy = false } = {}) {
  const task = taskDirectory(root, taskPath), records = readRecords(task);
  return { records, ...writeViews(task, records, viewTargets(task, adoptLegacy)) };
}
export function recordTask(root, taskPath, input, { adoptLegacy = false } = {}) {
  const task = taskDirectory(root, taskPath), records = readRecords(task), event = normalize(input);
  if (event.type === 'delivery' && !Object.hasOwn(event, 'open_items')) {
    throw new Error('New delivery records require explicit open_items; use [] only when no gates remain.');
  }
  const record = { schema_version: 1, sequence: records.length + 1, recorded_at: new Date().toISOString(), event, evidence: evidence(task, event) };
  stateFor([...records, record]);
  const targets = viewTargets(task, adoptLegacy);
  directory(task, 'records', true);
  writeFileSync(join(task, 'records', String(record.sequence).padStart(6, '0') + '.json'), JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  records.push(record);
  // If a generated view write is interrupted, --render rebuilds from the durable record.
  return { record, records, ...writeViews(task, records, targets) };
}
export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    input: { type: 'string' }, render: { type: 'boolean' }, 'adopt-legacy': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node tools/workflow/task-record.mjs <docs/tasks/task-id> (--input <event.json> | --render) [--adopt-legacy]');
    console.log('Event types: dispatch, result, checkpoint, delivery, follow-up. Clock times are recording times, not execution measurements.');
    return;
  }
  if (positionals.length !== 1 || Boolean(values.input) === Boolean(values.render)) throw new Error('Supply one task and exactly one of --input or --render.');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
  const options = { adoptLegacy: Boolean(values['adopt-legacy']) };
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
