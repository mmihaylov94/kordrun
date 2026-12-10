#!/usr/bin/env node
// Background Claude token collector: a portable supervisor/worker core plus the install/status CLI.
// Library functions take explicit paths; only main() resolves default locations, and it refuses them
// (and non-test task names) under the test guard (KORDRUN_REQUIRE_OVERRIDES=1 or DAYFLOW_REQUIRE_OVERRIDES=1).
// Locations resolve through machine-local.mjs (flag, KORDRUN_* then DAYFLOW_* environment, machine-local file,
// then the default, which keeps the legacy Dayflow location while only it exists). Never prints settings values
// or payloads. It never migrates, copies or moves a store, and it never replaces a legacy-named collector task.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync, chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync,
  rmdirSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { SERVICE, SERVICE_IDENTITIES, startServer } from './agent-audit.mjs';
import { LAYOUT_VERSION, listWorktrees, openStore, pathKey } from './audit-store.mjs';
import { applyRevert, applySetup, PENDING_UPDATE_WARNING, telemetryStatus } from './claude-settings.mjs';
import {
  LEGACY_TASK_NAMES, NORMAL_LAST_RESULTS, TEST_PREFIX, candidateTaskNames, createScheduler, hiddenLauncher, taskXml,
} from './collector-windows.mjs';
import {
  STORE_ERROR_CODES, insideRealDefault, pathWithin, requireOverridesGuard, resolveAuditDataDir, resolveMachineDir,
} from './machine-local.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const APP_DIR = dirname(SCRIPT);
// machine-local.mjs and config-json.mjs are imported by agent-audit.mjs, so an installed copy needs them too.
const APP_FILES = ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'config-json.mjs', 'machine-local.mjs'];
/** The files an installed collector consists of (its `app/` folder); collectorVersion hashes exactly these. */
export const COLLECTOR_APP_FILES = Object.freeze([...APP_FILES]);
const GUARD_TEXT = 'KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES is 1';
const AUDIT_VARIABLES = 'KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME';
/** F-05: the base of every collector version string (`1.1.0+<hash12>`); 1.0.0 hashed raw bytes. */
export const COLLECTOR_BASE_VERSION = '1.1.0';
/** The crash-recovery marker of a collector switch, inside the install directory. */
export const SWITCH_MARKER = 'install.previous.json';
/** F001: the app copies Kordrun creates in an install directory; inside them only COLLECTOR_APP_FILES are owned. */
export const COLLECTOR_APP_DIRS = Object.freeze(['app', 'app.new', 'app.old', 'app.failed']);
// The temporary files writeTemporary leaves behind after a crash (a dot, a random UUID, .tmp).
const OWNED_TEMP = /^\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

/**
 * F001: whether a top-level entry of a collector install directory is one Kordrun owns and may delete. `stat` is the
 * entry's lstat; a link (symbolic link or junction) is never owned. Owned: the COLLECTOR_APP_DIRS folders, and
 * install.json, SWITCH_MARKER and writeTemporary leftovers as regular files.
 */
export function isOwnedInstallEntry(name, stat) {
  if (!stat || stat.isSymbolicLink()) return false;
  if (COLLECTOR_APP_DIRS.includes(name)) return stat.isDirectory();
  if (name === 'install.json' || name === SWITCH_MARKER || OWNED_TEMP.test(name)) return stat.isFile();
  return false;
}

/** F001: whether an entry inside an owned app copy is a collector file Kordrun may delete (`stat` is its lstat). */
export function isOwnedAppFile(name, stat) {
  return Boolean(stat) && !stat.isSymbolicLink() && stat.isFile() && COLLECTOR_APP_FILES.includes(name);
}

/**
 * F001: the entries of an install directory that Kordrun does not own, as relative names with `/` (`notes.txt`,
 * `app/extra.txt`); [] when the directory does not exist, ['.'] when the path exists but is not a directory.
 */
export function foreignInstallEntries(installDir) {
  let top;
  try { top = statSync(installDir); } catch {
    try { lstatSync(installDir); } catch { return []; } // absent
    return ['.']; // a dangling link
  }
  if (!top.isDirectory()) return ['.'];
  const foreign = [];
  for (const name of readdirSync(installDir)) {
    let stat = null;
    try { stat = lstatSync(join(installDir, name)); } catch { /* vanished */ continue; }
    if (!isOwnedInstallEntry(name, stat)) { foreign.push(name); continue; }
    if (!stat.isDirectory()) continue;
    for (const inner of readdirSync(join(installDir, name))) {
      let innerStat = null;
      try { innerStat = lstatSync(join(installDir, name, inner)); } catch { continue; }
      if (!isOwnedAppFile(inner, innerStat)) foreign.push(name + '/' + inner);
    }
  }
  return foreign;
}
/**
 * How long a restore waits for the previous collector to report healthy (review m8). It is independent of the
 * caller's start wait (`--wait-seconds`): a restore that gives up too early leaves the service down (exit 6), so it
 * waits RESTORE_WAIT_MS by default; an injected `restoreWaitMs` is clamped to 1 s .. RESTORE_WAIT_MAX_MS.
 */
export const RESTORE_WAIT_MS = 30000;
export const RESTORE_WAIT_MAX_MS = 120000;
export const restoreWaitOf = value => (Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 1000), RESTORE_WAIT_MAX_MS) : RESTORE_WAIT_MS);
const DEFAULT_PORT = 4320;
const GUARDED_PORTS = new Set([4319, 4320]); // the live manual receiver and the real collector default
const MIN_NODE_MAJOR = 22;
const SWEEP_MS = 60000;
const HEARTBEAT_MS = 5000;
const LOG_LIMIT = 1024 * 1024;
const CONTROL_HEADER = 'x-dayflow-control-token';
const TEST_TASK_LIFETIME_MS = 110 * 60 * 1000; // EndBoundary stays within now+2h (plan 003 I2)

export const EXIT = Object.freeze({
  OK: 0, ERROR: 1, NOT_INSTALLED: 2, STOPPED_OR_UNHEALTHY: 3, PORT_CONFLICT: 3, LAYOUT_MISMATCH: 4,
});

const sleep = ms => new Promise(accept => setTimeout(accept, ms));
const sha = value => createHash('sha256').update(value).digest('hex');
const fail = (message, code) => Object.assign(new Error(message), { code });
const iso = ms => new Date(ms).toISOString();

/** Stable per-data-directory identity: sha256 of the canonical path key, 20 hex characters. */
export function dataDirId(dataDir) {
  return sha(pathKey(dataDir)).slice(0, 20);
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// F-05 canonical text: valid UTF-8 loses a leading BOM and CRLF becomes LF; anything else is hashed as raw bytes, so
// a corrupt file never hashes like a valid one (the UTF-8 encoding of a string is always valid UTF-8).
function canonicalBytes(bytes) {
  let text;
  try { text = strictUtf8.decode(bytes); } catch { return bytes; }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
}

/**
 * F-05 collector identity `1.1.0+<hash12>`: sha256 over `name NUL canonical-text NUL` for every app file in
 * COLLECTOR_APP_FILES order, read from `dir` (default: next to this script). Line endings and a BOM do not change it;
 * a missing file throws code `collector-files-missing` (never skipped).
 */
export function collectorVersion(dir = APP_DIR) {
  const hash = createHash('sha256');
  const missing = [];
  for (const name of APP_FILES) {
    let bytes;
    try { bytes = readFileSync(join(dir, name)); } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) { missing.push(name); continue; }
      throw error;
    }
    hash.update(name + '\0').update(canonicalBytes(bytes)).update('\0');
  }
  if (missing.length) throw fail('Collector files are missing: ' + missing.join(', ') + '.', 'collector-files-missing');
  return COLLECTOR_BASE_VERSION + '+' + hash.digest('hex').slice(0, 12);
}

/** collectorVersion, or null when files are missing (status and diagnostics never throw for it). */
function versionOrNull(dir) {
  try { return collectorVersion(dir); } catch (error) { if (error.code === 'collector-files-missing') return null; throw error; }
}

/** Backoff 1, 2, 4 ... 60 s for crashes in the last 5 minutes; more than 5 such crashes gives up. */
export function restartDelay(crashTimes, now) {
  const recent = crashTimes.filter(time => now - time <= 5 * 60 * 1000 && time <= now).length;
  if (recent > 5) return 'give-up';
  return Math.min(60000, 1000 * 2 ** Math.max(0, recent - 1));
}

// --------------------------------------------------------------------------------------------------
// Small file helpers (collector directory inside an existing data directory)
// --------------------------------------------------------------------------------------------------
const collectorDir = dataDir => join(dataDir, 'collector');
const lockFile = dataDir => join(collectorDir(dataDir), 'instance.lock');
const tokenFile = dataDir => join(collectorDir(dataDir), 'control.token');
const recordFile = dataDir => join(collectorDir(dataDir), 'telemetry-setup.json');

function ensureCollectorDir(dataDir) {
  const dir = collectorDir(dataDir);
  if (!existsSync(dir)) {
    try { mkdirSync(dir); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) throw new Error('The collector directory must be a real directory.');
  return dir;
}

function writeTemporary(dir, text) {
  const temporary = join(dir, '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, text, { flag: 'wx', mode: 0o600 });
  return temporary;
}

function replaceFile(path, text) {
  const temporary = writeTemporary(dirname(path), text);
  try { renameSync(temporary, path); } catch (error) { try { unlinkSync(temporary); } catch { /* gone */ } throw error; }
}

function readSmallJson(path, limit = 64 * 1024) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) return { invalid: true };
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? null : { invalid: true };
  }
}

const readLock = dataDir => readSmallJson(lockFile(dataDir));

// Lock reads separate "unknown" I/O failures (EPERM/EBUSY/EACCES on Windows) from corrupt content.
// Returns { state: 'missing' | 'io' | 'corrupt' } or { state: 'ok', lock, text }.
function readLockState(path) {
  let text;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) return { state: 'corrupt' };
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return error.code === 'ENOENT' ? { state: 'missing' } : { state: 'io', code: error.code };
  }
  try {
    const lock = JSON.parse(text);
    return lock && typeof lock === 'object' && !Array.isArray(lock) ? { state: 'ok', lock, text } : { state: 'corrupt' };
  } catch { return { state: 'corrupt' }; }
}

// Publishes a complete file only if `path` does not exist (a hard link never exposes a half-written lock).
function publishExclusive(path, text) {
  const temporary = writeTemporary(dirname(path), text);
  try {
    linkSync(temporary, path);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    try { unlinkSync(temporary); } catch { /* removed with the directory */ }
  }
}

function readToken(dataDir) {
  try { return readFileSync(tokenFile(dataDir), 'utf8').trim() || null; } catch { return null; }
}

function tokenMatches(expected, given) {
  if (typeof expected !== 'string' || typeof given !== 'string') return false;
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Rotating log, 2 x 1 MB, no payloads. Never creates the data directory. */
function log(dataDir, message) {
  try {
    const dir = collectorDir(dataDir);
    if (!existsSync(dir)) return;
    const file = join(dir, 'collector.log');
    try { if (statSync(file).size > LOG_LIMIT) renameSync(file, file + '.1'); } catch { /* first line or rotated meanwhile */ }
    appendFileSync(file, `${new Date().toISOString()} pid=${process.pid} ${message}\n`);
  } catch { /* logging never breaks the collector */ }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// --------------------------------------------------------------------------------------------------
// Health probe and control requests (no keep-alive, so CLI commands exit promptly)
// --------------------------------------------------------------------------------------------------
function httpJson({ port, method = 'GET', path, headers = {}, timeoutMs = 1000 }) {
  return new Promise(accept => {
    let done = false, timer, req;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req?.destroy();
      accept(value);
    };
    req = request({ host: '127.0.0.1', port, path, method, agent: false, headers: { connection: 'close', ...headers } }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > 65536) finish(null); else chunks.push(chunk); });
      response.on('end', () => {
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
        finish({ status: response.statusCode, body });
      });
      response.on('error', () => finish(null));
    });
    req.on('error', () => finish(null));
    timer = setTimeout(() => finish(null), timeoutMs);
    req.end();
  });
}

/**
 * Our health document from 127.0.0.1:<port>, or null (closed, silent, foreign or not JSON). Both service
 * identities are accepted: kordrun-agent-audit (this code) and dayflow-agent-audit (existing installs).
 */
