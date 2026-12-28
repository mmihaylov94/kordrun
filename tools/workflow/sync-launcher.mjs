// Scheduled central audit sync launcher (bug 2026-12-16, plan revisions 002 and 003, sections 3.8 and 3.9).
//
// One `run` probes the audit service (GET /v1/health on the loopback service URL from the machine-local
// audit-central.json), diagnoses an unhealthy WSL user unit read-only, may start that unit without root (the only automated
// action, under every condition of serviceAction), runs `runtime sync --all --deadline-seconds D` for every configured
// project (legacy per-task mode for runtimes that refuse the flag), classifies every listed task, keeps per-task
// conditions, advances the incident state machine and sends deduplicated local notifications.
//
// Monitoring rules (follow-up F001, decisions 001 and 002):
// - Conditions (DC1, M1, M3, M4; F003 decision 001 CM1 to CM3): every listed task has one outcome (resolved, progressing,
//   held, waiting, unresolved). Current-run evidence (C, this run's own acknowledged uploads) is kept apart from progress
//   between runs (H, for example autoSync or another process): an explicit failure uses C only (held with C, unresolved
//   without it), a stalled kind (busy, journal-busy, budget, backoff) is progressing with C or H. A held task's condition is
//   created or keeps its kind, health failed, but it is neither observed nor timed (R-C). Unresolved tasks, blocked
//   documents, project-level failures, vanished tasks with unsent data, a listing that shrank to empty, the service (a
//   failed probe in a run without C in any task) and a corrupt state.json are conditions in state.conditions; only an
//   observation clears one, so a resolved task, project or probe never masks another. A progressing or held task that has
//   not been seen synced for reminder_hours is a slow-drain condition.
// - Incident (DC2, B1, M2): it tracks the condition set, accumulates observed time (a gap neither counts nor resets),
//   opens after incident_after_minutes of observed time (less a jitter slack S = min(interval / 2, 60 s); each run adds at
//   most a cap that follows the real cadence, decision 003 R1), min_consecutive observed runs and the boot grace, and
//   closes only when the set is empty (silently only when the set was emptied by removing projects from the
//   configuration and nothing was cleared by observation in that run, R3). After a rebuild (upgrade or corrupt state) it
//   cannot close before every listed task was observed resolved or progressing.
// - Notification retry (follow-up F002, decision 001): a delivered attention notice (incident, reminder, or a merged
//   pre-lock incident) creates a recovery obligation (state.recovery_owed) naming that incident. The recovery is sent only
//   by a holder run whose state after its merge and incident advance is healthy (no condition, no incomplete rebuild,
//   incident ok), whose run health is not failed or stalled, in which no task progressed on H alone (F003 CM4) and no
//   legacy timeout or watchdog pass was converted to a progressing budget (`interrupted`, F003 decision 002 R1);
//   otherwise it is held without counting an attempt, and a failed send is retried by the next healthy run.
//   A retained incident or reminder is retried only while it is still true, with a body built from the current run;
//   otherwise it is dropped. A configuration close (never in a run that merged a notified lock incident) ends only the
//   obligation of the incident it closes. Invariant: no recovery in an unhealthy run, and exactly one recovery after a
//   delivered attention notice (except a configuration close, a corrupt state.json, and the documented resend after a
//   failed state.json write).
// - Before launcher.lock (DC3, M5, M6, m1 to m5; decision 003 R2, R5, K1): a live, recent holder is harmless overlap
//   (exit 0; its own run log plus log retention that keeps the live holder's log). A stuck holder's condition dates
//   from the lock's creation; a lock token reaches a notice only when it is a safe code.
//   Any other failed acquisition, or a live holder older than stuckThresholdMs, never probes, syncs or starts the unit and
//   never writes state.json, sync-latest.json or history.jsonl; it logs the ledger key, applies log retention, keeps the
//   alerts/ ledger (exclusive creation only) and notifies once at the threshold, then every reminder period; exit 5. The
//   next holder merges notified markers into the incident (one recovery notice, or one "lock cleared" notice when sync
//   conditions remain) and clears the ledger. The lock is never taken over; `kordrun sync-launcher unlock --token`
//   removes one named non-live instance.
// - Blocked documents (DC4): counted apart from uploadable pending, a stalled `blocked` condition, never retried.
//
// Pure functions: parseLauncherConfig, classifyProject, classifyRun, updateConditions, serviceAction, advanceIncident,
// recordNotification, mergePrelockIncident, legacyPlan, stuckThresholdMs, classifyLockReport, prelockKey, renderTaskXml and
// their helpers. runLauncher performs every effect through `deps`; it never falls back to a real process, network, WSL or
// notification effect when one is missing (only createDefaultDeps builds real effects).
// Files under the state folder never contain the service URL, a credential or a project path.
//
// Pinned closure (decision 003, C-3): this module imports only node: builtins, owner-lock.mjs, audit-central-config.mjs,
// config-json.mjs and machine-local.mjs. Do not import collector-windows.mjs, process-runner.mjs or audit-sync.mjs here.
import { execFile, spawn as spawnChild } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { homedir, uptime as osUptime } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import { performance } from 'node:perf_hooks';
import { resolveAuditCentral } from './audit-central-config.mjs';
import { decodeUtf8, parseJson } from './config-json.mjs';
import { nativeAbsolute, requireOverridesGuard } from './machine-local.mjs';
import { acquireOwnerLock, lockDiagnostic, removeJudgedLock } from './owner-lock.mjs';

