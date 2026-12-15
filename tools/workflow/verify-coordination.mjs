// Verification coordination helpers (issue #22, plan revision 2). Pure or dependency-injected helpers shared by verify run
// (verify-run.mjs) and the recorder (task-record.mjs). This module imports neither of them; the verification modules that
// verify focused and verify stats need are imported lazily, so the recorder loads only this file.
//
// Files: evidence/requests/NNNNNN.json (one request entry per configured verify run / verify focused call, exclusive
// numbering), evidence/NNN-run/joins/<token>.json (a request that joined an active run with the same request key),
// evidence/NNN-coordination.json (written by verify run under the publication lock). Resource locks live outside the task:
// <git-dir of the worktree>/kordrun/resource-locks/<group>.lock (plugin-runtime supplies the directory).
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = value => createHash('sha256').update(value).digest('hex');
/** Canonical JSON: sorted object keys, no whitespace (same rule as verify-run.mjs canonicalJson). */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isObject(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}
const hashOf = value => sha256(canonicalJson(value ?? null));
const byKey = key => (a, b) => (String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0);

/**
 * The canonical request-key material: everything that decides what a verify run executes and records, without the free
 * text of the decisions (rule/manual/docs `reason`, reuse review `rationale`). --timeout-minutes is not part of it.
 */
export function requestKeyMaterial({ decisions, fingerprint, configuration, shell, shellExecutable, platform, prior, context, annotations, commands }) {
  const d = isObject(decisions) ? decisions : {};
  const decided = (list, key) => (Array.isArray(list) ? list : []).map(item => ({ [key]: item?.[key] ?? null, applies: item?.applies ?? null })).sort(byKey(key));
  const extra = isObject(d.extra_args) ? Object.fromEntries(Object.keys(d.extra_args).sort().map(id => [id, [...(d.extra_args[id] ?? [])]])) : {};
  return {
    fingerprint: fingerprint ?? null,
    configuration: { record_sequence: configuration?.record_sequence ?? null, resolution_sha256: configuration?.resolution_sha256 ?? null },
    shell: shell ?? null, shell_executable: shellExecutable ?? null, platform: platform ?? null,
    prior_sha256: hashOf(prior), context_sha256: hashOf(context), annotations_sha256: hashOf(annotations),
    commands: (Array.isArray(commands) ? commands : []).map(item => ({ command_id: item?.command_id ?? null, argv_sha256: item?.argv_sha256 ?? null })),
    decisions: {
      schema_version: d.schema_version ?? null,
      rules: decided(d.rules, 'id'), manual_acceptance: decided(d.manual_acceptance, 'id'), docs: decided(d.docs, 'path'),
      additional_commands: Array.isArray(d.additional_commands) ? d.additional_commands.map(item => (isObject(item) ? item.command_id ?? null : item)) : [],
      extra_args: extra,
      reuse_reviews: (Array.isArray(d.reuse_reviews) ? d.reuse_reviews : []).map(item => ({ command_id: item?.command_id ?? null, reviewer: item?.reviewer ?? null })).sort(byKey('command_id')),
    },
  };
}
/** sha256 hex of the canonical request-key material. */
export function requestKey(input) { return sha256(canonicalJson(requestKeyMaterial(input))); }
const RUN_DIR = /^[0-9]{3,6}-run$/;
const STATE_KIND = 'kordrun-verification-run-state';

/**
 * Active writer dispatches: recorded dispatches without a result whose ownership is not exactly ["READ ONLY"].
 * records: parsed records in sequence order ({event} records or bare events). Never throws on historical shapes.
 * -> [{dispatch_id, worker_id, role, ownership}]
 */
export function activeWriterDispatches(records) {
  const open = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const event = isObject(record?.event) ? record.event : record;
    if (!isObject(event) || typeof event.dispatch_id !== 'string') continue;
    if (event.type === 'dispatch') {
      const ownership = Array.isArray(event.ownership) ? event.ownership.filter(item => typeof item === 'string') : [];
      open.set(event.dispatch_id, { dispatch_id: event.dispatch_id, worker_id: typeof event.worker_id === 'string' ? event.worker_id : null,
        role: typeof event.role === 'string' ? event.role : null, ownership });
    } else if (event.type === 'result') open.delete(event.dispatch_id);
  }
  return [...open.values()].filter(item => !(item.ownership.length === 1 && item.ownership[0] === 'READ ONLY'));
}

