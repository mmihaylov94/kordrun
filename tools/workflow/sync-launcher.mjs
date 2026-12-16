// Scheduled central audit sync launcher (bug 2026-12-16, plan revisions 002 and 003, sections 3.8 and 3.9).
//
// One `run` probes the audit service (GET /v1/health on the loopback service URL from the machine-local
// audit-central.json), diagnoses an unhealthy WSL user unit read-only, may start that unit without root (the only automated
// action, under every condition of serviceAction), runs `runtime sync --all --deadline-seconds D` for every configured
// project (legacy per-task mode for runtimes that refuse the flag), classifies the outcome, advances the incident state
// machine and sends at most one deduplicated local notification. A single-instance launcher.lock (owner-lock.mjs, wait 0)
// makes an overlapping run record `overlap` in its own run log only (state.json, sync-latest.json and history.jsonl untouched).
//
// Pure functions: parseLauncherConfig, classifyProject, classifyRun, serviceAction, advanceIncident, recordNotification,
// legacyPlan, renderTaskXml and their helpers. runLauncher performs every effect through `deps`; it never falls back to a
// real process, network, WSL or notification effect when one is missing (only createDefaultDeps builds real effects).
// Files under the state folder never contain the service URL, a credential or a project path.
//
// Pinned closure (decision 003, C-3): this module imports only node: builtins, owner-lock.mjs, audit-central-config.mjs,
// config-json.mjs and machine-local.mjs. Do not import collector-windows.mjs, process-runner.mjs or audit-sync.mjs here.
import { execFile, spawn as spawnChild } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { homedir, uptime as osUptime } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import { performance } from 'node:perf_hooks';
import { resolveAuditCentral } from './audit-central-config.mjs';
import { decodeUtf8, parseJson } from './config-json.mjs';
import { nativeAbsolute, requireOverridesGuard } from './machine-local.mjs';
import { acquireOwnerLock } from './owner-lock.mjs';

export const LAUNCHER_LOCK_KIND = 'kordrun-sync-launcher-lock';
export const LAUNCHER_LOCK_LABEL = 'sync-launcher/launcher.lock';
export const STATE_KIND = 'kordrun-sync-launcher-state';
export const LATEST_KIND = 'kordrun-sync-launcher-latest';
export const STATUS_KIND = 'kordrun-sync-launcher-status';
export const CONFIG_FILE_NAME = 'sync-launcher.json';
export const STATE_DIR_NAME = 'sync-launcher';
export const SERVICE_UNIT = 'kordrun-audit.service';
/** Minutes between non-root unit starts: the n-th start waits START_BACKOFF_MINUTES[n-1] before the next one. */
export const START_BACKOFF_MINUTES = Object.freeze([5, 10, 20, 40, 60]);
export const HEALTH_TIMEOUT_MS = 3000;
export const WSL_TIMEOUT_MS = 20000;
export const STATUS_WATCHDOG_MS = 60000;
export const LEGACY_TASK_SECONDS = 120;
export const LEGACY_REPROBE_MS = 24 * 3600 * 1000;
export const KILL_WAIT_MS = 30000;
export const MAINTENANCE_MAX_MS = 24 * 3600 * 1000;
export const HEALTH_RANK = Object.freeze({ neutral: 0, healthy: 1, stalled: 2, failed: 3 });
export const NETWORK_CATEGORIES = Object.freeze(['service-unreachable', 'connect-timeout', 'request-timeout', 'network', 'tls-failed', 'http-5xx']);
/** Substates that get no automated action: the notification carries the manual steps instead. */
export const MANUAL_SUBSTATES = Object.freeze(['user-manager-inactive', 'wsl-unavailable']);
/** Substates for which the non-root unit start may run. */
export const STARTABLE_SUBSTATES = Object.freeze(['unit-inactive', 'unit-failed']);

export const DEFAULTS = Object.freeze({
  deadline_seconds: 210, request_timeout_seconds: 60, watchdog_grace_seconds: 60, parallel: true, incident_after_minutes: 30,
  reminder_hours: 6, interval_minutes: 5, min_consecutive: 3, boot_grace_minutes: 10,
});
const INCIDENT_KEYS = ['incident_after_minutes', 'reminder_hours', 'interval_minutes', 'min_consecutive', 'boot_grace_minutes'];
const MIN = 60000;
const HOUR = 3600000;
const MAX_STDOUT = 32 * 1024 * 1024;
const MAX_STDERR = 8 * 1024;
const POWERSHELL_APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = ms => new Date(ms).toISOString();
const parseTime = value => (typeof value === 'string' ? Date.parse(value) : NaN);
const finite = value => (Number.isFinite(value) ? value : 0);
/** A short code-like string, or 'other' (never a path, URL or free text), or null. */
export function safeCode(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(value) ? value : 'other';
}
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
  return value;
}
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// ---------------------------------------------------------------------------------------------------------------------
// Configuration

const TOP_KEYS = ['schema_version', 'projects', 'distro', 'uid', 'deadline_seconds', 'request_timeout_seconds', 'watchdog_grace_seconds',
  'parallel', 'incident_after_minutes', 'reminder_hours', 'interval_minutes', 'min_consecutive', 'boot_grace_minutes', 'retention', 'service',
  'state_dir'];
const PROJECT_KEYS = ['name', 'cwd', 'node', 'runtime'];
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// D020: request_timeout_seconds is at least 60, the runtime's fixed explicit request timeout, so the watchdog never undercuts it.
const RANGES = { deadline_seconds: [1, 3600], request_timeout_seconds: [60, 600], watchdog_grace_seconds: [0, 600], incident_after_minutes: [1, 1440],
  reminder_hours: [1, 168], interval_minutes: [1, 1440], min_consecutive: [1, 100], boot_grace_minutes: [0, 1440] };

/**
 * Strict machine-local launcher config (`sync-launcher.json`). Returns `{ config }` with defaults applied, or
 * `{ problems: [{ pointer, code }] }`. Codes: parse, duplicate-key, not-object, unknown-key, schema-version, required, type,
 * range, not-absolute, duplicate-name, incomplete-wsl. `distro` and `uid` are optional together (no WSL diagnosis without them).
 */
