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
  appendFileSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync,
  rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { SERVICE_IDENTITIES, startServer } from './agent-audit.mjs';
import { LAYOUT_VERSION, listWorktrees, openStore, pathKey } from './audit-store.mjs';
import { applyRevert, applySetup, PENDING_UPDATE_WARNING, telemetryStatus } from './claude-settings.mjs';
import {
  LEGACY_TASK_NAMES, NORMAL_LAST_RESULTS, TEST_PREFIX, candidateTaskNames, createScheduler, hiddenLauncher, taskXml,
} from './collector-windows.mjs';
import {
  STORE_ERROR_CODES, defaultLocations, requireOverridesGuard, resolveAuditDataDir, resolveMachineDir,
} from './machine-local.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const APP_DIR = dirname(SCRIPT);
// machine-local.mjs and config-json.mjs are imported by agent-audit.mjs, so an installed copy needs them too.
const APP_FILES = ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'config-json.mjs', 'machine-local.mjs'];
const GUARD_TEXT = 'KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES is 1';
const AUDIT_VARIABLES = 'KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME';
const BASE_VERSION = '1.0.0';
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

/** `1.0.0+<hash12>` over the app files that exist next to this script (or in `dir`). */
export function collectorVersion(dir = APP_DIR) {
  const hash = createHash('sha256');
  for (const name of APP_FILES) {
    const path = join(dir, name);
    if (!existsSync(path)) continue;
    hash.update(name + '\0').update(readFileSync(path)).update('\0');
  }
  return BASE_VERSION + '+' + hash.digest('hex').slice(0, 12);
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

async function collectorRunning(dataDir, port, probe) {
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

async function waitHealthy(config, probe, ms) {
  const id = dataDirId(config.data_dir);
  const deadline = Date.now() + ms;
  for (;;) {
    const health = await probe(config.port, { timeoutMs: 1000 });
    if (health && health.data_dir_id === id && health.collector_version === config.version) return health;
    if (Date.now() > deadline) return null;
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

/**
 * Installs or updates the per-user collector. opts: { installDir, dataDir, dataDirSource?, port, settingsPath,
 * candidates, legacyCandidates? }. dataDirSource labels where dataDir came from; a refusal echoes dataDir only when
 * the caller passed it (no label, or flag:--data-dir), otherwise it names the source.
 * deps: { scheduler, probe, exec, platform, now, out, warn, nodePath, nodeVersion, waitMs, sourceDir }.
 */
export async function install(opts, deps = {}) {
  const {
    scheduler = createScheduler(), probe = probeHealth, exec = execFileSync, platform = process.platform,
    now = Date.now(), out = console.log, warn = console.error, nodePath = process.execPath,
    nodeVersion = process.version, waitMs = 15000, sourceDir = APP_DIR, env = process.env,
  } = deps;
  if (platform !== 'win32') { warn('install supports Windows only; on other platforms run `collector.mjs run` under your service manager.'); return EXIT.ERROR; }
  const mismatch = hookMismatch(resolve(opts.dataDir), env);
  if (mismatch) {
    const where = opts.dataDirSource && opts.dataDirSource !== 'flag:--data-dir' ? `the data directory from ${opts.dataDirSource}` : resolve(opts.dataDir);
    warn(`Refusing to install: audit hooks would not find the data in ${where}. Hooks and export use ` +
      mismatchText(mismatch) +
      `. Omit --data-dir, or set a user-level ${AUDIT_VARIABLES} to this directory and restart Claude and VS Code first. Nothing was installed.`);
    return EXIT.ERROR;
  }
  // A legacy-named collector task means an existing (Dayflow) install: replacing or upgrading it is a later
  // roadmap step, and a second collector must never start. Under the guard real task names are never queried.
  const legacyNames = opts.legacyCandidates ?? (requireOverridesGuard(env) ? [] : LEGACY_TASK_NAMES);
  for (const name of legacyNames) {
    if (scheduler.query(name).exists) {
      warn(`Refusing to install: the legacy collector task ${name} exists. Replacing or upgrading an existing collector is a later roadmap step (service upgrade); nothing was installed.`);
      return EXIT.ERROR;
    }
  }
  if (Number(/^v(\d+)\./.exec(nodeVersion)?.[1]) < MIN_NODE_MAJOR) { warn(`Node ${MIN_NODE_MAJOR}+ is required (found ${nodeVersion}).`); return EXIT.ERROR; }
  for (const name of APP_FILES) if (!existsSync(join(sourceDir, name))) { warn('Missing source file ' + name + '.'); return EXIT.ERROR; }
  const installDir = resolve(opts.installDir);
  if (existsSync(join(installDir, '.git'))) { warn('Refusing to install into a git checkout.'); return EXIT.ERROR; }
  let store;
  try { store = openStore(resolve(opts.dataDir), { create: true }); } catch (error) {
    if (error.code === 'LAYOUT_MISMATCH') { warn('The data directory layout is not supported (layout ' + LAYOUT_VERSION + ').'); return EXIT.LAYOUT_MISMATCH; }
    throw error;
  }
  ensureCollectorDir(store.dataDir);
  const [other, chosen] = opts.candidates;
  const version = collectorVersion(sourceDir);
  const config = {
    schema: 1, version, ...gitInfo(sourceDir, exec), node_path: nodePath, node_version: nodeVersion,
    port: opts.port, data_dir: store.dataDir, install_dir: installDir, task_name: chosen, task_candidates: [other, chosen],
    settings_path: opts.settingsPath ?? null, installed_at: new Date(now).toISOString(),
  };
  if (config.source_dirty) warn('Warning: installing from a working tree with uncommitted collector changes.');
  const previous = readInstall(installDir);
  const same = previous && previous.version === version && previous.port === config.port && sameKey(previous.data_dir, config.data_dir) &&
    previous.task_name === chosen && previous.node_path === nodePath && existsSync(join(installDir, 'app', 'collector.mjs'));
  if (same) {
    if (!scheduler.query(chosen).exists) scheduler.create(chosen, collectorTaskXml(previous, { now }));
    cleanupCandidates(scheduler, [other], chosen, installDir, warn);
    scheduler.enable(chosen);
    scheduler.run(chosen);
    const health = await waitHealthy(previous, probe, waitMs);
    out(`Collector ${version} is already installed${health ? ' and healthy' : ''} (task ${chosen}).`);
    if (!health) { warn('The collector did not report healthy yet; run status.'); return EXIT.STOPPED_OR_UNHEALTHY; }
    return EXIT.OK;
  }
  mkdirSync(installDir, { recursive: true });
  const app = join(installDir, 'app'), staged = join(installDir, 'app.new'), old = join(installDir, 'app.old');
  rmSync(staged, { recursive: true, force: true });
  mkdirSync(staged);
  for (const name of APP_FILES) copyFileSync(join(sourceDir, name), join(staged, name));
  if (previous) {
    const stopped = await stopInstance({ dataDir: previous.data_dir, port: previous.port, installDir }, { probe, exec, platform });
    if (!stopped.stopped) { warn('The previous collector could not be stopped (' + stopped.reason + '); nothing was changed.'); rmSync(staged, { recursive: true, force: true }); return EXIT.ERROR; }
  }
  rmSync(old, { recursive: true, force: true });
  const hadApp = existsSync(app);
  if (hadApp) renameSync(app, old);
  try {
    renameSync(staged, app);
    replaceFile(join(installDir, 'install.json'), JSON.stringify(config, null, 2) + '\n');
    scheduler.create(chosen, collectorTaskXml(config, { now }));
  } catch (error) {
    rmSync(app, { recursive: true, force: true });
    rmSync(staged, { recursive: true, force: true });
    if (hadApp) renameSync(old, app);
    if (previous) {
      replaceFile(join(installDir, 'install.json'), JSON.stringify(previous, null, 2) + '\n');
      // The previous collector was stopped for the swap; bring it back now instead of at the next trigger.
      try { scheduler.run(previous.task_name); } catch { warn('The previous collector could not be restarted; run start.'); }
    } else {
      rmSync(join(installDir, 'install.json'), { force: true }); // first install: status reports "not installed"
    }
    throw error;
  }
  rmSync(old, { recursive: true, force: true });
  cleanupCandidates(scheduler, [other], chosen, installDir, warn);
  scheduler.enable(chosen);
  scheduler.run(chosen);
  const health = await waitHealthy(config, probe, waitMs);
  out(`Installed collector ${version} to ${installDir} (task ${chosen}, port ${config.port}, data ${config.data_dir}).`);
  out('Next: register each repository (collector.mjs register <repo>), run collector.mjs telemetry setup, then fully restart Claude and VS Code.');
  if (!health) { warn('The collector did not report healthy within ' + Math.round(waitMs / 1000) + ' s; run status.'); return EXIT.STOPPED_OR_UNHEALTHY; }
  return EXIT.OK;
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
    installed: Boolean(config), install_dir: opts.installDir, checkout_version: collectorVersion(),
    installed_version: config?.version ?? null, stale_install: null, source_commit: config?.source_commit ?? null,
    source_dirty: config?.source_dirty ?? null, node: null, task: null, port: config?.port ?? opts.port ?? null,
    data: null, health: null, healthy: false, port_conflict: false, telemetry: null, notes: [],
  };
  if (config) {
    report.stale_install = config.version !== report.checkout_version;
    report.node = nodeCheck(config.node_path, exec);
    if (!report.node.exists) report.notes.push(`node.exe not found at ${config.node_path}; reinstall with the current Node.`);
    else if (!report.node.ok) report.notes.push(`Node ${MIN_NODE_MAJOR}+ is required at ${config.node_path} (found ${report.node.version ?? 'unknown'}).`);
    if (report.stale_install) report.notes.push('The installed copy differs from this checkout; rerun install to update it.');
    const mismatch = hookMismatch(config.data_dir, deps.env ?? process.env);
    if (mismatch) {
      report.hook_data_dir = mismatch.hook;
      if (mismatch.source) report.hook_data_dir_source = mismatch.source;
      if (mismatch.error) report.hook_data_dir_error = mismatch.error;
      report.notes.push(`The collector stores data in ${config.data_dir}, but hooks and export resolve ` +
        mismatchText(mismatch) +
        `; sessions will stay unknown. Set a user-level ${AUDIT_VARIABLES} to the collector data directory or reinstall without --data-dir.`);
    }
    if (platform === 'win32') {
      const info = scheduler.query(config.task_name);
      report.task = { name: config.task_name, ...info, last_result_normal: info.lastResult === undefined || NORMAL_LAST_RESULTS.has(String(info.lastResult)) };
      if (!info.exists) report.notes.push('The scheduled task is missing; rerun install.');
      else if (!info.enabled) report.notes.push('The task is disabled (stopped); run start.');
    }
  }
  const dataDir = opts.dataDir;
  if (dataDir) {
    report.data = { dir: dataDir, exists: existsSync(dataDir), layout: 'missing', projects: [] };
    try {
      const store = report.data.exists ? openStore(dataDir, { create: false }) : null;
      if (store) { report.data.layout = 'ok'; report.data.projects = projectListing(store); }
    } catch (error) {
      if (error.code !== 'LAYOUT_MISMATCH') throw error;
      report.data.layout = 'mismatch';
      report.notes.push(`The data directory layout is not ${LAYOUT_VERSION}; this collector refuses to start (exit 4).`);
    }
    if (report.data.exists && !report.data.projects.length) report.notes.push('No registered repositories: every session stays unknown and is deleted after 24 h.');
  }
  if (Number.isInteger(report.port)) {
    const health = await probe(report.port, { timeoutMs: 1000 });
    const id = report.data?.exists ? dataDirId(dataDir) : null;
    if (health && id && health.data_dir_id === id) {
      report.health = health;
      report.healthy = true;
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
      report.telemetry = telemetryStatus(opts.settingsPath, { port: report.port, recordPath: recordFile(dataDir), environment: process.env });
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

// The real account's default locations (legacy Dayflow and canonical Kordrun), from both the environment and
// the OS profile directory (which ignores a redirected USERPROFILE/HOME). Under the guard an explicit override
// may not name one of them.
function realDefaultKeys(env = process.env) {
  const homes = new Set([homedir()]);
  try { homes.add(userInfo().homedir); } catch { /* no profile information */ }
  const keys = new Set();
  for (const home of homes) {
    if (!home) continue;
    for (const variant of [env, {}]) {
      for (const pointer of ['/machine/collector_install_dir', '/machine/audit_data_dir']) {
        const { legacy, canonical } = defaultLocations(pointer, { env: variant, platform: process.platform, home });
        keys.add(pathKey(legacy));
        keys.add(pathKey(canonical));
      }
    }
    keys.add(pathKey(join(home, '.claude', 'settings.json')));
  }
  return keys;
}

function refuseRealDefault(value, what, env = process.env) {
  if (value && requireOverridesGuard(env) && realDefaultKeys(env).has(pathKey(value))) {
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
    guard, installDir, installed, dataDir, dataSource: data.source, settingsPath, explicitSettings, explicitPort, base,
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

async function registerCommand(ctx, positionals, out, err) {
  const root = resolve(positionals[0] ?? process.cwd());
  const store = openForCli(ctx.need('dataDir'), true, err);
  if (store === 'mismatch') return EXIT.LAYOUT_MISMATCH;
  let project;
  try { project = store.registerProject(root); } catch (error) {
    if (error.code === 'NOT_A_REPOSITORY') { err(error.message); return EXIT.ERROR; }
    throw error;
  }
  out(`Registered repository ${project.common_dir} in ${store.dataDir}.`);
  if (!hasDayflowHook(root)) out('Warning: .claude/settings.json in this checkout does not run the Dayflow audit hook; its sessions cannot be attributed.');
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
    const result = applySetup(settingsPath, { port, recordPath: recordFile(store.dataDir), environment: process.env });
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
    out(JSON.stringify(telemetryStatus(settingsPath, { port, recordPath, environment: process.env }), null, 2));
    return EXIT.OK;
  }
  err('Usage: telemetry setup|revert|status');
  return EXIT.ERROR;
}

async function uninstallCommand(ctx, values, deps, out, err) {
  const installDir = ctx.need('installDir');
  const config = ctx.installed;
  const { platform = process.platform, probe = probeHealth, exec = execFileSync } = deps;
  if (values['delete-data'] && !values.yes) { err('Add --yes to delete collected data.'); return EXIT.ERROR; }
  let code = EXIT.OK;
  if (platform === 'win32') {
    const scheduler = deps.scheduler ?? ctx.scheduler(exec);
    // Not installed and guarded without --task-name: no candidate is known, so no task is touched.
    const candidates = config?.task_candidates ?? (ctx.base !== undefined || !ctx.guard ? ctx.candidates() : []);
    const ours = candidates.filter(name => {
      const info = scheduler.query(name);
      if (!info.exists) return false;
      if (mentions(info.actionCommand, installDir)) return true;
      out(`Task ${name} does not run this install; it was left unchanged.`);
      return false;
    });
    for (const name of ours) scheduler.disable(name);
    if (config) {
      const stopped = await stopInstance({ dataDir: config.data_dir, port: config.port, installDir }, { probe, exec, platform });
      if (!stopped.stopped) { err('The collector could not be stopped (' + stopped.reason + '); tasks were disabled but not removed.'); return EXIT.ERROR; }
    }
    for (const name of ours) { scheduler.remove(name); out(`Removed task ${name}.`); }
  } else if (config) {
    await stopInstance({ dataDir: config.data_dir, port: config.port, installDir }, { probe, exec, platform });
  }
  const dataDir = ctx.dataDir;
  if (dataDir && existsSync(recordFile(dataDir))) {
    try {
      const record = readSmallJson(recordFile(dataDir));
      const { removed, drifted } = applyRevert(record.settings_path, { recordPath: recordFile(dataDir) });
      out(`Reverted telemetry keys in ${record.settings_path}: ${removed.length ? removed.join(', ') : 'none'}.`);
      if (drifted.length) out('Changed since setup and left in place (names only): ' + drifted.join(', '));
    } catch (error) {
      err('Telemetry revert failed (' + (error.code ?? error.name) + '); run telemetry revert --settings <path>.');
      code = EXIT.ERROR;
    }
  }
  if (existsSync(installDir)) {
    if (!existsSync(join(installDir, 'install.json')) && !existsSync(join(installDir, 'app'))) {
      out(`${installDir} does not look like a collector install; it was left in place.`);
    } else {
      rmSync(installDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      out(`Removed ${installDir}.`);
    }
  }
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
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true, strict: true });
  if (command === 'worker') {
    return runWorker({
      dataDir: refuseRealDefault(resolve(values['data-dir']), 'data directory'), port: refuseGuardedPort(parsePort(values.port)),
      instanceId: values.instance, version: values.version, supervisorPid: Number(values.supervisor),
    });
  }
  if (command === 'run' && values.config) {
    const config = readSmallJson(resolve(values.config));
    if (!config || config.invalid || config.schema !== 1 || typeof config.data_dir !== 'string') { err('Unreadable install configuration.'); return EXIT.ERROR; }
    refuseGuardedPort(parsePort(config.port));
    refuseRealDefault(config.data_dir, 'data directory');
    return supervise({ dataDir: config.data_dir, port: config.port, version: config.version, out, err });
  }
  const ctx = context(values);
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
      }, { ...deps, scheduler: deps.scheduler ?? ctx.scheduler(exec), out, warn: err });
    case 'start': case 'stop': {
      ctx.need('installDir');
      const config = ctx.installed;
      if (!config) { err('The collector is not installed.'); return EXIT.NOT_INSTALLED; }
      const platform = deps.platform ?? process.platform;
      if (platform !== 'win32') { err(command + ' supports Windows only.'); return EXIT.ERROR; }
      const scheduler = deps.scheduler ?? ctx.scheduler(exec);
      if (command === 'start') {
        if (!scheduler.query(config.task_name).exists) { err('The scheduled task is missing; rerun install.'); return EXIT.STOPPED_OR_UNHEALTHY; }
        scheduler.enable(config.task_name);
        scheduler.run(config.task_name);
        const health = await waitHealthy(config, probe, deps.waitMs ?? 20000);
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
      return registerCommand(ctx, positionals, out, err);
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