function readState({ read }, runDir) {
  try {
    const raw = read(runDir + '/state.json');
    const state = JSON.parse(typeof raw === 'string' ? raw.replace(/^﻿/, '') : Buffer.from(raw).toString('utf8').replace(/^﻿/, ''));
    return state?.kind === STATE_KIND ? state : null;
  } catch { return null; }
}

/**
 * The active verify run of a task (moved from verify-run.mjs runInProgress; same semantics).
 * files: { list(rel) -> names ([] when missing), read(rel) -> string|Buffer (throws when missing) }, relative to the task dir.
 * alive(pid, opts) -> true | false | 'unknown'.
 * An unfinished run (no NNN-verification.json, not abandoned by an earlier call) whose runner (other than ownPid) or active
 * command process is alive is active. A command whose status is 'unknown' without a provably alive run yields
 * { unknown: true, ... }. Returns null when nothing is running.
 */
export function activeRun({ list, read }, alive, { ownPid = null } = {}) {
  let names;
  try { names = list('evidence') ?? []; } catch { names = []; }
  const present = new Set(names);
  const runs = names.filter(name => RUN_DIR.test(name));
  const earlier = new Set();
  const states = new Map();
  for (const name of runs) {
    const state = readState({ read }, 'evidence/' + name);
    states.set(name, state);
    for (const item of Array.isArray(state?.abandoned) ? state.abandoned : []) if (typeof item === 'string') earlier.add(item);
  }
  let uncertain = null;
  for (const name of runs) {
    if (present.has(name.replace(/-run$/, '-verification.json')) || earlier.has('evidence/' + name)) continue;
    const active = states.get(name)?.active;
    if (!isObject(active)) continue;
    const runner = active.runner_pid !== ownPid && alive(active.runner_pid) === true;
    const status = active.child_pid === null || active.child_pid === undefined ? false : alive(active.child_pid, { tree: true, sinceMs: Date.parse(active.started_at) });
    const child = status === true;
    if (runner || child) return { run_dir: 'evidence/' + name, command_id: active.command_id ?? null, runner_alive: runner, command_alive: child };
    if (status === 'unknown' && !uncertain) uncertain = { unknown: true, run_dir: 'evidence/' + name, command_id: active.command_id ?? null, runner_alive: false, command_status: 'unknown' };
  }
  return uncertain;
}

// ---------------------------------------------------------------------------------------------------------
// Resource locks (exclusive_group). One file per group, created exclusively while one command of that group runs.

/** The host hash every resource lock records (verify run and verify focused alike); null when the host name is unavailable. */
export function localHostHash() { try { return sha256('kordrun-host:' + hostname()).slice(0, 16); } catch { return null; } }

const RESOURCE_KIND = 'kordrun-resource-lock';
const INVALID_STALE_MS = 5_000;
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Windows reserved device names (any case, with or without an extension) are never used as file names. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** A group name as a file name: kept when it is a plain, non-reserved name, otherwise hashed (never a path). */
const lockName = group => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(group) && !RESERVED.test(group) ? group : 'g-' + sha256(String(group)).slice(0, 32)) + '.lock';
function readHolder(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) { return error?.code === 'ENOENT' ? null : 'invalid'; }
  try {
    const holder = JSON.parse(text);
    return holder?.kind === RESOURCE_KIND && Number.isSafeInteger(holder.pid) && typeof holder.token === 'string' ? holder : 'invalid';
  } catch { return 'invalid'; }
}
/**
 * Remove a lock judged stale, only while it is still the lock that was judged (same token, or still invalid): it is moved
 * aside first; should the moved file turn out to be a newer lock, it is linked back (exclusively) when the name is free.
 */
function breakResource(file, judged) {
  const aside = file + '.stale-' + process.pid + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try { renameSync(file, aside); } catch { return; }
  const moved = readHolder(aside);
  const same = judged === 'invalid' ? moved === 'invalid' : moved !== null && moved !== 'invalid' && moved.token === judged.token;
  if (!same) { try { linkSync(aside, file); } catch { /* the name was taken meanwhile; the moved lock's holder keeps running */ } }
  try { unlinkSync(aside); } catch { /* left under its unique name; never read again */ }
}