export function parseLauncherConfig(text, { platform = process.platform } = {}) {
  const problems = [];
  const add = (pointer, code) => { problems.push({ pointer, code }); };
  if (typeof text !== 'string') return { problems: [{ pointer: '', code: 'parse' }] };
  const parsed = parseJson(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (!parsed.ok) {
    for (const error of parsed.errors) add(error.code === 'parse.duplicate-key' ? (error.pointer ?? '') : '', error.code === 'parse.duplicate-key' ? 'duplicate-key' : 'parse');
    return { problems: problems.length ? problems : [{ pointer: '', code: 'parse' }] };
  }
  const value = plain(parsed.value);
  if (!isObject(value)) return { problems: [{ pointer: '', code: 'not-object' }] };
  for (const key of Object.keys(value)) if (!TOP_KEYS.includes(key)) add('/' + (NAME.test(key) ? key : '<key>'), 'unknown-key');
  if (value.schema_version !== 1) add('/schema_version', 'schema-version');
  const config = { schema_version: 1 };
  // projects
  if (!Array.isArray(value.projects) || value.projects.length === 0) add('/projects', value.projects === undefined ? 'required' : 'type');
  else {
    const names = new Set();
    config.projects = [];
    value.projects.forEach((project, index) => {
      const base = '/projects/' + index;
      if (!isObject(project)) { add(base, 'type'); return; }
      for (const key of Object.keys(project)) if (!PROJECT_KEYS.includes(key)) add(base + '/' + (NAME.test(key) ? key : '<key>'), 'unknown-key');
      if (project.name === undefined) add(base + '/name', 'required');
      else if (typeof project.name !== 'string' || !NAME.test(project.name)) add(base + '/name', 'type');
      else if (names.has(project.name)) add(base + '/name', 'duplicate-name');
      else names.add(project.name);
      for (const key of ['cwd', 'node', 'runtime']) {
        if (project[key] === undefined) add(base + '/' + key, 'required');
        else if (typeof project[key] !== 'string' || /[\0\r\n]/.test(project[key])) add(base + '/' + key, 'type');
        else if (!nativeAbsolute(platform, project[key])) add(base + '/' + key, 'not-absolute');
      }
      config.projects.push({ name: project.name, cwd: project.cwd, node: project.node, runtime: project.runtime });
    });
  }
  // WSL identity (optional together)
  if (value.distro !== undefined && (typeof value.distro !== 'string' || !DISTRO.test(value.distro))) add('/distro', 'type');
  if (value.uid !== undefined && (!Number.isSafeInteger(value.uid) || value.uid < 0 || value.uid > 4294967294)) add('/uid', 'type');
  if ((value.distro === undefined) !== (value.uid === undefined)) add(value.distro === undefined ? '/distro' : '/uid', 'incomplete-wsl');
  config.distro = value.distro ?? null;
  config.uid = value.uid ?? null;
  // numbers
  for (const [key, [min, max]] of Object.entries(RANGES)) {
    if (value[key] === undefined) { config[key] = DEFAULTS[key]; continue; }
    if (!Number.isSafeInteger(value[key])) add('/' + key, 'type');
    else if (value[key] < min || value[key] > max) add('/' + key, 'range');
    config[key] = value[key];
  }
  if (value.parallel !== undefined && typeof value.parallel !== 'boolean') add('/parallel', 'type');
  config.parallel = value.parallel ?? DEFAULTS.parallel;
  // retention
  config.retention = { days: 14, max_runs: 2000 };
  if (value.retention !== undefined) {
    if (!isObject(value.retention)) add('/retention', 'type');
    else {
      for (const key of Object.keys(value.retention)) if (!['days', 'max_runs'].includes(key)) add('/retention/' + (NAME.test(key) ? key : '<key>'), 'unknown-key');
      const check = (key, min, max) => {
        const item = value.retention[key];
        if (item === undefined) return;
        if (!Number.isSafeInteger(item)) add('/retention/' + key, 'type');
        else if (item < min || item > max) add('/retention/' + key, 'range');
        config.retention[key] = item;
      };
      check('days', 1, 365);
      check('max_runs', 10, 100000);
    }
  }
  // service policy
  config.service = { auto_start: true };
  if (value.service !== undefined) {
    if (!isObject(value.service)) add('/service', 'type');
    else {
      for (const key of Object.keys(value.service)) if (key !== 'auto_start') add('/service/' + (NAME.test(key) ? key : '<key>'), 'unknown-key');
      if (value.service.auto_start !== undefined && typeof value.service.auto_start !== 'boolean') add('/service/auto_start', 'type');
      config.service.auto_start = value.service.auto_start ?? true;
    }
  }
  if (value.state_dir !== undefined) {
    if (typeof value.state_dir !== 'string' || /[\0\r\n]/.test(value.state_dir)) add('/state_dir', 'type');
    else if (!nativeAbsolute(platform, value.state_dir)) add('/state_dir', 'not-absolute');
  }
  config.state_dir = value.state_dir ?? null;
  return problems.length ? { problems } : { config };
}

/**
 * The default config path: `%LOCALAPPDATA%\Kordrun\sync-launcher.json` on Windows, `$XDG_DATA_HOME/kordrun/sync-launcher.json`
 * elsewhere; null under the test guard (KORDRUN_REQUIRE_OVERRIDES / DAYFLOW_REQUIRE_OVERRIDES), which needs --config.
 */
export function defaultConfigPath({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  if (requireOverridesGuard(env)) return null;
  if (platform === 'win32') {
    const local = typeof env.LOCALAPPDATA === 'string' && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'Kordrun', CONFIG_FILE_NAME);
  }
  const data = typeof env.XDG_DATA_HOME === 'string' && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
  return posix.join(data, 'kordrun', CONFIG_FILE_NAME);
}

/** The state folder: config.state_dir, else `sync-launcher` next to the config file. */
export function stateDirFor(config, configPath) {
  return config?.state_dir ?? join(dirname(configPath), STATE_DIR_NAME);
}

/** Reads and parses a config file: `{ config }`, `{ problems }` or `{ missing: true }`. */
export function readLauncherConfig(path, options = {}) {
  let bytes;
  try { bytes = readFileSync(path); } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return { missing: true };
    return { problems: [{ pointer: '', code: 'unreadable' }] };
  }
  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) return { problems: [{ pointer: '', code: 'parse' }] };
  return parseLauncherConfig(decoded.text, options);
}