export async function probeHealth(port, { timeoutMs = 1000 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const result = await httpJson({ port, path: '/health', timeoutMs });
  return result?.status === 200 && SERVICE_IDENTITIES.includes(result.body?.service) ? result.body : null;
}

function portBusy(port) {
  return new Promise(accept => {
    const server = createNetServer();
    server.once('error', error => accept(error.code === 'EADDRINUSE'));
    server.listen(port, '127.0.0.1', () => server.close(() => accept(false)));
  });
}

// --------------------------------------------------------------------------------------------------
// Instance lock (plan 003 B1): live only by matching health or inside the grace window; else taken over.
// --------------------------------------------------------------------------------------------------
export async function acquireLock(dataDir, {
  instanceId, dataDirId: id, port, version, now = Date.now(), graceMs = 15000, probe = probeHealth,
} = {}) {
  const dir = ensureCollectorDir(dataDir);
  const path = join(dir, 'instance.lock');
  const info = {
    owner: 'supervisor', pid: process.pid, instance_id: instanceId, data_dir_id: id, version, port,
    started_at: iso(now), heartbeat_at: iso(now),
  };
  const text = at => JSON.stringify({ ...info, heartbeat_at: iso(at) }) + '\n';
  const wait = retryAfterMs => ({ status: 'wait', retryAfterMs });
  const handle = () => ({
    status: 'acquired', info, path,
    // false only when another instance's lock is in place; an unreadable lock is "unknown" and kept.
    async heartbeat(at = Date.now()) {
      const current = readLockState(path);
      if (current.state === 'io') return true;
      if (current.state === 'ok' && current.lock.instance_id !== instanceId) return false;
      if (current.state === 'missing') {
        try {
          if (publishExclusive(path, text(at))) return true;
        } catch { return true; } // transient; retry on the next beat
        const again = readLockState(path);
        return again.state !== 'ok' || again.lock.instance_id === instanceId;
      }
      try { replaceFile(path, text(at)); } catch { /* transient; retry on the next beat */ }
      return true;
    },
    async release() {
      const current = readLockState(path);
      if (current.state !== 'ok' || current.lock.instance_id !== instanceId) return false;
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      return true;
    },
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    if (publishExclusive(path, text(now))) return handle();
    const current = readLockState(path);
    if (current.state === 'missing') continue; // released meanwhile: publish again
    if (current.state === 'io') return wait(250); // unknown, never treated as stale
    if (current.state === 'ok') {
      const lock = current.lock;
      if (lock.instance_id === instanceId) return handle();
      if (Number.isInteger(lock.port) && lock.port > 0) {
        const health = await probe(lock.port, { timeoutMs: 1000 });
        if (health && health.instance_id === lock.instance_id && health.data_dir_id === lock.data_dir_id &&
            lock.data_dir_id === id) return { status: 'held', lock };
      }
      const last = Math.max(Date.parse(lock.started_at) || 0, Date.parse(lock.heartbeat_at) || 0);
      const age = now - last;
      if (age < graceMs) return wait(Math.max(1, Math.ceil(graceMs - age)));
    }
    // Stale or corrupt, whatever the PID is doing. Exclusive takeover: move the evaluated lock aside under a
    // unique name (only one acquirer can move it), confirm it is the lock we judged, then publish by link.
    const aside = join(dir, '.stale-' + randomUUID() + '.lock');
    try { renameSync(path, aside); } catch (error) {
      if (error.code === 'ENOENT') continue; // another acquirer moved it first: re-evaluate
      return wait(1000);
    }
    const moved = readLockState(aside);
    const same = current.state === 'corrupt' ? moved.state === 'corrupt' : moved.state === 'ok' && moved.text === current.text;
    if (!same) {
      // A fresh lock was published between our read and the move: put it back untouched.
      try { linkSync(aside, path); } catch { /* someone published again; theirs stays */ }
      try { unlinkSync(aside); } catch { /* best effort */ }
      return wait(250);
    }
    try { unlinkSync(aside); } catch { /* best effort */ }
    if (publishExclusive(path, text(now))) return handle();
    // EEXIST: another acquirer published first; the next iteration evaluates their lock.
  }
  return wait(250);
}

// --------------------------------------------------------------------------------------------------
// Worker: OTLP sink, health, control and sweep. Started only by the supervisor (IPC required).
// --------------------------------------------------------------------------------------------------
export async function runWorker({ dataDir, port, instanceId, version, supervisorPid }) {
  if (typeof process.send !== 'function') {
    process.stderr.write('The collector worker must be started by its supervisor.\n');
    return EXIT.ERROR;
  }
  let store;
  try { store = openStore(dataDir, { create: false }); } catch (error) {
    return error.code === 'LAYOUT_MISMATCH' ? EXIT.LAYOUT_MISMATCH : EXIT.ERROR;
  }
  if (!store) return EXIT.ERROR;
  const dir = store.dataDir;
  const id = dataDirId(dir);
  const token = readToken(dir);
  const startedAt = new Date().toISOString();
  const counters = { received_batches: 0, stored_events: 0, rejected_batches: 0, last_event_at: null };
  let storeCounts = null, lastSweep = null, receiver = null, stopping = false;
  const timers = [];
  const shutdown = async code => {
    if (stopping) return;
    stopping = true;
    for (const timer of timers) clearInterval(timer);
    setTimeout(() => process.exit(code), 2000).unref();
    try { await receiver?.close(); } catch { /* exiting anyway */ }
    process.exit(code);
  };
  const sweep = () => {
    try {
      const result = store.sweep({ now: Date.now() });
      lastSweep = { ...result, at: new Date().toISOString() };
      if (result.removed_sessions) {
        log(dir, `sweep removed ${result.removed_sessions} unknown sessions, ${result.removed_events} events, ${result.removed_bytes} bytes`);
      }
      // Store counts are refreshed only here (startup and each sweep); /health serves this cached copy.
      storeCounts = { ...store.diagnostics(), counted_at: new Date().toISOString() };
    } catch (error) { log(dir, 'sweep failed: ' + (error.code ?? error.name)); }
  };
  const control = async ({ method, url, headers }) => {
    if (url !== '/control/stop') return null;
    if (method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
    if (!tokenMatches(token, headers[CONTROL_HEADER])) return { status: 403, body: { error: 'Invalid control token.' } };
    log(dir, 'stop requested');
    setImmediate(() => {
      try { process.send({ type: 'stop' }, () => shutdown(EXIT.OK)); } catch { shutdown(EXIT.OK); }
    });
    return { status: 200, body: { stopping: true } };
  };
  const health = () => ({
    collector_version: version, instance_id: instanceId, data_dir_id: id, port: receiver?.port ?? port,
    pid: process.pid, supervisor_pid: supervisorPid, started_at: startedAt, ...counters,
    // Cached at startup and each sweep (no directory walk per request); may lag new sessions by up to a sweep.
    unknown_sessions: storeCounts?.unknown_sessions ?? null, store: storeCounts, last_sweep: lastSweep,
  });
  const sink = event => {
    store.writeEvent(event);
    counters.stored_events++;
    counters.last_event_at = new Date().toISOString();
  };
  try {
    receiver = await startServer({ port, sink, health, control });
  } catch (error) {
    if (error.code !== 'EADDRINUSE') { log(dir, 'listen failed: ' + (error.code ?? error.name)); return EXIT.ERROR; }
    const other = await probeHealth(port, { timeoutMs: 1000 });
    if (other && other.data_dir_id === id) { log(dir, `port ${port} already served for this data directory`); return EXIT.OK; }
    log(dir, `port ${port} is held by another process`);
    return EXIT.PORT_CONFLICT;
  }
  receiver.server.on('request', (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/logs') return;
    res.once('finish', () => { if (res.statusCode === 200) counters.received_batches++; else counters.rejected_batches++; });
  });
  process.on('disconnect', () => shutdown(EXIT.OK));
  timers.push(setInterval(() => { if (!alive(supervisorPid)) shutdown(EXIT.OK); }, HEARTBEAT_MS));
  sweep(); // startup sweep and cached counts, before the first request is served
  timers.push(setInterval(sweep, SWEEP_MS));
  log(dir, `worker listening on 127.0.0.1:${receiver.port}`);
  try { process.send({ type: 'ready', port: receiver.port }); } catch { /* disconnect handler exits */ }
  return new Promise(() => {}); // runs until shutdown() exits the process
}

// --------------------------------------------------------------------------------------------------
// Supervisor: owns the lock and the control token, restarts the worker with backoff.
// --------------------------------------------------------------------------------------------------
export async function supervise({ dataDir, port, version = collectorVersion(), script = SCRIPT, out = console.log, err = console.error } = {}) {
  let store;
  try { store = openStore(dataDir, { create: false }); } catch (error) {
    if (error.code !== 'LAYOUT_MISMATCH') throw error;
    err('The data directory layout is not supported by this collector (layout ' + LAYOUT_VERSION + ').');
    return EXIT.LAYOUT_MISMATCH;
  }
  if (!store) { err('The data directory does not exist; run install or register first.'); return EXIT.ERROR; }
  const dir = store.dataDir;
  const id = dataDirId(dir);
  const instanceId = randomUUID();
  let lock;
  for (let waits = 0; ; ) {
    lock = await acquireLock(dir, { instanceId, dataDirId: id, port, version });
    if (lock.status === 'acquired') break;
    if (lock.status === 'held') { out('Collector already running for this data directory (port ' + lock.lock.port + ').'); return EXIT.OK; }
    waits++;
    // A lock that never resolves (unreadable file, ACL problem) must leave a trace instead of hanging silently.
    if (waits % 5 === 0) log(dir, `instance lock not acquired after ${waits} consecutive waits; still retrying`);
    await sleep(lock.retryAfterMs);
  }
  replaceFile(tokenFile(dir), randomBytes(32).toString('hex') + '\n');
  log(dir, `supervisor started instance ${instanceId} version ${version} port ${port}`);
  let stopping = false, child = null, wake = null;
  const stop = () => {
    stopping = true;
    wake?.();
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
  };
  const signals = ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])];
  for (const signal of signals) process.on(signal, stop);
  const beat = setInterval(async () => {
    try { if (!(await lock.heartbeat())) { log(dir, 'instance lock now belongs to another instance; stopping'); stop(); } } catch { /* retry */ }
  }, HEARTBEAT_MS);
  const crashes = [];
  let code = EXIT.OK;
  try {
    out(`Collector ${version} on 127.0.0.1:${port}, data ${dir}`);
    while (!stopping) {
      child = spawn(process.execPath, [script, 'worker', '--data-dir', dir, '--port', String(port), '--instance', instanceId,
        '--version', version, '--supervisor', String(process.pid)], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      child.on('message', message => { if (message?.type === 'stop') stopping = true; });
      const result = await new Promise(accept => {
        child.once('error', () => accept(-1));
        child.once('exit', exitCode => accept(exitCode ?? -1));
      });
      if (stopping || result === EXIT.OK) break;
      if (result === EXIT.PORT_CONFLICT || result === EXIT.LAYOUT_MISMATCH) {
        err(result === EXIT.PORT_CONFLICT
          ? `Port ${port} is held by another process; reinstall with install --port <free port>.`
          : 'The data directory layout is not supported by this collector.');
        code = result;
        break;
      }
      crashes.push(Date.now());
      const delay = restartDelay(crashes, Date.now());
      if (delay === 'give-up') { log(dir, 'worker crashed more than 5 times in 5 minutes; giving up'); code = EXIT.ERROR; break; }
      log(dir, `worker exited with ${result}; restarting in ${delay} ms`);
      await new Promise(accept => { wake = accept; setTimeout(accept, delay); });
      wake = null;
    }
  } finally {
    clearInterval(beat);
    for (const signal of signals) process.off(signal, stop);
    await lock.release();
    log(dir, `supervisor exiting with ${code}`);
  }
  return code;
}

// --------------------------------------------------------------------------------------------------
// Process verification and stop (decision J0-5: never kill an unverified PID)
// --------------------------------------------------------------------------------------------------
function processDetails(pid, exec) {
  const script = [
    '$id = [int]$env:DAYFLOW_PID',
    '$p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"',
    'if (-not $p) { "null"; exit }',
    '$children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$id" | ForEach-Object { [string]$_.CommandLine })',
    '[pscustomobject]@{ commandLine = [string]$p.CommandLine; created = $p.CreationDate.ToUniversalTime().ToString("o"); children = $children } | ConvertTo-Json -Compress',
  ].join('\n');
  try {
    const text = String(exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, DAYFLOW_PID: String(pid) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })).trim();
    return text && text !== 'null' ? JSON.parse(text) : null;
  } catch { return null; }
}

/** The lock's PID is our supervisor if its health matches, or its command line runs the installed collector. */
export async function verifySupervisor(lock, { installDir, probe = probeHealth, exec = execFileSync, platform = process.platform } = {}) {
  if (!lock || lock.invalid || !Number.isInteger(lock.pid)) return false;
  const health = await probe(lock.port, { timeoutMs: 1000 });
  if (health && health.instance_id === lock.instance_id && health.data_dir_id === lock.data_dir_id &&
      health.supervisor_pid === lock.pid) return true;
  if (platform !== 'win32' || !installDir) return false;
  const details = processDetails(lock.pid, exec);
  if (!details) return false;
  if (!mentionsPath(details.commandLine, join(installDir, 'app', 'collector.mjs'), platform)) return false;
  const child = (details.children ?? []).some(line => line.includes(lock.instance_id));
  const created = Date.parse(details.created), started = Date.parse(lock.started_at);
  return child || (Number.isFinite(created) && Number.isFinite(started) && created <= started + 5000);
}

