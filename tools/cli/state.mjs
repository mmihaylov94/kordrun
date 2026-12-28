// Kordrun home: the installation state (installation.json) and the home lock (kordrun.lock).
// The home is a Kordrun-owned folder: --home, then KORDRUN_HOME, then the default (%LOCALAPPDATA%\Kordrun on Windows,
// $XDG_DATA_HOME/kordrun elsewhere). Messages name the lock as <kordrun-home>/kordrun.lock and never print a path.
// The lock reuses lockProcessSpace/sameProcessSpace from tools/workflow/task-record.mjs with the same algorithm as its
// task write lock (exclusive create, takeover only for a dead owner in the same process space through an exclusive claim
// file), but it is held across asynchronous work (health waits), so it is a separate implementation.
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { lockProcessSpace, sameProcessSpace } from '../workflow/task-record.mjs';
import { KordrunError, lockError } from './errors.mjs';
import { COMPAT } from './compat.mjs';

export const STATE_FILE = 'installation.json';
export const LOCK_FILE = 'kordrun.lock';
export const LOCK_LABEL = '<kordrun-home>/kordrun.lock';
const LOCK_KIND = 'kordrun-home-lock';
const CLAIM_KIND = 'kordrun-home-lock-takeover';
const MAX_STATE_BYTES = 4 * 1024 * 1024;

const set = value => typeof value === 'string' && value !== '';
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (reason, message, component) => { throw new KordrunError(reason, message, component); };

/** The default Kordrun home: %LOCALAPPDATA%\Kordrun (Windows) or $XDG_DATA_HOME/kordrun (default ~/.local/share/kordrun). */
export function defaultHome({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  if (platform === 'win32') {
    const local = set(env.LOCALAPPDATA) && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'Kordrun');
  }
  const data = set(env.XDG_DATA_HOME) && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
  return posix.join(data, 'kordrun');
}

/**
 * The Kordrun home: { dir, source: 'flag'|'KORDRUN_HOME'|'default' }. A relative --home is resolved against `cwd`;
 * KORDRUN_HOME must be absolute (usage otherwise). `platform` and `home` only shape the default.
 */
export function resolveHome({ flag, env = process.env, cwd = process.cwd(), platform = process.platform, home } = {}) {
  if (flag !== undefined) {
    if (!set(flag)) fail('usage', '--home must name a folder.');
    return { dir: resolve(cwd, flag), source: 'flag' };
  }
  if (set(env.KORDRUN_HOME)) {
    if (!isAbsolute(env.KORDRUN_HOME)) fail('usage', 'KORDRUN_HOME must be an absolute path.');
    return { dir: resolve(env.KORDRUN_HOME), source: 'KORDRUN_HOME' };
  }
  return { dir: defaultHome({ env, platform, ...(home ? { home } : {}) }), source: 'default' };
}

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

const invalid = detail => fail('state-invalid', 'installation.json in the Kordrun home is invalid (' + detail + '); nothing changed. Inspect it or restore it from a backup.');
const stringOrNull = value => value === null || set(value);

/**
 * installation.json of `home`, validated, or null when absent. Throws state-invalid for a malformed record and
 * management-schema-unsupported (component compat) for a record written by an incompatible Kordrun.
 */
export function readState(home) {
  const path = join(home, STATE_FILE);
  const stat = lstatOrNull(path);
  if (!stat) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) invalid('not a regular file');
  if (stat.size > MAX_STATE_BYTES) invalid('larger than 4 MiB');
  let state;
  try { state = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')); } catch { invalid('not valid JSON'); }
  if (!isPlainObject(state)) invalid('not a JSON object');
  if (state.kind !== 'kordrun-installation' || state.schema_version !== 1) invalid('not a Kordrun installation record');
  if (state.management_schema !== COMPAT.management_schema) {
    fail('management-schema-unsupported', 'The installation state uses management schema ' + (Number.isInteger(state.management_schema) ? state.management_schema : '<invalid>')
      + ', but this CLI supports only schema ' + COMPAT.management_schema + '. Nothing changed.', 'compat');
  }
  if (!stringOrNull(state.current)) invalid('current');
  if (!Array.isArray(state.previous) || !state.previous.every(set)) invalid('previous');
  if (!isPlainObject(state.releases)) invalid('releases');
  for (const [version, entry] of Object.entries(state.releases)) {
    if (!isPlainObject(entry) || !set(entry.release_hash) || !stringOrNull(entry.plugin_source_hash ?? null) || !stringOrNull(entry.collector_version ?? null)) invalid('releases.' + version);
    if (entry.tarball !== null && entry.tarball !== undefined && (!isPlainObject(entry.tarball) || !set(entry.tarball.file) || !set(entry.tarball.sha256))) invalid('releases.' + version + '.tarball');
  }
  if (state.current !== null && !Object.hasOwn(state.releases, state.current)) invalid('current is not in releases');
  if (!stringOrNull(state.config_home) || (state.config_home !== null && !isAbsolute(state.config_home))) invalid('config_home');
  if (state.collector !== null) {
    const c = state.collector;
    if (!isPlainObject(c) || !set(c.install_dir) || !isAbsolute(c.install_dir) || !set(c.data_dir) || !isAbsolute(c.data_dir) || !Number.isInteger(c.port)
      || !set(c.task_name) || !Array.isArray(c.task_candidates) || !c.task_candidates.every(set)) invalid('collector');
  }
  if (state.pending !== null) {
    const p = state.pending;
    if (!isPlainObject(p) || !set(p.id) || !['init', 'update', 'rollback', 'remove'].includes(p.action) || !Array.isArray(p.steps_done)
      || !stringOrNull(p.from) || !stringOrNull(p.to) || !isPlainObject(p.plugin) || !isPlainObject(p.collector)) invalid('pending');
  }
  if (!Array.isArray(state.history)) invalid('history');
  return state;
}