export const LAUNCHER_LOCK_KIND = 'kordrun-sync-launcher-lock';
export const LAUNCHER_LOCK_LABEL = 'sync-launcher/launcher.lock';
export const ALERT_CLAIM_KIND = 'kordrun-sync-launcher-alert-claim';
export const ALERT_CLAIM_LABEL = 'sync-launcher/alerts/prelock.notifying';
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
export const TOAST_TIMEOUT_MS = 30000;
/** Run and project health ranking (decision 001 DC1): failed > stalled > neutral > progressing > healthy. */
export const HEALTH_RANK = Object.freeze({ healthy: 0, progressing: 1, neutral: 2, stalled: 3, failed: 4 });
/** Condition kinds shown as stalled; every other kind (the runtime failure categories, service) is failed. */
export const STALLED_KINDS = Object.freeze(['budget', 'busy', 'journal-busy', 'backoff', 'blocked', 'slow-drain', 'task-missing', 'listing-empty', 'not-reached', 'state-corrupt']);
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
 * range, not-absolute, duplicate-name, incomplete-wsl, exceeds-max-runs (min_consecutive above retention.max_runs). `distro` and `uid` are optional together (no WSL diagnosis without them).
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
  // M6: the pre-lock ledger counts runs from the retained run logs, so min_consecutive may not exceed max_runs.
  if (Number.isSafeInteger(config.min_consecutive) && Number.isSafeInteger(config.retention.max_runs) && config.min_consecutive > config.retention.max_runs) {
    add('/min_consecutive', 'exceeds-max-runs');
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
// Classification (F001 decision 001 DC1 and DC4; decision 002 M1, M3 and m6)
//
// Every listed task gets one outcome: resolved (synced and not rejected), progressing, held, waiting (not reached, or a
// legacy task that was listed but not attempted with uploadable pending) or unresolved(kind). The check order is
// rejected, blocked (a separate condition), failure categories, progressing, resolved.
// Evidence (F003 decision 001 CM1, amendment A1): C (current run) is this run's own acknowledged uploads: the task's
// runtime progress count above 0; in legacy mode a last_success_at in the run's output or status_after later than the
// task's status_before entry (the invocation window; another process inside the window also counts, G7). H (historical)
// is progress between runs only: a last_success_at later than the task memory, a first sighting with a success within
// the last interval, or in legacy mode the memory fallback when status_before has no entry. A pending drop is never
// evidence. An explicit failure (every failed kind except rejected) uses C only: with C it is held (its condition is
// created or keeps its kind, neither observed nor timed, health of its kind, rule R-C), without C it is unresolved, so H
// never changes its outcome. The stalled kinds (busy, journal-busy, budget, backoff) are progressing with C or H (marked
// `historical` on H alone, which never proves a recovery) and unresolved from the first observation without either. A
// legacy timeout or watchdog kill is never held: with C it is converted to a progressing budget pass (F001 D3) marked
// `interrupted`, which clears its condition but never proves a recovery (decision 002 R1); without C it is unresolved.
// A task with uploadable pending that has not been seen synced for reminder_hours is unresolved (slow-drain) even while
// it progresses or is held.

/** Uploadable pending of a runtime pending object or status task (documents + revisions + requests + outbox), or null. Blocked documents are not counted. */
export function pendingSum(value) {
  if (Number.isFinite(value)) return value;
  if (!isObject(value)) return null;
  const n = item => (Array.isArray(item) ? item.length : finite(item));
  return n(value.documents ?? value.pending_documents) + n(value.revisions ?? value.pending_revisions) + n(value.requests ?? value.pending_requests)
    + n(value.outbox ?? value.outbox_batches);
}
const countOf = item => (Array.isArray(item) ? item.length : Number.isFinite(item) && item > 0 ? item : 0);
/** Blocked documents (never uploadable): the new format's `blocked` count or the legacy status's `blocked` list; 0 when absent. */
export function blockedSum(value) {
  return isObject(value) ? countOf(value.blocked) : 0;
}
const emptyProgress = () => ({ batches: 0, documents: 0, revisions: 0, requests: 0 });
/** Sum of batches, documents, revisions and requests of a progress object. */
export const progressCount = progress => (isObject(progress)
  ? finite(progress.batches) + finite(progress.documents) + finite(progress.revisions) + finite(progress.requests) : 0);
const rankOf = health => (Object.hasOwn(HEALTH_RANK, health) ? HEALTH_RANK[health] : -1);
const worst = items => items.reduce((best, item) => (best === null || rankOf(item.health) > rankOf(best.health) ? item : best), null);
const laterTime = (a, b) => (typeof b === 'string' && Number.isFinite(parseTime(b)) && (!a || parseTime(b) > parseTime(a)) ? b : a);
/** Display health of a condition kind: the stalled kinds, everything else (runtime failure categories) failed. */
export const healthOfKind = kind => (STALLED_KINDS.includes(kind) ? 'stalled' : 'failed');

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
/**
 * The outcome of one observed task from its category, its current-run evidence C and its between-runs evidence H (M1
 * check order; F003 CM1): an explicit failure is held with C and unresolved without it (H is ignored); a stalled kind is
 * progressing with C, progressing and `historical` with H alone, else unresolved.
 */
function resolveOutcome(category, current, between = false) {
  if (category === 'rejected') return { outcome: 'unresolved', kind: 'rejected' };
  if (category === 'synced') return { outcome: 'resolved', kind: null };
  if (healthOfKind(category) === 'failed') return { outcome: current ? 'held' : 'unresolved', kind: category };
  if (current) return { outcome: 'progressing', kind: category };
  return between ? { outcome: 'progressing', kind: category, historical: true } : { outcome: 'unresolved', kind: category };
}
/** Slow-drain (M1) replaces a progressing or held outcome; the `historical` and `interrupted` markers belong to a progressing outcome only. */
function withSlowDrain(resolved, mem, pending, nowMs, reminderHours) {
  return (resolved.outcome === 'progressing' || resolved.outcome === 'held') && slowDrainDue(mem, pending, nowMs, reminderHours) ? { outcome: 'unresolved', kind: 'slow-drain' } : resolved;
}
// F003 CM2: a held task shows the health of its kind (failed), never progressing.
const OUTCOME_HEALTH = { resolved: 'healthy', progressing: 'progressing', waiting: 'neutral' };
const outcomeHealth = item => OUTCOME_HEALTH[item.outcome] ?? healthOfKind(item.kind);
/** A task memory entry after a counted observation (state.projects[name].tasks[task]). */
function observedMemory(memory, { pending, blocked, success, synced, nowMs }) {
  const prev = isObject(memory) ? memory : {};
  return { ...prev, pending, blocked, last_success_at: laterTime(typeof prev.last_success_at === 'string' ? prev.last_success_at : null, success),
    seen_at: iso(nowMs), synced_at: synced ? iso(nowMs) : (typeof prev.synced_at === 'string' ? prev.synced_at : null),
    first_seen_at: typeof prev.first_seen_at === 'string' ? prev.first_seen_at : iso(nowMs) };
}
/** M1 slow-drain cap: uploadable pending above 0 and no synced observation (or first sighting) for reminder_hours. */
function slowDrainDue(memory, pending, nowMs, reminderHours) {
  if (!(pending > 0)) return false;
  const base = parseTime(memory?.synced_at ?? memory?.first_seen_at);
  return Number.isFinite(base) && nowMs - base >= reminderHours * HOUR;
}
const failedResult = (category, reason, extra = {}) => ({ category: safeCode(category), health: 'failed', reason: safeCode(reason ?? category), pending_before: null, pending_after: null,
  blocked: null, journal_set_aside: null, progress: emptyProgress(), last_success_at: null, listed: null, tasks: [], not_reached: false, acknowledged: false,
  project_failure: { kind: safeCode(category), reason: safeCode(reason ?? category) }, ...extra });
/** Project summary from its task items: the worst task decides health and category; no task is healthy (synced). */
function summarize(items) {
  const chosen = worst(items.map(item => ({ health: outcomeHealth(item), category: item.outcome === 'unresolved' ? item.kind : item.category, reason: item.reason })));
  return chosen ?? { health: 'healthy', category: 'synced', reason: null };
}

/**
 * Classify one project's run into task outcomes. New mode: `output` is the parsed `runtime sync --all --deadline-seconds`
 * JSON. Legacy mode (`legacy: true`): `output = { status_before, status_after, runs: [{ task, output, exitCode,
 * watchdogKilled, spawnError, attempted_at }], status_error: null | { category, reason } }`. Options: `{ exitCode,
 * watchdogKilled, spawnError, legacy, previous, nowMs, intervalMinutes, reminderHours }` where `previous` is
 * `state.projects[name]` (its `tasks` hold the per-task memory of earlier observations).
 * Returns `{ category, health, reason, pending_before, pending_after, blocked, journal_set_aside, progress, last_success_at,
 * listed, tasks: [{ task, outcome, kind, category, reason, counted, pending, blocked, historical?, interrupted?, first_sighting? }],
 * not_reached, acknowledged, project_failure, task_states }`. `acknowledged` means current-run evidence (C) in any task only;
 * `historical` marks a progressing outcome that rests on between-runs evidence (H) alone; `interrupted` (legacy mode only)
 * marks a timeout or watchdog pass converted to a progressing budget. `health` is this run's own view; carried
 * conditions are added by updateConditions.
 */
export function classifyProject(output, { exitCode = null, watchdogKilled = false, spawnError = null, legacy = false, previous = {}, nowMs = Date.now(),
  intervalMinutes = DEFAULTS.interval_minutes, reminderHours = DEFAULTS.reminder_hours } = {}) {
  const prev = isObject(previous) ? previous : {};
  const memory = isObject(prev.tasks) ? clone(prev.tasks) : {};
  const limits = { nowMs, intervalMs: intervalMinutes * MIN, reminderHours };
  if (legacy) return classifyLegacy(output, prev, memory, limits);
  const keep = { last_success_at: typeof prev.last_success_at === 'string' ? prev.last_success_at : null, task_states: memory };
  if (spawnError) return failedResult('spawn-failed', spawnError, keep);
  if (watchdogKilled) return failedResult('watchdog-killed', 'watchdog', keep);
  if (exitCode === 3) return failedResult('not-configured', isObject(output) ? output.code : null, keep);
  if (!isObject(output) || !Array.isArray(output.tasks)) return failedResult('invalid-output', exitCode === null ? 'no-exit-code' : 'exit-' + exitCode, keep);
  if (exitCode !== 0 && exitCode !== 1) return failedResult('error', 'exit-' + exitCode, keep);
  const progress = emptyProgress();
  let pendingBefore = null, pendingAfter = null, lastSuccess = keep.last_success_at, blocked = 0, setAside = null, acknowledged = false;
  const items = [];
  for (const task of output.tasks) {
    if (!isObject(task) || typeof task.task !== 'string') { items.push({ task: null, outcome: 'unresolved', kind: 'invalid-output', category: 'invalid-output', reason: 'task-not-object', counted: false }); continue; }
    lastSuccess = laterTime(lastSuccess, task.last_success_at);
    if (task.journal_set_aside !== undefined && task.journal_set_aside !== null) setAside = (setAside ?? 0) + countOf(task.journal_set_aside);
    if (task.not_reached === true) {
      items.push({ task: task.task, outcome: 'waiting', kind: null, category: 'budget', reason: 'not-reached', counted: false, pending: null, blocked: null });
      continue;
    }
    if (isObject(task.progress)) for (const key of Object.keys(progress)) progress[key] += finite(task.progress[key]);
    const before = pendingSum(task.pending_before);
    if (before !== null) pendingBefore = (pendingBefore ?? 0) + before;
    const after = pendingSum(task.pending) ?? 0;
    pendingAfter = (pendingAfter ?? 0) + after;
    const taskBlocked = blockedSum(task.pending);
    blocked += taskBlocked;
    const mem = isObject(memory[task.task]) ? memory[task.task] : null;
    const success = typeof task.last_success_at === 'string' && Number.isFinite(parseTime(task.last_success_at)) ? task.last_success_at : null;
    // M1 and F003 CM1: C is this run's acknowledged uploads; H is a success later than the task memory, or on a first
    // sighting a success within the last interval (progress between runs, for example autoSync or another process).
    const firstSighting = !(mem && typeof mem.seen_at === 'string');
    const current = progressCount(task.progress) > 0;
    const between = success !== null && (!firstSighting
      ? typeof mem.last_success_at !== 'string' || parseTime(success) > parseTime(mem.last_success_at)
      : parseTime(success) >= nowMs - limits.intervalMs);
    let category = typeof task.category === 'string' ? task.category : categoryOfStatus(task);
    if (category === 'synced' && task.rejected !== undefined && task.rejected !== null) category = 'rejected';
    const resolved = withSlowDrain(resolveOutcome(category, current, between), mem, after, nowMs, reminderHours);
    if (current) acknowledged = true;
    // R4: an item whose H rests on a first sighting with no C is marked, whatever its outcome; the rebuild check reads the
    // marker only on progressing items, so first-sighting progress never completes a rebuild.
    const onlyFirstSighting = between && firstSighting && !current;
    items.push({ task: task.task, ...resolved, category: safeCode(category), reason: safeCode(task.reason ?? task.last_error ?? null), counted: true, pending: after, blocked: taskBlocked,
      ...(onlyFirstSighting ? { first_sighting: true } : {}) });
    memory[task.task] = observedMemory(mem, { pending: after, blocked: taskBlocked, success, synced: resolved.outcome === 'resolved', nowMs });
  }
  const summaryItems = [...items];
  for (const item of items) if (item.counted && item.blocked > 0) summaryItems.push({ outcome: 'unresolved', kind: 'blocked', category: 'blocked', reason: 'blocked' });
  const chosen = summarize(summaryItems);
  const listedItems = items.filter(item => item.task !== null);
  return { category: safeCode(chosen.category), health: chosen.health, reason: safeCode(chosen.reason), pending_before: pendingBefore, pending_after: pendingAfter, blocked,
    journal_set_aside: setAside, progress, last_success_at: lastSuccess, listed: listedItems.length, tasks: listedItems,
    not_reached: listedItems.length > 0 && listedItems.every(item => item.outcome === 'waiting'), acknowledged: acknowledged || progressCount(progress) > 0, // C only (CM3)
    project_failure: items.some(item => item.task === null) ? { kind: 'invalid-output', reason: 'task-not-object' } : null, task_states: memory };
}

const statusTasks = output => (isObject(output) && Array.isArray(output.tasks) ? output.tasks.filter(task => isObject(task) && typeof task.task === 'string') : []);
/** The category of one legacy `sync <task>` run; `ack` means current-run evidence C (a success inside the invocation window, F003 A1). */
function legacyTaskCategory(run, ack) {
  if (run.spawnError) return { category: 'spawn-failed', reason: run.spawnError };
  if (run.watchdogKilled) return ack ? { category: 'budget', reason: 'watchdog' } : { category: 'watchdog-killed', reason: 'watchdog' };
  const out = run.output;
  if (run.exitCode === 3) return { category: 'not-configured', reason: isObject(out) ? out.code : null };
  if (!isObject(out) || typeof out.status !== 'string') return { category: 'invalid-output', reason: run.exitCode === null ? 'no-exit-code' : 'exit-' + run.exitCode };
  if (![0, 1, 75].includes(run.exitCode)) return { category: 'error', reason: 'exit-' + run.exitCode };
  switch (out.status) {
    case 'synced': return { category: 'synced', reason: null };
    case 'pending': return out.reason === 'journal-busy' ? { category: 'journal-busy', reason: 'journal-busy' } : { category: 'budget', reason: out.reason ?? 'pending' };
    case 'offline': return out.last_error === 'timeout' && ack ? { category: 'budget', reason: 'timeout' } : { category: 'network', reason: out.last_error ?? 'offline' };
    case 'busy': return { category: 'busy', reason: 'busy' };
    case 'backoff': return { category: 'backoff', reason: 'backoff' };
    case 'rejected': return { category: 'rejected', reason: isObject(out.rejected) ? out.rejected.code : out.last_error };
    case 'not-configured': return { category: 'not-configured', reason: out.reason };
    case 'error': return { category: 'error', reason: out.error };
    default: return { category: 'invalid-output', reason: 'unknown-status' };
  }
}
function classifyLegacy(output, prev, memory, { nowMs, reminderHours }) {
  const lastKnown = typeof prev.last_success_at === 'string' ? prev.last_success_at : null;
  if (!isObject(output) || output.status_error) {
    const error = isObject(output?.status_error) ? output.status_error : { category: 'invalid-output', reason: 'status' };
    return failedResult(error.category, error.reason, { last_success_at: lastKnown, task_states: memory });
  }
  const before = new Map(statusTasks(output.status_before).map(task => [task.task, task]));
  const after = output.status_after ? new Map(statusTasks(output.status_after).map(task => [task.task, task])) : null;
  const listing = after ?? before;
  const runs = new Map((Array.isArray(output.runs) ? output.runs : []).filter(run => isObject(run) && typeof run.task === 'string').map(run => [run.task, run]));
  const progress = emptyProgress();
  let pendingBefore = 0, pendingAfter = after ? 0 : null, lastSuccess = lastKnown, blocked = 0, setAside = null, acknowledged = false;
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
  const names = [...new Set([...listing.keys(), ...runs.keys()])];
  const items = [];
  for (const task of names) {
    const b = before.get(task) ?? null;
    const a = after ? (after.get(task) ?? null) : b;
    const run = runs.get(task) ?? null;
    const counts = a ?? b;
    const pending = counts ? (pendingSum(counts) ?? 0) : 0;
    const taskBlocked = counts ? blockedSum(counts) : 0;
    if (counts && counts.journal_set_aside !== undefined && counts.journal_set_aside !== null) setAside = (setAside ?? 0) + countOf(counts.journal_set_aside);
    blocked += taskBlocked;
    const mem = isObject(memory[task]) ? memory[task] : null;
    let item;
    let success = laterTime(a?.last_success_at ?? null, run && isObject(run.output) ? run.output.last_success_at : null);
    if (run) {
      if (isObject(run.output)) lastSuccess = laterTime(lastSuccess, run.output.last_success_at);
      // F003 CM1 and A1: C is the invocation window (a success later than this task's status_before entry, which may say
      // never); without a status_before entry, a success later than the task memory is H only. A pending drop is not evidence.
      const newerThan = base => typeof success === 'string' && (!base || parseTime(success) > parseTime(base));
      const current = b !== null && newerThan(typeof b.last_success_at === 'string' ? b.last_success_at : null);
      const between = b === null && newerThan(typeof mem?.last_success_at === 'string' ? mem.last_success_at : null);
      const { category, reason } = legacyTaskCategory(run, current);
      // F001 D3: a timeout or watchdog kill after a window success is the legacy deadline, a progressing budget pass.
      // F003 decision 002 R1: it is marked interrupted, because the run itself failed, so it never proves a recovery.
      const interrupted = category === 'budget' && current && (run.watchdogKilled || reason === 'timeout');
      const resolved = withSlowDrain(interrupted ? { outcome: 'progressing', kind: 'budget', interrupted: true } : resolveOutcome(category, current, between),
        mem, pending, nowMs, reminderHours);
      if (current) acknowledged = true;
      item = { task, ...resolved, category: safeCode(category), reason: safeCode(reason), counted: Boolean(counts), pending, blocked: taskBlocked };
    } else if (isObject(counts?.rejected)) {
      item = { task, outcome: 'unresolved', kind: 'rejected', category: 'rejected', reason: safeCode(counts.rejected.code ?? 'rejected'), counted: true, pending, blocked: taskBlocked };
    } else if (pending > 0) {
      // m6: listed with uploadable pending but not attempted in this run: waiting (its condition is carried).
      item = { task, outcome: 'waiting', kind: null, category: 'budget', reason: 'not-reached', counted: true, pending, blocked: taskBlocked };
    } else {
      item = { task, outcome: 'resolved', kind: null, category: 'synced', reason: null, counted: Boolean(counts), pending, blocked: taskBlocked };
    }
    items.push(item);
    if (counts) {
      success = laterTime(success, b?.last_success_at ?? null);
      memory[task] = observedMemory(mem, { pending, blocked: taskBlocked, success, synced: item.outcome === 'resolved', nowMs });
    }
    if (run) memory[task] = { ...(isObject(memory[task]) ? memory[task] : {}), last_attempt_at: run.attempted_at ?? iso(nowMs), last_category: item.category };
  }
  const summaryItems = [...items];
  for (const item of items) if (item.counted && item.blocked > 0) summaryItems.push({ outcome: 'unresolved', kind: 'blocked', category: 'blocked', reason: 'blocked' });
  const chosen = summarize(summaryItems);
  return { category: safeCode(chosen.category), health: chosen.health, reason: safeCode(chosen.reason), pending_before: pendingBefore, pending_after: pendingAfter, blocked,
    journal_set_aside: setAside, progress, last_success_at: lastSuccess, listed: listing.size, tasks: items,
    not_reached: runs.size === 0 && pendingBefore > 0, acknowledged, project_failure: null, task_states: memory };
}

/**
 * Legacy-mode order: the tasks of a `sync status` output with uploadable pending (blocked documents are never counted,
 * so blocked-only tasks are never spawned), least recently attempted first (never attempted first, then by
 * `projectState.tasks[task].last_attempt_at`, then by task path). Returns `[{ task, pending }]`.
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
 * F003 CM3 and I7: RunC, the one predicate for current-run acknowledgements. True when any project has current-run
 * evidence: its classifyProject `acknowledged` (C only, including legacy mode, amendment A1), or for an entry without
 * that field (an older caller) a progress count above 0. runHolder computes it once and passes the same value to
 * updateConditions (`service.progressed`) and classifyRun (`acknowledged`).
 */
export function runAcknowledged(projects) {
  return (Array.isArray(projects) ? projects : []).some(project => isObject(project)
    && (typeof project.acknowledged === 'boolean' ? project.acknowledged : progressCount(project.progress) > 0));
}

/**
 * Run health: `overlap` when the launcher lock was held by a live, recent launcher; `failed` when the probe was
 * unhealthy and the run has no current-run acknowledgement (RunC: `acknowledged` when given, else runAcknowledged of
 * `projects`); otherwise the worst project health, ranked failed > stalled > neutral > progressing > healthy (decision
 * 001 DC1), so a healthy project never masks a waiting one. No project is neutral.
 */
export function classifyRun({ service = null, projects = [], overlap = false, acknowledged = null } = {}) {
  if (overlap) return { health: 'overlap' };
  const list = Array.isArray(projects) ? projects : [];
  const progressed = typeof acknowledged === 'boolean' ? acknowledged : runAcknowledged(list);
  if (service?.healthy === false && !progressed) return { health: 'failed' };
  const chosen = worst(list.filter(project => Object.hasOwn(HEALTH_RANK, project?.health)));
  return { health: chosen ? chosen.health : 'neutral' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Conditions (decision 001 DC1; decision 002 M3 and M4)

const conditionKey = (...parts) => parts.join('\t');
/** Decision 003 R1: the jitter slack S = min(interval / 2, 60 s). */
export const slackMs = intervalMs => Math.min(intervalMs / 2, 60000);
/**
 * Decision 003 R1: the most one observation adds, cap = I × max(1, ceil((D + S) / I)) + S, where D is the previous holder
 * run's duration (state.last_run_duration_ms, 0 when unknown). A run longer than the interval makes Task Scheduler skip
 * triggers (IgnoreNew), so the cap covers the real cadence; a longer gap (sleep, shutdown) still counts at most the cap.
 */
export function observationCapMs(intervalMs, durationMs = 0) {
  const S = slackMs(intervalMs);
  const D = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  return intervalMs * Math.max(1, Math.ceil((D + S) / intervalMs)) + S;
}
const observedDelta = (lastIso, nowMs, capMs) => {
  const last = parseTime(lastIso);
  return Number.isFinite(last) ? Math.max(0, Math.min(nowMs - last, capMs)) : 0;
};
/** Counts of condition kinds: `{ kind: n }`. */
export function conditionSummary(conditions) {
  const summary = {};
  for (const value of Object.values(isObject(conditions) ? conditions : {})) if (isObject(value) && typeof value.kind === 'string') summary[value.kind] = (summary[value.kind] ?? 0) + 1;
  return summary;
}
/** The conditions of one project (`<project>\t...` keys). */
const projectConditions = (conditions, name) => Object.entries(isObject(conditions) ? conditions : {})
  .filter(([key]) => key.startsWith(name + '\t')).map(([key, value]) => ({ key, ...value }));

/**
 * Advance `state.conditions` by one holder run (pure). `projects = [{ name, result, previous }]` where `result` is
 * classifyProject's and `previous` is the project's earlier state; `configured` lists the configured project names;
 * `service = { healthy, progressed }` where `progressed` is RunC (runAcknowledged: current-run evidence only, F003 I7);
 * `corrupt` marks a run whose state.json could not be parsed.
 * Keys: `<project>\t<task>` (sync), `<project>\t<task>\tblocked`, `<project>\t*` (project level) and `*` (service or
 * state-corrupt). Each value is `{ kind, since, last_seen, runs, observed_ms }`; an observation adds
 * min(time since the previous observation, observationCapMs) to observed_ms (R1) and keeps `since` across kind changes.
 * A held task (F003 CM2, rule R-C) creates its condition when absent as `{ kind, since: now, last_seen: null, runs: 0,
 * observed_ms: 0 }`, or updates only the kind of an existing one; it is not observed and adds no time. A waiting task's
 * condition is carried unchanged.
 * `cleared` counts the conditions cleared by observation in this run (R3); items marked `first_sighting` never count
 * as seen for a rebuild (R4).
 * Returns `{ conditions, observed, cleared, events, dropped, task_states, listed, rebuild, closable }`.
 */
export function updateConditions(state, { projects = [], configured = [], service = null, corrupt = false, nowMs = Date.now(), intervalMinutes = DEFAULTS.interval_minutes } = {}) {
  const at = iso(nowMs);
  const capMs = observationCapMs(intervalMinutes * MIN, finite(state?.last_run_duration_ms));
  const next = clone(isObject(state?.conditions) ? state.conditions : {});
  const observed = new Set();
  const events = [];
  const observe = (key, kind) => {
    const prev = isObject(next[key]) ? next[key] : null;
    if (observed.has(key)) { next[key].kind = kind; return; }
    next[key] = prev
      ? { kind, since: typeof prev.since === 'string' ? prev.since : at, last_seen: at, runs: (Number.isSafeInteger(prev.runs) ? prev.runs : 0) + 1,
        observed_ms: finite(prev.observed_ms) + observedDelta(prev.last_seen, nowMs, capMs) }
      : { kind, since: at, last_seen: at, runs: 1, observed_ms: 0 };
    observed.add(key);
  };
  // F003 CM2: a held failure is visible and blocks closing and recovery, but is never observed or timed in this run.
  const hold = (key, kind) => {
    if (observed.has(key)) return;
    next[key] = isObject(next[key]) ? { ...next[key], kind } : { kind, since: at, last_seen: null, runs: 0, observed_ms: 0 };
  };
  let cleared = 0;
  const clear = key => { if (Object.hasOwn(next, key)) { delete next[key]; cleared++; } };
  // M3: conditions of projects that are no longer configured are dropped.
  let dropped = 0;
  for (const key of Object.keys(next)) {
    if (key !== '*' && !configured.includes(key.split('\t')[0])) { delete next[key]; dropped++; }
  }
  if (dropped) events.push({ event: 'conditions_dropped_config', count: dropped });
  // M4: a rebuilt state is complete once every listed task was observed resolved or progressing since the rebuild.
  let rebuild = isObject(state?.rebuild) ? { ...state.rebuild, seen: Array.isArray(state.rebuild.seen) ? [...state.rebuild.seen] : [] } : null;
  if (rebuild) {
    const seen = new Set(rebuild.seen);
    let complete = true;
    for (const name of configured) {
      const project = projects.find(item => item.name === name);
      if (!project || project.result?.project_failure || !Array.isArray(project.result?.tasks)) { complete = false; continue; }
      for (const item of project.result.tasks) {
        const key = conditionKey(name, item.task);
        if (item.outcome === 'resolved' || (item.outcome === 'progressing' && item.first_sighting !== true)) seen.add(key);
        else if (!seen.has(key)) complete = false;
      }
    }
    if (complete) { events.push({ event: 'rebuild_complete', reason: safeCode(rebuild.reason) }); rebuild = null; }
    else rebuild.seen = [...seen].sort();
  }
  const taskStates = {}, listed = {};
  for (const project of projects) {
    const { name, result } = project;
    const previous = isObject(project.previous) ? project.previous : {};
    const memory = isObject(result?.task_states) ? clone(result.task_states) : (isObject(previous.tasks) ? clone(previous.tasks) : {});
    const projectKey = conditionKey(name, '*');
    taskStates[name] = memory;
    listed[name] = Number.isSafeInteger(previous.listed) ? previous.listed : null;
    if (!result || result.project_failure || !Array.isArray(result.tasks)) {
      // Spawn errors, invalid output, a sync status error, a new-mode watchdog kill, exit 3: project level; task conditions are carried.
      observe(projectKey, safeCode(result?.project_failure?.kind ?? result?.category ?? 'error'));
      continue;
    }
    listed[name] = result.tasks.length;
    if (result.tasks.length === 0 && ((listed[name] === 0 && next[projectKey]?.kind === 'listing-empty') || (Number.isSafeInteger(previous.listed) && previous.listed > 0))) observe(projectKey, 'listing-empty');
    else if (result.not_reached) observe(projectKey, 'not-reached');
    else clear(projectKey);
    const names = new Set();
    for (const item of result.tasks) {
      names.add(item.task);
      const key = conditionKey(name, item.task);
      if (item.outcome === 'resolved' || item.outcome === 'progressing') clear(key);
      else if (item.outcome === 'unresolved') observe(key, safeCode(item.kind));
      else if (item.outcome === 'held') hold(key, safeCode(item.kind));
      // waiting: the condition is carried unchanged.
      if (item.counted) { if (item.blocked > 0) observe(conditionKey(key, 'blocked'), 'blocked'); else clear(conditionKey(key, 'blocked')); }
    }
    // M3: a task that vanished from a valid listing is task-missing while it had a condition or unsent or blocked data.
    const known = new Set([...Object.keys(memory), ...Object.keys(next).filter(key => key.startsWith(name + '\t') && key !== projectKey).map(key => key.split('\t')[1])]);
    for (const task of known) {
      if (names.has(task)) continue;
      const key = conditionKey(name, task);
      const mem = isObject(memory[task]) ? memory[task] : {};
      if (next[key] || next[conditionKey(key, 'blocked')] || finite(mem.pending) > 0 || finite(mem.blocked) > 0) observe(key, 'task-missing');
      else delete memory[task];
    }
  }
  // The run level: state-corrupt in the run that found it; the service when the probe failed and the run has no
  // current-run acknowledgement (RunC; progress between runs never hides it, F003 CM3).
  if (corrupt) observe('*', 'state-corrupt');
  else if (service?.healthy === false && !service.progressed) observe('*', 'service');
  else if (isObject(next['*'])) {
    if (next['*'].kind === 'state-corrupt' ? rebuild === null : service?.healthy === true) clear('*');
  }
  return { conditions: next, observed, cleared, events, dropped, task_states: taskStates, listed, rebuild, closable: rebuild === null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Incident and notification state machine (decision 001 DC2; decision 002 B1 and M2)

const freshIncident = () => ({ status: 'ok', since: null, consecutive_non_healthy: 0, observed_ms: 0, last_observed_at: null, incident_id: null, notified_at: null, last_reminder_at: null });
function normalizeSummary(value) {
  if (!isObject(value)) return null;
  const out = {};
  for (const [kind, n] of Object.entries(value)) if (Number.isSafeInteger(n) && n > 0 && safeCode(kind) === kind) out[kind] = n;
  return Object.keys(out).length ? out : null;
}
function normalizeConditions(value) {
  const out = {};
  if (!isObject(value)) return out;
  for (const [key, item] of Object.entries(value)) {
    if (!isObject(item) || typeof item.kind !== 'string' || typeof key !== 'string' || !key) continue;
    out[key] = { kind: safeCode(item.kind), since: typeof item.since === 'string' ? item.since : null, last_seen: typeof item.last_seen === 'string' ? item.last_seen : null,
      runs: Number.isSafeInteger(item.runs) && item.runs >= 0 ? item.runs : 0, observed_ms: Number.isFinite(item.observed_ms) && item.observed_ms >= 0 ? item.observed_ms : 0 };
  }
  return out;
}
const LEGACY_PROJECT_FIELDS = ['busy_token', 'busy_since', 'busy_count'];
const freshObligation = incidentId => ({ incident_id: typeof incidentId === 'string' ? incidentId : null, attempts: 0, first_attempt_at: null, last_code: null });
/**
 * F002 RS6: a notification is pending while an attention notice (incident, reminder) waits to be delivered, or while a
 * recovery is owed outside an open incident (held, or failing to send). During an open incident the obligation alone
 * does not count.
 */
export function notificationPending(state) {
  const s = isObject(state) ? state : {};
  return isObject(s.pending_notification) || (isObject(s.recovery_owed) && s.incident?.status !== 'open');
}
/** F002 RS2: a recovery may be sent only when the condition set is empty, no rebuild is incomplete and the incident is ok. */
const recoveryHealthy = (size, closable, incident) => size === 0 && closable && incident.status === 'ok';
/**
 * F003 CM4: why an owed recovery was held in the last holder run, persisted additively as `recovery_owed.held_reason`
 * (absent in older states and after a send attempt): `state` (conditions, an incomplete rebuild or a non-ok incident),
 * `run-health` (the run was failed or stalled), `historical` (a task progressed on between-runs evidence alone) or
 * `interrupted` (a legacy timeout or watchdog pass converted to a progressing budget, F003 decision 002 R1). When several
 * apply, the first in this order is recorded.
 */
const RECOVERY_HOLD_REASONS = Object.freeze(['state', 'run-health', 'historical', 'interrupted']);
/**
 * F003 CM4 and decision 002 R1: the hold reason from `run.recovery_evidence = { health, historical, interrupted }`, in the
 * order run-health, historical, interrupted, or null; callers that omit it keep F002's rule.
 */
function recoveryUnproven(evidence) {
  if (!isObject(evidence)) return null;
  if (evidence.health === 'failed' || evidence.health === 'stalled') return 'run-health';
  if (evidence.historical === true) return 'historical';
  return evidence.interrupted === true ? 'interrupted' : null;
}
/**
 * A complete launcher state with defaults; tolerant to an absent, older or malformed state.json. The old per-project
 * busy_* fields are accepted and dropped. `schema_version` stays 1; conditions, rebuild, the incident's observed_ms
 * and last_observed_at, last_run_duration_ms and recovery_owed are additive.
 * F002 RS1: `pending_notification` holds attention notices only (incident, reminder). `recovery_owed =
 * { incident_id, attempts, first_attempt_at, last_code }` is the recovery obligation. Compatibility with a state written
 * before it: a pending `recovery` becomes the obligation with its counters, and an open, notified incident implies an
 * obligation for itself (it is the most recent notified incident, so it wins over an older pending recovery).
 * F003 CM4: an optional `recovery_owed.held_reason` (RECOVERY_HOLD_REASONS) is kept; a state without it is accepted.
 */
export function normalizeState(value) {
  const raw = isObject(value) ? value : {};
  const incident = freshIncident();
  if (isObject(raw.incident)) {
    if (['ok', 'degraded', 'open'].includes(raw.incident.status)) incident.status = raw.incident.status;
    for (const key of ['since', 'incident_id', 'notified_at', 'last_reminder_at', 'last_observed_at']) if (typeof raw.incident[key] === 'string') incident[key] = raw.incident[key];
    if (Number.isSafeInteger(raw.incident.consecutive_non_healthy) && raw.incident.consecutive_non_healthy >= 0) incident.consecutive_non_healthy = raw.incident.consecutive_non_healthy;
    if (Number.isFinite(raw.incident.observed_ms) && raw.incident.observed_ms >= 0) incident.observed_ms = raw.incident.observed_ms;
  }
  const counters = item => ({ attempts: Number.isSafeInteger(item?.attempts) && item.attempts >= 0 ? item.attempts : 0,
    first_attempt_at: typeof item?.first_attempt_at === 'string' ? item.first_attempt_at : null, last_code: typeof item?.last_code === 'string' ? item.last_code : null });
  let pending = null;
  const p = raw.pending_notification;
  if (isObject(p) && ['incident', 'reminder'].includes(p.kind)) {
    pending = { kind: p.kind, incident_id: typeof p.incident_id === 'string' ? p.incident_id : null, substate: typeof p.substate === 'string' ? p.substate : null,
      summary: normalizeSummary(p.summary), ...counters(p) };
  }
  let owed = null;
  const o = raw.recovery_owed;
  if (isObject(o)) {
    owed = { incident_id: typeof o.incident_id === 'string' ? o.incident_id : null, ...counters(o) };
    if (RECOVERY_HOLD_REASONS.includes(o.held_reason)) owed.held_reason = o.held_reason; // F003 CM4, additive
  }
  else if (isObject(p) && p.kind === 'recovery') owed = { incident_id: typeof p.incident_id === 'string' ? p.incident_id : null, ...counters(p) };
  const openId = incident.incident_id ?? incident.since;
  if (incident.status === 'open' && incident.notified_at && (!owed || owed.incident_id !== openId)) owed = freshObligation(openId);
  const projects = {};
  if (isObject(raw.projects)) {
    for (const [name, project] of Object.entries(raw.projects)) {
      if (!isObject(project)) continue;
      projects[name] = Object.fromEntries(Object.entries(clone(project)).filter(([key]) => !LEGACY_PROJECT_FIELDS.includes(key)));
    }
  }
  const rebuild = isObject(raw.rebuild) && typeof raw.rebuild.reason === 'string'
    ? { reason: safeCode(raw.rebuild.reason), since: typeof raw.rebuild.since === 'string' ? raw.rebuild.since : null,
      seen: Array.isArray(raw.rebuild.seen) ? raw.rebuild.seen.filter(item => typeof item === 'string') : [] }
    : null;
  return {
    kind: STATE_KIND, schema_version: 1,
    last_run_at: typeof raw.last_run_at === 'string' ? raw.last_run_at : null,
    last_healthy_at: typeof raw.last_healthy_at === 'string' ? raw.last_healthy_at : null,
    last_run_duration_ms: Number.isFinite(raw.last_run_duration_ms) && raw.last_run_duration_ms >= 0 ? raw.last_run_duration_ms : null,
    incident, pending_notification: pending, recovery_owed: owed, service: normalizeService(raw.service),
    conditions: normalizeConditions(raw.conditions), rebuild,
    projects,
  };
}

const MANUAL_STEPS = {
  'user-manager-inactive': 'The WSL user manager is not running, so the audit service cannot start by itself. Open a terminal in the configured WSL distribution, or follow "Safe manual recovery" in docs/AUDIT_BACKEND.md.',
  'wsl-unavailable': 'WSL or the configured distribution is not available. Start the distribution, then follow "Safe manual recovery" in docs/AUDIT_BACKEND.md.',
};
export const BLOCKED_GUIDANCE = 'Blocked documents are never uploaded: list them with "runtime sync status" in the project, then split, move or rename the files over 2 MiB or with unsafe names.';
const DETAILS = ' Details: kordrun sync-launcher status.';
function summaryText(summary) {
  const counts = normalizeSummary(summary);
  if (!counts) return '';
  return ' Open conditions: ' + Object.keys(counts).sort().map(kind => counts[kind] + ' ' + kind).join(', ') + '.';
}
/** Title and body of a notification (no paths, URLs, user names or machine values); bodies summarize condition kinds with counts. */
export function notificationText(pending) {
  const since = typeof pending?.incident_id === 'string' ? pending.incident_id.replace(/\.\d{3}Z$/, 'Z') : 'an earlier run';
  const steps = MANUAL_STEPS[pending?.substate] ? ' ' + MANUAL_STEPS[pending.substate] : '';
  const conditions = summaryText(pending?.summary) + (normalizeSummary(pending?.summary)?.blocked ? ' ' + BLOCKED_GUIDANCE : '');
  switch (pending?.kind) {
    case 'incident': return { title: 'Kordrun audit sync needs attention', body: 'Central audit sync has not been healthy since ' + since + '.' + conditions + steps + DETAILS };
    case 'reminder': return { title: 'Kordrun audit sync is still failing', body: 'The incident opened at ' + since + ' is still open.' + conditions + steps + DETAILS };
    case 'recovery': return { title: 'Kordrun audit sync recovered', body: 'Central audit sync is healthy again (incident since ' + since + ').' };
    case 'lock-cleared': return { title: 'Kordrun sync launcher lock cleared', body: 'The sync launcher lock no longer blocks the scheduled runs, but audit sync still needs attention (incident since ' + since + ').' + conditions + steps + DETAILS };
    default: return { title: 'Kordrun audit sync', body: 'Test notification from the Kordrun sync launcher.' };
  }
}

/**
 * Advance the incident machine by one run (pure). `run = { health, substate, conditions?, observed?, closable?,
 * config_closed?, summary?, recovery_evidence? }`: `conditions` is the size of the condition set after the run, `observed` whether the run
 * observed at least one condition (carried, held and waiting conditions are not observed), `closable` false while a
 * rebuilt state is incomplete (decision 002 M4), `config_closed` true when the set was emptied by dropping the
 * conditions of unconfigured projects (closed silently, M3). Without `conditions` the health decides: failed and stalled
 * observe a condition, healthy and progressing observe an empty set, anything else carries.
 * The incident accumulates `observed_ms += min(time since the previous observed run, cap)` with the cadence-aware cap of
 * observationCapMs (M2 and decision 003 R1: a gap neither counts beyond the cap nor resets) and opens when
 * observed_ms + S ≥ incident_after_minutes (S = slackMs), at least min_consecutive observed runs and the boot grace has
 * passed; a reminder is due when now − (last_reminder_at ?? notified_at) + S ≥ reminder_hours. It closes only when the set
 * is empty.
 * Retry semantics (F002 decision 001), judged on the state after this run's advance (and the holder's merge before it):
 * - RS3: a newly queued incident or due reminder takes the pending slot. A retained incident is sent only while its
 *   incident is open and not notified, a retained reminder only while its incident is open and notified; any other
 *   retained notice is dropped (event notification_superseded). Every body is built from this run's substate and summary;
 *   incident_id and the attempt counters are kept.
 * - RS2: the recovery obligation (state.recovery_owed) is sent only when the set is empty, the state is closable and the
 *   incident is ok; otherwise it is held (not sent, no attempt counted). It names the owed incident.
 * - F003 CM4: with `run.recovery_evidence = { health, historical, interrupted }` (runHolder passes it) the recovery
 *   additionally needs a run health other than failed or stalled, no task progressing on between-runs evidence alone and
 *   no interrupted legacy budget pass (decision 002 R1); a caller that omits it keeps the F002 rule. A recovery held
 *   outside an open incident records `recovery_owed.held_reason` (`state`, `run-health`, `historical` or `interrupted`,
 *   the first that applies) and the event recovery_held; the reason is removed in every other run.
 * - RS4: a configuration close drops the pending attention notice and ends an obligation naming the closed incident; an
 *   obligation for an earlier incident survives.
 * `thresholds` = incident_after_minutes, reminder_hours, interval_minutes, min_consecutive, boot_grace_minutes;
 * `uptimeMs` null means unknown (no grace applied).
 * Returns `{ state, notifications: [{ kind, incident_id, title, body }], events }` with at most one notification.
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
  const health = run?.health;
  const substate = typeof run?.substate === 'string' ? run.substate : null;
  const summary = normalizeSummary(run?.summary);
  let size, observed;
  if (Number.isSafeInteger(run?.conditions) && run.conditions >= 0) { size = run.conditions; observed = run.observed === true; }
  else if (health === 'failed' || health === 'stalled') { size = 1; observed = true; }
  else if (health === 'healthy' || health === 'progressing') { size = 0; observed = true; }
  else { size = incident.status === 'ok' ? 0 : 1; observed = false; }
  const closable = run?.closable !== false;
  const slack = slackMs(t.interval_minutes * MIN);
  let owed = s.recovery_owed;
  if (size === 0 && closable) {
    if (run?.config_closed && incident.status !== 'ok') {
      // RS4: silent; only an obligation naming the incident closed here ends.
      pending = null;
      events.push('incident_closed_config');
      if (owed && incident.status === 'open' && owed.incident_id === (incident.incident_id ?? incident.since)) { owed = null; events.push('recovery_obligation_ended_config'); }
    } else if (incident.status === 'open' && !incident.notified_at) { pending = null; events.push('incident_closed_unnotified'); }
    incident = freshIncident();
    s.last_healthy_at = at;
  } else if (size > 0) {
    if (incident.status === 'ok') {
      incident = { ...freshIncident(), status: 'degraded', since: at, consecutive_non_healthy: observed ? 1 : 0, last_observed_at: observed ? at : null };
    } else if (observed) {
      incident.observed_ms += observedDelta(incident.last_observed_at, nowMs, observationCapMs(t.interval_minutes * MIN, finite(s.last_run_duration_ms)));
      incident.consecutive_non_healthy += 1;
      incident.last_observed_at = at;
    }
    if (incident.status === 'degraded') {
      const graceOk = !Number.isFinite(uptimeMs) || uptimeMs >= t.boot_grace_minutes * MIN;
      if (incident.consecutive_non_healthy >= t.min_consecutive && incident.observed_ms + slack >= t.incident_after_minutes * MIN && graceOk) {
        incident = { ...incident, status: 'open', incident_id: incident.since, notified_at: null, last_reminder_at: null };
        queued = { kind: 'incident', incident_id: incident.incident_id, substate, summary };
        events.push('incident_opened');
      }
    } else if (incident.status === 'open' && incident.notified_at) {
      const base = parseTime(incident.last_reminder_at ?? incident.notified_at);
      if (Number.isFinite(base) && nowMs - base + slack >= t.reminder_hours * HOUR) queued = { kind: 'reminder', incident_id: incident.incident_id, substate, summary };
    }
  }
  // size 0 while a rebuilt state is incomplete: nothing changes (carried).
  if (queued) pending = { ...queued, attempts: 0, first_attempt_at: null, last_code: null };
  else if (pending) {
    // RS3: a retained attention notice is sent only while it is still true, with a body from this run.
    const sameIncident = pending.incident_id === null || pending.incident_id === incident.incident_id;
    const valid = incident.status === 'open' && sameIncident && (pending.kind === 'incident' ? !incident.notified_at : Boolean(incident.notified_at));
    if (!valid) { events.push('notification_superseded:' + pending.kind); pending = null; }
    else pending = { ...pending, substate, summary };
  }
  // F003 CM4: the hold reason describes this run only.
  if (owed && Object.hasOwn(owed, 'held_reason')) { owed = { ...owed }; delete owed.held_reason; }
  let notifications = [];
  if (pending) notifications = [{ kind: pending.kind, incident_id: pending.incident_id, ...notificationText(pending) }];
  else if (owed) {
    const healthyState = recoveryHealthy(size, closable, incident);
    const unproven = healthyState ? recoveryUnproven(run?.recovery_evidence) : 'state';
    if (unproven === null) notifications = [{ kind: 'recovery', incident_id: owed.incident_id, ...notificationText({ kind: 'recovery', incident_id: owed.incident_id }) }];
    else if (incident.status !== 'open') { owed = { ...owed, held_reason: unproven }; events.push('recovery_held'); } // F002 N5: held only outside an open incident (RS6)
  }
  s.incident = incident;
  s.pending_notification = pending;
  s.recovery_owed = owed;
  s.last_run_at = at;
  return { state: s, notifications, events };
}

/**
 * Record a notification attempt (pure). Success: `incident` sets notified_at, `reminder` sets last_reminder_at, and
 * both make the recovery obligation name this incident (F002 RS1); `recovery` ends the obligation; the matching pending
 * notice is cleared. Failure: the pending notice (or the obligation, for a recovery) keeps attempts + 1,
 * first_attempt_at and last_code, and is retried on later runs while it is still true.
 */
export function recordNotification(state, kind, { ok = false, code = null } = {}, nowMs) {
  const s = normalizeState(state);
  const at = iso(nowMs);
  const pending = s.pending_notification;
  const failed = item => ({ ...item, attempts: item.attempts + 1, first_attempt_at: item.first_attempt_at ?? at, last_code: safeCode(code) ?? 'failed' });
  if (kind === 'recovery') {
    if (s.recovery_owed) s.recovery_owed = ok ? null : failed(s.recovery_owed);
    return s;
  }
  if (ok) {
    if ((kind === 'incident' || kind === 'reminder') && s.incident.status === 'open') {
      if (kind === 'incident') s.incident.notified_at = at;
      else s.incident.last_reminder_at = at;
      const id = s.incident.incident_id ?? s.incident.since;
      if (s.recovery_owed?.incident_id !== id) s.recovery_owed = freshObligation(id);
    }
    if (pending?.kind === kind) s.pending_notification = null;
  } else if (pending?.kind === kind) {
    s.pending_notification = failed(pending);
  }
  return s;
}

/**
 * B1: merge notified pre-lock markers `[{ key, since, notified_at, last_reminder_at }]` into the sync incident (pure). The
 * incident becomes (or stays) open with `since` = the earlier of the two, `notified_at` = the marker's time unless it
 * was already notified, and the latest reminder time. The recovery obligation then names this incident (F002 RS1); a
 * retained incident notice becomes stale and is dropped by advanceIncident (RS5). Never touches `pending_notification`.
 * Idempotent.
 * Returns `{ state, merged }`.
 */
export function mergePrelockIncident(state, markers) {
  const s = normalizeState(state);
  const list = (Array.isArray(markers) ? markers : []).filter(marker => Number.isFinite(parseTime(marker?.notified_at)));
  if (!list.length) return { state: s, merged: false };
  const earliest = values => values.filter(Number.isFinite).reduce((a, b) => Math.min(a, b), Infinity);
  const since = earliest(list.map(marker => (Number.isFinite(parseTime(marker.since)) ? parseTime(marker.since) : parseTime(marker.notified_at))));
  const notified = earliest(list.map(marker => parseTime(marker.notified_at)));
  const reminded = list.map(marker => parseTime(marker.last_reminder_at)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), -Infinity);
  const incident = { ...s.incident };
  const current = parseTime(incident.since);
  const mergedSince = incident.status !== 'ok' && Number.isFinite(current) ? Math.min(current, since) : since;
  if (incident.status === 'open') {
    incident.since = iso(mergedSince);
    incident.incident_id ??= iso(mergedSince);
    if (!incident.notified_at) incident.notified_at = iso(notified);
  } else {
    Object.assign(incident, { status: 'open', since: iso(mergedSince), incident_id: iso(mergedSince), notified_at: iso(notified), last_reminder_at: null });
  }
  if (Number.isFinite(reminded) && (!incident.last_reminder_at || reminded > parseTime(incident.last_reminder_at))) incident.last_reminder_at = iso(reminded);
  s.incident = incident;
  if (s.recovery_owed?.incident_id !== incident.incident_id) s.recovery_owed = freshObligation(incident.incident_id);
  return { state: s, merged: true };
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
/** state.json: `{ value }`, `{ missing: true }` or `{ corrupt: true }` (unparsable or unreadable; decision 002 M4). */
function readStateFile(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? { missing: true, value: null } : { corrupt: true, value: null, code: safeCode(error?.code) };
  }
  try {
    const value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return isObject(value) ? { value } : { corrupt: true, value: null, code: 'not-object' };
  } catch { return { corrupt: true, value: null, code: 'parse' }; }
}
const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleepSync = ms => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait available */ } };
/**
 * Atomic JSON write: a temporary file renamed over the target. A rename that fails with EPERM, EBUSY or EACCES is retried
 * (5 attempts within about 1 s); then the temporary file is removed, the previous file is kept and an error with code
 * `state-write-failed` (reason: the last error code) is thrown. There is no in-place fallback (decision 002 M4).
 */
export function writeJsonAtomic(path, value, { attempts = 5, pauseMs = 200 } = {}) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const temp = path + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 10);
  const fail = error => {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    return Object.assign(new Error('state-write-failed'), { code: 'state-write-failed', reason: safeCode(error?.code) ?? 'error' });
  };
  try { writeFileSync(temp, text); } catch (error) { throw fail(error); }
  for (let attempt = 1; ; attempt++) {
    try { renameSync(temp, path); return; } catch (error) {
      if (!RENAME_RETRY_CODES.has(error?.code) || attempt >= attempts) throw fail(error);
      sleepSync(pauseMs);
    }
  }
}
const runStamp = ms => iso(ms).replace(/[-:]/g, '').replace('.', '');
/** Run ID and log name: `run-<UTC stamp>-<pid>`. */
export const runIdOf = (nowMs, pid) => 'run-' + runStamp(nowMs) + '-' + pid;
const LOG_NAME = /^run-[0-9TZ]+-\d+\.jsonl$/;

