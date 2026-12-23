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
import { KordrunError } from './errors.mjs';
import { COMPAT } from './compat.mjs';

export const STATE_FILE = 'installation.json';
export const LOCK_FILE = 'kordrun.lock';
export const LOCK_LABEL = '<kordrun-home>/kordrun.lock';
const LOCK_KIND = 'kordrun-home-lock';
const CLAIM_KIND = 'kordrun-home-lock-takeover';
const MAX_STATE_BYTES = 4 * 1024 * 1024;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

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

function lockedError(info, reason) {
  const pid = lockPid(info);
  const since = pid !== null && typeof info.created_at === 'string' && ISO_INSTANT.test(info.created_at) ? ' since ' + info.created_at : '';
  const what = pid !== null && typeof info.command === 'string' && /^[a-z -]{1,40}$/.test(info.command) ? ' (kordrun ' + info.command + ')' : '';
  const holder = pid !== null ? 'process ' + pid + since + what : 'an unidentified process';
  const message = 'Another Kordrun lifecycle command ' + (reason ? 'may be' : 'is') + ' running (home lock held by ' + holder + '); nothing was changed.'
    + (reason ? ' This command cannot check that holder: ' + reason + '.' : '')
    + ' Retry when it has finished. If you are sure no Kordrun command is running for this home in any environment that shares it'
    + ' (another terminal, WSL distribution, container or machine), remove ' + LOCK_LABEL + ' (and ' + LOCK_LABEL + '.takeover if it exists) and retry.';
  return new KordrunError({ reason: 'kordrun-locked', component: 'state', message });
}

function readLock(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) throw lockedError(null, 'the lock path is not a small regular file (an invalid lock file)');
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw lockedError(null, 'the lock file cannot be read (an invalid lock file)');
  }
  let info = null;
  try { info = JSON.parse(text); } catch { /* malformed or partly written: never reclaimed */ }
  return { text, info: isPlainObject(info) ? info : null };
}

// { stale } only for a schema 1 record of our kind, in the caller's own process space, whose PID reports ESRCH.
function judgeLock(info) {
  if (info === null) return { reason: 'the lock record is not a JSON object (it may be malformed or partly written)' };
  if (info.kind !== LOCK_KIND || info.schema_version !== 1 || !isPlainObject(info.process_space) || lockPid(info) === null) {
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
    return { reason: 'its process could not be checked' };
  }
}

const CHANGED = 'the lock changed while this command was checking it';
function currentText(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.size > 4096) return null;
  try { return readFileSync(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function refuseExisting(path) {
  const again = readLock(path);
  const verdict = again === null ? { reason: CHANGED } : judgeLock(again.info);
  return lockedError(again?.info ?? null, verdict.stale ? CHANGED : verdict.reason ?? null);
}

function takeOver(path, held, content, command) {
  const claim = path + '.takeover';
  const claimContent = JSON.stringify({ kind: CLAIM_KIND, schema_version: 1, command, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  if (!createExclusive(claim, claimContent)) {
    let stat = null;
    try { stat = lstatSync(claim); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat !== null && (!stat.isFile() || stat.size > 4096)) throw lockedError(held.info, 'the takeover claim path is not a small regular file (an invalid claim file)');
    throw lockedError(held.info, 'another Kordrun command is taking over this lock');
  }
  try {
    if (currentText(path) !== held.text) throw lockedError(held.info, CHANGED);
    unlinkSync(path);
    if (!createExclusive(path, content)) throw refuseExisting(path);
  } finally {
    try { if (readFileSync(claim, 'utf8') === claimContent) unlinkSync(claim); } catch { /* already gone */ }
  }
  return { pid: held.info.pid, created_at: held.info.created_at ?? null };
}

function acquire(path, content, command) {
  if (createExclusive(path, content)) return null;
  const held = readLock(path);
  if (held === null) {
    if (createExclusive(path, content)) return null;
    throw refuseExisting(path);
  }
  const verdict = judgeLock(held.info);
  if (!verdict.stale) throw lockedError(held.info, verdict.reason ?? null);
  return takeOver(path, held, content, command);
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
export async function withHomeLock(home, command, fn) {
  const path = join(home, LOCK_FILE);
  const content = JSON.stringify({ kind: LOCK_KIND, schema_version: 1, command, pid: process.pid, process_space: lockProcessSpace(),
    created_at: new Date().toISOString(), token: randomUUID() }) + '\n';
  const staleLock = acquire(path, content, command);
  try {
    if (command !== 'client') refuseClientPending(home);
    return await fn({ staleLock });
  } finally {
    try { if (readFileSync(path, 'utf8') === content) unlinkSync(path); } catch { /* already gone */ }
  }
}