export async function collectorRunning(dataDir, port, probe = probeHealth) {
  const id = existsSync(dataDir) ? dataDirId(dataDir) : null;
  const health = await probe(port, { timeoutMs: 500 });
  if (health && id && health.data_dir_id === id) return true;
  const lock = existsSync(dataDir) ? readLock(dataDir) : null;
  if (!lock || lock.invalid) return false;
  const fresh = Date.now() - Math.max(Date.parse(lock.heartbeat_at) || 0, Date.parse(lock.started_at) || 0) < 15000;
  return fresh && alive(lock.pid);
}

/** Graceful stop by control token, then (after waitMs) a verified tree kill of the lock's supervisor. */
export async function stopInstance({ dataDir, port, installDir }, { probe = probeHealth, exec = execFileSync, platform = process.platform, waitMs = 10000 } = {}) {
  if (!existsSync(dataDir)) return { stopped: true, running: false };
  if (!(await collectorRunning(dataDir, port, probe))) return { stopped: true, running: false };
  const token = readToken(dataDir);
  const health = await probe(port, { timeoutMs: 1000 });
  if (token && health && health.data_dir_id === dataDirId(dataDir)) {
    await httpJson({ port, method: 'POST', path: '/control/stop', headers: { [CONTROL_HEADER]: token }, timeoutMs: 3000 });
  }
  const wait = async ms => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (!(await collectorRunning(dataDir, port, probe))) return true;
      await sleep(250);
    }
    return !(await collectorRunning(dataDir, port, probe));
  };
  if (await wait(waitMs)) return { stopped: true, method: 'control' };
  const lock = readLock(dataDir);
  if (!(await verifySupervisor(lock, { installDir, probe, exec, platform }))) return { stopped: false, reason: 'unverified-pid' };
  try {
    if (platform === 'win32') exec('taskkill.exe', ['/F', '/T', '/PID', String(lock.pid)], { windowsHide: true, stdio: 'ignore' });
    else process.kill(lock.pid, 'SIGTERM');
  } catch { /* already gone */ }
  return (await wait(5000)) ? { stopped: true, method: 'kill' } : { stopped: false, reason: 'still-running' };
}

// --------------------------------------------------------------------------------------------------
// Install records and checks
// --------------------------------------------------------------------------------------------------
export function readInstall(installDir) {
  const record = readSmallJson(join(installDir, 'install.json'));
  return record && !record.invalid && record.schema === 1 ? record : null;
}