function createRunLog(path, now) {
  const log = (t, fields = {}) => {
    try { appendFileSync(path, JSON.stringify({ t, at: iso(now()), ...fields }) + '\n'); } catch { log.failed = true; /* logging never fails a holder run */ }
  };
  log.failed = false;
  return log;
}

/**
 * Log retention (decision 003 K1): removes the oldest run logs that are not kept until at most `max_runs` remain (kept
 * files count toward `max_runs`), and every log that is not kept and older than `days`. `keep` is a log name or a list
 * of names. Returns the number removed.
 */
export function applyRetention(logDir, { days, max_runs: maxRuns }, nowMs, keep = null) {
  let names;
  try { names = readdirSync(logDir).filter(name => LOG_NAME.test(name)).sort(); } catch { return 0; }
  const kept = new Set((Array.isArray(keep) ? keep : [keep]).filter(name => typeof name === 'string'));
  let removed = 0, remaining = names.length;
  for (const name of names) {
    if (kept.has(name)) continue;
    let old = remaining > maxRuns;
    if (!old) { try { old = nowMs - statSync(join(logDir, name)).mtimeMs > days * 24 * HOUR; } catch { old = false; } }
    if (old) { try { rmSync(join(logDir, name), { force: true }); removed++; remaining--; } catch { /* retried next run */ } }
  }
  return removed;
}
/** The newest retained run log of process `pid` (`run-<stamp>-<pid>.jsonl`), or null. */
function newestLogOfPid(logDir, pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  let names;
  try { names = readdirSync(logDir).filter(name => LOG_NAME.test(name) && name.endsWith('-' + pid + '.jsonl')).sort(); } catch { return null; }
  return names.length ? names[names.length - 1] : null;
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

// ---------------------------------------------------------------------------------------------------------------------
// Failures before launcher.lock is held (decision 001 DC3; decision 002 B1, M5, M6, m1 to m5)

/**
 * m1: the longest a holder run can take in the configured mode, plus one interval of margin. Per project the worst case
 * is a new-mode attempt (deadline + request timeout + watchdog grace + kill wait) followed by legacy mode (status, tasks
 * until the deadline plus one 120 s task with its grace, status, each with the kill wait); projects run in parallel or one
 * after another (times the number of projects); plus the health probe, the WSL diagnosis and start and two toasts.
 * With the defaults (parallel): 960 + 103 + 300 = 1363 s, above the scheduled task's PT15M limit (900 s), which kills a
 * scheduled holder first; its lock is then recovered as dead by the next run.
 */
export function stuckThresholdMs(config = {}) {
  const c = { ...DEFAULTS, ...(isObject(config) ? config : {}) };
  const deadline = c.deadline_seconds * 1000, grace = c.watchdog_grace_seconds * 1000;
  const newMode = deadline + c.request_timeout_seconds * 1000 + grace + KILL_WAIT_MS;
  const legacyMode = (STATUS_WATCHDOG_MS + KILL_WAIT_MS) + (deadline + LEGACY_TASK_SECONDS * 1000 + grace + KILL_WAIT_MS) + (STATUS_WATCHDOG_MS + KILL_WAIT_MS);
  const projects = c.parallel ? 1 : Math.max(1, Array.isArray(c.projects) ? c.projects.length : 1);
  return (newMode + legacyMode) * projects + HEALTH_TIMEOUT_MS + 2 * WSL_TIMEOUT_MS + 2 * TOAST_TIMEOUT_MS + c.interval_minutes * MIN;
}

/**
 * Classify a failed launcher.lock acquisition: a `live` owner no older than stuckThresholdMs is harmless `overlap`
 * (exit 0); an older live owner is `stuck` (health launcher-stuck); every other verdict (unverifiable, unverified,
 * recovering, invalid-young, invalid-stale, error of any reason or code) is `blocked` (health launcher-lock-blocked).
 */
export function classifyLockReport(report, thresholdMs) {
  const r = isObject(report) ? report : {};
  const ageMs = Number.isFinite(r.age_seconds) ? r.age_seconds * 1000 : null;
  if (r.verdict === 'live') return ageMs !== null && ageMs > thresholdMs ? { cls: 'stuck', health: 'launcher-stuck', age_ms: ageMs } : { cls: 'overlap', health: 'overlap', age_ms: ageMs };
  return { cls: 'blocked', health: 'launcher-lock-blocked', age_ms: ageMs };
}

/**
 * The ledger key: a filename-safe hash of the verdict class and the lock instance (its token; for a record-less invalid
 * file its file identity), or of verdict + reason + code when the instance has no identity (an error report, m4).
 */
export function prelockKey(cls, report) {
  const r = isObject(report) ? report : {};
  let instance;
  if (typeof r.token === 'string' && r.token) instance = 'token:' + r.token;
  else if (r.verdict !== 'error' && typeof r.identity === 'string' && r.identity) instance = 'id:' + r.identity;
  else instance = 'v:' + [r.verdict, r.reason, r.code].map(value => safeCode(value) ?? '').join('\n');
  return createHash('sha256').update(String(cls) + '\n' + instance).digest('hex').slice(0, 16);
}

/** R5: a token is shown (toast, status, unlock guidance) only when safeCode leaves it unchanged. */
const safeToken = token => typeof token === 'string' && token !== '' && safeCode(token) === token;
/** Verdict-specific manual guidance for a blocked or stuck launcher.lock (no paths); the unlock command only with a safe token (R5). */
export function prelockGuidance(cls, report) {
  const r = isObject(report) ? report : {};
  const unlock = safeToken(r.token) ? ' then run: kordrun sync-launcher unlock --token ' + r.token + '.' : ' then follow "Sync launcher lock" in docs/AUDIT_BACKEND.md.';
  if (cls === 'stuck') {
    return 'Verify the scheduled task and process identity. A reused PID can belong to unrelated work. Wait for the verified owner to exit or escalate to the operator.';
  }
  switch (r.verdict) {
    case 'unverifiable':
    case 'unverified':
      return 'The lock names an owner on another machine or operating system, or one that cannot be checked. Confirm that no Kordrun sync launcher is running,' + unlock;
    case 'recovering':
      return 'A recovery of the lock is in progress or its guard cannot be checked. If this persists, confirm that no Kordrun sync launcher is running,' + unlock;
    case 'invalid-young':
    case 'invalid-stale':
      return 'The lock file is incomplete; it is normally recovered within seconds. If this persists, confirm that no launcher is running, then follow "Sync launcher lock" in docs/AUDIT_BACKEND.md.';
    default:
      if (r.code === 'EISDIR') return 'launcher.lock is a directory, not a file. Confirm that no launcher is running, then remove that empty directory by hand (see "Sync launcher lock" in docs/AUDIT_BACKEND.md).';
      return 'launcher.lock cannot be read or checked (' + (safeCode(r.code) ?? 'error') + '). Check its permissions and that no other program holds it open, then follow "Sync launcher lock" in docs/AUDIT_BACKEND.md.';
  }
}
/** Title and body of a pre-lock notice (`kind` incident or reminder). */
export function prelockText({ kind, since, cls, report }) {
  const when = typeof since === 'string' ? since.replace(/\.\d{3}Z$/, 'Z') : 'an earlier run';
  const r = isObject(report) ? report : {};
  const what = cls === 'stuck' ? 'has exceeded the expected hold time' : 'cannot be taken (' + (safeCode(r.verdict) ?? 'error') + (r.reason ? ', ' + safeCode(r.reason) : '') + (r.code ? ', ' + safeCode(r.code) : '') + ')';
  const guidance = ' ' + prelockGuidance(cls, r) + DETAILS;
  return kind === 'reminder'
    ? { title: 'Kordrun sync launcher is still failing', body: 'The sync launcher lock has blocked the scheduled audit sync since ' + when + '; it ' + what + '.' + guidance }
    : { title: 'Kordrun sync launcher needs attention', body: 'The scheduled audit sync has not run since ' + when + ': the sync launcher lock ' + what + '.' + guidance };
}

/** Publish a marker once: a temporary file hard-linked to its final name (exclusive create where links are unsupported). Returns true when this call created it. */
function publishOnce(path, text) {
  const temp = path + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 10);
  writeFileSync(temp, text, { flag: 'wx' });
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if (error?.code === 'EEXIST') return false;
    try { writeFileSync(path, text, { flag: 'wx' }); return true; } catch (second) { if (second?.code === 'EEXIST') return false; throw second; }
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
  }
}
function markerTime(path) {
  let text;
  try { text = readFileSync(path, 'utf8').trim(); } catch { return null; }
  const at = Date.parse(text);
  if (Number.isFinite(at)) return at;
  try { return statSync(path).mtimeMs; } catch { return null; }
}
const MARKER = /^prelock-([0-9a-f]{16})\.(since|notified|notifying|reminder-(\d+)|reminder-(\d+)\.notifying)$/;
/** The ledger grouped by key: `[{ key, since, notified_at, last_reminder_at, files }]` (times as ISO strings or null). */
function readPrelockMarkers(alertsDir) {
  let names;
  try { names = readdirSync(alertsDir); } catch { return []; }
  const byKey = new Map();
  for (const name of names) {
    const match = MARKER.exec(name);
    if (!match) continue;
    const entry = byKey.get(match[1]) ?? { key: match[1], since: null, notified_at: null, last_reminder_at: null, files: [] };
    entry.files.push(name);
    const time = () => { const at = markerTime(join(alertsDir, name)); return at === null ? null : iso(at); };
    if (match[2] === 'since') entry.since = time();
    else if (match[2] === 'notified') entry.notified_at = time();
    else if (match[3] !== undefined) { const at = time(); if (at && (!entry.last_reminder_at || at > entry.last_reminder_at)) entry.last_reminder_at = at; }
    byKey.set(match[1], entry);
  }
  return [...byKey.values()];
}
/** How many of the newest retained run logs carry `key` (stops at `limit`; M6). */
function countKeyedLogs(logDir, key, limit) {
  let names;
  try { names = readdirSync(logDir).filter(name => LOG_NAME.test(name)).sort().reverse(); } catch { return 0; }
  const needle = '"prelock_key":"' + key + '"';
  let found = 0;
  for (const name of names) {
    let text;
    try { text = readFileSync(join(logDir, name), 'utf8'); } catch { continue; }
    if (text.includes(needle) && ++found >= limit) break;
  }
  return found;
}
const lockFields = (report, ageMs) => {
  const r = isObject(report) ? report : {};
  return { verdict: safeCode(r.verdict) ?? 'error', reason: safeCode(r.reason), code: safeCode(r.code), holder_pid: Number.isSafeInteger(r.holder_pid) ? r.holder_pid : null,
    age_ms: Number.isFinite(ageMs) ? ageMs : null, token: safeToken(r.token) ? r.token : null,
    ...(r.diagnostic && { diagnostic: lockDiagnostic(r.diagnostic) }) };
};