/**
 * Whether a same-host holder has ended: its runner PID is dead (or is `pid`, a predecessor of this process) and the command
 * it started (child_pid, recorded by updateResource) is provably stopped as a process tree. 'unknown' is never stale.
 */
function holderEnded(holder, pid, alive) {
  if (holder.pid !== pid && alive(holder.pid) !== false) return false;
  if (!Number.isSafeInteger(holder.child_pid) || holder.child_pid <= 0) return true;
  return alive(holder.child_pid, { tree: true, sinceMs: Number.isFinite(holder.child_started_ms) ? holder.child_started_ms : null }) === false;
}
/**
 * Acquire the lock of `group` in `dir`. A holder is stale when it runs on the same platform and host (hostHash), its runner
 * PID is dead or is `pid` (a predecessor of this process), and its recorded command (child_pid) is provably stopped as a
 * process tree; a holder from another platform or host cannot be checked and counts as live (holder_unverifiable).
 * alive(pid, opts) -> true | false | 'unknown' ('unknown' counts as live).
 * waitMs 0 tries once. -> { token, queued_ms } | { busy: { group, holder_pid, waited_ms, holder_unverifiable } }
 */
export async function acquireResource({ dir, group, pid, commandId, platform, hostHash, alive, waitMs, pollMs = 100, now = Date.now }) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, lockName(group));
  const started = now();
  const token = pid + '-' + started.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  let invalidSince = null, holderPid = null, unverifiable = false;
  for (;;) {
    try {
      writeFileSync(file, JSON.stringify({ schema_version: 1, kind: RESOURCE_KIND, pid, token, group, command_id: commandId ?? null, platform: platform ?? null,
        host_hash: hostHash ?? null, acquired_ms: now() }) + '\n', { flag: 'wx' });
      return { token, queued_ms: Math.max(0, now() - started) };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    const holder = readHolder(file);
    if (holder === null) continue;
    let stale = false;
    if (holder === 'invalid') { invalidSince ??= now(); stale = now() - invalidSince >= INVALID_STALE_MS; holderPid = null; unverifiable = false; }
    else {
      invalidSince = null;
      holderPid = holder.pid;
      unverifiable = holder.platform !== (platform ?? null) || holder.host_hash !== (hostHash ?? null);
      stale = !unverifiable && holderEnded(holder, pid, alive);
    }
    if (stale) { breakResource(file, holder); continue; }
    const waited = Math.max(0, now() - started);
    if (waited >= (waitMs ?? 0)) return { busy: { group, holder_pid: holderPid, waited_ms: waited, holder_unverifiable: unverifiable } };
    await sleep(Math.min(pollMs, Math.max(1, waitMs - waited)));
  }
}
/**
 * Record the started command in our own lock (same token): child_pid and child_started_ms, so a lock whose runner was hard
 * killed while its command keeps running is not judged stale. Written to a temporary sibling and renamed into place.
 */
export function updateResource({ dir, group, token, childPid, startedMs }) {
  const file = join(dir, lockName(group));
  const holder = readHolder(file);
  if (holder === null || holder === 'invalid' || holder.token !== token) return false;
  const temporary = file + '.update-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
  try {
    writeFileSync(temporary, JSON.stringify({ ...holder, child_pid: Number.isSafeInteger(childPid) ? childPid : null, child_started_ms: Number.isFinite(startedMs) ? startedMs : null }) + '\n', { flag: 'wx' });
    renameSync(temporary, file);
    return true;
  } catch {
    try { unlinkSync(temporary); } catch { /* not created */ }
    return false;
  }
}
/** Remove the lock of `group` only when it is still ours (same token). */
export function releaseResource({ dir, group, token }) {
  const file = join(dir, lockName(group));
  const holder = readHolder(file);
  if (holder === null || holder === 'invalid' || holder.token !== token) return;
  try { unlinkSync(file); } catch { /* removed meanwhile, or recovered later as stale */ }
}

// ---------------------------------------------------------------------------------------------------------
// Request log

