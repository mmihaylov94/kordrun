// Verification coordination helpers (issue #22, plan revision 2). Pure or dependency-injected helpers shared by verify run
// (verify-run.mjs) and the recorder (task-record.mjs). This module imports neither of them; the verification modules that
// verify focused and verify stats need are imported lazily, so the recorder loads only this file.
//
// Files: evidence/requests/NNNNNN.json (one request entry per configured verify run / verify focused call, exclusive
// numbering), evidence/NNN-run/joins/<token>.json (a request that joined an active run with the same request key),
// evidence/NNN-coordination.json (written by verify run under the publication lock). Resource locks live outside the task:
// <git-dir of the worktree>/kordrun/resource-locks/<group>.lock (plugin-runtime supplies the directory).
import { createHash } from 'node:crypto';
import {
  closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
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
//
// F001/RF1, stale-lock recovery: a recoverer never moves or removes a lock other than the instance it judged stale, and a live
// lock is never moved or exposed as free. An instance is identified by its token, or (unreadable content) by its file identity
// (device, inode or file index, creation time). Recovery of an instance is serialized by a guard chain next to the lock,
// `<lock>.break-<hash of the instance key>-<k>` for k = 1, 2, ...: each guard is created atomically and exclusively (a fully
// written temporary file hard-linked into place) and names its recoverer (pid, token, platform, host). A recoverer takes the
// first free k after judging every existing lower guard ended (same platform and host, and its PID dead or our own); a live
// guard blocks, and a guard from another host or platform or with unreadable content blocks too (fails closed). Under its
// guard the recoverer reads the lock again and moves it aside and deletes it only while it is still the judged instance. A
// guard is never removed while its instance can still be removed: a recoverer that could not remove the instance releases only
// its own guard, so the lower, ended guards keep the chain exclusive, and the chain is deleted only once the instance is gone
// or valid (it can never come back). So at most one live recoverer acts on an instance, and only on that instance.
// A new lock is written into an exclusively created file and then confirmed under the guard chain of that file's identity
// before it counts as held: an empty lock judged unreadable (stale after 5 s) while its creator was stalled between creating and
// writing it is therefore either removed (its creator then sees the lock gone and retries) or kept, never both removed and held.
// A lock whose file identity cannot be checked (a stat error) is never judged and never proof (N2): busy at the limit.
// Interruption: a recoverer killed while holding its guard leaves an ended guard, which the next recoverer skips (k + 1).
// Limits: a guard whose PID was reused by a live process blocks until that process ends (fails closed, like a lock holder with
// a reused PID). N9, theoretical: identity keys assume a file identity is not reused; a file system without creation times
// (birthtimeNs 0) that reuses an inode number while an earlier chain of the same key is only partly deleted could let two
// recoverers hold guards of one key at once. On a file system without hard links a guard is created by exclusive creation
// instead, so a recoverer killed between creating and writing it leaves an unreadable guard that blocks recovery of that lock
// until it is removed by hand. N4, unconfirmed: when a live recovery still blocks the confirmation of a new lock at the
// deadline, the call returns busy with holder_pid null and leaves its own unconfirmed lock file, which names the calling
// process and is recoverable once that process has ended. It is not removed: a blocking recoverer may be between its check
// and its rename, and a freed name could let that rename hit a third process's new lock.

/** The host hash every resource lock records (verify run and verify focused alike); null when the host name is unavailable. */
export function localHostHash() { try { return sha256('kordrun-host:' + hostname()).slice(0, 16); } catch { return null; } }

const RESOURCE_KIND = 'kordrun-resource-lock';
const GUARD_KIND = 'kordrun-resource-lock-guard';
const INVALID_STALE_MS = 5_000;
/** How long a call waits for a recovery in progress (a live guard), also when waitMs is 0. */
const GUARD_WAIT_MS = 5_000;
const GUARD_CHAIN_MAX = 64;
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Windows reserved device names (any case, with or without an extension) are never used as file names. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** A group name as a file name: kept when it is a plain, non-reserved name, otherwise hashed (never a path). */
const lockName = group => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(group) && !RESERVED.test(group) ? group : 'g-' + sha256(String(group)).slice(0, 32)) + '.lock';
/** The lock file read once: { missing } | { error } (unreadable now) | { invalid } (not a lock holder) | { holder }. */
function lockState(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) { return error?.code === 'ENOENT' ? { missing: true } : { error: true }; }
  try {
    const holder = JSON.parse(text);
    return holder?.kind === RESOURCE_KIND && Number.isSafeInteger(holder.pid) && typeof holder.token === 'string' ? { holder } : { invalid: true };
  } catch { return { invalid: true }; }
}
function readHolder(file) {
  const state = lockState(file);
  return state.missing ? null : state.holder ?? 'invalid';
}
const randomPart = () => Math.random().toString(36).slice(2, 10);
/** A file's identity: device, inode (file index on Windows) and creation time. */
const identityOfStat = stat => 'i-' + stat.dev + '-' + stat.ino + '-' + stat.birthtimeNs;
/** The identity of `file`, null when it does not exist, 'error' when it cannot be checked now. */
function identityOf(file) {
  try { return identityOfStat(statSync(file, { bigint: true })); } catch (error) { return error?.code === 'ENOENT' ? null : 'error'; }
}
/** Hard links unsupported by this file system (or not here): fall back to plain exclusive creation. */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EISDIR', 'EINVAL']);
/** The name prefix of the guard chain of one lock instance (key: 't-<token>' or a file identity). */
const chainPrefix = (file, key) => file + '.break-' + sha256(key).slice(0, 16) + '-';
const unlinkQuietly = path => { try { unlinkSync(path); } catch { /* gone already */ } };
/** Exclusive creation with its full content: a written temporary file hard-linked into place. -> 'created' | 'exists' | 'error' */
function createExclusive(path, text) {
  const temporary = path + '.tmp-' + process.pid + '-' + randomPart();
  try { writeFileSync(temporary, text, { flag: 'wx' }); } catch { return 'error'; }
  try {
    linkSync(temporary, path);
    return 'created';
  } catch (error) {
    if (error?.code === 'EEXIST') return 'exists';
    if (!NO_HARD_LINKS.has(error?.code)) return 'error';
    // No hard links: plain exclusive creation, so the content follows the creation (see the limits above).
    try { writeFileSync(path, text, { flag: 'wx' }); return 'created'; } catch (second) { return second?.code === 'EEXIST' ? 'exists' : 'error'; }
  } finally { unlinkQuietly(temporary); }
}
/** A guard: null (missing), 'error' (unreadable now), 'invalid' (not a guard) or the guard. */
function readGuard(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (error) { return error?.code === 'ENOENT' ? null : 'error'; }
  try {
    const guard = JSON.parse(text);
    return guard?.kind === GUARD_KIND && Number.isSafeInteger(guard.pid) ? guard : 'invalid';
  } catch { return 'invalid'; }
}
/**
 * Take a guard in the chain of `key`: the first free k after every existing lower guard was judged ended (same platform and
 * host, and its PID is ours or dead). -> { guard: path } | { blocked: { unverifiable } } (a live guard; a guard from another
 * host or platform or with unreadable content; or a file system error). Synchronous: no guard of this process is ever seen live.
 */