/**
 * Guarded removal of exactly one launcher.lock instance (`kordrun sync-launcher unlock --token <token>`), mirroring
 * `runtime sync unlock`: through owner-lock's removeJudgedLock; a live owner, a token that does not name the instance,
 * a directory, a missing or an unidentified file are refused. Returns `{ removed, outcome, report }` where outcome is
 * removed, not-found, token-mismatch, live, directory or the refusing verdict.
 */
export function unlockLauncherLock({ root, token, deps } = {}) {
  const file = join(root, 'launcher.lock');
  let info;
  try { info = lstatSync(file); } catch (error) { return { removed: false, outcome: error?.code === 'ENOENT' ? 'not-found' : 'error', report: null }; }
  if (info.isDirectory()) return { removed: false, outcome: 'directory', report: { verdict: 'error', reason: 'fs-error', code: 'EISDIR' } };
  if (!info.isFile()) return { removed: false, outcome: 'not-a-file', report: null };
  if (typeof token !== 'string' || !token) return { removed: false, outcome: 'usage', report: null };
  const result = removeJudgedLock({ file, label: LAUNCHER_LOCK_LABEL, kind: LAUNCHER_LOCK_KIND, token, ...(deps ? { deps } : {}) });
  if (result.removed) return { removed: true, outcome: 'removed', report: result.report };
  if (!result.report) return { removed: false, outcome: existsSync(file) ? 'token-mismatch' : 'not-found', report: null };
  return { removed: false, outcome: result.report.verdict === 'live' ? 'live' : safeCode(result.report.verdict) ?? 'refused', report: result.report };
}