/** A new empty state record for `home` (not written). */
export function emptyState({ configHome = null, configHomeSource = null } = {}) {
  return {
    schema_version: 1, kind: 'kordrun-installation', management_schema: COMPAT.management_schema, current: null, previous: [], releases: {},
    config_home: configHome, config_home_source: configHomeSource, collector: null, pending: null, history: [],
  };
}

// Windows can briefly refuse a rename while a scanner holds the file; retry like scripts/plugin-package.mjs.
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { renameSync(from, to); return; } catch (error) {
      if (process.platform !== 'win32' || attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

/** Writes installation.json by atomic replace (temporary file in the home, then one rename). */
export function writeState(home, state) {
  const target = join(home, STATE_FILE);
  const temporary = join(home, '.' + STATE_FILE + '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
  try { renameWithRetry(temporary, target); } catch (error) { try { unlinkSync(temporary); } catch { /* gone */ } throw error; }
  return state;
}

/** Deletes installation.json (remove); absent is fine. */
export function deleteState(home) {
  try { unlinkSync(join(home, STATE_FILE)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// --------------------------------------------------------------------------------------------------
// Home lock
// --------------------------------------------------------------------------------------------------
const createExclusive = (path, content) => {
  try { writeFileSync(path, content, { encoding: 'utf8', flag: 'wx' }); return true; } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
};
const lockPid = info => (isPlainObject(info) && Number.isSafeInteger(info.pid) && info.pid > 0 ? info.pid : null);

// Preserve the distinction between an observed lock conflict and an I/O failure.
// Only acquisition is wrapped. Errors from the work under the lock pass through.
class HomeConflict extends Error {
  constructor(info, reason, code = null) {
    super(reason);
    this.pid = lockPid(info);
    this.code = code;
  }
}

function readLock(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) throw new HomeConflict(null, 'invalid-record');
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new HomeConflict(null, 'fs-error', error.code);
  }
  let info = null;
  try { info = JSON.parse(text); } catch { /* malformed or partly written: never reclaimed */ }
  return { text, info: isPlainObject(info) ? info : null };
}

// Only a matching schema and process space with ESRCH permits takeover.
function judgeLock(info) {
  if (!info || info.kind !== LOCK_KIND || info.schema_version !== 1 || !isPlainObject(info.process_space) || lockPid(info) === null) {
    return 'invalid-record';
  }
  const own = lockProcessSpace();
  if (own === null) return 'process-space-unknown';
  if (!sameProcessSpace(own, info.process_space)) return 'other-process-space';
  try { process.kill(info.pid, 0); return 'owner-alive'; } catch (error) {
    if (error?.code === 'ESRCH') return 'no-such-process';
    // EPERM protects the owner too, but cannot confirm the identity.
    return error?.code === 'EPERM' ? 'process-denied' : 'process-check-failed';
  }
}

const CHANGED = 'lock-changed';
function currentText(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) return null;
  try { return readFileSync(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function refuseExisting(path, facts) {
  facts.stage = 'owner-read';
  const again = readLock(path);
  facts.stage = 'owner-check';
  const reason = again === null ? CHANGED : judgeLock(again.info);
  return new HomeConflict(again?.info, reason === 'no-such-process' ? CHANGED : reason);
}

function takeOver(path, held, content, command, facts) {
  facts.recovery_attempted = true;
  facts.stage = 'home-takeover';
  const claim = path + '.takeover';
  const claimContent = JSON.stringify({ kind: CLAIM_KIND, schema_version: 1, command, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  if (!createExclusive(claim, claimContent)) {
    let stat = null;
    try { stat = lstatSync(claim); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat !== null && (!stat.isFile() || stat.size > 4096)) throw new HomeConflict(held.info, 'invalid-record');
    throw new HomeConflict(held.info, 'recovery-in-progress');
  }
  try {
    if (currentText(path) !== held.text) throw new HomeConflict(held.info, CHANGED);
    facts.stage = 'displacement';
    unlinkSync(path);
    facts.stage = 'exclusive-create';
    facts.publication++;
    if (!createExclusive(path, content)) throw refuseExisting(path, facts);
  } finally {
    try { if (readFileSync(claim, 'utf8') === claimContent) unlinkSync(claim); } catch { /* already gone */ }
  }
  return { pid: held.info.pid, created_at: held.info.created_at ?? null };
}

function acquire(path, content, command, facts) {
  if (createExclusive(path, content)) return null;
  facts.stage = 'owner-read';
  const held = readLock(path);
  if (held === null) {
    facts.stage = 'exclusive-create';
    facts.publication++;
    if (createExclusive(path, content)) return null;
    throw refuseExisting(path, facts);
  }
  facts.stage = 'owner-check';
  const reason = judgeLock(held.info);
  if (reason !== 'no-such-process') throw new HomeConflict(held.info, reason);
  return takeOver(path, held, content, command, facts);
}

// Never forward a native exception from a lock probe. The client, permissions
// and standalone handlers have different existing refusal reasons for I/O.
function ioRefusal(operation) {
  if (operation.startsWith('client-')) return { reason: 'client-failed', component: 'client' };
  if (operation.startsWith('permissions-')) return { reason: 'permissions-io-failed', component: 'permissions' };
  return { reason: 'unexpected' };
}

export function lockStat(path, scope, operation) {
  try { return lstatSync(path, { throwIfNoEntry: false }); } catch (error) {
    throw lockError(scope, operation, {
      stage: 'owner-stat', reason: 'fs-error', code: error?.code,
      recovery_attempted: false, blocked: false, unconfirmed: false, open_attempts: 0,
    }, ioRefusal(operation));
  }
}

function homeLockError(error, facts, operation) {
  const conflict = error instanceof HomeConflict;
  const reason = conflict ? error.message : 'fs-error';
  const blocked = facts.stage === 'home-takeover' || facts.stage === 'displacement';
  const verdict = blocked ? 'dead' : reason === 'owner-alive' ? 'live'
    : ['process-space-unknown', 'other-process-space', 'process-denied', 'process-check-failed'].includes(reason) ? 'unverifiable' : null;
  const options = conflict ? { pid: error.pid } : ioRefusal(operation);
  return lockError('management-home', operation, {
    ...facts, verdict, reason, owner_reason: blocked ? 'no-such-process' : verdict ? reason : null,
    code: error?.code, blocked, unconfirmed: false, open_attempts: 1,
  }, options);
}

/** The current lock holder for diagnostics (read-only): null, { invalid: true } or { pid, command, created_at }. */
export function readHomeLock(home) {
  try {
    const held = readLock(join(home, LOCK_FILE));
    if (held === null) return null;
    if (held.info === null) return { invalid: true };
    return { pid: lockPid(held.info), command: typeof held.info.command === 'string' ? held.info.command : null, created_at: held.info.created_at ?? null };
  } catch { return { invalid: true }; }
}

/** A coordinated CLI switch takes this same lock, including across provider changes. */
function refuseClientPending(home) {
  if (lstatOrNull(join(home, 'client-pending.json'))) {
    fail('pending-recovery', 'A client operation was interrupted. Run kordrun client recover before changing providers.', 'state');
  }
}

/**
 * Runs `fn({ staleLock })` (sync or async) under the exclusive home lock `<home>/kordrun.lock`; the home must exist.
 * A held, uncertain or invalid lock refuses at once with kordrun-locked (no waiting, no file age). A lock whose owner is
 * proven dead in the caller's own process space is taken over once, under `<home>/kordrun.lock.takeover`, and reported in
 * staleLock. The lock is released in finally, only while it still holds our bytes.
 */
export async function withHomeLock(home, command, fn, operation = command.replace(' ', '-')) {
  const path = join(home, LOCK_FILE);
  const content = JSON.stringify({ kind: LOCK_KIND, schema_version: 1, command, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  const facts = { stage: 'exclusive-create', publication: 1, recovery_attempted: false };
  let staleLock;
  try { staleLock = acquire(path, content, command, facts); } catch (error) { throw homeLockError(error, facts, operation); }
  try {
    if (command !== 'client') refuseClientPending(home);
    return await fn({ staleLock });
  } finally {
    try { if (readFileSync(path, 'utf8') === content) unlinkSync(path); } catch { /* already gone */ }
  }
}