/** Maintenance file `{ until, reason }`: active only while `until` is in the future and at most 24 h ahead. */
export function parseMaintenance(text, nowMs) {
  if (typeof text !== 'string') return { active: false, invalid: false, until: null };
  let value;
  try { value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { return { active: false, invalid: true, until: null }; }
  const until = parseTime(value?.until);
  if (!isObject(value) || typeof value.reason !== 'string' || !Number.isFinite(until) || until <= nowMs || until - nowMs > MAINTENANCE_MAX_MS) {
    return { active: false, invalid: true, until: null };
  }
  return { active: true, invalid: false, until: iso(until) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Service URL, loopback rule and WSL argument lists

/** Strict loopback test (same rule as audit-sync.mjs isLoopbackHost; copied to keep the pinned closure). */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const value = host.toLowerCase();
  if (value === 'localhost' || value === '::1' || value === '[::1]') return true;
  return isIP(value) === 4 && value.split('.')[0] === '127';
}

/** The service URL from audit-central.json through resolveAuditCentral: `{ url, caFile }` or `{ problem }`. Never logged. */
export function resolveServiceUrl({ env = process.env, platform = process.platform, home } = {}) {
  let central;
  try { central = resolveAuditCentral({ env, platform, ...(home ? { home } : {}) }); } catch { return { problem: 'central-invalid' }; }
  const value = central?.service_url?.value;
  if (typeof value !== 'string' || !value) return { problem: 'no-service-url' };
  let url;
  try { url = new URL(value); } catch { return { problem: 'central-invalid' }; }
  if (!isLoopbackHost(url.hostname)) return { problem: 'not-loopback' };
  return { url: value, caFile: central?.ca_file?.value ?? null };
}

const wslPrefix = (distro, uid) => ['-d', distro, '--exec', '/usr/bin/env', 'XDG_RUNTIME_DIR=/run/user/' + uid, 'systemctl', '--user'];
/** Read-only diagnosis: `systemctl --user show -p ActiveState,SubState,NRestarts kordrun-audit.service` in the distribution. */
export const wslShowArgv = (distro, uid) => [...wslPrefix(distro, uid), 'show', '-p', 'ActiveState,SubState,NRestarts', SERVICE_UNIT];
/**
 * The only automated action: a non-root `systemctl --user --no-block start kordrun-audit.service` (D020: it queues the
 * start job and returns at once, so a slow unit start never holds the launcher run).
 */
export const wslStartArgv = (distro, uid) => [...wslPrefix(distro, uid), '--no-block', 'start', SERVICE_UNIT];

/**
 * Substate of an unhealthy service from the wsl.exe result `{ status, stdout, stderr?, code? }` and the previously seen
 * NRestarts: wsl-unavailable, user-manager-inactive, unit-inactive, unit-failed, unit-activating, api-unresponsive,
 * crash-looping or unit-unknown. Returns `{ substate, nrestarts }`.
 */
export function diagnoseService(result, lastNRestarts = null) {
  if (!result || result.status === null || result.status === undefined) return { substate: 'wsl-unavailable', nrestarts: null };
  const stdout = typeof result.stdout === 'string' ? result.stdout : '';
  const text = stdout + '\n' + (typeof result.stderr === 'string' ? result.stderr : '');
  const props = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^([A-Za-z]+)=(.*)$/.exec(line.trim());
    if (match) props[match[1]] = match[2].trim();
  }
  if (result.status === 0 && props.ActiveState) {
    const n = /^\d+$/.test(props.NRestarts ?? '') ? Number(props.NRestarts) : null;
    const rising = Number.isSafeInteger(n) && Number.isSafeInteger(lastNRestarts) && n > lastNRestarts;
    const state = props.ActiveState;
    let substate;
    // D020: SubState auto-restart means systemd is already bringing the unit back by itself, whatever ActiveState says
    // (activating, or failed while the timer runs), so it is never started from here.
    if (props.SubState === 'auto-restart') substate = rising ? 'crash-looping' : 'unit-activating';
    else if (state === 'active') substate = rising ? 'crash-looping' : 'api-unresponsive';
    else if (['activating', 'deactivating', 'reloading'].includes(state)) substate = rising ? 'crash-looping' : 'unit-activating';
    else if (state === 'failed') substate = 'unit-failed';
    else if (state === 'inactive') substate = 'unit-inactive';
    else substate = 'unit-unknown';
    return { substate, nrestarts: n };
  }
  if (/Failed to connect to (the )?bus|DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR|No medium found/i.test(text)) return { substate: 'user-manager-inactive', nrestarts: null };
  return { substate: 'wsl-unavailable', nrestarts: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Service policy

const freshService = () => ({ consecutive_unhealthy: 0, next_start_at: null, start_attempts: 0, last_substate: null, last_nrestarts: null });
function normalizeService(value) {
  const base = freshService();
  if (!isObject(value)) return base;
  return {
    consecutive_unhealthy: Number.isSafeInteger(value.consecutive_unhealthy) && value.consecutive_unhealthy >= 0 ? value.consecutive_unhealthy : 0,
    next_start_at: typeof value.next_start_at === 'string' ? value.next_start_at : null,
    start_attempts: Number.isSafeInteger(value.start_attempts) && value.start_attempts >= 0 ? value.start_attempts : 0,
    last_substate: typeof value.last_substate === 'string' ? value.last_substate : null,
    last_nrestarts: Number.isSafeInteger(value.last_nrestarts) ? value.last_nrestarts : null,
  };
}

/**
 * Decide the service action for one run. `diagnosis = { healthy: true|false|null, substate, nrestarts }` (healthy null: no
 * probe was possible). The non-root unit start runs only when auto_start is on, no valid maintenance file exists, the
 * substate is unit-inactive or unit-failed, the service was unhealthy for at least 2 consecutive runs and the backoff step
 * allows it (5, 10, 20, 40, then 60 min). user-manager-inactive and wsl-unavailable give `manual` (no action).
 * Returns `{ action: 'none'|'start-unit'|'manual', reason, next_start_at, state }`.
 */
export function serviceAction(serviceState, diagnosis, nowMs, { autoStart = true, maintenance = false } = {}) {
  const prev = normalizeService(serviceState);
  if (diagnosis?.healthy === true) {
    const state = { ...freshService(), last_nrestarts: prev.last_nrestarts };
    return { action: 'none', reason: 'healthy', next_start_at: null, state };
  }
  if (diagnosis?.healthy !== false) return { action: 'none', reason: 'not-probed', next_start_at: prev.next_start_at, state: prev };
  const substate = typeof diagnosis.substate === 'string' ? diagnosis.substate : null;
  const state = { ...prev, consecutive_unhealthy: prev.consecutive_unhealthy + 1, last_substate: substate,
    last_nrestarts: Number.isSafeInteger(diagnosis.nrestarts) ? diagnosis.nrestarts : prev.last_nrestarts };
  const none = reason => ({ action: 'none', reason, next_start_at: state.next_start_at, state });
  if (MANUAL_SUBSTATES.includes(substate)) return { action: 'manual', reason: substate, next_start_at: state.next_start_at, state };
  if (!STARTABLE_SUBSTATES.includes(substate)) return none(substate ?? 'unknown');
  if (!autoStart) return none('auto-start-disabled');
  if (maintenance) return none('maintenance');
  if (state.consecutive_unhealthy < 2) return none('first-unhealthy-run');
  const next = parseTime(state.next_start_at);
  if (Number.isFinite(next) && nowMs < next) return none('backoff');
  state.start_attempts += 1;
  const minutes = START_BACKOFF_MINUTES[Math.min(state.start_attempts, START_BACKOFF_MINUTES.length) - 1];
  state.next_start_at = iso(nowMs + minutes * MIN);
  return { action: 'start-unit', reason: substate, next_start_at: state.next_start_at, state };
}

// ---------------------------------------------------------------------------------------------------------------------
// Classification

/** Pending count of a runtime pending object or status task (documents + revisions + requests + outbox), or null. */
export function pendingSum(value) {
  if (Number.isFinite(value)) return value;
  if (!isObject(value)) return null;
  const n = item => (Array.isArray(item) ? item.length : finite(item));
  return n(value.documents ?? value.pending_documents) + n(value.revisions ?? value.pending_revisions) + n(value.requests ?? value.pending_requests)
    + n(value.outbox ?? value.outbox_batches);
}
const emptyProgress = () => ({ batches: 0, documents: 0, revisions: 0, requests: 0 });
/** Sum of batches, documents, revisions and requests of a progress object. */
export const progressCount = progress => (isObject(progress)
  ? finite(progress.batches) + finite(progress.documents) + finite(progress.revisions) + finite(progress.requests) : 0);
const worst = items => items.reduce((best, item) => (best === null || HEALTH_RANK[item.health] > HEALTH_RANK[best.health] ? item : best), null);
const laterTime = (a, b) => (typeof b === 'string' && (!a || b > a) ? b : a);

/** Fallback category of a runtime task result that has no `category` field. */
function categoryOfStatus(task) {
  switch (task?.status) {
    case 'synced': return 'synced';
    case 'busy': return 'busy';
    case 'pending': return task.reason === 'deadline' ? 'budget' : task.reason === 'journal-busy' ? 'journal-busy' : 'error';
    case 'offline': return 'network';
    case 'rejected': return 'rejected';
    case 'not-configured': return 'not-configured';
    case 'backoff': return 'backoff';
    default: return 'error';
  }
}
function busyTracking(token, previous, nowMs, { incidentAfterMinutes, minConsecutive }) {
  const same = previous && previous.busy_token === token && typeof previous.busy_since === 'string';
  const busySince = same ? previous.busy_since : iso(nowMs);
  const busyCount = same && Number.isSafeInteger(previous.busy_count) ? previous.busy_count + 1 : 1;
  const stalled = busyCount >= minConsecutive && nowMs - parseTime(busySince) >= incidentAfterMinutes * MIN;
  return { busy_since: busySince, busy_count: busyCount, stalled };
}
const failedResult = (category, reason, extra = {}) => ({ category, health: 'failed', reason: safeCode(reason ?? category), pending_before: null, pending_after: null,
  progress: emptyProgress(), last_success_at: null, busy_token: null, busy_since: null, busy_count: 0, ...extra });

/**
 * Classify one project's run. New mode: `output` is the parsed `runtime sync --all --deadline-seconds` JSON. Legacy mode
 * (`legacy: true`): `output = { status_before, status_after, runs: [{ task, output, exitCode, watchdogKilled, spawnError,
 * attempted_at }], status_error: null | { category, reason } }`. Options: `{ exitCode, watchdogKilled, spawnError, legacy,
 * previous, nowMs, incidentAfterMinutes, minConsecutive }` where `previous` is `state.projects[name]`.
 * Returns `{ category, health, reason, pending_before, pending_after, progress, last_success_at, busy_token, busy_since,
 * busy_count }` plus `task_states` in legacy mode.
 */
export function classifyProject(output, { exitCode = null, watchdogKilled = false, spawnError = null, legacy = false, previous = {}, nowMs = Date.now(),
  incidentAfterMinutes = DEFAULTS.incident_after_minutes, minConsecutive = DEFAULTS.min_consecutive } = {}) {
  const prev = isObject(previous) ? previous : {};
  const limits = { incidentAfterMinutes, minConsecutive };
  if (legacy) return classifyLegacy(output, prev, nowMs, limits);
  const keep = { last_success_at: typeof prev.last_success_at === 'string' ? prev.last_success_at : null };
  if (spawnError) return failedResult('spawn-failed', spawnError, keep);
  if (watchdogKilled) return failedResult('watchdog-killed', 'watchdog', keep);
  if (exitCode === 3) return failedResult('not-configured', isObject(output) ? output.code : null, keep);
  if (!isObject(output) || !Array.isArray(output.tasks)) return failedResult('invalid-output', exitCode === null ? 'no-exit-code' : 'exit-' + exitCode, keep);
  if (exitCode !== 0 && exitCode !== 1) return failedResult('error', 'exit-' + exitCode, keep);
  const progress = emptyProgress();
  let pendingBefore = null, pendingAfter = null, lastSuccess = keep.last_success_at;
  const failed = [], budget = [], busy = [], other = [];
  for (const task of output.tasks) {
    if (!isObject(task)) { failed.push({ category: 'invalid-output', reason: 'task-not-object' }); continue; }
    if (isObject(task.progress)) for (const key of Object.keys(progress)) progress[key] += finite(task.progress[key]);
    const before = pendingSum(task.pending_before);
    if (before !== null) pendingBefore = (pendingBefore ?? 0) + before;
    const after = pendingSum(task.pending);
    if (after !== null) pendingAfter = (pendingAfter ?? 0) + after;
    lastSuccess = laterTime(lastSuccess, task.last_success_at);
    const category = typeof task.category === 'string' ? task.category : categoryOfStatus(task);
    const reason = task.reason ?? task.last_error ?? null;
    if (category === 'synced') other.push({ category, health: 'healthy', reason: null });
    else if (category === 'budget') budget.push({ category, reason: reason ?? 'deadline' });
    else if (category === 'busy' || category === 'journal-busy') busy.push({ category, reason, token: (typeof task.task === 'string' ? task.task : '') + '#' + (typeof task.lock?.token === 'string' ? task.lock.token : '') });
    else if (category === 'backoff') other.push({ category, health: 'neutral', reason });
    else failed.push({ category, reason });
  }
  const candidates = [...other];
  for (const item of failed) candidates.push({ ...item, health: 'failed' });
  if (budget.length) candidates.push({ category: 'budget', health: progressCount(progress) > 0 ? 'healthy' : 'stalled', reason: budget[0].reason });
  let busyInfo = { busy_token: null, busy_since: null, busy_count: 0 };
  if (busy.length) {
    const tracked = busyTracking(busy[0].token, prev, nowMs, limits);
    busyInfo = { busy_token: busy[0].token, busy_since: tracked.busy_since, busy_count: tracked.busy_count };
    candidates.push({ category: busy[0].category, health: tracked.stalled ? 'stalled' : 'neutral', reason: busy[0].reason });
  }
  const chosen = worst(candidates) ?? { category: 'synced', health: 'healthy', reason: null };
  return { category: safeCode(chosen.category), health: chosen.health, reason: safeCode(chosen.reason), pending_before: pendingBefore, pending_after: pendingAfter,
    progress, last_success_at: lastSuccess, ...busyInfo };
}

const statusTasks = output => (isObject(output) && Array.isArray(output.tasks) ? output.tasks.filter(task => isObject(task) && typeof task.task === 'string') : []);
function legacyTaskOutcome(run, fell) {
  if (run.spawnError) return { category: 'spawn-failed', health: 'failed', reason: run.spawnError };
  if (run.watchdogKilled) return fell ? { category: 'budget', health: 'healthy', reason: 'watchdog' } : { category: 'watchdog-killed', health: 'failed', reason: 'watchdog' };
  const out = run.output;
  if (run.exitCode === 3) return { category: 'not-configured', health: 'failed', reason: isObject(out) ? out.code : null };
  if (!isObject(out) || typeof out.status !== 'string') return { category: 'invalid-output', health: 'failed', reason: run.exitCode === null ? 'no-exit-code' : 'exit-' + run.exitCode };
  if (![0, 1, 75].includes(run.exitCode)) return { category: 'error', health: 'failed', reason: 'exit-' + run.exitCode };
  switch (out.status) {
    case 'synced': return { category: 'synced', health: 'healthy', reason: null };
    case 'pending':
      if (out.reason === 'journal-busy') return { category: 'journal-busy', health: 'busy', reason: 'journal-busy' };
      return { category: 'budget', health: fell ? 'healthy' : 'stalled', reason: out.reason ?? 'pending' };
    case 'offline':
      if (out.last_error === 'timeout' && fell) return { category: 'budget', health: 'healthy', reason: 'timeout' };
      return { category: 'network', health: 'failed', reason: out.last_error ?? 'offline' };
    case 'busy': return { category: 'busy', health: 'busy', reason: 'busy' };
    case 'backoff': return { category: 'backoff', health: 'neutral', reason: 'backoff' };
    case 'rejected': return { category: 'rejected', health: 'failed', reason: isObject(out.rejected) ? out.rejected.code : out.last_error };
    case 'not-configured': return { category: 'not-configured', health: 'failed', reason: out.reason };
    case 'error': return { category: 'error', health: 'failed', reason: out.error };
    default: return { category: 'invalid-output', health: 'failed', reason: 'unknown-status' };
  }
}
function classifyLegacy(output, prev, nowMs, limits) {
  const lastKnown = typeof prev.last_success_at === 'string' ? prev.last_success_at : null;
  const previousTasks = isObject(prev.tasks) ? prev.tasks : {};
  if (!isObject(output) || output.status_error) {
    const error = isObject(output?.status_error) ? output.status_error : { category: 'invalid-output', reason: 'status' };
    return { ...failedResult(error.category, error.reason, { last_success_at: lastKnown }), task_states: clone(previousTasks) };
  }
  const before = new Map(statusTasks(output.status_before).map(task => [task.task, task]));
  const after = output.status_after ? new Map(statusTasks(output.status_after).map(task => [task.task, task])) : null;
  const progress = emptyProgress();
  let pendingBefore = 0, pendingAfter = after ? 0 : null, lastSuccess = lastKnown;
  for (const [task, entry] of before) {
    pendingBefore += pendingSum(entry) ?? 0;
    lastSuccess = laterTime(lastSuccess, entry.last_success_at);
    const later = after?.get(task);
    if (!later) continue;
    const drop = (a, b) => Math.max(0, a - b);
    const len = item => (Array.isArray(item) ? item.length : 0);
    progress.documents += drop(len(entry.pending_documents), len(later.pending_documents));
    progress.revisions += drop(finite(entry.pending_revisions), finite(later.pending_revisions));
    progress.requests += drop(finite(entry.pending_requests), finite(later.pending_requests));
    progress.batches += drop(finite(entry.outbox_batches), finite(later.outbox_batches));
  }
  if (after) for (const entry of after.values()) { pendingAfter += pendingSum(entry) ?? 0; lastSuccess = laterTime(lastSuccess, entry.last_success_at); }
  const taskStates = clone(previousTasks);
  const candidates = [];
  for (const run of Array.isArray(output.runs) ? output.runs : []) {
    const pb = before.has(run.task) ? pendingSum(before.get(run.task)) : null;
    const pa = after ? (after.has(run.task) ? pendingSum(after.get(run.task)) : 0) : null;
    const fell = pb !== null && pa !== null && pa < pb;
    const outcome = legacyTaskOutcome(run, fell);
    if (isObject(run.output)) lastSuccess = laterTime(lastSuccess, run.output.last_success_at);
    const previousTask = isObject(previousTasks[run.task]) ? previousTasks[run.task] : {};
    const next = { last_attempt_at: run.attempted_at ?? iso(nowMs), last_category: safeCode(outcome.category), busy_since: null, busy_count: 0, busy_token: null };
    let health = outcome.health;
    if (health === 'busy') {
      const tracked = busyTracking('legacy-busy', previousTask, nowMs, limits);
      next.busy_token = 'legacy-busy';
      next.busy_since = tracked.busy_since;
      next.busy_count = tracked.busy_count;
      health = tracked.stalled ? 'stalled' : 'neutral';
    }
    taskStates[run.task] = next;
    candidates.push({ category: outcome.category, health, reason: outcome.reason });
  }
  let chosen = worst(candidates);
  if (!chosen) chosen = pendingBefore > 0 ? { category: 'budget', health: 'neutral', reason: 'not-reached' } : { category: 'synced', health: 'healthy', reason: null };
  return { category: safeCode(chosen.category), health: chosen.health, reason: safeCode(chosen.reason), pending_before: pendingBefore, pending_after: pendingAfter,
    progress, last_success_at: lastSuccess, busy_token: null, busy_since: null, busy_count: 0, task_states: taskStates };
}

/**
 * Legacy-mode order: the tasks of a `sync status` output with anything pending, least recently attempted first (never
 * attempted first, then by `projectState.tasks[task].last_attempt_at`, then by task path). Returns `[{ task, pending }]`.
 */
export function legacyPlan(statusOutput, projectState, nowMs) {
  void nowMs;
  const tasks = isObject(projectState?.tasks) ? projectState.tasks : {};
  const attempted = task => (isObject(tasks[task]) && typeof tasks[task].last_attempt_at === 'string' && Number.isFinite(parseTime(tasks[task].last_attempt_at))
    ? parseTime(tasks[task].last_attempt_at) : null);
  return statusTasks(statusOutput)
    .map(entry => ({ task: entry.task, pending: pendingSum(entry) ?? 0 }))
    .filter(item => item.pending > 0)
    .sort((a, b) => {
      const ta = attempted(a.task), tb = attempted(b.task);
      if (ta === null && tb !== null) return -1;
      if (tb === null && ta !== null) return 1;
      if (ta !== null && tb !== null && ta !== tb) return ta - tb;
      return a.task < b.task ? -1 : a.task > b.task ? 1 : 0;
    });
}

/**
 * Run health: `overlap` when the launcher lock was busy; `failed` when the probe was unhealthy and no project made
 * progress; otherwise the worst project health (failed > stalled > healthy > neutral), all-neutral (or none) is neutral.
 */
export function classifyRun({ service = null, projects = [], overlap = false } = {}) {
  if (overlap) return { health: 'overlap' };
  const list = Array.isArray(projects) ? projects : [];
  const progressed = list.some(project => progressCount(project?.progress) > 0);
  if (service?.healthy === false && !progressed) return { health: 'failed' };
  const chosen = worst(list.filter(project => Object.hasOwn(HEALTH_RANK, project?.health)));
  return { health: chosen ? chosen.health : 'neutral' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Incident and notification state machine

const freshIncident = () => ({ status: 'ok', since: null, consecutive_non_healthy: 0, incident_id: null, notified_at: null, last_reminder_at: null });
/** A complete launcher state with defaults; tolerant to an absent, older or malformed state.json. */
export function normalizeState(value) {
  const raw = isObject(value) ? value : {};
  const incident = freshIncident();
  if (isObject(raw.incident)) {
    if (['ok', 'degraded', 'open'].includes(raw.incident.status)) incident.status = raw.incident.status;
    for (const key of ['since', 'incident_id', 'notified_at', 'last_reminder_at']) if (typeof raw.incident[key] === 'string') incident[key] = raw.incident[key];
    if (Number.isSafeInteger(raw.incident.consecutive_non_healthy) && raw.incident.consecutive_non_healthy >= 0) incident.consecutive_non_healthy = raw.incident.consecutive_non_healthy;
  }
  let pending = null;
  const p = raw.pending_notification;
  if (isObject(p) && ['incident', 'reminder', 'recovery'].includes(p.kind)) {
    pending = { kind: p.kind, incident_id: typeof p.incident_id === 'string' ? p.incident_id : null, substate: typeof p.substate === 'string' ? p.substate : null,
      attempts: Number.isSafeInteger(p.attempts) && p.attempts >= 0 ? p.attempts : 0, first_attempt_at: typeof p.first_attempt_at === 'string' ? p.first_attempt_at : null,
      last_code: typeof p.last_code === 'string' ? p.last_code : null };
  }
  return {
    kind: STATE_KIND, schema_version: 1,
    last_run_at: typeof raw.last_run_at === 'string' ? raw.last_run_at : null,
    last_healthy_at: typeof raw.last_healthy_at === 'string' ? raw.last_healthy_at : null,
    incident, pending_notification: pending, service: normalizeService(raw.service),
    projects: isObject(raw.projects) ? clone(raw.projects) : {},
  };
}

const MANUAL_STEPS = {
  'user-manager-inactive': 'The WSL user manager is not running, so the audit service cannot start by itself. Open a terminal in the configured WSL distribution, or follow "Safe manual recovery" in docs/AUDIT_BACKEND.md.',
  'wsl-unavailable': 'WSL or the configured distribution is not available. Start the distribution, then follow "Safe manual recovery" in docs/AUDIT_BACKEND.md.',
};
/** Title and body of a notification (no paths, URLs, user names or machine values). */
export function notificationText(pending) {
  const since = typeof pending?.incident_id === 'string' ? pending.incident_id.replace(/\.\d{3}Z$/, 'Z') : 'an earlier run';
  const steps = MANUAL_STEPS[pending?.substate] ? ' ' + MANUAL_STEPS[pending.substate] : '';
  switch (pending?.kind) {
    case 'incident': return { title: 'Kordrun audit sync needs attention', body: 'Central audit sync has not been healthy since ' + since + '.' + steps + ' Details: kordrun sync-launcher status.' };
    case 'reminder': return { title: 'Kordrun audit sync is still failing', body: 'The incident opened at ' + since + ' is still open.' + steps + ' Details: kordrun sync-launcher status.' };
    case 'recovery': return { title: 'Kordrun audit sync recovered', body: 'Central audit sync is healthy again (incident since ' + since + ').' };
    default: return { title: 'Kordrun audit sync', body: 'Test notification from the Kordrun sync launcher.' };
  }
}

/**
 * Advance the incident machine by one run (pure). `run = { health, substate }`; `thresholds` = incident_after_minutes,
 * reminder_hours, interval_minutes, min_consecutive, boot_grace_minutes; `uptimeMs` null means unknown (no grace applied).
 * Order: gap rebase of a degraded state; transition by health; at most one notification (a newly queued one replaces any
 * retained pending one). Returns `{ state, notifications: [{ kind, incident_id, title, body }], events }`.
 */
export function advanceIncident(state, run, nowMs, thresholds = {}, uptimeMs = null) {
  const t = { ...Object.fromEntries(INCIDENT_KEYS.map(key => [key, DEFAULTS[key]])) };
  for (const key of INCIDENT_KEYS) if (Number.isFinite(thresholds?.[key])) t[key] = thresholds[key];
  const s = normalizeState(state);
  const at = iso(nowMs);
  const events = [];
  let incident = { ...s.incident };
  let pending = s.pending_notification;
  let queued = null;
  const lastRun = parseTime(s.last_run_at);
  if (Number.isFinite(lastRun) && nowMs - lastRun > 3 * t.interval_minutes * MIN && incident.status === 'degraded') {
    incident.since = at;
    incident.consecutive_non_healthy = 0;
    events.push('gap_rebased');
  }
  const health = run?.health;
  const substate = typeof run?.substate === 'string' ? run.substate : null;
  if (health === 'healthy') {
    if (incident.status === 'open') {
      if (incident.notified_at) queued = { kind: 'recovery', incident_id: incident.incident_id, substate: null };
      else { pending = null; events.push('incident_closed_unnotified'); }
    }
    incident = freshIncident();
    s.last_healthy_at = at;
  } else if (health === 'failed' || health === 'stalled') {
    incident.consecutive_non_healthy += 1;
    if (incident.status === 'ok') {
      incident = { ...freshIncident(), status: 'degraded', since: at, consecutive_non_healthy: 1 };
    } else if (incident.status === 'degraded') {
      const since = parseTime(incident.since);
      const graceOk = !Number.isFinite(uptimeMs) || uptimeMs >= t.boot_grace_minutes * MIN;
      if (incident.consecutive_non_healthy >= t.min_consecutive && Number.isFinite(since) && nowMs - since >= t.incident_after_minutes * MIN && graceOk) {
        incident = { ...incident, status: 'open', incident_id: incident.since, notified_at: null, last_reminder_at: null };
        queued = { kind: 'incident', incident_id: incident.incident_id, substate };
        events.push('incident_opened');
      }
    } else if (incident.status === 'open' && incident.notified_at) {
      const base = parseTime(incident.last_reminder_at ?? incident.notified_at);
      if (Number.isFinite(base) && nowMs - base >= t.reminder_hours * HOUR) queued = { kind: 'reminder', incident_id: incident.incident_id, substate };
    }
  }
  if (queued) pending = { ...queued, attempts: 0, first_attempt_at: null, last_code: null };
  s.incident = incident;
  s.pending_notification = pending;
  s.last_run_at = at;
  const notifications = pending ? [{ kind: pending.kind, incident_id: pending.incident_id, ...notificationText(pending) }] : [];
  return { state: s, notifications, events };
}

/**
 * Record a notification attempt (pure). Success: `incident` sets notified_at, `reminder` sets last_reminder_at,
 * `recovery` only clears; the matching pending notification is cleared. Failure: the pending one is kept with
 * attempts + 1, first_attempt_at and last_code, and is retried on later runs.
 */
export function recordNotification(state, kind, { ok = false, code = null } = {}, nowMs) {
  const s = normalizeState(state);
  const at = iso(nowMs);
  const pending = s.pending_notification;
  if (ok) {
    if (kind === 'incident' && s.incident.status === 'open') s.incident.notified_at = at;
    if (kind === 'reminder' && s.incident.status === 'open') s.incident.last_reminder_at = at;
    if (pending?.kind === kind) s.pending_notification = null;
  } else if (pending?.kind === kind) {
    s.pending_notification = { ...pending, attempts: pending.attempts + 1, first_attempt_at: pending.first_attempt_at ?? at, last_code: safeCode(code) ?? 'failed' };
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------------
// Scheduled task XML (a sibling of collector-windows.mjs taskXml; kept here for the pinned closure)

const xmlText = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/** Quote one argument for CommandLineToArgvW (same rule as collector-windows.mjs quoteArg). */
export function quoteArg(arg) {
  const text = String(arg);
  if (text !== '' && !/[\s"]/.test(text)) return text;
  let out = '"';
  let slashes = 0;
  for (const ch of text) {
    if (ch === '\\') { slashes += 1; continue; }
    out += ch === '"' ? '\\'.repeat(slashes * 2 + 1) + '"' : '\\'.repeat(slashes) + ch;
    slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2) + '"';
}
const DURATION = /^P(?!$)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/;

/**
 * Task Scheduler XML for the launcher, from inputs only: a TimeTrigger repeating every `intervalMinutes` plus a
 * LogonTrigger, IgnoreNew, ExecutionTimeLimit `executionTimeLimit`, StartWhenAvailable, InteractiveToken (least
 * privilege) and the action `<systemRoot>\System32\conhost.exe --headless <node> <entry> run --config <config>`.
 * `node`, `entry` and `config` must be absolute Windows paths; `userId` is optional (omitted: the registering user).
 * The declaration names no encoding, so the file may be saved as UTF-8 or as UTF-16 with a byte-order mark.
 */
export function renderTaskXml({ node, entry, config, userId = null, systemRoot = 'C:\\Windows', intervalMinutes = 5, executionTimeLimit = 'PT15M',
  startBoundary = '2026-01-01T00:00:00', description = 'Kordrun central audit sync launcher' } = {}) {
  for (const [name, value] of Object.entries({ node, entry, config, systemRoot })) {
    if (typeof value !== 'string' || /[\0\r\n]/.test(value) || !nativeAbsolute('win32', value)) throw new TypeError(name + ' must be an absolute Windows path');
  }
  if (userId !== null && (typeof userId !== 'string' || !userId || /[\0\r\n]/.test(userId))) throw new TypeError('userId must be a non-empty single-line string');
  if (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) throw new TypeError('intervalMinutes must be 1-1440');
  if (typeof executionTimeLimit !== 'string' || !DURATION.test(executionTimeLimit)) throw new TypeError('executionTimeLimit must be an ISO 8601 duration');
  if (typeof startBoundary !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(startBoundary)) throw new TypeError('startBoundary must be a local date-time');
  const command = win32.join(systemRoot, 'System32', 'conhost.exe');
  const args = ['--headless', node, entry, 'run', '--config', config].map(quoteArg).join(' ');
  const user = userId ? `\n      <UserId>${xmlText(userId)}</UserId>` : '';
  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${xmlText(description)}</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>${user}
    </LogonTrigger>
    <TimeTrigger>
      <StartBoundary>${startBoundary}</StartBoundary>
      <Repetition>
        <Interval>PT${intervalMinutes}M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">${user}
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>${executionTimeLimit}</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlText(command)}</Command>
      <Arguments>${xmlText(args)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

// ---------------------------------------------------------------------------------------------------------------------
// State folder files

function readJsonFile(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}
function writeJsonAtomic(path, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const temp = path + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 10);
  try {
    writeFileSync(temp, text);
    renameSync(temp, path);
  } catch {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    writeFileSync(path, text);
  }
}
const runStamp = ms => iso(ms).replace(/[-:]/g, '').replace('.', '');
/** Run ID and log name: `run-<UTC stamp>-<pid>`. */
export const runIdOf = (nowMs, pid) => 'run-' + runStamp(nowMs) + '-' + pid;

function createRunLog(path, now) {
  return (t, fields = {}) => {
    try { appendFileSync(path, JSON.stringify({ t, at: iso(now()), ...fields }) + '\n'); } catch { /* logging never fails a run */ }
  };
}

/** Deletes run logs older than `days` and beyond the `max_runs` newest (never `keep`). Returns the number removed. */
export function applyRetention(logDir, { days, max_runs: maxRuns }, nowMs, keep = null) {
  let names;
  try { names = readdirSync(logDir).filter(name => /^run-[0-9TZ]+-\d+\.jsonl$/.test(name)).sort(); } catch { return 0; }
  let removed = 0;
  const excess = Math.max(0, names.length - maxRuns);
  names.forEach((name, index) => {
    if (name === keep) return;
    let old = index < excess;
    if (!old) { try { old = nowMs - statSync(join(logDir, name)).mtimeMs > days * 24 * HOUR; } catch { old = false; } }
    if (old) { try { rmSync(join(logDir, name), { force: true }); removed++; } catch { /* retried next run */ } }
  });
  return removed;
}

function appendHistory(path, line, maxRuns) {
  try { appendFileSync(path, JSON.stringify(line) + '\n'); } catch { return; }
  let lines;
  try { lines = readFileSync(path, 'utf8').split('\n').filter(Boolean); } catch { return; }
  if (lines.length > 2 * maxRuns) {
    try { writeJsonLinesAtomic(path, lines.slice(-maxRuns)); } catch { /* trimmed next run */ }
  }
}
function writeJsonLinesAtomic(path, lines) {
  const temp = path + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 10);
  writeFileSync(temp, lines.join('\n') + '\n');
  renameSync(temp, path);
}

/**
 * `status`: `{ exitCode, status }` from state.json and sync-latest.json (read only). Exit 4 while an incident is open, a
 * notification is pending, or the last run is older than 3 intervals (stale, also when no run was recorded); else 0.
 */
export function readLauncherStatus({ root, config, nowMs }) {
  const s = normalizeState(readJsonFile(join(root, 'state.json')));
  const latest = readJsonFile(join(root, 'sync-latest.json'));
  const lastRun = parseTime(s.last_run_at);
  const interval = config?.interval_minutes ?? DEFAULTS.interval_minutes;
  const stale = !Number.isFinite(lastRun) || nowMs - lastRun > 3 * interval * MIN;
  const notificationPending = s.pending_notification !== null;
  const exitCode = s.incident.status === 'open' || notificationPending || stale ? 4 : 0;
  const status = {
    kind: STATUS_KIND, schema_version: 1, configured: true,
    health: isObject(latest) && typeof latest.health === 'string' ? latest.health : null,
    run_id: isObject(latest) && typeof latest.run_id === 'string' ? latest.run_id : null,
    last_run_at: s.last_run_at, last_healthy_at: s.last_healthy_at, stale, notification_pending: notificationPending,
    pending_notification: s.pending_notification ? { kind: s.pending_notification.kind, attempts: s.pending_notification.attempts, last_code: s.pending_notification.last_code } : null,
    incident: { status: s.incident.status, since: s.incident.since, incident_id: s.incident.incident_id, notified_at: s.incident.notified_at },
    service: isObject(latest?.service) ? latest.service : null,
    projects: Array.isArray(latest?.projects) ? latest.projects.map(project => ({ name: project?.name ?? null, category: project?.category ?? null, health: project?.health ?? null,
      pending_after: project?.pending_after ?? null, legacy: project?.legacy ?? null })) : [],
  };
  return { exitCode, status };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

const parseOutput = text => {
  if (typeof text !== 'string' || !text.trim()) return null;
  try { return JSON.parse(text); } catch { return null; }
};
const isUsageRefusal = (exitCode, output) => exitCode === 2 && isObject(output) && output.kind === 'kordrun-diagnostics'
  && Array.isArray(output.diagnostics) && output.diagnostics.some(item => item?.code === 'usage');
const validStatus = output => isObject(output) && output.kind === 'kordrun-audit-sync-status' && Array.isArray(output.tasks);

/** Missing effect dependencies never fall back to real effects. */
function withFallbacks(deps) {
  return {
    now: Date.now,
    monotonic: () => performance.now(),
    pid: process.pid,
    uptimeMs: () => null,
    timer: (ms, fn) => { const handle = setTimeout(fn, ms); return () => clearTimeout(handle); },
    spawn: () => { throw Object.assign(new Error('no spawn dependency'), { code: 'no-spawn' }); },
    killTree: () => {},
    probeHealth: async () => ({ ok: null, status: null, code: 'not-probed' }),
    wslExec: async () => ({ status: null, stdout: '', stderr: '', code: 'no-wsl' }),
    notify: async () => ({ ok: false, code: 'no-notifier' }),
    acquireLock: acquireOwnerLock,
    ...deps,
  };
}

/** Run one child under a watchdog: the tree is killed only when `watchdogMs` expires. Never rejects. */
async function runChild(ctx, project, argv, watchdogMs) {
  const { d, log } = ctx;
  let handle;
  try { handle = d.spawn(argv, { cwd: project.cwd }); } catch (error) {
    return { exitCode: null, stdout: '', stderr: '', error: safeCode(error?.code) ?? 'spawn-failed', watchdogKilled: false };
  }
  let killed = false, cancelWait = () => {};
  let abandon;
  const abandoned = new Promise(resolve => { abandon = resolve; });
  const cancel = d.timer(watchdogMs, () => {
    killed = true;
    log('watchdog', { project: project.name, after_ms: watchdogMs });
    try { d.killTree(handle.pid); } catch { /* best effort */ }
    cancelWait = d.timer(KILL_WAIT_MS, () => abandon({ exitCode: null, stdout: '', stderr: '', error: null, abandoned: true }));
  });
  let result;
  try { result = await Promise.race([Promise.resolve(handle.done), abandoned]); } catch (error) {
    result = { exitCode: null, stdout: '', stderr: '', error: safeCode(error?.code) ?? 'spawn-failed' };
  }
  try { cancel?.(); } catch { /* ignore */ }
  try { cancelWait?.(); } catch { /* ignore */ }
  result = isObject(result) ? result : {};
  return { exitCode: Number.isSafeInteger(result.exitCode) ? result.exitCode : null, stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '', error: result.error ? safeCode(result.error) : null, watchdogKilled: killed };
}

function statusError(child, output) {
  if (child.error) return { category: 'spawn-failed', reason: child.error };
  if (child.watchdogKilled) return { category: 'watchdog-killed', reason: 'status-watchdog' };
  if (child.exitCode === 3) return { category: 'not-configured', reason: isObject(output) ? output.code : null };
  return { category: 'invalid-output', reason: 'status' };
}

async function runLegacy(ctx, project, previous, startedMono) {
  const { d, config, nowMs } = ctx;
  const statusArgv = [project.node, project.runtime, 'sync', 'status'];
  const before = await runChild(ctx, project, statusArgv, STATUS_WATCHDOG_MS);
  const beforeOut = parseOutput(before.stdout);
  if (!validStatus(beforeOut)) {
    return { output: { status_error: statusError(before, beforeOut), runs: [] }, exitCode: before.exitCode, watchdogKilled: before.watchdogKilled };
  }
  const plan = legacyPlan(beforeOut, previous, nowMs);
  const runs = [];
  for (const item of plan) {
    if (d.monotonic() - startedMono >= config.deadline_seconds * 1000) break;
    const attemptedAt = iso(d.now());
    const child = await runChild(ctx, project, [project.node, project.runtime, 'sync', item.task], (LEGACY_TASK_SECONDS + config.watchdog_grace_seconds) * 1000);
    runs.push({ task: item.task, output: parseOutput(child.stdout), exitCode: child.exitCode, watchdogKilled: child.watchdogKilled, spawnError: child.error, attempted_at: attemptedAt });
  }
  let afterOut = beforeOut;
  if (runs.length) {
    const after = await runChild(ctx, project, statusArgv, STATUS_WATCHDOG_MS);
    afterOut = parseOutput(after.stdout);
  }
  return { output: { status_before: beforeOut, status_after: validStatus(afterOut) ? afterOut : null, runs, status_error: null },
    exitCode: runs.length ? runs[runs.length - 1].exitCode : before.exitCode, watchdogKilled: runs.some(run => run.watchdogKilled) };
}

async function runProject(project, ctx) {
  const { d, config, state, log, nowMs } = ctx;
  const previous = isObject(state.projects[project.name]) ? state.projects[project.name] : {};
  const started = d.monotonic();
  const limits = { previous, nowMs, incidentAfterMinutes: config.incident_after_minutes, minConsecutive: config.min_consecutive };
  let legacyInfo = isObject(previous.legacy) ? previous.legacy : null;
  const probed = parseTime(legacyInfo?.probed_at);
  let legacy = Boolean(legacyInfo) && Number.isFinite(probed) && nowMs >= probed && nowMs - probed < LEGACY_REPROBE_MS;
  log('project-start', { project: project.name, mode: legacy ? 'legacy' : 'deadline' });
  let result, exitCode = null, watchdogKilled = false;
  try {
    if (!legacy) {
      const D = config.deadline_seconds;
      const child = await runChild(ctx, project, [project.node, project.runtime, 'sync', '--all', '--deadline-seconds', String(D)],
        (D + config.request_timeout_seconds + config.watchdog_grace_seconds) * 1000);
      const output = parseOutput(child.stdout);
      if (isUsageRefusal(child.exitCode, output)) {
        legacy = true;
        legacyInfo = { detected_at: legacyInfo?.detected_at ?? iso(nowMs), probed_at: iso(nowMs) };
        log('legacy', { project: project.name, detected: true });
      } else {
        legacyInfo = null;
        exitCode = child.exitCode;
        watchdogKilled = child.watchdogKilled;
        result = classifyProject(output, { exitCode, watchdogKilled, spawnError: child.error, legacy: false, ...limits });
      }
    }
    if (legacy) {
      const run = await runLegacy(ctx, project, previous, started);
      exitCode = run.exitCode;
      watchdogKilled = run.watchdogKilled;
      result = classifyProject(run.output, { legacy: true, ...limits });
    }
  } catch (error) {
    result = failedResult('error', safeCode(error?.code) ?? 'launcher-error', { last_success_at: previous.last_success_at ?? null });
  }
  const durationMs = Math.max(0, Math.round(d.monotonic() - started));
  const nextState = {
    last_category: result.category, last_success_at: result.last_success_at ?? null, pending_after: result.pending_after ?? null,
    busy_token: result.busy_token ?? null, busy_since: result.busy_since ?? null, busy_count: result.busy_count ?? 0, legacy: legacyInfo,
    tasks: result.task_states ?? (isObject(previous.tasks) ? clone(previous.tasks) : {}),
  };
  const entry = { name: project.name, category: result.category, health: result.health, reason: result.reason, exit_code: exitCode, duration_ms: durationMs,
    pending_before: result.pending_before, pending_after: result.pending_after, progress: result.progress, last_success_at: result.last_success_at ?? null,
    watchdog_killed: watchdogKilled, legacy };
  log('project-end', { project: project.name, category: entry.category, health: entry.health, reason: entry.reason, exit_code: exitCode, duration_ms: durationMs,
    pending_after: entry.pending_after, progress: entry.progress, legacy });
  return { entry, nextState };
}

/**
 * One scheduled run (effectful). `deps`: `{ root, now(), monotonic(), pid, uptimeMs(), timer(ms, fn) -> cancel(),
 * spawn(argv, { cwd }) -> { pid, done: Promise<{ exitCode, stdout, stderr, error? }> }, killTree(pid),
 * probeHealth(timeoutMs) -> { ok: true|false|null, status, code }, wslExec(argv, timeoutMs) -> { status, stdout, stderr?, code? },
 * notify({ title, body }) -> { ok, code }, acquireLock?(options) (default owner-lock acquireOwnerLock), lockDeps? }`.
 * Returns `{ exitCode, latest }`: exit 0 for every completed run including overlap, 1 only for an unexpected internal failure.
 */
export async function runLauncher({ config, deps }) {
  const d = withFallbacks(deps ?? {});
  const root = d.root;
  if (typeof root !== 'string' || !root) throw new TypeError('deps.root (the state folder) is required');
  const logDir = join(root, 'logs');
  mkdirSync(logDir, { recursive: true });
  const startedMs = d.now();
  const startedMono = d.monotonic();
  const runId = runIdOf(startedMs, d.pid);
  const log = createRunLog(join(logDir, runId + '.jsonl'), d.now);
  log('start', { run_id: runId, projects: config.projects.length, parallel: config.parallel });
  let lock;
  try {
    lock = d.acquireLock({ file: join(root, 'launcher.lock'), label: LAUNCHER_LOCK_LABEL, kind: LAUNCHER_LOCK_KIND, waitMs: 0, ...(d.lockDeps ? { deps: d.lockDeps } : {}) });
  } catch (error) {
    lock = { held: false, report: { verdict: 'error', reason: 'lock-error', code: safeCode(error?.code), holder_pid: null } };
  }
  if (!lock?.held) {
    const report = isObject(lock?.report) ? lock.report : {};
    const durationMs = Math.max(0, Math.round(d.monotonic() - startedMono));
    const lockInfo = { verdict: safeCode(report.verdict), reason: safeCode(report.reason), holder_pid: Number.isSafeInteger(report.holder_pid) ? report.holder_pid : null, code: safeCode(report.code) };
    // D020: an overlap run writes only its own run log; history.jsonl and its trimming belong to the lock holder.
    log('end', { health: 'overlap', lock: lockInfo, duration_ms: durationMs });
    return { exitCode: 0, latest: { kind: LATEST_KIND, schema_version: 1, run_id: runId, started_at: iso(startedMs), finished_at: iso(d.now()), duration_ms: durationMs, health: 'overlap', lock: lockInfo } };
  }
  try {
    let state = normalizeState(readJsonFile(join(root, 'state.json')));
    const nowMs = d.now();
    let maintenance = { active: false, invalid: false, until: null };
    const maintenancePath = join(root, 'maintenance.json');
    if (existsSync(maintenancePath)) {
      let text = null;
      try { text = readFileSync(maintenancePath, 'utf8'); } catch { /* invalid below */ }
      maintenance = parseMaintenance(text ?? '', nowMs);
      if (maintenance.invalid) log('maintenance_invalid', {});
      else log('maintenance', { until: maintenance.until });
    }
    // Service probe and read-only diagnosis.
    let probe;
    try { probe = await d.probeHealth(HEALTH_TIMEOUT_MS); } catch { probe = { ok: false, status: null, code: 'probe-error' }; }
    const healthy = probe?.ok === true ? true : probe?.ok === false ? false : null;
    log('probe', { ok: healthy, status: Number.isSafeInteger(probe?.status) ? probe.status : null, code: safeCode(probe?.code) });
    const diagnosis = { healthy, substate: null, nrestarts: null };
    if (healthy === false && config.distro !== null) {
      let shown;
      try { shown = await d.wslExec(wslShowArgv(config.distro, config.uid), WSL_TIMEOUT_MS); } catch { shown = { status: null }; }
      Object.assign(diagnosis, diagnoseService(shown, state.service.last_nrestarts));
      log('wsl', { substate: diagnosis.substate, status: Number.isSafeInteger(shown?.status) ? shown.status : null, nrestarts: diagnosis.nrestarts });
    } else if (healthy === false) {
      diagnosis.substate = 'not-diagnosed';
    }
    const decision = serviceAction(state.service, diagnosis, nowMs, { autoStart: config.service.auto_start, maintenance: maintenance.active });
    let actionStatus = null;
    if (decision.action === 'start-unit') {
      let started;
      try { started = await d.wslExec(wslStartArgv(config.distro, config.uid), WSL_TIMEOUT_MS); } catch { started = { status: null }; }
      actionStatus = Number.isSafeInteger(started?.status) ? started.status : null;
    }
    log('action', { action: decision.action, reason: safeCode(decision.reason), status: actionStatus, next_start_at: decision.next_start_at });
    state.service = decision.state;
    // Projects (a failure in one never stops the others).
    const ctx = { d, config, state, log, nowMs };
    const outcomes = config.parallel
      ? await Promise.all(config.projects.map(project => runProject(project, ctx)))
      : await config.projects.reduce(async (list, project) => [...(await list), await runProject(project, ctx)], Promise.resolve([]));
    const projects = outcomes.map(item => item.entry);
    state.projects = Object.fromEntries(config.projects.map((project, index) => [project.name, outcomes[index].nextState]));
    const run = classifyRun({ service: diagnosis, projects });
    // Incident machine and at most one notification.
    let uptime = null;
    try { uptime = d.uptimeMs(); } catch { uptime = null; }
    const advanced = advanceIncident(state, { health: run.health, substate: diagnosis.substate }, nowMs, config, uptime);
    state = advanced.state;
    for (const event of advanced.events) log(event, {});
    const notifications = [];
    for (const notification of advanced.notifications.slice(0, 1)) {
      let sent;
      try { sent = await d.notify({ title: notification.title, body: notification.body }); } catch (error) { sent = { ok: false, code: safeCode(error?.code) ?? 'notify-error' }; }
      const ok = sent?.ok === true;
      const code = ok ? null : safeCode(sent?.code) ?? 'failed';
      state = recordNotification(state, notification.kind, { ok, code }, d.now());
      notifications.push({ kind: notification.kind, ok, code });
      log('notify', { kind: notification.kind, ok, code });
    }
    const finishedMs = d.now();
    const durationMs = Math.max(0, Math.round(d.monotonic() - startedMono));
    const latest = {
      kind: LATEST_KIND, schema_version: 1, run_id: runId, started_at: iso(startedMs), finished_at: iso(finishedMs), duration_ms: durationMs, health: run.health,
      service: { healthy, substate: diagnosis.substate, action: decision.action },
      projects,
      incident: { status: state.incident.status, since: state.incident.since, incident_id: state.incident.incident_id },
      notifications, notification_pending: state.pending_notification !== null, stale: false, maintenance: maintenance.active,
    };
    writeJsonAtomic(join(root, 'state.json'), state);
    writeJsonAtomic(join(root, 'sync-latest.json'), latest);
    appendHistory(join(root, 'history.jsonl'), {
      run_id: runId, started_at: iso(startedMs), duration_ms: durationMs, health: run.health, service_healthy: healthy, incident_status: state.incident.status,
      projects: projects.map(project => ({ name: project.name, category: project.category, pending_after: project.pending_after, documents_uploaded: finite(project.progress?.documents) })),
    }, config.retention.max_runs);
    applyRetention(logDir, config.retention, finishedMs, runId + '.jsonl');
    log('end', { health: run.health, duration_ms: durationMs, incident_status: state.incident.status, notification_pending: latest.notification_pending });
    return { exitCode: 0, latest };
  } catch (error) {
    log('error', { code: safeCode(error?.code) ?? 'launcher-error' });
    return { exitCode: 1, latest: null };
  } finally {
    try { lock.release(); } catch { /* the next run judges the lock */ }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Real effects (used by the CLI only)

const systemRootOf = env => env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
function decodeConsole(buffer) {
  if (!Buffer.isBuffer(buffer)) return typeof buffer === 'string' ? buffer : '';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  let zeros = 0;
  for (let i = 1; i < Math.min(buffer.length, 200); i += 2) if (buffer[i] === 0) zeros++;
  return buffer.length >= 4 && zeros >= Math.min(buffer.length, 200) / 4 ? buffer.toString('utf16le') : buffer.toString('utf8');
}

/** Spawn a child without a shell; stdout is kept up to 32 MiB, stderr only as a short tail (never logged). */
export function spawnProcess(argv, { cwd, platform = process.platform, env = process.env } = {}) {
  const child = spawnChild(argv[0], argv.slice(1), { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], detached: platform !== 'win32' });
  const out = [];
  let outBytes = 0, errTail = Buffer.alloc(0);
  child.stdout?.on('data', chunk => { if (outBytes < MAX_STDOUT) out.push(chunk); outBytes += chunk.length; });
  child.stderr?.on('data', chunk => { errTail = Buffer.concat([errTail, chunk]); if (errTail.length > MAX_STDERR) errTail = errTail.subarray(errTail.length - MAX_STDERR); });
  const done = new Promise(resolve => {
    let settled = false;
    const finish = value => { if (!settled) { settled = true; resolve(value); } };
    child.on('error', error => finish({ exitCode: null, stdout: '', stderr: '', error: error?.code ?? 'spawn-failed' }));
    child.on('close', code => finish({ exitCode: Number.isSafeInteger(code) ? code : null, stdout: Buffer.concat(out).toString('utf8'), stderr: errTail.toString('utf8'), error: null }));
  });
  return { pid: child.pid ?? null, done };
}

/** Kill a process tree: taskkill /T /F on Windows, SIGKILL to the process group elsewhere. */
export function killProcessTree(pid, { platform = process.platform, env = process.env } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return;
  if (platform === 'win32') {
    const taskkill = win32.join(systemRootOf(env), 'System32', 'taskkill.exe');
    try { execFile(existsSync(taskkill) ? taskkill : 'taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, shell: false }, () => {}); } catch { /* best effort */ }
    return;
  }
  try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

/** GET <service>/v1/health with a timeout; `{ ok, status, code }`, ok null when no loopback service URL is configured. */
export function createHealthProbe(service) {
  return timeoutMs => new Promise(resolve => {
    if (!service?.url) { resolve({ ok: null, status: null, code: service?.problem ?? 'no-service-url' }); return; }
    let settled = false, req = null, timer = null;
    const finish = value => { if (settled) return; settled = true; clearTimeout(timer); try { req?.destroy(); } catch { /* closed */ } resolve(value); };
    try {
      const url = new URL(service.url);
      const secure = url.protocol === 'https:';
      let ca;
      if (secure && service.caFile) { try { ca = readFileSync(service.caFile); } catch { finish({ ok: false, status: null, code: 'ca-unreadable' }); return; } }
      const options = { method: 'GET', hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || (secure ? 443 : 80), path: url.pathname.replace(/\/+$/, '') + '/v1/health',
        agent: false, headers: { accept: 'application/json', connection: 'close' }, ...(secure ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : {}) };
      timer = setTimeout(() => finish({ ok: false, status: null, code: 'timeout' }), timeoutMs);
      req = (secure ? httpsRequest : httpRequest)(options, response => {
        response.resume();
        response.on('end', () => finish({ ok: response.statusCode === 200, status: response.statusCode ?? null, code: response.statusCode === 200 ? null : 'http-' + response.statusCode }));
        response.on('error', () => finish({ ok: false, status: response.statusCode ?? null, code: 'network' }));
      });
      req.on('error', error => finish({ ok: false, status: null, code: safeCode(error?.code) ?? 'network' }));
      req.end();
    } catch (error) { finish({ ok: false, status: null, code: safeCode(error?.code) ?? 'probe-error' }); }
  });
}

/** Run wsl.exe with an argument list (no shell); `{ status, stdout, stderr, code }`, status null when it did not complete. */
export function createWslExec({ platform = process.platform, env = process.env } = {}) {
  return (argv, timeoutMs) => new Promise(resolve => {
    if (platform !== 'win32') { resolve({ status: null, stdout: '', stderr: '', code: 'unsupported-platform' }); return; }
    const wsl = win32.join(systemRootOf(env), 'System32', 'wsl.exe');
    try {
      execFile(existsSync(wsl) ? wsl : 'wsl.exe', argv, { windowsHide: true, shell: false, timeout: timeoutMs, encoding: 'buffer', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        const status = !error ? 0 : Number.isSafeInteger(error.code) ? error.code : null;
        resolve({ status, stdout: decodeConsole(stdout), stderr: decodeConsole(stderr), code: error ? (error.killed ? 'timeout' : safeCode(typeof error.code === 'string' ? error.code : null)) : null });
      });
    } catch (error) { resolve({ status: null, stdout: '', stderr: '', code: safeCode(error?.code) ?? 'spawn-failed' }); }
  });
}

/** The toast script for Windows PowerShell 5.1 (WinRT ToastNotificationManager, the PowerShell AppUserModelID). */
export function toastScript({ title, body }) {
  const b64 = text => Buffer.from(String(text), 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
    `$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(title)}'))`,
    `$body = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(body)}'))`,
    '$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
    '$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
    '$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
    "$texts = $template.GetElementsByTagName('text')",
    '$null = $texts.Item(0).AppendChild($template.CreateTextNode($title))',
    '$null = $texts.Item(1).AppendChild($template.CreateTextNode($body))',
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($template)',
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${POWERSHELL_APP_ID}').Show($toast)`,
  ].join('\n');
}

/** Show one toast through Windows PowerShell 5.1; `{ ok, code }`. */
export function createToastNotifier({ platform = process.platform, env = process.env } = {}) {
  return ({ title, body }) => new Promise(resolve => {
    if (platform !== 'win32') { resolve({ ok: false, code: 'unsupported-platform' }); return; }
    const powershell = win32.join(systemRootOf(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (!existsSync(powershell)) { resolve({ ok: false, code: 'powershell-missing' }); return; }
    const encoded = Buffer.from(toastScript({ title, body }), 'utf16le').toString('base64');
    try {
      execFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded], { windowsHide: true, shell: false, timeout: 30000 },
        error => resolve(error ? { ok: false, code: error.killed ? 'timeout' : Number.isSafeInteger(error.code) ? 'exit-' + error.code : safeCode(error.code) ?? 'failed' } : { ok: true, code: null }));
    } catch (error) { resolve({ ok: false, code: safeCode(error?.code) ?? 'spawn-failed' }); }
  });
}

/** Real dependencies for runLauncher: the state folder `root`, the service URL resolved once (never logged). */
export function createDefaultDeps({ root, env = process.env, platform = process.platform } = {}) {
  const service = resolveServiceUrl({ env, platform });
  return {
    root, env, now: Date.now, monotonic: () => performance.now(), pid: process.pid, uptimeMs: () => osUptime() * 1000,
    timer: (ms, fn) => { const handle = setTimeout(fn, ms); return () => clearTimeout(handle); },
    spawn: (argv, { cwd }) => spawnProcess(argv, { cwd, platform, env }),
    killTree: pid => killProcessTree(pid, { platform, env }),
    probeHealth: createHealthProbe(service),
    wslExec: createWslExec({ platform, env }),
    notify: createToastNotifier({ platform, env }),
    acquireLock: acquireOwnerLock,
  };
}