// ---------------------------------------------------------------------------------------------------------------------
// status

/** The newest run log by mtime (name as tie-breaker, m8), parsed into lines; null when there is none. */
function newestRunLog(logDir) {
  let names;
  try { names = readdirSync(logDir).filter(name => LOG_NAME.test(name)); } catch { return null; }
  let best = null;
  for (const name of names) {
    let mtime;
    try { mtime = statSync(join(logDir, name)).mtimeMs; } catch { continue; }
    if (!best || mtime > best.mtime || (mtime === best.mtime && name > best.name)) best = { name, mtime };
  }
  if (!best) return null;
  let text = '';
  try { text = readFileSync(join(logDir, best.name), 'utf8'); } catch { return null; }
  const lines = text.split('\n').filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(isObject);
  return { name: best.name, lines };
}
/** The active pre-lock condition: the newest run log is a non-holder failure and its key still has ledger markers. */
function prelockStatus(root) {
  const log = newestRunLog(join(root, 'logs'));
  const pre = log?.lines.find(line => line.t === 'prelock' && typeof line.prelock_key === 'string' && /^[0-9a-f]{16}$/.test(line.prelock_key));
  if (!pre) return null;
  const base = join(root, 'alerts', 'prelock-' + pre.prelock_key);
  const since = markerTime(base + '.since');
  if (since === null) return null;
  const end = log.lines.find(line => line.t === 'end');
  return {
    health: typeof end?.health === 'string' ? end.health : (pre.class === 'stuck' ? 'launcher-stuck' : 'launcher-lock-blocked'),
    lock: { verdict: pre.verdict ?? null, reason: pre.reason ?? null, code: pre.code ?? null, holder_pid: pre.holder_pid ?? null, age_ms: pre.age_ms ?? null,
      ...(pre.diagnostic && { diagnostic: lockDiagnostic(pre.diagnostic) }),
      since: iso(since), notified: markerTime(base + '.notified') !== null, token: pre.token ?? null, class: pre.class ?? null,
      guidance: prelockGuidance(pre.class, { verdict: pre.verdict, reason: pre.reason, code: pre.code, token: pre.token, holder_pid: pre.holder_pid }) },
  };
}