function takeGuard(file, key, self) {
  const prefix = chainPrefix(file, key);
  const text = JSON.stringify({ schema_version: 1, kind: GUARD_KIND, pid: self.pid, token: self.token, platform: self.platform, host_hash: self.hostHash,
    created_ms: Date.now() }) + '\n';
  for (let k = 1, vanished = 0; k <= GUARD_CHAIN_MAX; k++) {
    const path = prefix + k;
    const created = createExclusive(path, text);
    if (created === 'created') return { guard: path };
    if (created === 'error') return { blocked: { unverifiable: false } };
    const guard = readGuard(path);
    if (guard === null) {
      if (++vanished > GUARD_CHAIN_MAX) return { blocked: { unverifiable: false } };
      k--; // the chain was finished and deleted meanwhile: try this name again
      continue;
    }
    if (guard === 'error') return { blocked: { unverifiable: false } }; // being deleted, or briefly unreadable: look again
    if (guard === 'invalid' || (guard.platform ?? null) !== self.platform || (guard.host_hash ?? null) !== self.hostHash) return { blocked: { unverifiable: true } };
    if (guard.pid !== self.pid && self.alive(guard.pid) !== false) return { blocked: { unverifiable: false } };
  }
  return { blocked: { unverifiable: true } };
}
/** The names in the lock directory that start with `prefix`, never a lock file (a group name may contain dots). */
function siblingsWith(file, prefix) {
  try { return readdirSync(dirname(file)).filter(name => name.startsWith(prefix) && !name.endsWith('.lock')).map(name => join(dirname(file), name)); } catch { return []; }
}
/** Delete the whole guard chain of `key` (guards and temporary files): only once its instance is gone or valid for good. */
function deleteChain(file, key) { for (const path of siblingsWith(file, basename(chainPrefix(file, key)))) unlinkQuietly(path); }
/** Whether the lock file is provably still the judged instance: the same token, or the same file identity with content that is not a lock. */
function stillJudged(file, judged) {
  if (judged.token !== undefined) return lockState(file).holder?.token === judged.token;
  if (typeof judged.identity !== 'string' || !judged.identity.startsWith('i-')) return false; // N2: 'error' is never proof
  return identityOf(file) === judged.identity && lockState(file).invalid === true && identityOf(file) === judged.identity;
}
/**
 * Whether the judged instance is provably finished for good: gone (missing, or another lock or file at the path), or, for an
 * unreadable instance, now a valid lock (its content never changes back). An unreadable moment is not proof.
 */