const REQUEST_KIND = 'kordrun-verify-request';
/**
 * Write one request entry as evidence/requests/NNNNNN.json with exclusive numbering (deps.listTaskDir, deps.makeTaskDir,
 * deps.writeTaskFile with its default exclusive creation). Returns the task-relative path.
 */
export function writeRequest(deps, taskPath, entry) {
  deps.makeTaskDir(taskPath, 'evidence/requests');
  const numbers = deps.listTaskDir(taskPath, 'evidence/requests').map(name => name.match(/^([0-9]{6})\.json$/)).filter(Boolean).map(match => Number.parseInt(match[1], 10));
  let next = Math.max(0, ...numbers) + 1;
  const text = JSON.stringify({ schema_version: 1, kind: REQUEST_KIND, ...entry }, null, 2) + '\n';
  for (let attempt = 0; attempt < 50; attempt++, next++) {
    const rel = 'evidence/requests/' + String(next).padStart(6, '0') + '.json';
    try { deps.writeTaskFile(taskPath, rel, text); return rel; } catch (error) { if (error?.code !== 'EEXIST') throw error; }
  }
  throw new Error('could not allocate a request entry');
}

// ---------------------------------------------------------------------------------------------------------
// Shared readers for verify stats

const readJsonRel = (deps, taskPath, rel, maxBytes = 2 * 1024 * 1024) => {
  const raw = deps.readTaskFile(taskPath, rel, { maxBytes });
  return JSON.parse((typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')).replace(/^﻿/, ''));
};
const tryJson = (deps, taskPath, rel) => { try { return readJsonRel(deps, taskPath, rel); } catch { return null; } };
const count = (map, key, by = 1) => { map[key] = (map[key] ?? 0) + by; };
const diagnostics = (message, code = 'usage') => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code, pointer: '', message }] }, exitCode: 2 });
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });

/**
 * Review areas outstanding in the scope the recorder's `ready` gate checks (task-record.mjs): the latest started follow-up
 * (or the task when none was started). A review dispatch's areas belong to the follow-up active when it was dispatched (or
 * the task); its result sets their status, and an area without a reported status stays outstanding.
 */
function reviewOutstanding(records) {
  const dispatches = new Map(); // dispatch_id -> { scope, ids }
  const scopes = new Map(); // scope -> Map(area -> status)
  let active = null, latest = null;
  const areasOf = scope => { if (!scopes.has(scope)) scopes.set(scope, new Map()); return scopes.get(scope); };
  for (const record of records) {
    const event = isObject(record?.event) ? record.event : record;
    if (!isObject(event)) continue;
    if (event.type === 'follow-up') {
      if (event.action === 'start') { active = typeof event.follow_up_id === 'string' ? event.follow_up_id : null; latest = active; }
      else if (event.action !== 'continue') active = null;
      continue;
    }
    if (event.type === 'dispatch' && Array.isArray(event.review_areas) && event.review_areas.length) {
      const ids = event.review_areas.map(item => item?.id).filter(id => typeof id === 'string');
      dispatches.set(event.dispatch_id, { scope: active, ids });
      for (const id of ids) areasOf(active).set(id, 'requested');
    } else if (event.type === 'result' && dispatches.has(event.dispatch_id)) {
      const { scope, ids } = dispatches.get(event.dispatch_id);
      const coverage = Array.isArray(event.review_coverage) ? event.review_coverage : [];
      for (const id of ids) areasOf(scope).set(id, coverage.find(item => item?.area === id)?.status ?? 'not-reported');
    }
  }
  return [...(scopes.get(latest) ?? new Map())].filter(([, status]) => status !== 'covered').map(([id]) => id).sort();
}

/**
 * runtime verify stats <task-dir>: read-only counts from the task's evidence, request log, coordination files and records.
 * Exit 0; 3 for an unconfigured task.
 */