/**
 * `status`: `{ exitCode, status }` from state.json, sync-latest.json, the newest run log and the alerts ledger (read only).
 * Exit 4 while an incident is open, a notification is pending, the last run is older than 3 intervals (stale, also when no
 * run was recorded) or a pre-lock condition is active (`launcher_lock`); else 0.
 */
export function readLauncherStatus({ root, config, nowMs }) {
  const read = readStateFile(join(root, 'state.json'));
  const s = normalizeState(read.value);
  const latest = readJsonFile(join(root, 'sync-latest.json'));
  const lastRun = parseTime(s.last_run_at);
  const interval = config?.interval_minutes ?? DEFAULTS.interval_minutes;
  const stale = !Number.isFinite(lastRun) || nowMs - lastRun > 3 * interval * MIN;
  const isPending = notificationPending(s);
  const prelock = prelockStatus(root);
  const exitCode = s.incident.status === 'open' || isPending || stale || prelock !== null ? 4 : 0;
  const owed = s.recovery_owed && s.incident.status !== 'open' ? s.recovery_owed : null;
  // A held recovery: the last holder run recorded a hold reason (F003 CM4: also a failed or stalled run, progress between
  // runs alone or an interrupted legacy pass), or (a state without one) left conditions, an incomplete rebuild or a non-ok
  // incident; otherwise it is failing to send.
  const held = owed !== null && (typeof owed.held_reason === 'string' || Object.keys(s.conditions).length > 0 || s.rebuild !== null || s.incident.status !== 'ok');
  const latestProjects = Array.isArray(latest?.projects) ? latest.projects : [];
  const status = {
    kind: STATUS_KIND, schema_version: 1, configured: true,
    health: prelock ? prelock.health : (isObject(latest) && typeof latest.health === 'string' ? latest.health : null),
    run_id: isObject(latest) && typeof latest.run_id === 'string' ? latest.run_id : null,
    last_run_at: s.last_run_at, last_healthy_at: s.last_healthy_at, stale, notification_pending: isPending,
    pending_notification: s.pending_notification
      ? { kind: s.pending_notification.kind, state: 'retrying', incident_id: s.pending_notification.incident_id, attempts: s.pending_notification.attempts, last_code: s.pending_notification.last_code }
      : owed ? { kind: 'recovery', state: held ? 'held' : 'retrying', incident_id: owed.incident_id, attempts: owed.attempts, last_code: owed.last_code } : null,
    recovery_owed: s.recovery_owed ? { incident_id: s.recovery_owed.incident_id, attempts: s.recovery_owed.attempts, last_code: s.recovery_owed.last_code,
      held_reason: s.recovery_owed.held_reason ?? null } : null,
    incident: { status: s.incident.status, since: s.incident.since, incident_id: s.incident.incident_id, notified_at: s.incident.notified_at,
      observed_minutes: Math.floor(s.incident.observed_ms / MIN), observed_runs: s.incident.consecutive_non_healthy },
    launcher_lock: prelock ? prelock.lock : null,
    state_unreadable: read.corrupt === true,
    rebuild: s.rebuild ? { reason: s.rebuild.reason, since: s.rebuild.since } : null,
    conditions: Object.entries(s.conditions).map(([key, value]) => {
      const [project, task = null, part = null] = key.split('\t');
      return { project: key === '*' ? null : project, task: task === '*' ? null : task, blocked: part === 'blocked', kind: value.kind, since: value.since, runs: value.runs,
        observed_minutes: Math.floor(value.observed_ms / MIN) };
    }),
    attention: latestProjects.filter(project => typeof project?.name === 'string' && Number.isFinite(project?.journal_set_aside) && project.journal_set_aside > 0)
      .map(project => ({ project: project.name, kind: 'journal-set-aside', count: project.journal_set_aside })),
    service: isObject(latest?.service) ? latest.service : null,
    projects: latestProjects.map(project => ({ name: project?.name ?? null, category: project?.category ?? null, health: project?.health ?? null,
      pending_after: project?.pending_after ?? null, blocked: project?.blocked ?? null, journal_set_aside: project?.journal_set_aside ?? null, legacy: project?.legacy ?? null })),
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
  const limits = { previous, nowMs, intervalMinutes: config.interval_minutes, reminderHours: config.reminder_hours };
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
    result = failedResult('error', safeCode(error?.code) ?? 'launcher-error', { last_success_at: previous.last_success_at ?? null, task_states: isObject(previous.tasks) ? clone(previous.tasks) : {} });
  }
  const durationMs = Math.max(0, Math.round(d.monotonic() - started));
  const nextState = {
    last_category: result.category, last_success_at: result.last_success_at ?? null, pending_after: result.pending_after ?? null, legacy: legacyInfo,
    journal_set_aside: result.journal_set_aside ?? (Number.isFinite(previous.journal_set_aside) ? previous.journal_set_aside : null),
  };
  if (Number.isFinite(result.journal_set_aside) && result.journal_set_aside > finite(previous.journal_set_aside)) {
    log('journal_set_aside_rose', { project: project.name, count: result.journal_set_aside, previous: Number.isFinite(previous.journal_set_aside) ? previous.journal_set_aside : null });
  }
  const entry = { name: project.name, category: result.category, health: result.health, reason: result.reason, exit_code: exitCode, duration_ms: durationMs,
    pending_before: result.pending_before, pending_after: result.pending_after, blocked: result.blocked ?? null, journal_set_aside: result.journal_set_aside ?? null,
    progress: result.progress, last_success_at: result.last_success_at ?? null, watchdog_killed: watchdogKilled, legacy };
  log('project-end', { project: project.name, category: entry.category, health: entry.health, reason: entry.reason, exit_code: exitCode, duration_ms: durationMs,
    pending_after: entry.pending_after, blocked: entry.blocked, journal_set_aside: entry.journal_set_aside, progress: entry.progress, legacy });
  return { entry, result, previous, nextState };
}