function instanceFinished(file, judged) {
  if (judged.token !== undefined) {
    const state = lockState(file);
    return state.missing === true || (state.holder !== undefined && state.holder.token !== judged.token);
  }
  const identity = identityOf(file);
  if (identity === null) return true;
  if (identity === 'error') return false;
  return identity !== judged.identity || lockState(file).holder !== undefined;
}
/**
 * Remove a lock instance judged stale, under its guard and only while it is still that instance (moved aside, then deleted).
 * -> { progressed } (true: the instance is finished, whoever removed it) | { blocked: { unverifiable } }
 */
function breakResource(file, judged, self) {
  const taken = takeGuard(file, judged.key, self);
  if (!taken.guard) return taken;
  let gone = false;
  try {
    if (stillJudged(file, judged)) {
      const aside = file + '.stale-' + process.pid + '-' + Date.now().toString(36) + randomPart();
      try { renameSync(file, aside); } catch { /* not moved (in use): retried later */ }
      unlinkQuietly(aside);
    }
    gone = instanceFinished(file, judged);
  } finally {
    // Gone instances never come back, so their chain is finished; otherwise only our own guard is released.
    if (gone) deleteChain(file, judged.key); else unlinkQuietly(taken.guard);
  }
  return { progressed: gone };
}
/**
 * Create the lock file exclusively and write the holder into it. -> the new file's identity, or null when a lock exists.
 * Other errors are thrown, as before.
 */
function createLock(file, text) {
  let fd;
  try { fd = openSync(file, 'wx'); } catch (error) {
    if (error?.code === 'EEXIST') return null;
    throw error;
  }
  try {
    const identity = identityOfStat(fstatSync(fd, { bigint: true }));
    const data = Buffer.from(text);
    for (let at = 0; at < data.length;) at += writeSync(fd, data, at, data.length - at);
    return identity;
  } finally { closeSync(fd); }
}
/**
 * Confirm a newly created lock under the guard chain of its file identity, so no recoverer that judged it unreadable can
 * remove it after it counted as held. -> 'held' | 'lost' (removed meanwhile) | 'unconfirmed' (a recovery still blocks at the deadline)
 */