export async function verifyStatsMain(args, deps) {
  if (!Array.isArray(args) || args.length !== 1 || typeof args[0] !== 'string' || args[0].startsWith('-')) return diagnostics('usage: verify stats <task-dir>');
  const taskPath = args[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const configuration = deps.taskConfiguration(deps.root, taskPath, { allowBranchMismatch: true });
  if (!configuration.configured) return precondition('unconfigured', 'verify stats needs a configured task (no configuration applies to this task)');
  const names = deps.listTaskDir(taskPath, 'evidence');
  const present = new Set(names);
  const runs = names.filter(name => RUN_DIR.test(name)).sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  const coordination = new Map();
  for (const name of names.filter(item => /^[0-9]{3,6}-coordination\.json$/.test(item))) {
    const value = tryJson(deps, taskPath, 'evidence/' + name);
    if (value?.kind === 'kordrun-verify-coordination') coordination.set(name.replace(/-coordination\.json$/, ''), value);
  }
  const executions = { total: 0, by_command: {} };
  const seen = []; // [{command_id, argv_sha256, fingerprint, counted}]
  let duplicates = 0;
  const invalidated = {};
  for (const name of runs) {
    const number = name.replace(/-run$/, '');
    const state = readState({ read: rel => deps.readTaskFile(taskPath, rel, { maxBytes: 256 * 1024 }) }, 'evidence/' + name);
    const evidence = present.has(number + '-verification.json') ? tryJson(deps, taskPath, 'evidence/' + number + '-verification.json') : null;
    const fingerprint = state?.identity?.fingerprint ?? evidence?.content?.fingerprint ?? null;
    const argvOf = id => state?.commands?.find(item => item?.command_id === id)?.argv_sha256 ?? evidence?.selection?.commands?.find(item => item?.command_id === id)?.argv_sha256 ?? null;
    const changed = Boolean(evidence?.content?.after_manifest_path);
    if (changed) count(invalidated, coordination.get(number)?.invalidation?.cause ?? 'content-changed');
    const results = deps.listTaskDir(taskPath, 'evidence/' + name).filter(item => /^[0-9]{2}-.+\.json$/.test(item) && !item.endsWith('.stdout.txt')).sort();
    const runEntries = [];
    for (const file of results) {
      const entry = tryJson(deps, taskPath, 'evidence/' + name + '/' + file);
      if (!isObject(entry) || typeof entry.command_id !== 'string') continue;
      executions.total++;
      count(executions.by_command, entry.command_id);
      const argv = argvOf(entry.command_id);
      if (seen.some(item => item.command_id === entry.command_id && item.argv_sha256 === argv && item.fingerprint === fingerprint && item.counts)) duplicates++;
      runEntries.push({ command_id: entry.command_id, argv_sha256: argv, fingerprint, passed: entry.exit_status === 0 && !entry.timed_out });
    }
    const completed = Boolean(evidence) && !changed;
    for (const item of runEntries) seen.push({ ...item, counts: item.passed || completed });
  }
  const requests = deps.listTaskDir(taskPath, 'evidence/requests').filter(name => /^[0-9]{6}\.json$/.test(name)).sort()
    .map(name => tryJson(deps, taskPath, 'evidence/requests/' + name)).filter(item => item?.kind === REQUEST_KIND);
  const refusals = {};
  let joined = 0, alreadyVerified = 0, admissionWait = 0;
  const queue = { total: 0, max: 0 };
  const addQueue = ms => { if (Number.isFinite(ms) && ms > 0) { queue.total += ms; queue.max = Math.max(queue.max, ms); } };
  for (const item of requests) {
    if (item.status === 'joined') joined++;
    else if (item.status === 'already-verified') alreadyVerified++;
    else if (item.status === 'refused') count(refusals, item.code ?? 'unknown');
    if (Number.isFinite(item.waited_ms)) admissionWait += item.waited_ms;
    if (item.request_type === 'focused') addQueue(item.queued_ms);
  }
  const reruns = {};
  for (const value of coordination.values()) {
    for (const wait of Array.isArray(value.group_waits) ? value.group_waits : []) addQueue(wait?.queued_ms);
    for (const rerun of Array.isArray(value.reruns) ? value.reruns : []) count(reruns, rerun?.code ?? 'unknown');
  }
  let records = [];
  try { records = deps.readTaskRecords(taskPath, { tasksRoot: configuration.tasksRoot }) ?? []; } catch { records = []; }
  const repairRounds = {};
  for (const record of records) {
    const event = isObject(record?.event) ? record.event : record;
    if (event?.type === 'repair-round') count(repairRounds, event.scope ?? 'task');
  }
  return { output: { kind: 'kordrun-verification-stats', schema_version: 1, configured: true, runs: runs.length, executions, duplicate_executions: duplicates,
    joined, already_verified: alreadyVerified, refusals: { by_code: refusals }, queue_ms: queue, admission_wait_ms: admissionWait,
    invalidated_runs: { by_cause: invalidated }, reruns: { by_code: reruns }, repair_rounds: { by_scope: repairRounds },
    review_coverage: { outstanding: reviewOutstanding(records) } }, exitCode: 0 };
}

// ---------------------------------------------------------------------------------------------------------
// verify focused

const FOCUSED_KIND = 'kordrun-verify-focused';
const FOCUSED_USAGE = 'verify focused <task-dir> --command <id> [--arg <a>]... --shell powershell|posix [--wait-minutes <n>]';
const FOCUSED_GUIDANCE = 'No configuration applies to this task: follow the project instructions; verify focused executes nothing.';
const DEFAULT_TIMEOUT_MINUTES = 60;
const CAPTURE_BYTES = 72 * 1024;
/** Parse --wait-minutes (0..1440, default 0); null when invalid. */
export function parseWaitMinutes(value) {
  if (value === undefined) return 0;
  if (!/^(0|[1-9][0-9]{0,3})$/.test(value) || Number(value) > 1440) return null;
  return Number(value);
}

/**
 * runtime verify focused: run one configured command's committed argv (plus --arg only when the command declares
 * extra_args) under its exclusive_group resource lock, log one request entry (request_type "focused") and return the
 * scrubbed output tails. Never writes verification evidence, never joins or deduplicates, never satisfies a gate and is
 * not subject to the writer-dispatch gate. deps: consumer deps plus runLine, resolveShell, processAlive, resourceLockDir,
 * makeScrubber/scrubStream (verify-run.mjs, injected by plugin-runtime), optional hostHash and pid.
 * Exit 0 passed, 1 failed, 2 usage, 3 resource-busy / config-changed-unresolved / shell-unavailable.
 */
export async function verifyFocusedMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: {
      command: { type: 'string' }, arg: { type: 'string', multiple: true }, shell: { type: 'string' }, 'wait-minutes': { type: 'string' } } });
  } catch (error) { return diagnostics(String(error.message).split(/\r?\n/)[0] + '; usage: ' + FOCUSED_USAGE); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !values.command || !values.shell) return diagnostics('usage: ' + FOCUSED_USAGE);
  if (!['powershell', 'posix'].includes(values.shell)) return diagnostics('--shell must be one of powershell, posix', 'usage.shell');
  const waitMinutes = parseWaitMinutes(values['wait-minutes']);
  if (waitMinutes === null) return diagnostics('--wait-minutes must be a whole number of minutes from 0 to 1440');
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (!configuration.configured) return { output: { kind: FOCUSED_KIND, configured: false, configuration: 'configuration not recorded', guidance: FOCUSED_GUIDANCE }, exitCode: 0 };
  if (configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', 'configuration changed since the last resolution; run runtime resume ' + taskPath + ' first', { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  const commandId = values.command;
  const extra = values.arg ?? [];
  const command = configuration.config?.resolved_commands?.[commandId];
  if (!command) return diagnostics('unknown command ID ' + JSON.stringify(commandId), 'usage.command');
  if (extra.length && !command.extra_args) return diagnostics('extra arguments are not allowed for command ' + JSON.stringify(commandId) + ' (extra_args is false)', 'arg.extra-not-allowed');
  const [{ resolveCommandArgv }, { renderCommand }, { argvSha256 }] = await Promise.all([import('./config-loader.mjs'), import('./command-render.mjs'), import('./verification.mjs')]);
  const resolvedArgv = resolveCommandArgv(configuration.config, commandId, extra);
  if (!resolvedArgv.ok) return { output: { kind: 'kordrun-diagnostics', diagnostics: resolvedArgv.diagnostics.map(item => ({ code: item.code, pointer: '/arg', message: item.problem ?? item.message ?? item.code })) }, exitCode: 2 };
  const shell = deps.resolveShell(values.shell);
  if (!shell?.ok) return precondition('shell-unavailable', shell?.message ?? 'the declared shell is not available', { shell: values.shell });
  let line;
  try { line = renderCommand({ argv: resolvedArgv.argv, cwd: resolvedArgv.cwd, repositoryRoot: deps.root, platform: configuration.platform, shell: values.shell }); } catch (error) {
    if (error?.code !== 'ERR_KORDRUN_RENDER') throw error;
    return diagnostics(error.message, 'render');
  }
  const argvHash = argvSha256(command.argv, extra);
  const now = deps.now ?? Date.now;
  const startedAt = new Date(now()).toISOString();
  const pid = deps.pid ?? process.pid;
  const group = command.exclusive_group ?? null;
  const entryBase = { request_type: 'focused', command_id: commandId, argv_sha256: argvHash, request_key: null, decisions_sha256: null, evidence_path: null, run_dir: null,
    rerun_reason: null, started_at: startedAt };
  let lock = null;
  if (group && deps.resourceLockDir) {
    lock = await acquireResource({ dir: deps.resourceLockDir, group, pid, commandId, platform: deps.platform ?? process.platform, hostHash: deps.hostHash ?? localHostHash(),
      alive: (value, options) => (deps.processAlive ? deps.processAlive(value, options) : defaultAlive(value)), waitMs: waitMinutes * 60_000, pollMs: deps.resourcePollMs ?? 100, now });
    if (lock.busy) {
      const request = writeRequest(deps, taskPath, { ...entryBase, status: 'refused', code: 'resource-busy', exit_code: 3, exit_status: null, duration_ms: null,
        queued_ms: lock.busy.waited_ms, waited_ms: 0, finished_at: new Date(now()).toISOString() });
      return { output: { kind: 'kordrun-precondition', code: 'resource-busy', message: 'the exclusive group ' + JSON.stringify(group) + ' is held by process ' + (lock.busy.holder_pid ?? 'unknown') +
        '; wait for it (--wait-minutes) and run verify focused again', details: lock.busy, request_path: request }, exitCode: 3 };
    }
  }
  let ran;
  try {
    const minutes = Number.isFinite(command.expected_minutes) && command.expected_minutes > 0 ? command.expected_minutes * 3 : DEFAULT_TIMEOUT_MINUTES;
    const onStart = childPid => { if (lock?.token) updateResource({ dir: deps.resourceLockDir, group, token: lock.token, childPid, startedMs: Date.now() }); };
    ran = await deps.runLine({ shell, line, cwd: deps.root, timeoutMs: minutes * 60_000, tailBytes: CAPTURE_BYTES, onStart });
  } finally {
    if (lock?.token) releaseResource({ dir: deps.resourceLockDir, group, token: lock.token });
  }
  const tail = captured => {
    if (typeof deps.makeScrubber !== 'function' || typeof deps.scrubStream !== 'function') return { text: null, withheld: true };
    const scrubbed = deps.scrubStream(captured, deps.makeScrubber(deps.root, deps.machine ?? {}), deps.root);
    return { text: scrubbed.text, withheld: scrubbed.withheld };
  };
  const out = tail(ran.stdout), err = tail(ran.stderr);
  const started = Math.round(ran.started_ms), finished = Math.max(Math.round(ran.finished_ms), started);
  const exitStatus = ran.timed_out ? null : (Number.isInteger(ran.exit_status) ? ran.exit_status : null);
  const passed = exitStatus === 0 && !ran.timed_out;
  const exitCode = passed ? 0 : 1;
  const queued = lock?.queued_ms ?? 0;
  const request = writeRequest(deps, taskPath, { ...entryBase, status: passed ? 'passed' : 'failed', exit_code: exitCode, exit_status: exitStatus, duration_ms: finished - started,
    queued_ms: queued, waited_ms: 0, finished_at: new Date(now()).toISOString() });
  return { output: { kind: FOCUSED_KIND, configured: true, command_id: commandId, argv_sha256: argvHash, exclusive_group: group, outcome: passed ? 'passed' : 'failed',
    exit_status: exitStatus, timed_out: Boolean(ran.timed_out), duration_ms: finished - started, queued_ms: queued, stdout_tail: out.text, stderr_tail: err.text,
    request_path: request, note: 'verify focused never writes verification evidence and never satisfies a gate' }, exitCode };
}
const defaultAlive = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};