/** Send one pre-lock notice under the claim `alerts/prelock-<key>[.reminder-<n>].notifying` (an owner lock, M5); re-inspect launcher.lock first (m3). */
async function sendPrelockNotice(run, notice) {
  const { d, log, lockOptions, key, threshold, sinceIso } = run;
  const claim = acquireOwnerLock({ file: notice.claim, label: ALERT_CLAIM_LABEL, kind: ALERT_CLAIM_KIND, waitMs: 0, ...lockOptions });
  if (!claim?.held) { log('prelock_claim_busy', { kind: notice.kind, verdict: safeCode(claim?.report?.verdict) }); return null; }
  try {
    if (existsSync(notice.target)) return null;
    let again;
    try { again = d.acquireLock({ file: run.lockFile, label: LAUNCHER_LOCK_LABEL, kind: LAUNCHER_LOCK_KIND, waitMs: 0, ...lockOptions }); } catch (error) {
      again = { held: false, report: { verdict: 'error', reason: 'lock-error', code: safeCode(error?.code) } };
    }
    if (again?.held) { try { again.release(); } catch { /* judged by the next run */ } log('prelock_abort', { reason: 'lock-free' }); return null; }
    const judged = classifyLockReport(again?.report, threshold);
    if (judged.cls === 'overlap' || prelockKey(judged.cls, again?.report) !== key) { log('prelock_abort', { reason: judged.cls === 'overlap' ? 'live-launcher' : 'key-changed' }); return null; }
    let sent;
    try { sent = await d.notify(prelockText({ kind: notice.kind, since: sinceIso, cls: judged.cls, report: again?.report })); } catch (error) { sent = { ok: false, code: safeCode(error?.code) ?? 'notify-error' }; }
    const ok = sent?.ok === true;
    const code = ok ? null : safeCode(sent?.code) ?? 'failed';
    if (ok) { try { publishOnce(notice.target, iso(d.now())); } catch (error) { log('ledger_unwritable', { code: safeCode(error?.code) }); } }
    log('notify', { kind: 'prelock-' + notice.kind, ok, code, ...(notice.n ? { reminder: notice.n } : {}) });
    return { ok, code };
  } finally {
    try { claim.release(); } catch { /* recovered as dead by a later claim */ }
  }
}

/**
 * A run that did not get launcher.lock (decision 001 DC3). Harmless overlap (a live, recent launcher) exits 0. Otherwise
 * (launcher-lock-blocked or launcher-stuck) the run never probes, syncs or starts the unit, never writes state.json,
 * sync-latest.json or history.jsonl, logs a `prelock` line with the ledger key, applies log retention, publishes
 * `alerts/prelock-<key>.since` once (for a stuck holder: the lock's creation time, R2), counts the newest retained logs
 * with the key and, when now − since + S ≥ incident_after_minutes, sends one notice (later reminder n when
 * floor((now − notified + S) / reminder_hours) = n) under an owner-lock claim. Exit 5; 1 when the ledger cannot be
 * written. Harmless overlap applies retention (K1) and exits 0.
 */