async function confirmLock(file, identity, self, deadline, pollMs, now) {
  for (;;) {
    const taken = takeGuard(file, identity, self);
    if (taken.guard) {
      if (lockState(file).holder?.token === self.token) {
        deleteChain(file, identity); // our file is valid for good: its chain can never act again
        return 'held';
      }
      if (instanceFinished(file, { identity })) {
        deleteChain(file, identity); // our file is gone: removed by a recoverer before it counted as held
        return 'lost';
      }
      unlinkQuietly(taken.guard); // unreadable at this moment: look again
    }
    const left = deadline - now();
    if (left <= 0) return 'unconfirmed';
    await sleep(Math.min(pollMs, Math.max(1, left)));
  }
}
/** After a lock is held: chains and moved-aside files of other instances are leftovers (those instances are gone for good). */
function sweepLeftovers(file, own) {
  const keep = basename(chainPrefix(file, 't-' + own));
  for (const path of [...siblingsWith(file, basename(file) + '.break-'), ...siblingsWith(file, basename(file) + '.stale-')]) {
    if (!basename(path).startsWith(keep)) unlinkQuietly(path);
  }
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
 * Recovery follows the RF1 rules above. waitMs 0 tries once, except that a recovery in progress (a live guard) is waited for
 * up to GUARD_WAIT_MS. -> { token, queued_ms } | { busy: { group, holder_pid, waited_ms, holder_unverifiable } }
 */
export async function acquireResource({ dir, group, pid, commandId, platform, hostHash, alive, waitMs, pollMs = 100, now = Date.now }) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, lockName(group));
  const started = now();
  const token = pid + '-' + started.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const self = { pid, token, platform: platform ?? null, hostHash: hostHash ?? null, alive };
  const guardDeadline = started + Math.max(waitMs ?? 0, GUARD_WAIT_MS);
  let invalidSince = null, invalidIdentity = null, holderPid = null, unverifiable = false;
  for (;;) {
    const identity = createLock(file, JSON.stringify({ schema_version: 1, kind: RESOURCE_KIND, pid, token, group, command_id: commandId ?? null,
      platform: platform ?? null, host_hash: hostHash ?? null, acquired_ms: now() }) + '\n');
    if (identity !== null) {
      const confirmed = await confirmLock(file, identity, self, guardDeadline, pollMs, now);
      if (confirmed === 'held') {
        sweepLeftovers(file, token);
        return { token, queued_ms: Math.max(0, now() - started) };
      }
      // 'unconfirmed': our file stays (it names this process, so it is recoverable once we have ended); never removed unguarded.
      if (confirmed === 'unconfirmed') return { busy: { group, holder_pid: null, waited_ms: Math.max(0, now() - started), holder_unverifiable: false } };
      continue; // 'lost': a recoverer removed it before it counted as held
    }
    const holder = readHolder(file);
    if (holder === null) continue;
    let judged = null, guarded = false;
    if (holder === 'invalid') {
      const seen = identityOf(file);
      if (seen === null) continue;
      holderPid = null;
      unverifiable = false;
      if (seen === 'error') {
        // N2: a file whose identity cannot be checked is an unreadable moment, never judged: the 5 s start over, busy at the limit.
        invalidSince = invalidIdentity = null;
      } else {
        if (seen !== invalidIdentity) { invalidIdentity = seen; invalidSince = now(); }
        if (now() - invalidSince >= INVALID_STALE_MS) judged = { key: seen, identity: seen };
      }
    } else {
      invalidSince = invalidIdentity = null;
      holderPid = holder.pid;
      unverifiable = holder.platform !== (platform ?? null) || holder.host_hash !== (hostHash ?? null);
      if (!unverifiable && holderEnded(holder, pid, alive)) judged = { key: 't-' + holder.token, token: holder.token };
    }
    if (judged) {
      const broken = breakResource(file, judged, self);
      if (broken.progressed) continue;
      if (broken.blocked) {
        // A live recovery in progress is waited for (it takes a few file operations); an unverifiable guard fails closed.
        guarded = !broken.blocked.unverifiable;
        unverifiable ||= broken.blocked.unverifiable;
      }
    }
    const waited = Math.max(0, now() - started);
    const limit = guarded ? guardDeadline - started : (waitMs ?? 0);
    if (waited >= limit) return { busy: { group, holder_pid: holderPid, waited_ms: waited, holder_unverifiable: unverifiable } };
    await sleep(Math.min(pollMs, Math.max(1, limit - waited)));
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