function nodeCheck(nodePath, exec = execFileSync) {
  const result = { path: nodePath, exists: Boolean(nodePath) && existsSync(nodePath), version: null, ok: false };
  if (!result.exists) return result;
  try {
    result.version = String(exec(nodePath, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
  } catch { return result; }
  result.ok = Number(/^v(\d+)\./.exec(result.version)?.[1]) >= MIN_NODE_MAJOR;
  return result;
}

function gitInfo(dir, exec = execFileSync) {
  const git = args => String(exec('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
  try {
    const commit = git(['rev-parse', 'HEAD']);
    const dirty = git(['status', '--porcelain', '--', ...APP_FILES]).length > 0;
    return { source_commit: commit, source_dirty: dirty };
  } catch { return { source_commit: null, source_dirty: null }; }
}

function hasDayflowHook(root) {
  try {
    const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
    const text = JSON.stringify(settings.hooks ?? {});
    return text.includes('tools/workflow/agent-audit.mjs') && text.includes('"hook"');
  } catch { return false; }
}

const sameKey = (a, b) => typeof a === 'string' && typeof b === 'string' && pathKey(a) === pathKey(b);

/**
 * True when `text` (a task action or command line) contains `path` as a whole path: the match must start
 * the text or follow a quote/space, and end the text or be followed by a separator, quote or space, so
 * `...\collector2\...` never matches `...\collector`. Case-insensitive on win32.
 */
export function mentionsPath(text, path, platform = process.platform) {
  if (typeof text !== 'string' || typeof path !== 'string' || !path) return false;
  const fold = value => platform === 'win32' ? value.toLowerCase() : value;
  const haystack = fold(text);
  const needle = fold(platform === 'win32' ? win32.resolve(path) : resolve(path)).replace(/[\\/]+$/, '');
  for (let index = haystack.indexOf(needle); index >= 0; index = haystack.indexOf(needle, index + 1)) {
    const before = haystack[index - 1], after = haystack[index + needle.length];
    if ((before === undefined || /[\s"']/.test(before)) && (after === undefined || /[\\/\s"']/.test(after))) return true;
  }
  return false;
}
const mentions = (text, path) => mentionsPath(text, path);
const supportsService = (platform, scheduler) => platform === 'win32' || scheduler?.kind === 'systemd';

/**
 * The data directory the hook (agent-audit.mjs userStoreDir) and export resolve: KORDRUN_AUDIT_HOME, then
 * DAYFLOW_AUDIT_HOME, then the machine-local file, then the default. Under the guard only the environment (and
 * an explicitly located machine file) counts. null means hooks have no user store; { error: code } means the
 * hooks cannot resolve one (machine.env-conflict or other invalid input, two stores, or a split store).
 */
export function hookDataDir(env = process.env) {
  const resolved = hookResolution(env);
  return resolved.error ? { error: resolved.error } : resolved.dir;
}

// The same resolution as userStoreDir (agent-audit.mjs), with its source label: { dir, source } or { error }.
function hookResolution(env) {
  try {
    const { dir, source } = resolveAuditDataDir({ env });
    return { dir, source };
  } catch (error) {
    if (STORE_ERROR_CODES.includes(error.code)) return { error: error.code };
    throw error;
  }
}

function hookMismatch(dataDir, env) {
  const hook = hookResolution(env);
  if (hook.error) return { hook: null, source: null, error: hook.error };
  return hook.dir && sameKey(hook.dir, dataDir) ? null : { hook: hook.dir, source: hook.dir ? hook.source : null };
}

// Mismatch text names variables and source labels only, never a directory that came from the environment, the
// machine-local file or a default derived from the environment.
const mismatchText = mismatch => mismatch.error
  ? `no user store, because hooks cannot resolve one (${mismatch.error}: check ${AUDIT_VARIABLES}, the machine-local file and duplicate default stores)`
  : mismatch.hook ? `the directory resolved from ${mismatch.source} (${AUDIT_VARIABLES} if set, else the machine-local file or the default)`
  : `no user store because neither KORDRUN_AUDIT_HOME nor DAYFLOW_AUDIT_HOME is set`;

function taskUser(env = process.env) {
  if (env.USERDOMAIN && env.USERNAME) return env.USERDOMAIN + '\\' + env.USERNAME;
  return userInfo().username;
}

export function collectorTaskXml(config, { now = Date.now(), userId = taskUser(), systemRoot = process.env.SystemRoot || 'C:\\Windows' } = {}) {
  const launcher = hiddenLauncher({
    mode: 'conhost', nodePath: config.node_path, script: join(config.install_dir, 'app', 'collector.mjs'),
    args: ['run', '--config', join(config.install_dir, 'install.json')], systemRoot,
  });
  const test = config.task_name.startsWith(TEST_PREFIX);
  return taskXml({
    taskName: config.task_name, userId, command: launcher.command, args: launcher.args,
    workingDirectory: config.install_dir,
    description: 'Kordrun token collector: hidden per-user OTLP receiver installed by tools/workflow/collector.mjs.',
    restart: { kind: 'repetition', interval: 'PT5M' }, startBoundary: new Date(now),
    ...(test ? { endBoundary: new Date(now + TEST_TASK_LIFETIME_MS), deleteExpiredTaskAfter: 'PT0S' } : {}),
  });
}

/** Health of this data directory at `config.version`; managed installs also require the Kordrun service identity. */
// D021: the wait never ends on wall-clock time alone. When this process was stalled (a busy event loop, a suspended
// machine), the probe in flight times out and the deadline has passed without the collector being asked again; a
// healthy, just-started collector was then reported unhealthy and the caller restored (stopped) it. After the
// deadline one final probe with a generous timeout decides.
function createCollectorTask(scheduler, config, options) {
  scheduler.create(config.task_name, scheduler.kind === 'systemd' ? config : collectorTaskXml(config, options));
}

async function waitHealthy(config, probe, ms, { requireService = false } = {}) {
  const id = dataDirId(config.data_dir);
  const deadline = Date.now() + ms;
  const matches = health => Boolean(health && health.data_dir_id === id && health.collector_version === config.version &&
    (!requireService || health.service === SERVICE));
  for (;;) {
    const health = await probe(config.port, { timeoutMs: 1000 });
    if (matches(health)) return health;
    if (Date.now() > deadline) {
      if (ms <= 0) return null; // a single probe was asked for (ensureCollectorRunning's "already running?")
      const last = await probe(config.port, { timeoutMs: 3000 });
      return matches(last) ? last : null;
    }
    await sleep(250);
  }
}

// Removes the other candidate when its action points into our install directory (M8); warns otherwise.
function cleanupCandidates(scheduler, names, keep, installDir, warn) {
  for (const name of names) {
    if (name === keep) continue;
    const info = scheduler.query(name);
    if (!info.exists) continue;
    if (mentions(info.actionCommand, installDir)) { scheduler.disable(name); scheduler.remove(name); }
    else warn(`Task ${name} exists but does not run this install; it was left unchanged.`);
  }
}

// Windows can briefly refuse a rename while a scanner or a process that just ended still holds files: retry a bounded
// number of times on EPERM/EACCES/EBUSY, the same rule as scripts/plugin-package.mjs.
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { renameSync(from, to); return; } catch (error) {
      if (process.platform !== 'win32' || attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

const removeTree = path => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const writeJson = (path, value) => replaceFile(path, JSON.stringify(value, null, 2) + '\n');
// Error text for messages: the message of scheduler and file errors, never a stack.
const messageOf = error => String(error?.message ?? error?.code ?? error).split('\n')[0].slice(0, 300);
const ownTask = (scheduler, name, installDir) => {
  if (typeof name !== 'string' || !name) return false;
  const info = scheduler.query(name);
  return info.exists && mentions(info.actionCommand, installDir);
};

function installResult(fields) {
  return {
    code: EXIT.OK, outcome: 'refused', reason: null, message: null, failure: null, version: null, previous_version: null,
    healthy: false, restored_healthy: null, instance_id: null, started_at: null, ...fields,
  };
}

/** sha256 of each app file in `dir` (name -> hex); a missing file is null. */
function appHashes(dir) {
  return Object.fromEntries(APP_FILES.map(name => {
    try { return [name, sha(readFileSync(join(dir, name)))]; } catch { return [name, null]; }
  }));
}

// expectedFiles (a release manifest's collector.files) must name exactly the app files with these hashes.
function filesMatch(dir, expectedFiles) {
  if (!expectedFiles) return true;
  const names = Object.keys(expectedFiles).sort();
  if (names.join('\0') !== [...APP_FILES].sort().join('\0')) return false;
  const actual = appHashes(dir);
  return APP_FILES.every(name => actual[name] !== null && actual[name] === expectedFiles[name]);
}

/**
 * The restore of a collector switch (step 7 R2 D2), driven by the switch marker `record`:
 * disable, verified stop, rename app -> app.failed and app.old -> app, restore install.json, recreate the previous task,
 * enable, run, wait until the previous version is healthy, then delete app.failed and the marker. A failed step keeps the
 * marker for a later restore. Returns { healthy, version, instance_id, started_at, reason?, message? }.
 */
async function restoreFromMarker(installDir, record, deps) {
  const { scheduler, probe, exec, platform, now, warn, stopWaitMs } = deps;
  const restoreWaitMs = restoreWaitOf(deps.restoreWaitMs);
  const previous = record.previous;
  const target = record.target && typeof record.target === 'object' ? record.target : null;
  const requireService = record.managed === true;
  const app = join(installDir, 'app'), old = join(installDir, 'app.old'), failed = join(installDir, 'app.failed');
  const staged = join(installDir, 'app.new'), marker = join(installDir, SWITCH_MARKER);
  const failure = (reason, message) => ({ healthy: false, version: previous.version, instance_id: null, started_at: null, reason, message });
  try {
    // 1. Disable every task of ours (the target and the previous task run the same action path).
    const names = [...new Set([target?.task_name, previous.task_name].filter(Boolean))];
    for (const name of names) if (ownTask(scheduler, name, installDir)) scheduler.disable(name);
    // 2. Verified stop of whatever runs for the target and the previous location.
    const locations = [target, previous].filter(Boolean)
      .filter((entry, index, all) => all.findIndex(other => other.port === entry.port && sameKey(other.data_dir, entry.data_dir)) === index);
    for (const entry of locations) {
      if (typeof entry.data_dir !== 'string' || !Number.isInteger(entry.port)) continue;
      const stopped = await stopInstance({ dataDir: entry.data_dir, port: entry.port, installDir }, { probe, exec, platform, waitMs: stopWaitMs });
      if (!stopped.stopped) return failure('collector-stop-failed', 'The new collector could not be stopped (' + stopped.reason + ').');
    }
    // 3. Swap back when app/ is not the previous version: app.old then holds the previous copy (the renames started).
    // An app/ still at the previous version is kept as it is, even when a stale or partly removed app.old exists.
    if (versionOrNull(app) !== previous.version && existsSync(old)) {
      removeTree(failed);
      if (existsSync(app)) renameWithRetry(app, failed);
      renameWithRetry(old, app);
    }
    if (versionOrNull(app) !== previous.version) {
      return failure('previous-app-unavailable', 'The previous app/ files are not available at version ' + previous.version + '.');
    }
    removeTree(staged);
    // 4. install.json, 5. the previous task (its action path is unchanged, so an existing task of ours is still usable).
    writeJson(join(installDir, 'install.json'), previous);
    try { createCollectorTask(scheduler, previous, { now }); } catch (error) {
      if (!ownTask(scheduler, previous.task_name, installDir)) throw error;
      warn('The previous task could not be recreated (' + messageOf(error) + '); its existing definition runs this install and is used.');
    }
    if (target?.task_name && target.task_name !== previous.task_name && ownTask(scheduler, target.task_name, installDir)) scheduler.remove(target.task_name);
    // 6. enable, 7. run, 8. wait for the previous version.
    scheduler.enable(previous.task_name);
    scheduler.run(previous.task_name);
    const health = await waitHealthy(previous, probe, restoreWaitMs, { requireService });
    if (!health) return failure('restore-unhealthy', `The restored collector ${previous.version} did not report healthy within ${Math.round(restoreWaitMs / 1000)} s.`);
    // 9. Clean up (review n1: the previous collector is healthy, so a failed cleanup only warns).
    try { removeTree(failed); } catch (error) { warn('The previous collector runs again, but app.failed could not be removed (' + messageOf(error) + '); it is harmless and is replaced by the next switch.'); }
    try { rmSync(marker, { force: true }); } catch (error) {
      warn('The previous collector runs again, but ' + SWITCH_MARKER + ' could not be removed (' + messageOf(error) + '); delete it by hand before the next install or recover.');
    }
    return { healthy: true, version: previous.version, instance_id: health.instance_id ?? null, started_at: health.started_at ?? null };
  } catch (error) {
    return failure('restore-error', 'The restore stopped: ' + messageOf(error) + '.');
  }
}

/** The manual step for a switch marker path that is not a regular file (review n1, D029). */
export const MARKER_NOT_FILE_STEP = 'Inspect ' + SWITCH_MARKER + ' in the collector install directory (it is a folder or a link), remove it by hand, check that app/ and install.json name the same version, then run the command again.';

/** True when `<installDir>/install.previous.json` exists but is not a regular file (a folder or a link). Read-only. */
export function switchMarkerNotFile(installDir) {
  try { return !lstatSync(join(resolve(installDir), SWITCH_MARKER)).isFile(); } catch { return false; }
}

/** The switch marker of `installDir`: null when absent, { invalid: true } when unusable, else the record. */
function readSwitchMarker(installDir) {
  // Review n1: a marker path that is not a regular file (a folder, a link) is reported, never read or restored from.
  let stat = null;
  try { stat = lstatSync(join(installDir, SWITCH_MARKER)); } catch { /* absent or unreadable: readSmallJson decides */ }
  if (stat && !stat.isFile()) return { invalid: true, notFile: true };
  const record = readSmallJson(join(installDir, SWITCH_MARKER), 256 * 1024);
  if (record === null) return null;
  if (record.invalid || record.kind !== 'kordrun-collector-switch' || record.schema_version !== 1 || !record.previous ||
      typeof record.previous !== 'object' || record.previous.schema !== 1 || typeof record.previous.task_name !== 'string') return { invalid: true };
  return record;
}

/**
 * Restores an interrupted collector switch (a crash between the marker write and the cleanup) from
 * `<installDir>/install.previous.json`, with the R2 D2 restore order. deps: { scheduler, probe, exec, platform, now, warn,
 * restoreWaitMs (default RESTORE_WAIT_MS), stopWaitMs }. Returns { code, outcome: 'none'|'restored'|'restore-failed', version, healthy, instance_id,
 * started_at, reason?, message? }; 'none' when there is no marker. A failed restore keeps the marker. A marker path that is not a
 * regular file is refused before any change: code 1, outcome 'refused', reason marker-not-file.
 */
export async function restoreInterruptedSwitch(installDir, deps = {}) {
  const resolved = {
    scheduler: deps.scheduler ?? createScheduler(), probe: deps.probe ?? probeHealth, exec: deps.exec ?? execFileSync,
    platform: deps.platform ?? process.platform, now: deps.now ?? Date.now(), warn: deps.warn ?? console.error,
    restoreWaitMs: deps.restoreWaitMs, stopWaitMs: deps.stopWaitMs ?? 10000,
  };
  const dir = resolve(installDir);
  const record = readSwitchMarker(dir);
  const base = { code: EXIT.OK, outcome: 'none', version: null, healthy: false, instance_id: null, started_at: null, reason: null, message: null };
  if (record === null) return base;
  if (record.notFile) {
    // Refused before any change, with the manual step (review n1, D029: exit 1, not a failed restore).
    return { ...base, code: EXIT.ERROR, outcome: 'refused', reason: 'marker-not-file', message: SWITCH_MARKER + ' in the collector install directory is not a regular file (a folder or a link), so it cannot be a switch record; nothing was changed. ' + MARKER_NOT_FILE_STEP };
  }
  if (record.invalid) {
    return { ...base, code: 6, outcome: 'restore-failed', reason: 'marker-invalid', message: SWITCH_MARKER + ' is not a valid switch record; restore the previous install manually.' };
  }
  const restored = await restoreFromMarker(dir, record, resolved);
  if (!restored.healthy) return { ...base, code: 6, outcome: 'restore-failed', version: restored.version, reason: restored.reason, message: restored.message };
  return { ...base, outcome: 'restored', version: restored.version, healthy: true, instance_id: restored.instance_id, started_at: restored.started_at };
}

/**
 * Enables and runs the installed task once and waits until install.json's version is healthy (managed installs also
 * require the Kordrun service identity). Used by recovery to decide whether a switch finished. Returns
 * { installed, healthy, version, instance_id, started_at }.
 */
export async function ensureCollectorRunning(installDir, deps = {}) {
  const { scheduler = createScheduler(), probe = probeHealth, waitMs = 15000, recreate = false, now = Date.now() } = deps;
  const config = readInstall(resolve(installDir));
  if (!config) return { installed: false, healthy: false, version: null, instance_id: null, started_at: null };
  const requireService = deps.requireService ?? config.managed === true;
  let health = await waitHealthy(config, probe, 0, { requireService });
  if (!health && ownTask(scheduler, config.task_name, resolve(installDir))) {
    // recreate: write the task definition of install.json again (a finished switch interrupted before its recreate).
    if (recreate) createCollectorTask(scheduler, config, { now });
    scheduler.enable(config.task_name);
    scheduler.run(config.task_name);
    health = await waitHealthy(config, probe, waitMs, { requireService });
  } else if (health) {
    // Review n2: a collector that answers while its own task is disabled (a switch or stop interrupted after the disable)
    // would not start again after a reboot: enable the task, without running it a second time.
    const info = scheduler.query(config.task_name);
    if (info.exists && info.enabled === false && mentions(info.actionCommand, resolve(installDir))) scheduler.enable(config.task_name);
  }
  return { installed: true, healthy: Boolean(health), version: config.version, instance_id: health?.instance_id ?? null, started_at: health?.started_at ?? null };
}

/**
 * Installs, upgrades or keeps the per-user collector and reports a structured outcome (step 7 R2 section 2).
 * opts: { installDir, dataDir, dataDirSource?, port, settingsPath, candidates, legacyCandidates?, managed?,
 * requireService? (default: managed), expectedFiles? (name -> sha256 of the source files), expectedVersion? }.
 * dataDirSource labels where dataDir came from; a refusal echoes dataDir only when the caller passed it (no label, or
 * flag:--data-dir), otherwise it names the source.
 * deps: { scheduler, probe, exec, platform, now, out, warn, nodePath, nodeVersion, waitMs, stopWaitMs, sourceDir, env,
 * checkpoint(step), restoreWaitMs (the restore's health wait, RESTORE_WAIT_MS by default; independent of waitMs) }. checkpoint is called after the steps 'collector-stopped', 'app-renamed', 'install-json-replaced'
 * and 'collector-started'.
 * Upgrade order (R2 D2): stage and verify app.new, disable the managed task, verified stop, write install.previous.json,
 * rename app -> app.old and app.new -> app, replace install.json, recreate the task, enable, run, wait until healthy,
 * then remove the marker and app.old. A failed step or an unhealthy start restores the previous install
 * (restoreFromMarker). Returns { code, outcome: installed|unchanged|upgraded|restored|restore-failed|refused, reason,
 * message, failure, version, previous_version, healthy, restored_healthy, instance_id, started_at }. code: 0 healthy,
 * 1 refused (4 for a data layout mismatch), 3 installed or unchanged but not healthy, 5 restored, 6 restore failed.
 * A failing first install is rolled back and the error is thrown, as before.
 */
export async function installCollector(opts, deps = {}) {
  const {
    scheduler = createScheduler(), probe = probeHealth, exec = execFileSync, platform = process.platform,
    now = Date.now(), out = console.log, warn = console.error, nodePath = process.execPath,
    nodeVersion = process.version, waitMs = 15000, stopWaitMs = 10000, sourceDir = APP_DIR, env = process.env,
    checkpoint = () => {}, restoreWaitMs,
  } = deps;
  const managed = opts.managed === true;
  const requireService = opts.requireService ?? managed;
  const refuse = (reason, message, code = EXIT.ERROR) => { warn(message); return installResult({ code, outcome: 'refused', reason, message }); };
  if (!supportsService(platform, scheduler)) return refuse('collector-unsupported-platform', 'install supports Windows only; on other platforms run `collector.mjs run` under your service manager.');
  const mismatch = hookMismatch(resolve(opts.dataDir), env);
  if (mismatch) {
    const where = opts.dataDirSource && opts.dataDirSource !== 'flag:--data-dir' ? `the data directory from ${opts.dataDirSource}` : resolve(opts.dataDir);
    return refuse('collector-hook-mismatch', `Refusing to install: audit hooks would not find the data in ${where}. Hooks and export use ` +
      mismatchText(mismatch) +
      `. Omit --data-dir, or set a user-level ${AUDIT_VARIABLES} to this directory and restart Claude and VS Code first. Nothing was installed.`);
  }
  // A legacy-named collector task means an existing (Dayflow) install: replacing or upgrading it is a later
  // roadmap step, and a second collector must never start. Under the guard real task names are never queried.
  const legacyNames = opts.legacyCandidates ?? (requireOverridesGuard(env) || scheduler.kind === 'systemd' ? [] : LEGACY_TASK_NAMES);
  for (const name of legacyNames) {
    if (scheduler.query(name).exists) {
      return refuse('collector-legacy-task', `Refusing to install: the legacy collector task ${name} exists. Replacing or upgrading an existing collector is a later roadmap step (service upgrade); nothing was installed.`);
    }
  }
  if (Number(/^v(\d+)\./.exec(nodeVersion)?.[1]) < MIN_NODE_MAJOR) return refuse('node-unsupported', `Node ${MIN_NODE_MAJOR}+ is required (found ${nodeVersion}).`);
  for (const name of APP_FILES) if (!existsSync(join(sourceDir, name))) return refuse('collector-files-missing', 'Missing source file ' + name + '.');
  if (!filesMatch(sourceDir, opts.expectedFiles)) return refuse('content-changed', 'The collector source files differ from the release manifest; nothing was installed.');
  const version = collectorVersion(sourceDir);
  if (opts.expectedVersion && version !== opts.expectedVersion) return refuse('content-changed', `The collector source is version ${version}, not ${opts.expectedVersion}; nothing was installed.`);
  const installDir = resolve(opts.installDir);
  if (existsSync(join(installDir, '.git'))) return refuse('collector-in-git-checkout', 'Refusing to install into a git checkout.');
  // F001: a first install (no install record and no interrupted switch) needs a new or empty install directory; only
  // owned leftovers of an interrupted install (app copies with collector files, install.json, the marker, temporary
  // files) are allowed. Checked before the data directory is opened, so a refusal changes nothing.
  if (!readInstall(installDir) && !existsSync(join(installDir, SWITCH_MARKER))) {
    const foreign = foreignInstallEntries(installDir);
    if (foreign.length) {
      return refuse('collector-dir-not-empty', foreign[0] === '.'
        ? 'The collector install directory path exists but is not a directory; choose an empty or new directory. Nothing changed.'
        : `The collector install directory is not empty (${foreign.length} unrelated entries) and holds no collector install; choose an empty or new directory. Nothing changed.`);
    }
  }
  let store;
  try { store = openStore(resolve(opts.dataDir), { create: true }); } catch (error) {
    if (error.code === 'LAYOUT_MISMATCH') return refuse('incompatible-audit-layout', 'The data directory layout is not supported (layout ' + LAYOUT_VERSION + ').', EXIT.LAYOUT_MISMATCH);
    throw error;
  }
  ensureCollectorDir(store.dataDir);
  // An interrupted earlier switch is restored before anything else changes.
  if (existsSync(join(installDir, SWITCH_MARKER))) {
    const restored = await restoreInterruptedSwitch(installDir, { scheduler, probe, exec, platform, now, warn, restoreWaitMs, stopWaitMs });
    if (restored.outcome === 'refused') return refuse(restored.reason, restored.message); // marker-not-file: nothing changed, code 1
    if (restored.outcome !== 'restored') {
      const message = 'An interrupted collector switch could not be restored (' + (restored.message ?? restored.reason) + '); nothing else was changed. ' +
        'Manual recovery: stop the task, put app.old back as app, copy ' + SWITCH_MARKER + ' "previous" into install.json, then start.';
      warn(message);
      return installResult({ code: 6, outcome: 'restore-failed', reason: restored.reason, message, version: restored.version, restored_healthy: false });
    }
    warn(`An interrupted collector switch was restored to ${restored.version}.`);
  }
  const chosen = opts.candidates.at(-1), alternatives = opts.candidates.slice(0, -1);
  const config = {
    schema: 1, version, ...(managed ? { source_commit: null, source_dirty: null } : gitInfo(sourceDir, exec)), node_path: nodePath, node_version: nodeVersion,
    port: opts.port, data_dir: store.dataDir, install_dir: installDir, task_name: chosen, task_candidates: [...opts.candidates],
    settings_path: opts.settingsPath ?? null, installed_at: new Date(now).toISOString(), ...(managed ? { managed: true } : {}),
  };
  if (config.source_dirty) warn('Warning: installing from a working tree with uncommitted collector changes.');
  const app = join(installDir, 'app'), staged = join(installDir, 'app.new'), old = join(installDir, 'app.old');
  const failedCopy = join(installDir, 'app.failed'), marker = join(installDir, SWITCH_MARKER), installFile = join(installDir, 'install.json');
  const previous = readInstall(installDir);
  const same = previous && previous.version === version && previous.port === config.port && sameKey(previous.data_dir, config.data_dir) &&
    previous.task_name === chosen && previous.node_path === nodePath && versionOrNull(app) === version;
  if (same) {
    if (!scheduler.query(chosen).exists) createCollectorTask(scheduler, previous, { now });
    cleanupCandidates(scheduler, alternatives, chosen, installDir, warn);
    scheduler.enable(chosen);
    scheduler.run(chosen);
    const health = await waitHealthy(previous, probe, waitMs, { requireService });
    out(`Collector ${version} is already installed${health ? ' and healthy' : ''} (task ${chosen}).`);
    const fields = { outcome: 'unchanged', version, previous_version: version, instance_id: health?.instance_id ?? null, started_at: health?.started_at ?? null };
    if (!health) { warn('The collector did not report healthy yet; run status.'); return installResult({ ...fields, code: EXIT.STOPPED_OR_UNHEALTHY }); }
    return installResult({ ...fields, healthy: true });
  }
  // Stage and verify the new copy (nothing running is touched yet).
  mkdirSync(installDir, { recursive: true });
  removeTree(staged);
  mkdirSync(staged);
  for (const name of APP_FILES) copyFileSync(join(sourceDir, name), join(staged, name));
  if (versionOrNull(staged) !== version || !filesMatch(staged, opts.expectedFiles)) {
    removeTree(staged);
    return refuse('content-changed', 'The staged collector copy differs from its source; nothing was changed.');
  }
  const done = health => {
    out(`Installed collector ${version} to ${installDir} (task ${chosen}, port ${config.port}, data ${config.data_dir}).`);
    out('Next: register each repository (collector.mjs register <repo>), run collector.mjs telemetry setup, then fully restart Claude and VS Code.');
    if (!health) warn('The collector did not report healthy within ' + Math.round(waitMs / 1000) + ' s; run status.');
  };

  if (!previous) {
    // First install: nothing to restore. A failure before the task exists is rolled back and rethrown.
    removeTree(old);
    const hadApp = existsSync(app);
    if (hadApp) renameWithRetry(app, old);
    try {
      renameWithRetry(staged, app);
      checkpoint('app-renamed');
      writeJson(installFile, config);
      checkpoint('install-json-replaced');
      createCollectorTask(scheduler, config, { now });
    } catch (error) {
      removeTree(app);
      removeTree(staged);
      if (hadApp) renameWithRetry(old, app);
      rmSync(installFile, { force: true }); // first install: status reports "not installed"
      throw error;
    }
    removeTree(old);
    cleanupCandidates(scheduler, alternatives, chosen, installDir, warn);
    scheduler.enable(chosen);
    scheduler.run(chosen);
    checkpoint('collector-started');
    const health = await waitHealthy(config, probe, waitMs, { requireService });
    done(health);
    return installResult({
      code: health ? EXIT.OK : EXIT.STOPPED_OR_UNHEALTHY, outcome: 'installed', version, healthy: Boolean(health),
      instance_id: health?.instance_id ?? null, started_at: health?.started_at ?? null,
    });
  }

  // Upgrade (or reconfiguration) of a running install, R2 D2 order.
  const previousTask = previous.task_name;
  const disabled = ownTask(scheduler, previousTask, installDir);
  if (disabled) scheduler.disable(previousTask);
  const stopped = await stopInstance({ dataDir: previous.data_dir, port: previous.port, installDir }, { probe, exec, platform, waitMs: stopWaitMs });
  if (!stopped.stopped) {
    removeTree(staged);
    if (disabled) { try { scheduler.enable(previousTask); } catch { /* reported below */ } }
    return refuse('collector-stop-failed', 'The previous collector could not be stopped (' + stopped.reason + '); nothing was changed.');
  }
  checkpoint('collector-stopped');
  // From the verified stop on, every step is inside the restore path (review MA1): the marker is written before any
  // cleanup, and any error (the marker write included) restores the previous install from the in-memory record.
  let switchError = null;
  try {
    writeJson(marker, { kind: 'kordrun-collector-switch', schema_version: 1, started_at: new Date(now).toISOString(), managed, previous, target: config });
    removeTree(old);
    removeTree(failedCopy);
    if (existsSync(app)) renameWithRetry(app, old);
    renameWithRetry(staged, app);
    checkpoint('app-renamed');
    writeJson(installFile, config);
    checkpoint('install-json-replaced');
    createCollectorTask(scheduler, config, { now });
    cleanupCandidates(scheduler, alternatives, chosen, installDir, warn);
    if (previousTask !== chosen && ownTask(scheduler, previousTask, installDir)) scheduler.remove(previousTask);
    scheduler.enable(chosen);
    scheduler.run(chosen);
    checkpoint('collector-started');
  } catch (error) { switchError = error; }
  const health = switchError ? null : await waitHealthy(config, probe, waitMs, { requireService });
  if (health) {
    // The marker goes first: a crash between the two leaves only a stale app.old, never a marker for a finished switch.
    // The new collector runs healthy: a failed cleanup is only reported (a stale app.old is harmless, see restoreFromMarker).
    try { rmSync(marker, { force: true }); } catch (error) {
      warn('The switch finished, but ' + SWITCH_MARKER + ' could not be removed (' + messageOf(error) + '); delete it before the next install or recover, which would otherwise restore ' + previous.version + '.');
    }
    try { removeTree(old); } catch (error) { warn('The switch finished, but app.old could not be removed (' + messageOf(error) + '); it is harmless and is replaced by the next switch.'); }
    done(health);
    return installResult({
      outcome: 'upgraded', version, previous_version: previous.version, healthy: true,
      instance_id: health.instance_id ?? null, started_at: health.started_at ?? null,
    });
  }
  const why = switchError ? 'the switch failed (' + messageOf(switchError) + ')'
    : `the new collector did not report healthy within ${Math.round(waitMs / 1000)} s`;
  warn(`Collector ${version} could not be started: ${why}; restoring ${previous.version}.`);
  const restored = await restoreFromMarker(installDir, { previous, target: config, managed }, { scheduler, probe, exec, platform, now, warn, restoreWaitMs, stopWaitMs });
  const fields = { version, previous_version: previous.version, failure: switchError ? 'switch-error' : 'health-timeout' };
  if (restored.healthy) {
    const message = `Collector ${version} could not be started (${why}); the previous collector ${previous.version} was restored and is healthy.`;
    warn(`The previous collector ${previous.version} was restored and is healthy.`);
    return installResult({ ...fields, code: 5, outcome: 'restored', message, restored_healthy: true, instance_id: restored.instance_id, started_at: restored.started_at });
  }
  const message = `Collector ${version} could not be started (${why}), and restoring ${previous.version} failed: ${restored.message} ` +
    `${SWITCH_MARKER} was kept. Manual recovery: stop the task, put app.old back as app if it exists, copy the "previous" record of ${SWITCH_MARKER} into install.json, then start; or run kordrun recover.`;
  warn(message);
  return installResult({ ...fields, code: 6, outcome: 'restore-failed', reason: restored.reason, message, restored_healthy: false });
}

/**
 * Installs or updates the per-user collector (the `collector.mjs install` command): installCollector with the
 * collector CLI's exit codes (0 healthy, 1 refused, failed or restored, 3 installed but unhealthy, 4 layout mismatch).
 */
export async function install(opts, deps = {}) {
  const result = await installCollector(opts, deps);
  if (result.outcome === 'restored' || result.outcome === 'restore-failed') return EXIT.ERROR;
  return result.code;
}

// --------------------------------------------------------------------------------------------------
// Status
// --------------------------------------------------------------------------------------------------
function projectListing(store) {
  return store.listProjects().map(project => ({
    project_id: project.project_id, common_dir: project.common_dir,
    worktrees: (() => { try { return listWorktrees(project.common_dir); } catch { return []; } })(),
  }));
}

const UNROUTED = 'sessions in these worktrees will be unknown and deleted after 24 h until they contain the collector-aware hook code';

function printProjects(projects, out) {
  for (const project of projects) {
    out(`  ${project.common_dir} (project ${project.project_id})`);
    for (const worktree of project.worktrees) out(`    [${worktree.routing ? 'routing' : 'no routing'}] ${worktree.root}`);
    const unrouted = project.worktrees.filter(worktree => !worktree.routing);
    if (unrouted.length) out(`    Warning: ${UNROUTED}: ${unrouted.map(worktree => worktree.root).join(', ')}`);
  }
}

export async function status(opts, deps = {}) {
  const { scheduler = createScheduler(), probe = probeHealth, exec = execFileSync, platform = process.platform, now = Date.now() } = deps;
  const config = opts.installed ?? null;
  const report = {
    installed: Boolean(config), install_dir: opts.installDir, checkout_version: versionOrNull(APP_DIR),
    installed_version: config?.version ?? null, app_version: null, app_changed: null, interrupted_switch: false,
    stale_install: null, source_commit: config?.source_commit ?? null,
    source_dirty: config?.source_dirty ?? null, node: null, task: null, port: config?.port ?? opts.port ?? null,
    data: null, health: null, healthy: false, port_conflict: false, telemetry: null, notes: [],
    capture: { batches_since_start: null, attributed_events: null, unknown_events: null, central_sync: 'not configured' },
  };
  if (config) {
    report.stale_install = config.version !== report.checkout_version;
    report.node = nodeCheck(config.node_path, exec);
    if (!report.node.exists) report.notes.push(`Node not found at ${config.node_path}; reinstall with the current Node.`);
    else if (!report.node.ok) report.notes.push(`Node ${MIN_NODE_MAJOR}+ is required at ${config.node_path} (found ${report.node.version ?? 'unknown'}).`);
    if (report.stale_install) report.notes.push('The installed copy differs from this checkout; rerun install to update it.');
    // F-05: the installed app/ files must still hash to the recorded version (an edited or partial copy is reported).
    // Only versions with the F-05 base can be recomputed; an older install (1.0.0+...) runs code without the check.
    const f05 = typeof config.version === 'string' && config.version.startsWith(COLLECTOR_BASE_VERSION + '+');
    if (opts.installDir && !f05) {
      report.notes.push('The installed collector ' + (typeof config.version === 'string' ? config.version : '(no version)') + ' predates the F-05 version identity; its app/ files were not checked.');
    }
    if (opts.installDir) {
      report.app_version = f05 ? versionOrNull(join(opts.installDir, 'app')) : null;
      report.app_changed = f05 ? report.app_version !== config.version : null;
      if (report.app_changed) {
        report.notes.push(report.app_version === null
          ? 'Installed collector files are missing from app/; the collector refuses to start (version-mismatch). Reinstall it.'
          : 'The installed app/ files were changed since install (version ' + report.app_version + ' instead of ' + config.version + '); the collector refuses to start (version-mismatch). Reinstall it.');
      }
      report.marker_not_file = switchMarkerNotFile(opts.installDir);
      report.interrupted_switch = existsSync(join(opts.installDir, SWITCH_MARKER)) && !report.marker_not_file;
      if (report.marker_not_file) report.notes.push(SWITCH_MARKER + ' is not a regular file (a folder or a link). ' + MARKER_NOT_FILE_STEP);
      if (report.interrupted_switch) report.notes.push('An interrupted collector switch was found (' + SWITCH_MARKER + '); run kordrun recover or reinstall.');
    }
    const mismatch = hookMismatch(config.data_dir, deps.env ?? process.env);
    if (mismatch) {
      report.hook_data_dir = mismatch.hook;
      if (mismatch.source) report.hook_data_dir_source = mismatch.source;
      if (mismatch.error) report.hook_data_dir_error = mismatch.error;
      report.notes.push(`The collector stores data in ${config.data_dir}, but hooks and export resolve ` +
        mismatchText(mismatch) +
        `; sessions will stay unknown. Set a user-level ${AUDIT_VARIABLES} to the collector data directory or reinstall without --data-dir.`);
    }
    if (supportsService(platform, scheduler)) {
      const info = scheduler.query(config.task_name);
      report.task = { name: config.task_name, ...info, last_result_normal: info.lastResult === undefined || NORMAL_LAST_RESULTS.has(String(info.lastResult)) };
      if (scheduler.kind === 'systemd') report.service_manager = 'systemd';
      if (!info.exists) report.notes.push(scheduler.kind === 'systemd' ? 'The WSL user service is missing; rerun kordrun init.' : 'The scheduled task is missing; rerun install.');
      else if (!info.enabled) report.notes.push('The task is disabled (stopped); run start.');
    }
  }
  const dataDir = opts.dataDir;
  if (dataDir) {
    report.data = { dir: dataDir, exists: existsSync(dataDir), layout: 'missing', projects: [] };
    try {
      const store = report.data.exists ? openStore(dataDir, { create: false }) : null;
      if (store) {
        report.data.layout = 'ok';
        report.data.projects = projectListing(store);
        const counts = store.diagnostics({ registeredEvents: true });
        report.capture.attributed_events = counts.registered_events;
        report.capture.unknown_events = counts.unknown_events;
      }
    } catch (error) {
      if (error.code !== 'LAYOUT_MISMATCH') throw error;
      report.data.layout = 'mismatch';
      report.notes.push(`The data directory layout is not ${LAYOUT_VERSION}; this collector refuses to start (exit 4).`);
    }
    if (report.data.exists && !report.data.projects.length) report.notes.push('No registered repositories: every session stays unknown and is deleted after 24 h.');
  }
  if (Number.isInteger(report.port)) {
    // D021: one missed probe (a stalled caller) is not "stopped": ask once more with a longer timeout.
    const health = await probe(report.port, { timeoutMs: 1000 }) ?? await probe(report.port, { timeoutMs: 3000 });
    const id = report.data?.exists ? dataDirId(dataDir) : null;
    if (health && id && health.data_dir_id === id) {
      report.health = health;
      report.healthy = true;
      report.capture.batches_since_start = health.received_batches ?? null;
      if (config && health.collector_version !== config.version) report.notes.push('The running collector is not the installed version; run stop then start.');
    } else if (health) {
      report.port_conflict = true;
      report.notes.push(`Another Dayflow receiver (other data directory or the manual receiver) answers on port ${report.port}; reinstall with install --port <free port>.`);
    } else if (await portBusy(report.port)) {
      report.port_conflict = true;
      report.notes.push(`Port ${report.port} is held by another process; reinstall with install --port <free port>.`);
    }
  }
  if (report.healthy) {
    const last = report.health.last_event_at;
    report.notes.push(last
      ? `Last event ${Math.max(0, Math.round((now - Date.parse(last)) / 1000))} s ago. Running does not prove events are arriving.`
      : `No events received since start (${report.health.started_at}). Running does not prove events are arriving: check telemetry setup and fully restart Claude/VS Code.`);
  }
  if (report.data?.exists && opts.settingsPath && Number.isInteger(report.port)) {
    try {
      report.telemetry = telemetryStatus(opts.settingsPath, { port: report.port, recordPath: recordFile(dataDir), environment: deps.env ?? process.env });
    } catch (error) { report.telemetry = { error: error.code ?? 'unreadable' }; }
  }
  const code = !config ? EXIT.NOT_INSTALLED : report.healthy ? EXIT.OK : EXIT.STOPPED_OR_UNHEALTHY;
  return { code, report };
}

function printStatus({ code, report }, out = console.log) {
  out('Dayflow token collector');
  if (!report.installed) out(`  Installed: no (no install.json in ${report.install_dir ?? 'the install directory'})`);
  else {
    out(`  Installed: ${report.installed_version} at ${report.install_dir}` +
      (report.source_commit ? ` (source ${report.source_commit.slice(0, 12)}${report.source_dirty ? ', dirty' : ''})` : ''));
    out(`  Checkout version: ${report.checkout_version}${report.stale_install ? ' (differs from installed)' : ' (same)'}`);
    out(`  Node: ${report.node.path} ${report.node.version ?? '(not runnable)'} ${report.node.ok ? 'ok' : 'NOT OK'}`);
    if (report.task) {
      out(`  Task: ${report.task.name} ${report.task.exists ? (report.task.enabled ? 'enabled' : 'disabled') : 'missing'}` +
        (report.task.exists && report.task.lastResult !== undefined ? `, last result ${report.task.lastResult}${report.task.last_result_normal ? ' (normal)' : ''}` : ''));
    }
  }
  if (Number.isInteger(report.port)) {
    if (report.healthy) {
      const h = report.health;
      out(`  Health: healthy on 127.0.0.1:${report.port} (version ${h.collector_version}, started ${h.started_at})`);
      out(`  Counters: received_batches=${h.received_batches} stored_events=${h.stored_events} rejected_batches=${h.rejected_batches} unknown_sessions=${h.unknown_sessions}`);
    } else out(`  Health: no collector for this data directory on 127.0.0.1:${report.port}`);
  }
  if (report.data) {
    out(`  Data: ${report.data.dir} (${report.data.exists ? 'layout ' + report.data.layout : 'missing'})`);
    if (report.data.projects.length) { out('  Registered repositories:'); printProjects(report.data.projects, out); }
  }
  if (report.telemetry && !report.telemetry.error) {
    const t = report.telemetry;
    out(`  Telemetry: settings ${t.settings}, configured=${t.configured}, effective=${t.effective === null ? 'unknown (managed settings unchecked)' : t.effective}` +
      (t.conflicts.length ? `, conflicts: ${t.conflicts.join(', ')}` : ''));
    if (t.record_pending === true) out('  Warning: ' + PENDING_UPDATE_WARNING);
  }
  for (const note of report.notes) out('  Note: ' + note);
  out(`  Exit: ${code}`);
}

// --------------------------------------------------------------------------------------------------
// CLI
// --------------------------------------------------------------------------------------------------
const OPTIONS = {
  'install-dir': { type: 'string' }, 'data-dir': { type: 'string' }, settings: { type: 'string' },
  'task-name': { type: 'string' }, port: { type: 'string' }, config: { type: 'string' }, json: { type: 'boolean' },
  'delete-data': { type: 'boolean' }, yes: { type: 'boolean' },
  instance: { type: 'string' }, version: { type: 'string' }, supervisor: { type: 'string' },
};

// The real account's default roots (legacy Dayflow and canonical Kordrun data homes, the machine-file folder and
// ~/.claude), from both the environment and the OS profile directory (which ignores a redirected USERPROFILE/HOME).
// Under the guard an explicit override may neither name one of them nor lie inside one (step 7 D8).
function refuseRealDefault(value, what, env = process.env) {
  if (value && requireOverridesGuard(env) && insideRealDefault(value, { env })) {
    throw fail(`Refusing the real default ${what} ${value} while ${GUARD_TEXT}.`, 'GUARD');
  }
  return value;
}

function refuseGuardedPort(port, env = process.env) {
  if (requireOverridesGuard(env) && GUARDED_PORTS.has(port)) {
    throw fail(`Refusing port ${port} while ${GUARD_TEXT}.`, 'GUARD');
  }
  return port;
}

// Machine-local resolution for the CLI; coded failures are kept and reported when the location is needed.
function machineDir(pointer, env) {
  try {
    const result = pointer === '/machine/audit_data_dir' ? resolveAuditDataDir({ env }) : resolveMachineDir(pointer, { env });
    return { dir: result.dir ? resolve(result.dir) : null, source: result.dir ? result.source : null, error: null };
  } catch (error) {
    if (!STORE_ERROR_CODES.includes(error.code)) throw error;
    return { dir: null, source: null, error };
  }
}

function parsePort(text) {
  const port = Number(text);
  if (!/^\d+$/.test(String(text)) || !Number.isInteger(port) || port < 1 || port > 65535) throw fail('Invalid --port.', 'USAGE');
  return port;
}

// Resolves locations: flag > environment (KORDRUN_* then DAYFLOW_*) > machine-local file > install.json (data
// directory only) > default. Under the guard defaults are refused. A coded resolution failure (conflicting
// variables, two default stores, a split store, an invalid machine file) is raised when the location is needed.
function context(values, env = process.env) {
  const guard = requireOverridesGuard(env);
  const refuse = what => { throw fail(`Refusing the default ${what} while ${GUARD_TEXT}; pass an explicit override.`, 'GUARD'); };
  const install = values['install-dir'] ? { dir: resolve(values['install-dir']), error: null } : machineDir('/machine/collector_install_dir', env);
  const installDir = install.dir;
  const installed = installDir ? readInstall(installDir) : null;
  let data = { dir: null, source: null, error: null };
  if (values['data-dir']) data = { dir: resolve(values['data-dir']), source: 'flag:--data-dir', error: null };
  else {
    const resolved = machineDir('/machine/audit_data_dir', env);
    const explicit = resolved.source && resolved.source !== 'default';
    if (explicit || !installed?.data_dir) data = { dir: resolved.dir, source: resolved.source, error: resolved.error };
    else data = { dir: installed.data_dir, source: 'install.json', error: resolved.error };
  }
  const dataDir = data.dir;
  const explicitSettings = values.settings ? resolve(values.settings) : null;
  const settingsPath = explicitSettings
    ?? installed?.settings_path ?? (guard ? null : join(homedir(), '.claude', 'settings.json'));
  if (guard) {
    refuseRealDefault(installDir, 'install directory', env);
    refuseRealDefault(dataDir, 'data directory', env);
    refuseRealDefault(explicitSettings ?? installed?.settings_path, 'Claude settings path', env);
  }
  const explicitPort = values.port !== undefined ? refuseGuardedPort(parsePort(values.port), env) : null;
  const base = values['task-name'];
  if (guard && base !== undefined && !base.startsWith(TEST_PREFIX)) refuse('task name (use a ' + TEST_PREFIX + ' name)');
  return {
    env, guard, installDir, installed, dataDir, dataSource: data.source, settingsPath, explicitSettings, explicitPort, base,
    need(name) {
      const error = { installDir: install.error, dataDir: data.error }[name];
      if (error) throw fail(error.message, error.code);
      const value = { installDir, dataDir, settingsPath }[name];
      if (!value) refuse({ installDir: 'install directory', dataDir: 'data directory', settingsPath: 'Claude settings path' }[name]);
      return value;
    },
    port() {
      const port = explicitPort ?? installed?.port ?? DEFAULT_PORT;
      if (guard && GUARDED_PORTS.has(port)) throw fail(`Refusing port ${port} while ${GUARD_TEXT}; pass --port.`, 'GUARD');
      return port;
    },
    candidates() {
      if (installed?.task_candidates) return installed.task_candidates;
      if (base === undefined && guard) refuse('task name (use --task-name ' + TEST_PREFIX + '<id>)');
      return candidateTaskNames(base);
    },
    scheduler(exec) { return createScheduler({ exec, ...(guard ? { requirePrefix: TEST_PREFIX } : {}) }); },
  };
}

function openForCli(dataDir, create, err) {
  try { return openStore(dataDir, { create }); } catch (error) {
    if (error.code === 'LAYOUT_MISMATCH') { err('The data directory layout is not supported (layout ' + LAYOUT_VERSION + ').'); return 'mismatch'; }
    throw error;
  }
}

// A managed Kordrun plugin in the Claude configuration directory (CLAUDE_CONFIG_DIR, else ~/.claude when the test guard
// is off): only its kordrun-install.json owner is read. `override` (true/false) comes from the packaged CLI, which knows.
function managedPluginPresent(env = process.env, override) {
  if (typeof override === 'boolean') return override;
  const home = env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : requireOverridesGuard(env) ? null : join(homedir(), '.claude');
  if (!home || !isAbsolute(home)) return false;
  const meta = readSmallJson(join(home, 'skills', 'kordrun', 'kordrun-install.json'), 2 * 1024 * 1024);
  return Boolean(meta && !meta.invalid && meta.owner === 'kordrun');
}

async function registerCommand(ctx, positionals, out, err, deps = {}) {
  const root = resolve(positionals[0] ?? process.cwd());
  const store = openForCli(ctx.need('dataDir'), true, err);
  if (store === 'mismatch') return EXIT.LAYOUT_MISMATCH;
  let project;
  try { project = store.registerProject(root); } catch (error) {
    if (error.code === 'NOT_A_REPOSITORY') { err(error.message); return EXIT.ERROR; }
    throw error;
  }
  out(`Registered repository ${project.common_dir} in ${store.dataDir}.`);
  if (!hasDayflowHook(root)) {
    // With the Kordrun plugin, attribution comes from the task binding, not from a checked-in Dayflow hook.
    if (managedPluginPresent(deps.env ?? process.env, deps.managedPlugin)) {
      out('Note: sessions in this repository are attributed once a Kordrun task binds them (/kordrun:task or /kordrun:bug); other sessions stay unknown and are deleted within 24 h.');
    } else {
      out('Warning: .claude/settings.json in this checkout does not run the Dayflow audit hook and no managed Kordrun plugin was found; its sessions cannot be attributed.');
    }
  }
  out('Worktrees:');
  printProjects(projectListing(store).filter(entry => entry.project_id === project.project_id), out);
  return EXIT.OK;
}

async function telemetryCommand(ctx, action, out, err) {
  if (action === 'setup') {
    const installDir = ctx.need('installDir');
    if (!ctx.installed || !ctx.dataDir || !existsSync(ctx.dataDir)) {
      err(`Install the collector first (no install.json in ${installDir} or no data directory): node tools/workflow/collector.mjs install`);
      return EXIT.NOT_INSTALLED;
    }
    const settingsPath = ctx.need('settingsPath');
    const port = ctx.port();
    const store = openForCli(ctx.dataDir, false, err);
    if (store === 'mismatch') return EXIT.LAYOUT_MISMATCH;
    ensureCollectorDir(store.dataDir);
    const result = applySetup(settingsPath, { port, recordPath: recordFile(store.dataDir), environment: ctx.env });
    if (!result.applied) {
      err('Telemetry setup refused; conflicting settings (names only): ' + result.conflicts.join(', '));
      return EXIT.ERROR;
    }
    out(result.changed ? `Updated ${settingsPath}: ${result.changes.map(change => change.key).join(', ')}.` : `No change: ${settingsPath} already points at port ${port}.`);
    const warnings = [...result.warnings];
    if (port !== ctx.installed.port) warnings.push(`Port ${port} differs from the installed collector port ${ctx.installed.port}.`);
    const projects = projectListing(store);
    if (!projects.length) warnings.push('Telemetry is configured but no repository is registered.');
    for (const warning of warnings) out('Warning: ' + warning);
    if (projects.length) { out('Registered repositories:'); printProjects(projects, out); }
    out(`All Claude CLI and VS Code sessions started after a full restart under this account export token metadata to 127.0.0.1:${port}.`);
    out('Sessions from registered repositories with Dayflow hooks are retained (listed); others are deleted within 24 h, counts only.');
    out('This overrides the manual 4319 `serve`/`env`/`run` method.');
    out('Collector downtime may lose events.');
    return EXIT.OK;
  }
  const dataDir = ctx.need('dataDir');
  const recordPath = recordFile(dataDir);
  const record = readSmallJson(recordPath);
  if (action === 'revert') {
    if (!record) { out('Nothing to revert: no telemetry setup record.'); return EXIT.OK; }
    const settingsPath = ctx.explicitSettings ?? record.settings_path;
    if (!settingsPath) { err('The setup record names no settings file; pass --settings.'); return EXIT.ERROR; }
    const { removed, drifted } = applyRevert(settingsPath, { recordPath });
    out(`Reverted ${settingsPath}: removed ${removed.length ? removed.join(', ') : 'nothing'}.`);
    if (drifted.length) out('Changed since setup and left in place (names only): ' + drifted.join(', '));
    return EXIT.OK;
  }
  if (action === 'status') {
    const settingsPath = ctx.explicitSettings ?? record?.settings_path ?? ctx.need('settingsPath');
    const port = ctx.explicitPort ?? ctx.installed?.port ?? record?.port ?? null;
    out(JSON.stringify(telemetryStatus(settingsPath, { port, recordPath, environment: ctx.env }), null, 2));
    return EXIT.OK;
  }
  err('Usage: telemetry setup|revert|status');
  return EXIT.ERROR;
}

// Files that mark a location that must survive an uninstall: an audit store, a Kordrun home, a Claude directory.
const PROTECTED_MARKERS = [['layout.json', 'an audit data directory'], ['installation.json', 'a Kordrun home'], ['kordrun.lock', 'a Kordrun home'],
  ['settings.json', 'a Claude configuration directory'], ['skills', 'a Claude configuration directory']];
const APP_COPIES = new Set(COLLECTOR_APP_DIRS);

/**
 * Review MA2: a label when deleting `installDir` recursively would delete a protected location (the data directory,
 * a `protect` path such as the Kordrun home or the Claude directory, or a folder that holds one of PROTECTED_MARKERS,
 * searched to a bounded depth outside the app copies); null otherwise.
 */
function installOverlap(installDir, { dataDir = null, protect = [], around = [] } = {}) {
  // Review B1: the data directory and the `around` paths (the Claude directory) are checked in both directions; a
  // `protect` path (the Kordrun home and its own entries) only when the install directory equals or contains it, so an
  // install directory inside the home (the default Windows layout) stays removable.
  if (dataDir && (pathWithin(dataDir, installDir) || pathWithin(installDir, dataDir))) return 'the audit data directory';
  for (const path of around) if (path && (pathWithin(path, installDir) || pathWithin(installDir, path))) return 'a protected Claude location';
  for (const path of protect) if (path && pathWithin(path, installDir)) return 'a protected Kordrun location';
  let budget = 2000;
  const walk = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const entry of entries) {
      if (--budget < 0) return 'an unexpectedly large tree';
      if (depth === 0 && (APP_COPIES.has(entry.name) || entry.name === 'install.json' || entry.name === SWITCH_MARKER)) continue;
      const hit = PROTECTED_MARKERS.find(([name]) => name === entry.name);
      if (hit) return hit[1];
      if (entry.isDirectory() && !entry.isSymbolicLink() && depth < 3) {
        const found = walk(join(dir, entry.name), depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(installDir, 0);
}

/**
 * Removes the per-user collector install and never its data: disables only the candidate tasks whose action runs this
 * install directory, stops the installed instance (verified), removes those tasks, reverts only the telemetry keys the
 * setup record says Kordrun wrote, and removes the collector's own files when the directory looks like a collector install.
 * opts: { installDir, installed (install.json record or null), candidates (task names to consider), dataDir|null,
 * protect? (paths that must survive and may not lie inside the install directory: the Kordrun home and its entries),
 * around? (paths checked in both directions, e.g. the Claude directory; the data directory always is) }.
 * deps: { scheduler (win32), platform, probe, exec, out, err, stopWaitMs }.
 * Returns { code, reason, message, removed_tasks, telemetry_reverted (removed key names, or null without a record),
 * install_removed, kept_entries }. Only owned entries are deleted (F001: the app copies' collector files, install.json,
 * the switch marker, temporary files; never through a link); kept_entries lists the others as relative names, and
 * install_removed is true only when the install directory itself was removed (nothing else was left in it). A linked
 * install directory is never removed itself; it is listed as '.' (as is an emptied directory that could not be removed).
 * A failed stop returns code 1 with reason collector-stop-failed: tasks disabled, nothing removed.
 * When the data directory, a protect path or a protected marker (installOverlap) lies inside the install directory,
 * nothing is changed and code 1 with reason collector-location-overlap is returned.
 */
export async function uninstallCollector(opts, deps = {}) {
  const { platform = process.platform, probe = probeHealth, exec = execFileSync, out = console.log, err = console.error, stopWaitMs = 10000 } = deps;
  const installDir = resolve(opts.installDir);
  const config = opts.installed ?? null;
  const result = { code: EXIT.OK, reason: null, message: null, removed_tasks: [], telemetry_reverted: null, install_removed: false, kept_entries: [] };
  // Review MA2: never a recursive delete that would take data, a Kordrun home or a Claude directory with it. Checked
  // before anything changes, so the refusal leaves tasks, telemetry and files as they are.
  const overlap = existsSync(installDir) && looksLikeInstall(installDir)
    ? installOverlap(installDir, { dataDir: opts.dataDir ?? config?.data_dir ?? null, protect: opts.protect ?? [], around: opts.around ?? [] }) : null;
  if (overlap) {
    const message = 'The collector install directory was not removed because ' + overlap + ' lies inside it; nothing was changed. Remove the collector task and files (app/, install.json) yourself.';
    err(message);
    return { ...result, code: EXIT.ERROR, reason: 'collector-location-overlap', message };
  }
  if (supportsService(platform, deps.scheduler)) {
    const scheduler = deps.scheduler ?? createScheduler({ exec });
    const ours = (opts.candidates ?? []).filter(name => {
      const info = scheduler.query(name);
      if (!info.exists) return false;
      if (mentions(info.actionCommand, installDir)) return true;
      out(`Task ${name} does not run this install; it was left unchanged.`);
      return false;
    });
    for (const name of ours) scheduler.disable(name);
    if (config) {
      const stopped = await stopInstance({ dataDir: config.data_dir, port: config.port, installDir }, { probe, exec, platform, waitMs: stopWaitMs });
      if (!stopped.stopped) {
        const message = 'The collector could not be stopped (' + stopped.reason + '); tasks were disabled but not removed.';
        err(message);
        return { ...result, code: EXIT.ERROR, reason: 'collector-stop-failed', message };
      }
    }
    for (const name of ours) { scheduler.remove(name); result.removed_tasks.push(name); out(`Removed task ${name}.`); }
  } else if (config) {
    await stopInstance({ dataDir: config.data_dir, port: config.port, installDir }, { probe, exec, platform, waitMs: stopWaitMs });
  }
  const dataDir = opts.dataDir ?? null;
  if (dataDir && existsSync(recordFile(dataDir))) {
    try {
      const record = readSmallJson(recordFile(dataDir));
      const { removed, drifted } = applyRevert(record.settings_path, { recordPath: recordFile(dataDir) });
      result.telemetry_reverted = removed;
      out(`Reverted telemetry keys in ${record.settings_path}: ${removed.length ? removed.join(', ') : 'none'}.`);
      if (drifted.length) out('Changed since setup and left in place (names only): ' + drifted.join(', '));
    } catch (error) {
      const message = 'Telemetry revert failed (' + (error.code ?? error.name) + '); run telemetry revert --settings <path>.';
      err(message);
      result.code = EXIT.ERROR;
      result.reason = 'telemetry-revert-failed';
      result.message = message;
    }
  }
  if (existsSync(installDir)) {
    if (!looksLikeInstall(installDir)) {
      out(`${installDir} does not look like a collector install; it was left in place.`);
    } else {
      // F001: only owned entries are deleted (isOwnedInstallEntry, isOwnedAppFile); everything else is kept and listed,
      // and the install directory goes only when nothing else is left in it. A linked install directory (symbolic link
      // or junction) is never removed itself: owned entries in its target go, the link stays and is reported as '.'.
      const linked = lstatSync(installDir).isSymbolicLink();
      const kept = removeOwnedInstallEntries(installDir);
      if (linked) kept.unshift('.');
      result.kept_entries = kept;
      if (!linked && removeEmptyDir(installDir)) {
        result.install_removed = true;
        out(`Removed ${installDir}.`);
      } else if (linked) {
        out(`Removed the collector files; the install directory is a link and was left in place${kept.length > 1 ? `, with ${kept.length - 1} unrelated entries kept` : ''}.`);
      } else {
        if (!kept.length) kept.push('.'); // emptied but not removable: still reported, so the caller warns
        out(`Removed the collector files; ${kept.length} unrelated entries were kept and the install directory was left in place.`);
      }
    }
  }
  return result;
}

/** F001: whether a directory holds a collector install: an install.json, or an `app` that is a real directory (lstat). */
function looksLikeInstall(installDir) {
  if (existsSync(join(installDir, 'install.json'))) return true;
  try {
    const stat = lstatSync(join(installDir, 'app'));
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch { return false; }
}

// Windows can hold a just-stopped collector's files for a moment: bounded retries, like the earlier rmSync.
// onError(error) runs before the next attempt (e.g. to clear a read-only attribute).
const RETRY_ATTEMPTS = 10;
function withRetry(action, onError = () => {}) {
  for (let attempt = 1; ; attempt++) {
    try { return action(); } catch (error) {
      if (process.platform !== 'win32' || attempt >= RETRY_ATTEMPTS || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      try { onError(error); } catch { /* the next attempt reports the failure */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

const entriesOf = dir => { try { return readdirSync(dir).length; } catch { return -1; } };

// Removes a directory only when it is empty; false when entries remain (or it is already gone: true). ENOTEMPTY of a
// folder that reads as empty (Windows still releasing a just-deleted file) is retried with the same bounded budget.
function removeEmptyDir(dir) {
  for (let attempt = 1; ; attempt++) {
    try { withRetry(() => rmdirSync(dir)); return true; } catch (error) {
      if (error.code === 'ENOENT') return true;
      if (error.code === 'EPERM') return false; // still locked after withRetry's own attempts, or not empty (Windows)
      if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') {
        if (entriesOf(dir) !== 0 || attempt >= RETRY_ATTEMPTS) return false; // entries exist: stop at once
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
        continue;
      }
      throw error;
    }
  }
}

// Unlinks the owned entries of an install directory and returns the kept ones as relative names: foreign entries,
// entries whose lstat failed (other than missing), and app copies that could not be removed.
function removeOwnedInstallEntries(installDir) {
  const kept = [];
  const unlink = path => {
    try {
      withRetry(() => unlinkSync(path), error => { if (error.code === 'EPERM') chmodSync(path, 0o666); }); // read-only file
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  const lstatOrKeep = (path, label) => {
    try { return lstatSync(path); } catch (error) {
      if (error.code !== 'ENOENT') kept.push(label);
      return null;
    }
  };
  for (const name of readdirSync(installDir)) {
    const path = join(installDir, name);
    const stat = lstatOrKeep(path, name);
    if (!stat) continue;
    if (!isOwnedInstallEntry(name, stat)) { kept.push(name); continue; }
    if (!stat.isDirectory()) { unlink(path); continue; }
    const before = kept.length;
    let inner = [];
    try { inner = readdirSync(path); } catch { kept.push(name); continue; }
    for (const entry of inner) {
      const innerPath = join(path, entry);
      const innerStat = lstatOrKeep(innerPath, name + '/' + entry);
      if (!innerStat) continue;
      if (isOwnedAppFile(entry, innerStat)) unlink(innerPath);
      else kept.push(name + '/' + entry);
    }
    let removed = false;
    try { removed = removeEmptyDir(path); } catch { removed = false; }
    if (!removed && kept.length === before) kept.push(name); // not removable, and nothing inside explains it
  }
  return kept;
}

async function uninstallCommand(ctx, values, deps, out, err) {
  const installDir = ctx.need('installDir');
  const config = ctx.installed;
  const { platform = process.platform, probe = probeHealth, exec = execFileSync } = deps;
  if (values['delete-data'] && !values.yes) { err('Add --yes to delete collected data.'); return EXIT.ERROR; }
  let scheduler, candidates = [];
  if (supportsService(platform, deps.scheduler)) {
    scheduler = deps.scheduler ?? ctx.scheduler(exec);
    // Not installed and guarded without --task-name: no candidate is known, so no task is touched.
    candidates = config?.task_candidates ?? (ctx.base !== undefined || !ctx.guard ? ctx.candidates() : []);
  }
  const removed = await uninstallCollector({ installDir, installed: config, candidates, dataDir: ctx.dataDir },
    { platform, probe, exec, scheduler, out, err });
  if (removed.reason === 'collector-stop-failed' || removed.reason === 'collector-location-overlap') return removed.code;
  let code = removed.code;
  const dataDir = ctx.dataDir;
  if (values['delete-data']) {
    const target = ctx.need('dataDir');
    if (code !== EXIT.OK) err('Data was kept because the telemetry revert failed.');
    else if (!existsSync(target)) out('No data directory to delete.');
    else if (!existsSync(join(target, 'layout.json')) || existsSync(join(target, '.git'))) {
      err(`${target} does not look like a Dayflow data directory; it was left in place.`);
      code = EXIT.ERROR;
    } else {
      rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      out(`Deleted collected data in ${target}.`);
    }
  } else if (dataDir && existsSync(dataDir)) out(`Collected data kept in ${dataDir}.`);
  return code;
}

function usage(out) {
  out('Dayflow token collector (node tools/workflow/collector.mjs <command>):');
  out('  install [--port 4320] [--task-name] [--install-dir] [--data-dir] [--settings]   Windows: hidden per-user task');
  out('                                    (--data-dir must equal the directory hooks use: KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME, else the machine-local file or the default)');
  out('  start | stop                      enable+run, or disable+stop until start');
  out('  status [--json]                   exit 0 healthy, 2 not installed, 3 stopped/unhealthy, 1 error');
  out('  uninstall [--delete-data --yes]   remove task and install; revert telemetry keys; keep data unless asked');
  out('  register [path] | unregister [path] | projects');
  out('  telemetry setup [--port] [--settings] | telemetry revert [--settings] | telemetry status');
  out('  run [--config install.json] [--data-dir] [--port]   portable foreground supervisor');
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.out ?? console.log, err = deps.err ?? console.error;
  // deps.env replaces process.env for location resolution and the guard (the packaged CLI passes its own environment).
  const env = deps.env ?? process.env;
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true, strict: true });
  if (command === 'worker') {
    return runWorker({
      dataDir: refuseRealDefault(resolve(values['data-dir']), 'data directory', env), port: refuseGuardedPort(parsePort(values.port), env),
      instanceId: values.instance, version: values.version, supervisorPid: Number(values.supervisor),
    });
  }
  if (command === 'run' && values.config) {
    const config = readSmallJson(resolve(values.config));
    if (!config || config.invalid || config.schema !== 1 || typeof config.data_dir !== 'string') { err('Unreadable install configuration.'); return EXIT.ERROR; }
    refuseGuardedPort(parsePort(config.port), env);
    refuseRealDefault(config.data_dir, 'data directory', env);
    // F-05 / R2 D2: the supervisor runs only the code install.json names, so a healthy collector_version proves the code.
    const appDir = deps.appDir ?? APP_DIR;
    let actual;
    try { actual = collectorVersion(appDir); } catch (error) {
      if (error.code !== 'collector-files-missing') throw error;
      log(config.data_dir, 'version-mismatch: ' + error.message);
      err('version-mismatch: ' + error.message + ' Refusing to start; reinstall the collector.');
      return EXIT.ERROR;
    }
    if (actual !== config.version) {
      log(config.data_dir, `version-mismatch: code ${actual}, install.json ${config.version}; refusing to start`);
      err(`version-mismatch: the collector code is ${actual} but install.json names ${config.version}; refusing to start. Reinstall the collector.`);
      return EXIT.ERROR;
    }
    return supervise({ dataDir: config.data_dir, port: config.port, version: config.version, out, err });
  }
  const ctx = context(values, env);
  const exec = deps.exec ?? execFileSync;
  const probe = deps.probe ?? probeHealth;
  switch (command) {
    case 'run':
      return supervise({ dataDir: ctx.need('dataDir'), port: ctx.port(), out, err });
    case 'install':
      return install({
        installDir: ctx.need('installDir'), dataDir: ctx.need('dataDir'), dataDirSource: ctx.dataSource, port: ctx.port(),
        settingsPath: ctx.explicitSettings,
        candidates: ctx.base !== undefined ? candidateTaskNames(ctx.base) : ctx.candidates(),
      }, { ...deps, env, scheduler: deps.scheduler ?? ctx.scheduler(exec), out, warn: err });
    case 'start': case 'stop': {
      ctx.need('installDir');
      const config = ctx.installed;
      if (!config) { err('The collector is not installed.'); return EXIT.NOT_INSTALLED; }
      const platform = deps.platform ?? process.platform;
      const scheduler = deps.scheduler ?? ctx.scheduler(exec);
      if (!supportsService(platform, scheduler)) { err(command + ' supports Windows and packaged WSL services.'); return EXIT.ERROR; }
      if (scheduler.kind === 'systemd' && !ownTask(scheduler, config.task_name, ctx.installDir)) {
        err('The WSL user service is missing or is not owned by this installation.');
        return EXIT.ERROR;
      }
      if (command === 'start') {
        if (!scheduler.query(config.task_name).exists) { err('The scheduled task is missing; rerun install.'); return EXIT.STOPPED_OR_UNHEALTHY; }
        scheduler.enable(config.task_name);
        scheduler.run(config.task_name);
        const health = await waitHealthy(config, probe, deps.waitMs ?? 20000, { requireService: config.managed === true });
        out(health ? `Collector started on 127.0.0.1:${config.port}.` : 'The task was started but the collector is not healthy yet; run status.');
        return health ? EXIT.OK : EXIT.STOPPED_OR_UNHEALTHY;
      }
      if (scheduler.query(config.task_name).exists) scheduler.disable(config.task_name);
      const stopped = await stopInstance({ dataDir: config.data_dir, port: config.port, installDir: config.install_dir }, { probe, exec, platform });
      if (!stopped.stopped) { err('The task is disabled but the collector could not be stopped (' + stopped.reason + ').'); return EXIT.ERROR; }
      out('Collector stopped; the task stays disabled until start.');
      return EXIT.OK;
    }
    case 'status': {
      if (!ctx.installDir) ctx.need('installDir');
      const result = await status({
        installed: ctx.installed, installDir: ctx.installDir, dataDir: ctx.dataDir,
        port: ctx.explicitPort ?? ctx.installed?.port ?? null, settingsPath: ctx.settingsPath,
      }, { ...deps, scheduler: deps.scheduler ?? (ctx.installed ? ctx.scheduler(exec) : undefined), exec, probe });
      if (values.json) out(JSON.stringify({ exit: result.code, ...result.report }, null, 2));
      else printStatus(result, out);
      return result.code;
    }
    case 'uninstall':
      return uninstallCommand(ctx, values, { ...deps, exec, probe }, out, err);
    case 'register':
      return registerCommand(ctx, positionals, out, err, deps);
    case 'unregister': {
      const store = openForCli(ctx.need('dataDir'), false, err);
      if (store === 'mismatch') return EXIT.LAYOUT_MISMATCH;
      const removed = store ? store.unregisterProject(resolve(positionals[0] ?? process.cwd())) : false;
      out(removed ? 'Unregistered the repository; its new sessions use the legacy checkout store.' : 'The repository was not registered.');
      return EXIT.OK;
    }
    case 'projects': {
      const store = openForCli(ctx.need('dataDir'), false, err);
      if (store === 'mismatch') return EXIT.LAYOUT_MISMATCH;
      const projects = store ? projectListing(store) : [];
      if (values.json) out(JSON.stringify(projects, null, 2));
      else if (!projects.length) out('No registered repositories.');
      else printProjects(projects, out);
      return EXIT.OK;
    }
    case 'telemetry':
      return telemetryCommand(ctx, positionals[0], out, err);
    case undefined: case 'help': case '--help':
      usage(out);
      return EXIT.OK;
    default:
      usage(err);
      return EXIT.ERROR;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code ?? EXIT.OK; }, error => {
    console.error(error.code === 'GUARD' || error.code === 'USAGE' || STORE_ERROR_CODES.includes(error.code) || error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ||
      error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' || error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL'
      ? error.message : 'Dayflow collector command failed (' + (error.code ?? error.name) + '): ' + error.message);
    process.exitCode = EXIT.ERROR;
  });
}