async function runNonHolder(run) {
  const { d, config, root, logDir, logName, log, runId, startedMs, startedMono } = run;
  const report = isObject(run.report) ? run.report : { verdict: 'error', reason: 'lock-error', code: null };
  const threshold = stuckThresholdMs(config);
  const judged = classifyLockReport(report, threshold);
  const lock = lockFields(report, judged.age_ms);
  const finish = (health, exitCode, extra = {}) => {
    const durationMs = Math.max(0, Math.round(d.monotonic() - startedMono));
    log('end', { health, lock, duration_ms: durationMs, exit_code: exitCode, ...extra });
    return { exitCode, latest: { kind: LATEST_KIND, schema_version: 1, run_id: runId, started_at: iso(startedMs), finished_at: iso(d.now()), duration_ms: durationMs, health, lock, ...extra } };
  };
  // D020: an overlap run writes only its own run log; history.jsonl and its trimming belong to the lock holder.
  if (judged.cls === 'overlap') {
    // K1: harmless overlap applies retention too, keeping its own log and the live holder's newest log.
    applyRetention(logDir, config.retention, d.now(), [logName, newestLogOfPid(logDir, lock.holder_pid)]);
    return finish('overlap', 0);
  }
  const key = prelockKey(judged.cls, report);
  log('prelock', { prelock_key: key, class: judged.cls, ...lock });
  applyRetention(logDir, config.retention, d.now(), logName);
  const base = join(root, 'alerts', 'prelock-' + key);
  try {
    mkdirSync(join(root, 'alerts'), { recursive: true });
    // R2: for a stuck holder the condition began when the lock was created (now − age), not at the first stuck run.
    const sinceAt = judged.cls === 'stuck' && Number.isFinite(judged.age_ms) ? d.now() - judged.age_ms : d.now();
    if (publishOnce(base + '.since', iso(sinceAt))) log('prelock_since', { prelock_key: key });
  } catch (error) {
    log('ledger_unwritable', { code: safeCode(error?.code) });
    return finish(judged.health, 1, { prelock_key: key });
  }
  if (log.failed) return finish(judged.health, 1, { prelock_key: key });
  const nowMs = d.now();
  const sinceMs = markerTime(base + '.since') ?? nowMs;
  const notifiedMs = markerTime(base + '.notified');
  let notice = null;
  const slack = slackMs(config.interval_minutes * MIN);
  if (notifiedMs === null) {
    let uptime = null;
    try { uptime = d.uptimeMs(); } catch { uptime = null; }
    const graceOk = !Number.isFinite(uptime) || uptime >= config.boot_grace_minutes * MIN;
    const runs = countKeyedLogs(logDir, key, config.min_consecutive);
    if (runs >= config.min_consecutive && nowMs - sinceMs + slack >= config.incident_after_minutes * MIN && graceOk) notice = { kind: 'incident', target: base + '.notified', claim: base + '.notifying' };
  } else {
    const n = Math.floor((nowMs - notifiedMs + slack) / (config.reminder_hours * HOUR));
    if (n >= 1 && !existsSync(base + '.reminder-' + n)) notice = { kind: 'reminder', n, target: base + '.reminder-' + n, claim: base + '.reminder-' + n + '.notifying' };
  }
  if (notice) {
    await sendPrelockNotice({ d, log, key, threshold, sinceIso: iso(sinceMs), lockFile: join(root, 'launcher.lock'), lockOptions: d.lockDeps ? { deps: d.lockDeps } : {} }, notice);
  }
  return finish(judged.health, 5, { prelock_key: key, since: iso(sinceMs), notified: markerTime(base + '.notified') !== null });
}

/**
 * One scheduled run (effectful). `deps`: `{ root, now(), monotonic(), pid, uptimeMs(), timer(ms, fn) -> cancel(),
 * spawn(argv, { cwd }) -> { pid, done: Promise<{ exitCode, stdout, stderr, error? }> }, killTree(pid),
 * probeHealth(timeoutMs) -> { ok: true|false|null, status, code }, wslExec(argv, timeoutMs) -> { status, stdout, stderr?, code? },
 * notify({ title, body }) -> { ok, code }, acquireLock?(options) (default owner-lock acquireOwnerLock), lockDeps? }`.
 * Returns `{ exitCode, latest }`: 0 for a completed holder run or harmless overlap, 5 for launcher-lock-blocked or
 * launcher-stuck, 1 for an internal failure (an unwritable state folder, state-write-failed, an unexpected error).
 */
export async function runLauncher({ config, deps }) {
  const d = withFallbacks(deps ?? {});
  const root = d.root;
  if (typeof root !== 'string' || !root) throw new TypeError('deps.root (the state folder) is required');
  const logDir = join(root, 'logs');
  try { mkdirSync(logDir, { recursive: true }); } catch { return { exitCode: 1, latest: null }; }
  const startedMs = d.now();
  const startedMono = d.monotonic();
  const runId = runIdOf(startedMs, d.pid);
  const logName = runId + '.jsonl';
  const log = createRunLog(join(logDir, logName), d.now);
  log('start', { run_id: runId, projects: config.projects.length, parallel: config.parallel });
  if (log.failed) return { exitCode: 1, latest: null };
  let lock;
  try {
    lock = d.acquireLock({ file: join(root, 'launcher.lock'), label: LAUNCHER_LOCK_LABEL, kind: LAUNCHER_LOCK_KIND, waitMs: 0, ...(d.lockDeps ? { deps: d.lockDeps } : {}) });
  } catch (error) {
    lock = { held: false, report: { verdict: 'error', reason: 'lock-error', code: safeCode(error?.code), holder_pid: null } };
  }
  if (!lock?.held) return runNonHolder({ d, config, root, logDir, logName, log, runId, startedMs, startedMono, report: lock?.report });
  try {
    return await runHolder({ d, config, root, logDir, logName, log, runId, startedMs, startedMono });
  } catch (error) {
    log(error?.code === 'state-write-failed' ? 'state-write-failed' : 'error', { code: safeCode(error?.reason ?? error?.code) ?? 'launcher-error' });
    return { exitCode: 1, latest: null };
  } finally {
    try { lock.release(); } catch { /* the next run judges the lock */ }
  }
}

async function runHolder({ d, config, root, logDir, logName, log, runId, startedMs, startedMono }) {
  const read = readStateFile(join(root, 'state.json'));
  let state = normalizeState(read.value);
  const nowMs = d.now();
  if (read.corrupt) {
    // M4: never a silent reset: a run-level state-corrupt condition until every listed task was observed again.
    log('state-corrupt', { code: read.code ?? null });
    state.rebuild = { reason: 'state-corrupt', since: iso(nowMs), seen: [] };
  } else if (!read.missing && !isObject(read.value?.conditions) && !state.rebuild) {
    log('state_rebuilt', { reason: 'upgrade' });
    state.rebuild = { reason: 'upgrade', since: iso(nowMs), seen: [] };
  }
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
  // F003 CM3 and I7: one current-run acknowledgement value (RunC) for the service condition and the run health.
  const runC = runAcknowledged(outcomes.map(item => item.result));
  // Conditions (DC1): only observations change them; a resolved project or task never masks another one.
  const updated = updateConditions(state, {
    projects: config.projects.map((project, index) => ({ name: project.name, result: outcomes[index].result, previous: outcomes[index].previous })),
    configured: config.projects.map(project => project.name), service: { healthy, progressed: runC },
    corrupt: read.corrupt === true, nowMs, intervalMinutes: config.interval_minutes,
  });
  for (const event of updated.events) log(event.event, Object.fromEntries(Object.entries(event).filter(([name]) => name !== 'event')));
  state.conditions = updated.conditions;
  state.rebuild = updated.rebuild;
  state.projects = Object.fromEntries(config.projects.map((project, index) => [project.name,
    { ...outcomes[index].nextState, tasks: updated.task_states[project.name] ?? {}, listed: updated.listed[project.name] ?? null }]));
  for (const entry of projects) {
    const own = projectConditions(state.conditions, entry.name);
    entry.conditions = own.length;
    const chosen = worst(own.map(item => ({ health: healthOfKind(item.kind), category: item.kind })));
    if (chosen && rankOf(chosen.health) > rankOf(entry.health)) { entry.health = chosen.health; entry.category = safeCode(chosen.category); }
  }
  let runHealth = classifyRun({ service: diagnosis, projects, acknowledged: runC }).health;
  if (isObject(state.conditions['*']) && rankOf(healthOfKind(state.conditions['*'].kind)) > rankOf(runHealth)) runHealth = healthOfKind(state.conditions['*'].kind);
  // B1: notified pre-lock markers join the sync incident.
  const alertsDir = join(root, 'alerts');
  const markers = readPrelockMarkers(alertsDir);
  const merge = mergePrelockIncident(state, markers.filter(marker => marker.notified_at !== null).map(marker => ({ since: marker.since, notified_at: marker.notified_at, last_reminder_at: marker.last_reminder_at })));
  state = merge.state;
  if (merge.merged) log('prelock_merged', { markers: markers.filter(marker => marker.notified_at !== null).length });
  // Incident machine.
  let uptime = null;
  try { uptime = d.uptimeMs(); } catch { uptime = null; }
  const summary = conditionSummary(state.conditions);
  const size = Object.keys(state.conditions).length;
  // F003 CM4 and decision 002 R1: a recovery also needs a run that is not failed or stalled, no task progressing on
  // between-runs evidence alone and no legacy budget pass that was a timeout or watchdog kill (interrupted).
  const marked = marker => outcomes.some(item => Array.isArray(item.result?.tasks) && item.result.tasks.some(task => task?.[marker] === true));
  const historical = marked('historical');
  const interrupted = marked('interrupted');
  const advanced = advanceIncident(state, { health: runHealth, substate: diagnosis.substate, conditions: size, observed: updated.observed.size > 0,
    // F002 M1: a run that merged a notified lock incident observed its resolution, so it is never a silent configuration close.
    closable: updated.closable, config_closed: updated.dropped > 0 && updated.cleared === 0 && !merge.merged, summary,
    recovery_evidence: { health: runHealth, historical, interrupted } }, nowMs, config, uptime);
  state = advanced.state;
  for (const event of advanced.events) log(event, {});
  // The attention notice that is still true (or a recovery owed in a healthy state) first, then the merge notice. A
  // recovery and "lock cleared" never meet: one needs an ok incident, the other an open one (F002 RS2, RS5).
  const outgoing = [...advanced.notifications];
  const lockCleared = merge.merged && state.incident.status === 'open';
  if (lockCleared) outgoing.push({ kind: 'lock-cleared', incident_id: state.incident.incident_id, ...notificationText({ kind: 'lock-cleared', incident_id: state.incident.incident_id, substate: diagnosis.substate, summary }) });
  const notifications = [];
  let lockClearedOk = !lockCleared;
  for (const notification of outgoing) {
    let sent;
    try { sent = await d.notify({ title: notification.title, body: notification.body }); } catch (error) { sent = { ok: false, code: safeCode(error?.code) ?? 'notify-error' }; }
    const ok = sent?.ok === true;
    const code = ok ? null : safeCode(sent?.code) ?? 'failed';
    if (notification.kind === 'lock-cleared') lockClearedOk = ok;
    else state = recordNotification(state, notification.kind, { ok, code }, d.now());
    notifications.push({ kind: notification.kind, ok, code });
    log('notify', { kind: notification.kind, ok, code });
  }
  const finishedMs = d.now();
  const durationMs = Math.max(0, Math.round(d.monotonic() - startedMono));
  const latest = {
    kind: LATEST_KIND, schema_version: 1, run_id: runId, started_at: iso(startedMs), finished_at: iso(finishedMs), duration_ms: durationMs, health: runHealth,
    service: { healthy, substate: diagnosis.substate, action: decision.action },
    projects,
    conditions: { count: size, kinds: summary },
    incident: { status: state.incident.status, since: state.incident.since, incident_id: state.incident.incident_id },
    notifications, notification_pending: notificationPending(state), stale: false, maintenance: maintenance.active,
  };
  state.last_run_duration_ms = durationMs; // R1: the next run's observation cap
  writeJsonAtomic(join(root, 'state.json'), state);
  writeJsonAtomic(join(root, 'sync-latest.json'), latest);
  appendHistory(join(root, 'history.jsonl'), {
    run_id: runId, started_at: iso(startedMs), duration_ms: durationMs, health: runHealth, service_healthy: healthy, incident_status: state.incident.status, conditions: size,
    projects: projects.map(project => ({ name: project.name, category: project.category, pending_after: project.pending_after, blocked: project.blocked,
      journal_set_aside: project.journal_set_aside, documents_uploaded: finite(project.progress?.documents) })),
  }, config.retention.max_runs);
  // The ledger is cleared once the merge is persisted (and its notice sent); since-only markers always.
  let cleared = 0;
  for (const marker of markers) {
    if (marker.notified_at !== null && !lockClearedOk) continue;
    for (const name of marker.files) { try { rmSync(join(alertsDir, name), { force: true }); cleared++; } catch { /* retried by the next holder run */ } }
  }
  if (cleared) log('prelock_cleared', { files: cleared });
  applyRetention(logDir, config.retention, finishedMs, logName);
  log('end', { health: runHealth, duration_ms: durationMs, incident_status: state.incident.status, conditions: size, notification_pending: latest.notification_pending });
  return { exitCode: 0, latest };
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
      execFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded], { windowsHide: true, shell: false, timeout: TOAST_TIMEOUT_MS },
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
