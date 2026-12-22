// Kordrun lifecycle: init, update, rollback, remove and recover (step 7 R1 sections 2.6-2.9, R2 D2-D4, D6, D7, D10),
// plus the read-only and service commands of the packaged CLI. Every function takes (ctx, deps) and returns the CLI result
// object (R2 section 2); refusals are KordrunErrors converted by run(). Messages never print a path taken from the
// environment or the machine-local file; only `next` may print the retained tarball path (accepted exception).
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, rmdirSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { KordrunError, fromPluginError } from './errors.mjs';
import { COMPAT, checkCompatibility } from './compat.mjs';
import { deleteRelease, listReleases, readRelease, stageRelease, verifyPackage } from './release.mjs';
import { checkTarball } from './tar.mjs';
import { LOCK_FILE, LOCK_LABEL, STATE_FILE, deleteState, emptyState, readHomeLock, readState, resolveHome, withHomeLock, writeState } from './state.mjs';
import { installPlugin, removePlugin, replacePlugin, restorePlugin, verifyPlugin } from '../../scripts/plugin-package.mjs';
import {
  SWITCH_MARKER, collectorRunning, dataDirId, ensureCollectorRunning, hookDataDir, installCollector, main as collectorMain, mentionsPath,
  MARKER_NOT_FILE_STEP, readInstall, restoreInterruptedSwitch, restoreWaitOf, switchMarkerNotFile, status as collectorStatus, uninstallCollector,
} from '../workflow/collector.mjs';
import { LEGACY_TASK_NAMES, TEST_PREFIX, candidateTaskNames } from '../workflow/collector-windows.mjs';
import { validUnitName, WSL_SERVICE_NAME } from './collector-systemd.mjs';
import { pathKey } from '../workflow/audit-store.mjs';
import { cleanStaleTemporaries, listRecords, shellArg } from './permissions-settings.mjs';
import { STORE_ERROR_CODES, insideRealDefault, pathWithin, resolveAuditDataDir, resolveMachineDir } from '../workflow/machine-local.mjs';

export const EXIT = Object.freeze({ OK: 0, REFUSED: 1, USAGE: 2, NOT_INSTALLED: 3, UNHEALTHY: 4, RESTORED: 5, RESTORE_FAILED: 6, UNSUPPORTED: 7 });
const DEFAULT_PORT = 4320;
const WSL_PORT = 4321;
const supportsCollector = ctx => ctx.platform === 'win32' || ctx.wsl === true;
const GUARDED_PORTS = new Set([4319, 4320]);
const GUARD_TEXT = 'while KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES is 1';
const KEEP_PREVIOUS = 2;
const CLIENT_LOCKED = Symbol('client holds home lock');
const PLUGIN_TARGET_CONTEXT = { where: 'skills/kordrun', kind: 'install', tail: ' Nothing changed.', linkReason: 'link-target', notFolderReason: 'not-managed', missingReason: 'not-managed' };

const fail = (reason, message, component) => { throw new KordrunError(reason, message, component); };
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const set = value => typeof value === 'string' && value !== '';
const sameDir = (a, b) => set(a) && set(b) && pathKey(a) === pathKey(b);
const iso = ms => new Date(ms).toISOString();

// --------------------------------------------------------------------------------------------------
// Result object
// --------------------------------------------------------------------------------------------------
export function newResult(ctx, command = ctx.command) {
  return {
    kind: 'kordrun-result', schema_version: 1, command, ok: true, exit: EXIT.OK, outcome: null,
    cli: { ...ctx.cli }, active: null, candidate: null, components: { plugin: null, collector: null }, recovered: null,
    changed: [], refusals: [], warnings: [], next: [],
  };
}

function finish(result, exit, outcome) {
  result.exit = exit;
  if (outcome !== undefined) result.outcome = outcome;
  result.ok = exit === EXIT.OK;
  return result;
}

function refusalOf(error) {
  if (error instanceof KordrunError) return { component: error.component, reason: error.reason, message: error.message };
  const converted = fromPluginError(error);
  if (converted instanceof KordrunError) return refusalOf(converted);
  if (error && STORE_ERROR_CODES.includes(error.code)) {
    return { component: 'compat', reason: 'audit-store-unresolved', message: 'The audit store could not be resolved (' + error.code + '); check KORDRUN_AUDIT_HOME, DAYFLOW_AUDIT_HOME and the machine-local file. Nothing changed.' };
  }
  return null;
}

/** Applies a refusal (KordrunError, plugin error or a list of refusals) to the result: exit 1 (or `exit`), outcome refused. */
export function refuse(result, errorOrRefusals, exit = EXIT.REFUSED) {
  const refusals = Array.isArray(errorOrRefusals) ? errorOrRefusals : [refusalOf(errorOrRefusals)];
  for (const refusal of refusals) if (refusal) result.refusals.push(refusal);
  return finish(result, exit, 'refused');
}

/**
 * The exit code a refusal reason maps to (R1 section 3): usage 2 (also plan-hash-required, step 8), not installed 3,
 * unsupported platform 7, else 1 (every other permissions reason).
 */
export function exitForReason(reason) {
  return reason === 'usage' || reason === 'plan-hash-required' ? EXIT.USAGE : reason === 'not-installed' ? EXIT.NOT_INSTALLED : reason === 'collector-unsupported-platform' ? EXIT.UNSUPPORTED : EXIT.REFUSED;
}

/** A promise rejection handler that turns refusals (a list, a KordrunError or a plugin error) into the result. */
function settle(result) {
  return error => {
    if (Array.isArray(error?.next)) for (const step of error.next) if (!result.next.includes(step)) result.next.push(step);
    if (Array.isArray(error?.refusals)) return refuse(result, error.refusals);
    const refusal = refusalOf(error);
    if (refusal) return refuse(result, [refusal], exitForReason(refusal.reason));
    throw error;
  };
}

const warn = (result, reason, message) => { if (!result.warnings.some(item => item.reason === reason && item.message === message)) result.warnings.push({ reason, message }); };
const versionShown = value => (typeof value === 'string' && /^[0-9A-Za-z.+-]{1,80}$/.test(value) ? value : '<invalid>');

// --------------------------------------------------------------------------------------------------
// Locations and the test guard (R1 section 3, R2 D8)
// --------------------------------------------------------------------------------------------------
/** The user home: USERPROFILE (win32) or HOME when absolute, else os.homedir(). */
export function userHome(env) {
  const value = process.platform === 'win32' ? env.USERPROFILE : env.HOME;
  return set(value) && isAbsolute(value) ? value : homedir();
}

/** Under the guard, `path` may be neither a real default root nor inside one (guard-default-location). */
export function guardPath(ctx, path, what) {
  if (!ctx.guard || !set(path)) return path;
  if (insideRealDefault(path, { env: ctx.env, platform: process.platform, home: userHome(ctx.env) })) {
    fail('guard-default-location', `Refusing the ${what}: it is a real default location or inside one ${GUARD_TEXT}. Pass a temporary location.`, 'guard');
  }
  return path;
}

const refuseGuardedDefault = (ctx, what, how) => fail('guard-default-location', `Refusing the default ${what} ${GUARD_TEXT}; ${how}.`, 'guard');

/** The Kordrun home ({ dir, source }); under the guard the default is refused and the path is checked. */
export function homeOf(ctx) {
  const home = resolveHome({ flag: ctx.flags.home, env: ctx.env, cwd: ctx.cwd, platform: process.platform, home: userHome(ctx.env) });
  if (ctx.guard && home.source === 'default') refuseGuardedDefault(ctx, 'Kordrun home', 'pass --home or set KORDRUN_HOME');
  guardPath(ctx, home.dir, 'Kordrun home');
  return home;
}

/** The Claude configuration directory ({ dir, source }): --config-home, installation.json, CLAUDE_CONFIG_DIR, the default. */
export function configHomeOf(ctx, state) {
  let dir, source;
  if (ctx.flags['config-home'] !== undefined) {
    if (!set(ctx.flags['config-home'])) fail('usage', '--config-home must name a folder.');
    [dir, source] = [resolve(ctx.cwd, ctx.flags['config-home']), 'flag'];
  } else if (state?.config_home) [dir, source] = [state.config_home, state.config_home_source ?? 'flag'];
  else if (set(ctx.env.CLAUDE_CONFIG_DIR)) {
    if (!isAbsolute(ctx.env.CLAUDE_CONFIG_DIR)) fail('config-home-relative', 'CLAUDE_CONFIG_DIR must name an absolute Claude configuration directory; nothing changed.', 'plugin');
    [dir, source] = [resolve(ctx.env.CLAUDE_CONFIG_DIR), 'CLAUDE_CONFIG_DIR'];
  } else {
    if (ctx.guard) refuseGuardedDefault(ctx, 'Claude configuration directory', 'pass --config-home or set CLAUDE_CONFIG_DIR');
    [dir, source] = [join(userHome(ctx.env), '.claude'), 'default'];
  }
  if (state?.config_home && !sameDir(state.config_home, dir)) {
    fail('usage', 'The installation uses another Claude configuration directory; a managed installation cannot be moved (run kordrun remove first). Nothing changed.');
  }
  guardPath(ctx, dir, 'Claude configuration directory');
  return { dir, source };
}

function parsePort(ctx, text) {
  if (text === undefined) return null;
  const port = Number(text);
  if (!/^\d+$/.test(String(text)) || !Number.isInteger(port) || port < 1 || port > 65535) fail('usage', '--port must be a port number from 1 to 65535.');
  return port;
}

function guardPort(ctx, port) {
  if (ctx.guard && (GUARDED_PORTS.has(port) || (ctx.wsl && port === WSL_PORT))) fail('guard-port', `Refusing port ${port} ${GUARD_TEXT}; pass --port with a free test port.`, 'guard');
  return port;
}

function guardTask(ctx, names) {
  if (!ctx.guard) return names;
  for (const name of names) {
    if (!name.startsWith(TEST_PREFIX) || name.includes('\\')) fail('guard-task-name', `Refusing the task name ${name} ${GUARD_TEXT}; use --task-name ${TEST_PREFIX}<id>.`, 'guard');
  }
  return names;
}

/** Resolves a machine-local directory: { dir, source } with coded failures as refusals; null dir when unresolved. */
function machineDir(ctx, pointer, flag) {
  const flags = {};
  if (flag !== undefined) {
    if (!set(flag)) fail('usage', 'An empty location flag was given.');
    flags[pointer === '/machine/audit_data_dir' ? '--data-dir' : '--install-dir'] = resolve(ctx.cwd, flag);
  }
  try {
    const result = pointer === '/machine/audit_data_dir' ? resolveAuditDataDir({ env: ctx.env, flags }) : resolveMachineDir(pointer, { env: ctx.env, flags });
    return { dir: result.dir ? resolve(result.dir) : null, source: result.dir ? result.source : null };
  } catch (error) {
    if (!STORE_ERROR_CODES.includes(error.code)) throw error;
    if (pointer === '/machine/audit_data_dir') fail('audit-store-unresolved', 'The audit store could not be resolved (' + error.code + '): ' + error.message.split('\n')[0], 'compat');
    fail('collector-unmanaged', 'The collector install directory could not be resolved (' + error.code + '): ' + error.message.split('\n')[0], 'collector');
  }
}

/**
 * Collector locations for init: { installDir, dataDir, dataSource, port, candidates } (recorded values first, then flags,
 * KORDRUN_* / DAYFLOW_* variables, the machine-local file and the default). Under the guard defaults are refused.
 */
function collectorLocations(ctx, state) {
  const recorded = state?.collector ?? null;
  const install = recorded && ctx.flags['install-dir'] === undefined ? { dir: recorded.install_dir, source: 'installation.json' } : machineDir(ctx, '/machine/collector_install_dir', ctx.flags['install-dir']);
  const data = recorded && ctx.flags['data-dir'] === undefined ? { dir: recorded.data_dir, source: 'installation.json' } : machineDir(ctx, '/machine/audit_data_dir', ctx.flags['data-dir']);
  if (!install.dir) refuseGuardedDefault(ctx, 'collector install directory', 'pass --install-dir or set KORDRUN_COLLECTOR_HOME');
  if (!data.dir) refuseGuardedDefault(ctx, 'audit data directory', 'pass --data-dir or set KORDRUN_AUDIT_HOME');
  if (recorded && (!sameDir(recorded.install_dir, install.dir) || !sameDir(recorded.data_dir, data.dir))) {
    fail('usage', 'The installation uses another collector install or data directory; a managed installation cannot be moved (run kordrun remove first). Nothing changed.');
  }
  guardPath(ctx, install.dir, 'collector install directory');
  guardPath(ctx, data.dir, 'audit data directory');
  const flagPort = parsePort(ctx, ctx.flags.port);
  const port = guardPort(ctx, flagPort ?? recorded?.port ?? (ctx.wsl ? WSL_PORT : DEFAULT_PORT));
  let candidates;
  if (ctx.flags['task-name'] !== undefined) {
    const name = ctx.flags['task-name'];
    if (ctx.wsl) {
      if (!validUnitName(name)) fail('usage', '--task-name must be a simple WSL service name without the .service suffix.');
      candidates = [name];
    } else {
      try { candidates = candidateTaskNames(name); } catch { fail('usage', '--task-name must be a simple task name base (letters, digits, dot, dash, underscore).'); }
    }
  } else if (recorded) candidates = [...recorded.task_candidates];
  else {
    if (ctx.guard) fail('guard-task-name', `Refusing the default task names ${GUARD_TEXT}; pass --task-name ${TEST_PREFIX}<id>.`, 'guard');
    candidates = ctx.wsl ? [WSL_SERVICE_NAME] : candidateTaskNames();
  }
  if (recorded && (flagPort !== null && flagPort !== recorded.port || candidates.at(-1) !== recorded.task_name)) {
    fail('usage', 'The installation uses another collector port or task name; change it with kordrun remove and init. Nothing changed.');
  }
  guardTask(ctx, candidates);
  return { installDir: install.dir, dataDir: data.dir, dataSource: data.source === 'flag:--data-dir' ? 'flag:--data-dir' : (data.source ?? 'installation.json'), port, candidates };
}

/** Checks the recorded locations of a state against the guard (update, rollback, remove, service, telemetry). */
function guardState(ctx, state) {
  if (state?.config_home) guardPath(ctx, state.config_home, 'Claude configuration directory');
  if (state?.collector) {
    guardPath(ctx, state.collector.install_dir, 'collector install directory');
    guardPath(ctx, state.collector.data_dir, 'audit data directory');
    guardPort(ctx, state.collector.port);
    guardTask(ctx, state.collector.task_candidates);
  }
}

/** The Claude settings file: --settings (resolved against cwd) or <configHome>/settings.json, checked against the guard. */
export function settingsOf(ctx, configHome) {
  const path = ctx.flags.settings !== undefined ? resolve(ctx.cwd, ctx.flags.settings) : join(configHome, 'settings.json');
  return guardPath(ctx, path, 'Claude settings path');
}

// --------------------------------------------------------------------------------------------------
// Component inspection (read-only)
// --------------------------------------------------------------------------------------------------
/** { state: 'absent' } or { state: 'installed', version, source_hash }; refusals from verifyPlugin are thrown as plugin errors. */
function inspectPlugin(configHome) {
  const target = join(configHome, 'skills', 'kordrun');
  let stat;
  try { stat = lstatSync(target); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { state: 'absent' }; throw error; }
  if (stat.isSymbolicLink()) fail('link-target', 'skills/kordrun is a link or junction; Kordrun manages only a real folder. Nothing changed.', 'plugin');
  try {
    const verified = verifyPlugin(target, PLUGIN_TARGET_CONTEXT);
    return { state: 'installed', version: verified.version, source_hash: verified.source_hash };
  } catch (error) { throw fromPluginError(error, ''); }
}

const LEFTOVER_STAGING = /^\.kordrun-install-[0-9a-f-]{36}$/;
const LEFTOVER_RETIRED = /^\.kordrun-retired-[0-9a-f-]{36}$/;

/**
 * Decision 004 (2): staging (`.kordrun-install-<uuid>`) and retired (`.kordrun-retired-<uuid>`) plugin folders left in the
 * Claude configuration directory are reported as warnings and never deleted here (step 6 policy).
 */
function leftoverWarnings(result, configHome) {
  if (!set(configHome)) return;
  // The plugin package stages and retires in the configuration directory itself; skills/ is scanned as well so that a
  // folder left there is not missed either.
  const names = [];
  for (const dir of [configHome, join(configHome, 'skills')]) {
    try { names.push(...readdirSync(dir)); } catch { /* absent or unreadable: nothing to report */ }
  }
  for (const name of [...new Set(names)].sort()) {
    if (LEFTOVER_STAGING.test(name)) {
      warn(result, 'leftover-staging', 'The plugin staging folder ' + name + ' was left in the Claude configuration directory by an interrupted install; Kordrun never deletes it. Remove it yourself once no kordrun command is running.');
    } else if (LEFTOVER_RETIRED.test(name)) {
      warn(result, 'leftover-retired', 'The retired plugin copy ' + name + ' was left in the Claude configuration directory; Kordrun never deletes a copy it cannot verify. Inspect and remove it yourself once no kordrun command is running.');
    }
  }
}

const pluginVerifiesAt = (folder, hash) => {
  try { return verifyPlugin(folder, PLUGIN_TARGET_CONTEXT).source_hash === hash; } catch { return false; }
};

function storeInfo(dataDir) {
  if (!set(dataDir)) return null;
  const path = join(dataDir, 'layout.json');
  if (!existsSync(path)) return { layout_version: null, error_code: null };
  try {
    const layout = JSON.parse(readFileSync(path, 'utf8'));
    return { layout_version: Number.isInteger(layout?.layout_version) ? layout.layout_version : -1, error_code: null };
  } catch { return { layout_version: null, error_code: 'layout-unreadable' }; }
}

function installSchema(installDir) {
  if (!set(installDir)) return null;
  const path = join(installDir, 'install.json');
  if (!existsSync(path)) return null;
  try { const record = JSON.parse(readFileSync(path, 'utf8')); return { schema: Number.isInteger(record?.schema) ? record.schema : -1 }; } catch { return { schema: -1 }; }
}

/**
 * Decision 010: the audit store whose layout a compatibility check reads. With a collector it is the recorded collector
 * data directory (unchanged). Without one (plugin-only state, or no state yet) it is the store the plugin runtime and
 * `kordrun project` use: --data-dir where the command accepts it (check, init), otherwise resolveAuditDataDir
 * (KORDRUN_AUDIT_HOME, DAYFLOW_AUDIT_HOME, the machine-local file, the default; under the test guard null unless set).
 * A resolution error throws audit-store-unresolved (component compat, exit 1). Read-only.
 */
function pluginStoreDir(ctx, state) {
  if (state?.collector) return state.collector.data_dir ?? null;
  return machineDir(ctx, '/machine/audit_data_dir', ctx.flags['data-dir']).dir ?? null;
}

function compatRefusals(ctx, candidateCompat, state, dataDir, installDir) {
  return checkCompatibility({ candidate: candidateCompat, state, store: storeInfo(dataDir), collectorInstall: installSchema(installDir), nodeVersion: ctx.nodeVersion }).refusals;
}

function portBound(port) {
  return new Promise(accept => {
    const server = createServer();
    server.once('error', error => accept(error.code === 'EADDRINUSE'));
    server.listen(port, '127.0.0.1', () => server.close(() => accept(false)));
  });
}

/** D10 and port checks before a first collector install (read-only). Returns refusals. skip: { tasks, port } (check only). */
async function collectorPreflight(ctx, deps, loc, state, skip = {}) {
  const refusals = [];
  const add = (reason, message) => refusals.push({ component: 'collector', reason, message });
  const gitCheckout = existsSync(join(loc.installDir, '.git'));
  if (gitCheckout) add('collector-in-git-checkout', 'The collector install directory is a git checkout; choose another directory. Nothing changed.');
  // A pending init records state.collector first, so an interrupted setup stays managed (and recoverable).
  const managed = Boolean(state?.collector && sameDir(state.collector.install_dir, loc.installDir));
  // An `app` counts as a collector only as a real directory (lstat); a file or link named app is a foreign entry.
  const appDir = (() => { try { const stat = lstatSync(join(loc.installDir, 'app')); return stat.isDirectory() && !stat.isSymbolicLink(); } catch { return false; } })();
  if (!managed && (existsSync(join(loc.installDir, 'install.json')) || appDir)) {
    add('collector-unmanaged', 'The collector install directory already holds a collector that this Kordrun installation does not manage; remove it with collector.mjs uninstall or choose another directory. Nothing changed.');
  } else if (!managed && !gitCheckout) {
    // F001-1: an unmanaged install directory must be new or empty; Kordrun never installs into, or later removes, a folder
    // that holds other files. The more specific reasons above win for the same directory.
    let stat = null;
    try { stat = statSync(loc.installDir); } catch {
      try { stat = lstatSync(loc.installDir); } catch { /* absent: init creates it */ } // a dangling link is not a directory
    }
    if (stat && !stat.isDirectory()) {
      add('collector-dir-not-empty', 'The collector install directory path exists but is not a directory; choose an empty or new directory. Nothing changed.');
    } else if (stat) {
      let entries = [];
      try { entries = readdirSync(loc.installDir); } catch { entries = ['(unreadable)']; }
      if (entries.length) add('collector-dir-not-empty', 'The collector install directory is not empty and this Kordrun installation does not manage it; choose an empty or new directory. Nothing changed.');
    }
  }
  for (const name of skip.tasks ? [] : loc.candidates) {
    const info = deps.scheduler.query(name);
    if (info.exists && !mentionsPath(info.actionCommand, loc.installDir)) add('collector-task-foreign', `The scheduled task ${name} exists but does not run this collector install; it was left unchanged. Nothing changed.`);
  }
  if (!ctx.guard && !ctx.wsl) {
    for (const name of LEGACY_TASK_NAMES) {
      if (deps.scheduler.query(name).exists) add('collector-legacy-task', `The legacy collector task ${name} exists; replacing an existing collector is a later roadmap step. Nothing changed.`);
    }
  }
  const hook = hookDataDir(ctx.env);
  if (!hook || hook.error || !sameDir(hook, loc.dataDir)) {
    add('collector-hook-mismatch', 'Audit hooks would not find the collector data: set KORDRUN_AUDIT_HOME (or DAYFLOW_AUDIT_HOME) to the collector data directory'
      + ' (or omit --data-dir) and restart Claude and VS Code first. Nothing changed.');
  }
  if (!managed && ctx.wsl && await collectorRunning(loc.dataDir, loc.port, deps.probe)) {
    add('collector-audit-store-in-use', 'A collector is already using this WSL audit store. Stop the existing service before migration, or choose an isolated audit store. Nothing changed.');
  }
  if (!managed && !skip.port) {
    const health = await deps.probe(loc.port, { timeoutMs: 1000 });
    if (health || await portBound(loc.port)) add('collector-port-busy', `Port ${loc.port} is already in use; pass --port with a free port. Nothing changed.`);
  }
  return refusals;
}

// --------------------------------------------------------------------------------------------------
// State helpers
// --------------------------------------------------------------------------------------------------
function readStateOrRefuse(home) {
  return readState(home);
}

function releaseEntry(manifest) {
  return {
    release_hash: manifest.release_hash, plugin_source_hash: manifest.plugin.source_hash, collector_version: manifest.collector.version,
    tarball: manifest.tarball ?? null, staged_at: manifest.staged_at ?? null,
  };
}

function activeOf(state) {
  if (!state?.current) return null;
  return { version: state.current, release_hash: state.releases[state.current]?.release_hash ?? null };
}

function candidateOf(manifest) {
  return { version: manifest.version, release_hash: manifest.release_hash, plugin_source_hash: manifest.plugin.source_hash, collector_version: manifest.collector.version };
}

function history(ctx, state, action, from, to, outcome) {
  state.history.push({ at: iso(ctx.nowMs()), action, from: from ?? null, to: to ?? null, outcome });
  if (state.history.length > 200) state.history.splice(0, state.history.length - 200);
}

function pendingRecord(ctx, action, from, to, plugin, collector) {
  return {
    id: randomUUID(), action, started_at: iso(ctx.nowMs()), from: from ?? null, to: to ?? null, steps_done: [],
    plugin: { prev_source_hash: null, target_source_hash: null, retired_name: null, ...plugin },
    collector: { prev_version: null, target_version: null, marker: null, ...collector },
  };
}

/** A step recorder: appends to pending.steps_done, writes the state, then calls deps.checkpoint(step) (crash fixtures). */
function stepper(home, state, deps) {
  return step => {
    if (state.pending) { state.pending.steps_done.push(step); writeState(home, state); }
    deps.checkpoint?.(step);
  };
}

function prune(home, state, result) {
  // A client transaction defers pruning until the new CLI and every provider verify.
  if (result.command === 'client') return;
  const keep = new Set([state.current, ...state.previous].filter(Boolean));
  for (const version of Object.keys(state.releases)) {
    if (keep.has(version)) continue;
    try {
      if (result.command === 'prune') readRelease(home, version);
      deleteRelease(home, version);
    } catch (error) {
      if (!(error instanceof KordrunError) || error.reason !== 'release-not-retained') {
        warn(result, 'release-store-invalid', 'Retained release ' + versionShown(version) + ' could not be pruned (' + (error.reason ?? error.code ?? 'error') + '); it was kept.');
        continue;
      }
    }
    delete state.releases[version];
  }
}

/**
 * `npm install -g --offline --ignore-scripts [--prefix <cli prefix>] "<tgz>"` for the CLI rollback (R2 D4). Decision 007 D3:
 * --ignore-scripts, because a tampered tarball's lifecycle scripts would run before kordrun can verify it.
 */
function cliInstallCommand(ctx, tarball) {
  const pkg = resolve(ctx.pkgRoot);
  const parent = dirname(pkg);
  let prefix = null;
  if (basename(parent) === 'node_modules') {
    const up = dirname(parent);
    prefix = process.platform !== 'win32' && basename(up) === 'lib' ? dirname(up) : up;
  }
  const global = ctx.env.npm_config_prefix;
  const show = prefix && !(set(global) && sameDir(global, prefix));
  return 'npm install -g --offline --ignore-scripts ' + (show ? '--prefix "' + prefix + '" ' : '') + '"' + tarball + '"';
}

function cliRollbackNext(ctx, home, state, version, result) {
  const entry = state.releases[version];
  if (entry?.tarball?.file) {
    result.next.push(cliInstallCommand(ctx, join(home, 'releases', version, entry.tarball.file)));
  } else {
    warn(result, 'no-retained-tarball', 'No tarball of release ' + versionShown(version) + ' was retained (init or update without --tarball); reinstall that CLI release from your own copy of its tarball.');
  }
}

// --------------------------------------------------------------------------------------------------
// Collector calls
// --------------------------------------------------------------------------------------------------
const sink = () => {};

function collectorDeps(ctx, deps, extra = {}) {
  return {
    scheduler: deps.scheduler, probe: deps.probe, exec: deps.exec, platform: ctx.platform, now: ctx.nowMs(), out: sink, warn: sink,
    waitMs: ctx.waitMs, stopWaitMs: ctx.stopWaitMs, restoreWaitMs: restoreWaitOf(ctx.restoreWaitMs), env: ctx.env, ...extra,
  };
}

/**
 * Review MA1: after a thrown collector install or switch, try to bring the previous collector back (the kept switch
 * marker, then the recorded install) and report whether it is verified healthy at `prevVersion`. Never throws.
 */
async function verifyPreviousCollector(ctx, deps, state, prevVersion) {
  if (!state.collector || !supportsCollector(ctx) || !prevVersion) return { healthy: false };
  const installDir = state.collector.install_dir;
  try {
    const restored = await restoreInterruptedSwitch(installDir, collectorDeps(ctx, deps));
    if (restored.outcome === 'restore-failed') return { healthy: false };
    const running = await ensureCollectorRunning(installDir, collectorDeps(ctx, deps, { waitMs: restoreWaitOf(ctx.restoreWaitMs) }));
    return running.healthy && running.version === prevVersion ? { healthy: true, instance_id: running.instance_id, started_at: running.started_at } : { healthy: false };
  } catch { return { healthy: false }; }
}

/** The redacted reason text of a thrown collector error (no paths, no stack). */
const errorText = error => String(error?.code ?? error?.name ?? 'error').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'error';

function collectorOpts(state, release, settingsPath) {
  const c = state.collector;
  return {
    installDir: c.install_dir, dataDir: c.data_dir, dataDirSource: 'installation.json', port: c.port, settingsPath: settingsPath ?? null,
    candidates: c.task_candidates, managed: true, requireService: true,
    expectedFiles: release.manifest.collector.files, expectedVersion: release.manifest.collector.version,
  };
}

function collectorComponent(state, outcome, version) {
  const c = state.collector;
  return { state: outcome, version: version ?? null, task_name: c?.task_name ?? null, port: c?.port ?? null, healthy: false, instance_id: null, started_at: null };
}

const collectorRefusal = installed => ({ component: installed.reason === 'content-changed' ? 'release' : installed.reason === 'node-unsupported' || installed.reason === 'incompatible-audit-layout' ? 'compat' : 'collector',
  reason: installed.reason ?? 'collector-switch-failed', message: installed.message ?? 'The collector install was refused.' });

// --------------------------------------------------------------------------------------------------
// Mutating command frame (D7): preflight, home, lock, recovery, preflight again
// --------------------------------------------------------------------------------------------------
function requireRelease(ctx) {
  if (!ctx.manifest) {
    fail('release-manifest-missing', 'This kordrun has no kordrun-release.json (a checkout or a pack:local archive), so it cannot change an installation. Install a release tarball built with npm run release:pack.');
  }
}

/**
 * Read-only checks before a pending record is recovered (R2 D3): the guard (recorded locations and the explicit location
 * flags), usage and compatibility problems that recovery cannot fix. The component checks are skipped: recovery reconciles
 * the plugin and the collector.
 */
function recoveryPreflight(ctx, home, result) {
  requireRelease(ctx);
  const state = installedStateOrPending(home);
  guardState(ctx, state);
  for (const [flag, what] of [['config-home', 'Claude configuration directory'], ['install-dir', 'collector install directory'], ['data-dir', 'audit data directory'], ['settings', 'Claude settings path']]) {
    if (ctx.flags[flag] !== undefined) {
      if (!set(ctx.flags[flag])) fail('usage', '--' + flag + ' must name a location.');
      guardPath(ctx, resolve(ctx.cwd, ctx.flags[flag]), what);
    }
  }
  if (ctx.flags.port !== undefined) guardPort(ctx, parsePort(ctx, ctx.flags.port));
  if (ctx.flags['task-name'] !== undefined) {
    let names;
    try { names = candidateTaskNames(ctx.flags['task-name']); } catch { fail('usage', '--task-name must be a simple task name base (letters, digits, dot, dash, underscore).'); }
    guardTask(ctx, names);
  }
  result.active = activeOf(state);
  refuseMarker(ctx, state.collector?.install_dir);
  const refusals = compatRefusals(ctx, ctx.manifest.compat, state, pluginStoreDir(ctx, state), state.collector?.install_dir ?? null);
  if (refusals.length) throw Object.assign(new Error('refused'), { refusals });
  return state;
}

/**
 * Runs a mutating command: a read-only preflight (may throw), then mkdir home, lock, recovery of a pending record (which
 * stops the command with `recovered-*`, exit 1 and the command to run again in `next`), `preflight()` again and
 * `act(state)`. With a pending record the first preflight is `recoveryPreflight` (component checks would refuse what
 * recovery is about to reconcile). A refusal after the lock removes a home this command created when it is empty again.
 */
async function mutating(ctx, deps, result, home, { preflight, act, recoverOnly = false }) {
  const seen = existsSync(home) ? readStateOrRefuse(home) : null;
  if (seen?.pending) recoveryPreflight(ctx, home, result);
  else await preflight();
  const created = !existsSync(home);
  mkdirSync(home, { recursive: true });
  let outcome;
  try {
    const locked = async ({ staleLock }) => {
      if (staleLock) warn(result, 'stale-lock', `A stale ${LOCK_LABEL} of process ${staleLock.pid} was taken over (that process has exited).`);
      const state = readStateOrRefuse(home);
      if (state?.pending) {
        await recoverPending(ctx, deps, home, state, result);
        leftoverWarnings(result, state.config_home);
        if (!recoverOnly) {
          if (result.exit === EXIT.OK) {
            finish(result, EXIT.REFUSED);
            result.next.push('kordrun ' + ctx.command + (ctx.command === 'rollback' && ctx.flags.to ? ' --to ' + ctx.flags.to : ''));
          }
        }
        return result;
      }
      if (recoverOnly) return act(state);
      await preflight();
      return act(state);
    };
    // Only the internal client adapter can enter with the home lock already held.
    outcome = ctx[CLIENT_LOCKED] ? await locked({}) : await withHomeLock(home, ctx.command, locked);
  } catch (error) {
    if (created) { try { if (readdirSync(home).length === 0) rmdirSync(home); } catch { /* kept */ } }
    throw error;
  }
  if (created && result.exit !== EXIT.OK && result.outcome === 'refused') { try { if (readdirSync(home).length === 0) rmdirSync(home); } catch { /* kept */ } }
  return outcome;
}

// --------------------------------------------------------------------------------------------------
// init
// --------------------------------------------------------------------------------------------------
function initPlan(ctx, home) {
  const state = readStateOrRefuse(home);
  guardState(ctx, state);
  if (state?.current && state.current !== ctx.cli.version) {
    fail('use-update', 'Release ' + versionShown(state.current) + ' is active; use kordrun update to apply release ' + versionShown(ctx.cli.version) + ' (or kordrun rollback). Nothing changed.', 'state');
  }
  const configHome = configHomeOf(ctx, state);
  const wantCollector = !ctx.flags['no-collector'] || Boolean(state?.collector);
  if (wantCollector && !supportsCollector(ctx)) {
    fail('collector-unsupported-platform', 'The collector service is managed on Windows and WSL; pass --no-collector for a plugin-only installation.', 'collector');
  }
  const loc = wantCollector ? collectorLocations(ctx, state) : null;
  if (ctx.flags.telemetry && !loc) fail('usage', '--telemetry needs the collector (omit --no-collector).');
  const settings = loc ? settingsOf(ctx, configHome.dir) : null;
  return { state, configHome, loc, settings };
}

/**
 * D029: a switch marker path that is not a regular file is refused in every read-only preflight (exit 1, nothing changed,
 * the manual step as `next`). Returns the refusal or null.
 */
function markerRefusal(ctx, installDir) {
  if (!set(installDir) || !supportsCollector(ctx) || !switchMarkerNotFile(installDir)) return null;
  return { component: 'collector', reason: 'marker-not-file', message: 'install.previous.json in the collector install directory is not a regular file (a folder or a link), so no switch can be recorded or restored; nothing changed.' };
}
const refuseMarker = (ctx, installDir) => {
  const refusal = markerRefusal(ctx, installDir);
  if (refusal) throw Object.assign(new Error('refused'), { refusals: [refusal], next: [MARKER_NOT_FILE_STEP] });
};

/** The Kordrun home's own entries, which a collector install directory may neither be nor contain (review B1; step 8 adds permissions/). */
const homeEntries = home => [join(home, STATE_FILE), join(home, LOCK_FILE), join(home, 'releases'), join(home, 'permissions')];

/**
 * Review MA2, amended by B1 (decision 007): `remove` deletes the collector install directory recursively, so it may not
 * take a protected location with it.
 * - Kordrun home: the install directory may not equal or contain the home, nor equal or contain the home's own entries
 *   (installation.json, kordrun.lock, releases/; inside releases/ is refused too, the release store is pruned). An install
 *   directory inside the home is allowed: the default Windows layout is <home>\collector.
 * - Audit data directory and Claude directory: refused in both directions (equal, inside or containing).
 * A data directory inside the home stays allowed.
 */
function overlapRefusals(ctx, home, configHome, installDir, dataDir) {
  const refusals = [];
  if (!set(installDir)) return refusals;
  const within = (a, b) => set(a) && set(b) && pathWithin(a, b, process.platform);
  const add = (label, how) => refusals.push({ component: 'collector', reason: 'collector-location-overlap', message: 'The collector install directory ' + how + ' ' + label
    + '; kordrun remove deletes the install directory, so choose a separate --install-dir. Nothing changed.' });
  if (set(home)) {
    if (within(home, installDir)) add('the Kordrun home', 'is or contains');
    else if (homeEntries(home).some(entry => within(entry, installDir)) || within(installDir, join(home, 'releases')) || within(installDir, join(home, 'permissions'))) add('an entry of the Kordrun home (installation.json, kordrun.lock, releases or permissions)', 'is, contains or lies inside');
  }
  for (const [path, label] of [[dataDir, 'the audit data directory'], [configHome, 'the Claude configuration directory']]) {
    if (within(installDir, path) || within(path, installDir)) add(label, 'overlaps (equal, inside or containing)');
  }
  return refusals;
}

/** Review m5: a --tarball of init or update must verify and carry exactly this CLI's release (read-only preflight). */
function checkOwnTarball(ctx) {
  if (ctx.flags.tarball === undefined) return;
  const tarball = checkTarball(resolve(ctx.cwd, ctx.flags.tarball));
  if (tarball.manifest.release_hash !== ctx.manifest.release_hash) {
    fail('tarball-release-differs', 'The tarball is release ' + versionShown(tarball.manifest.version) + ', not this CLI\'s release ' + versionShown(ctx.cli.version) + '. Nothing changed.');
  }
}

async function initPreflight(ctx, deps, home, result) {
  requireRelease(ctx);
  verifyPackage(ctx.pkgRoot, { rebuildPlugin: false });
  checkOwnTarball(ctx);
  const plan = initPlan(ctx, home);
  refuseMarker(ctx, plan.loc?.installDir);
  const refusals = compatRefusals(ctx, ctx.manifest.compat, plan.state, plan.loc ? plan.loc.dataDir : pluginStoreDir(ctx, plan.state), plan.loc?.installDir ?? null);
  if (plan.loc) refusals.push(...overlapRefusals(ctx, home, plan.configHome.dir, plan.loc.installDir, plan.loc.dataDir));
  const plugin = inspectPlugin(plan.configHome.dir);
  if (ctx[CLIENT_LOCKED] && !plan.state?.current && plugin.state !== 'absent') {
    fail('plugin-unmanaged-version', 'The existing Claude plugin has no managed installation. Remove it independently before setup.', 'plugin');
  }
  if (plugin.state === 'installed' && plugin.source_hash !== ctx.manifest.plugin.source_hash) {
    refusals.push({ component: 'plugin', reason: 'plugin-unmanaged-version', message: 'skills/kordrun is a Kordrun plugin (version ' + versionShown(plugin.version)
      + ') that this installation did not record; init never replaces it. Remove it yourself or use the matching kordrun release. Nothing changed.' });
  }
  if (plan.loc) refusals.push(...await collectorPreflight(ctx, deps, plan.loc, plan.state));
  if (refusals.length) throw Object.assign(new Error('refused'), { refusals });
  result.active = activeOf(plan.state);
  return plan;
}

export async function init(ctx, deps) {
  const result = newResult(ctx);
  const home = homeOf(ctx).dir;
  result.candidate = ctx.manifest ? candidateOf(ctx.manifest) : null;
  let plan;
  return mutating(ctx, deps, result, home, {
    preflight: async () => { plan = await initPreflight(ctx, deps, home, result); },
    act: async current => {
      const state = current ?? emptyState({ configHome: plan.configHome.dir, configHomeSource: plan.configHome.source });
      const existed = Boolean(current);
      const before = JSON.stringify(state);
      if (!state.config_home) { state.config_home = plan.configHome.dir; state.config_home_source = plan.configHome.source; }
      if (plan.loc && !state.collector) {
        state.collector = { install_dir: plan.loc.installDir, data_dir: plan.loc.dataDir, port: plan.loc.port, task_name: plan.loc.candidates.at(-1), task_candidates: plan.loc.candidates };
      }
      state.pending = pendingRecord(ctx, 'init', state.current, ctx.cli.version, { target_source_hash: ctx.manifest.plugin.source_hash },
        { prev_version: plan.loc ? readInstall(plan.loc.installDir)?.version ?? null : null, target_version: plan.loc ? ctx.manifest.collector.version : null });
      writeState(home, state);
      let stage;
      try {
        stage = stageRelease(ctx.pkgRoot, home, { tarball: ctx.flags.tarball !== undefined ? resolve(ctx.cwd, ctx.flags.tarball) : undefined, now: ctx.nowMs });
      } catch (error) {
        // Nothing was installed: put the previous state back (or none) and refuse.
        if (existed) writeState(home, JSON.parse(before)); else deleteState(home);
        throw error;
      }
      if (!stage.unchanged) result.changed.push('release');
      state.releases[stage.version] = releaseEntry(stage.manifest);
      writeState(home, state);
      await initForward(ctx, deps, home, state, { dir: stage.dir, manifest: stage.manifest }, plan.settings, result);
      return result;
    },
  }).catch(settle(result));
}

/** The forward steps of init (also used to resume an interrupted init): plugin, collector, telemetry, commit. */
async function initForward(ctx, deps, home, state, release, settingsPath, result) {
  const step = stepper(home, state, deps);
  const configHome = state.config_home;
  const plugin = inspectPlugin(configHome);
  if (plugin.state === 'absent') {
    try { installPlugin(join(release.dir, 'plugin'), configHome, { configHomeSource: state.config_home_source ?? 'flag' }); } catch (error) { throw fromPluginError(error); }
    result.changed.push('plugin');
    result.components.plugin = { state: 'installed', version: release.manifest.plugin.version, source_hash: release.manifest.plugin.source_hash };
    step('plugin-published');
  } else if (plugin.source_hash === release.manifest.plugin.source_hash) {
    result.components.plugin = { state: 'unchanged', version: plugin.version, source_hash: plugin.source_hash };
  } else {
    fail('plugin-unmanaged-version', 'skills/kordrun is a Kordrun plugin (version ' + versionShown(plugin.version) + ') that this installation did not record; it was left unchanged.', 'plugin');
  }
  let exit = EXIT.OK;
  if (state.collector && supportsCollector(ctx)) {
    let installed;
    const prevCollector = state.pending?.collector?.prev_version ?? readInstall(state.collector.install_dir)?.version ?? null;
    try {
      installed = await installCollector(collectorOpts(state, release, settingsPath), collectorDeps(ctx, deps, { sourceDir: join(release.dir, 'collector'), checkpoint: step }));
    } catch (error) {
      // Review MA1/m2: a thrown install keeps the pending record (exit 6, kordrun recover) unless the previous
      // collector is verified healthy again; a first install has no previous collector to verify.
      const back = await verifyPreviousCollector(ctx, deps, state, prevCollector);
      const message = 'The collector install failed (' + errorText(error) + ')' + (back.healthy ? '; the previous collector ' + versionShown(prevCollector) + ' runs again.' : '.');
      if (!back.healthy) {
        writeState(home, state);
        // Review n3: a first install (no previous collector) is labelled an install failure, never a failed restore;
        // the exit code stays 6 with the pending record kept for kordrun recover.
        result.components.collector = { ...collectorComponent(state, prevCollector ? 'restore-failed' : 'install-failed', prevCollector), healthy: false };
        result.refusals.push({ component: 'collector', reason: 'collector-install-failed', message: message + (prevCollector ? ' The previous collector is not verified running.' : ' No collector was running before.') + ' The interruption is kept; run kordrun recover.' });
        result.next.push('kordrun recover');
        result.recovered = null;
        return finish(result, EXIT.RESTORE_FAILED, 'restore-failed');
      }
      installed = { outcome: 'restored', reason: 'collector-install-failed', message, version: prevCollector, healthy: true, instance_id: back.instance_id, started_at: back.started_at };
    }
    result.components.collector = { ...collectorComponent(state, installed.outcome, installed.outcome === 'restored' ? installed.previous_version ?? installed.version : installed.version),
      healthy: Boolean(installed.healthy || installed.restored_healthy), instance_id: installed.instance_id ?? null, started_at: installed.started_at ?? null };
    if (installed.outcome === 'restore-failed') {
      // Review MA1: the previous collector is not verified running: keep the pending record for kordrun recover.
      writeState(home, state);
      result.refusals.push(collectorRefusal(installed));
      result.next.push('kordrun recover');
      return finish(result, EXIT.RESTORE_FAILED, 'restore-failed');
    }
    if (installed.outcome === 'refused' || installed.outcome === 'restored') {
      // Review m2: the plugin (and release) stay installed and are recorded; the collector is recorded only once it is
      // installed. Exit 1 only when nothing changed, otherwise exit 4 with "kordrun init" to complete the collector.
      const refusal = collectorRefusal(installed);
      state.collector = installed.outcome === 'refused' && !readInstall(state.collector.install_dir) ? null : state.collector;
      const changedSomething = result.changed.some(item => item === 'plugin' || item === 'release') || state.current !== release.manifest.version;
      state.current = release.manifest.version;
      state.pending = null;
      history(ctx, state, 'init', null, release.manifest.version, changedSomething ? 'installed' : 'refused');
      writeState(home, state);
      result.active = activeOf(state);
      result.next.push('kordrun init');
      if (!changedSomething) return refuse(result, [refusal], EXIT.REFUSED);
      if (!result.changed.includes('state')) result.changed.push('state');
      result.refusals.push(refusal);
      return finish(result, EXIT.UNHEALTHY, 'installed');
    }
    if (installed.outcome === 'installed' || installed.outcome === 'upgraded') result.changed.push('collector');
    if (!installed.healthy) {
      exit = EXIT.UNHEALTHY;
      warn(result, 'collector-unhealthy', 'The collector did not report healthy within the wait; run kordrun status.');
    }
  }
  if (ctx.flags.telemetry && state.collector) {
    const code = await runCollector(ctx, deps, ['telemetry', 'setup', '--install-dir', state.collector.install_dir, '--data-dir', state.collector.data_dir,
      '--settings', settingsPath, '--port', String(state.collector.port)]);
    if (code.code === 0) result.changed.push('telemetry');
    else warn(result, 'telemetry-not-configured', 'Telemetry setup did not complete (exit ' + code.code + '); run kordrun telemetry setup.');
  }
  const changedState = state.current !== release.manifest.version;
  state.current = release.manifest.version;
  state.pending = null;
  const outcome = result.changed.some(item => item === 'plugin' || item === 'collector') ? 'installed' : 'unchanged';
  if (changedState || outcome !== 'unchanged' || result.changed.length) {
    history(ctx, state, 'init', null, release.manifest.version, outcome);
    if (!result.changed.includes('state')) result.changed.push('state');
  }
  writeState(home, state);
  result.active = activeOf(state);
  if (outcome === 'installed') {
    result.next.push('kordrun project register <repository>');
    if (state.collector && !ctx.flags.telemetry) result.next.push('kordrun telemetry setup');
    result.next.push('Fully restart Claude and VS Code so that new sessions load the plugin.');
  }
  return finish(result, exit, outcome);
}

// --------------------------------------------------------------------------------------------------
// update and rollback
// --------------------------------------------------------------------------------------------------
const stripRelease = version => (typeof version === 'string' ? version.replace(/\.r[0-9a-f]{12}$/, '') : version);

/** Semantic-version precedence of two base versions: -1, 0 or 1 (prerelease identifiers compared per SemVer 2.0). */
export function compareVersions(a, b) {
  const parse = text => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(text ?? '');
    return match ? { core: match.slice(1, 4).map(Number), pre: match[4] ? match[4].split('.') : [] } : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (i >= x.pre.length) return -1;
    if (i >= y.pre.length) return 1;
    const p = x.pre[i], q = y.pre[i];
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

function installedState(home) {
  const state = readStateOrRefuse(home);
  if (!state || !state.current) fail('not-installed', 'Kordrun is not installed in this home (no installation.json with an active release); run kordrun init.', 'state');
  return state;
}

/** Read-only checks shared by update and rollback; returns { state, prevHash }. */
function switchPreflight(ctx, deps, home, targetManifest) {
  const state = installedState(home);
  guardState(ctx, state);
  refuseMarker(ctx, state.collector?.install_dir);
  const refusals = compatRefusals(ctx, targetManifest.compat, state, pluginStoreDir(ctx, state), state.collector?.install_dir ?? null);
  const plugin = inspectPlugin(state.config_home);
  const recorded = state.releases[state.current]?.plugin_source_hash ?? null;
  if (plugin.state === 'installed' && plugin.source_hash !== recorded) {
    refusals.push({ component: 'plugin', reason: 'plugin-unmanaged-version', message: 'skills/kordrun is a Kordrun plugin (version ' + versionShown(plugin.version)
      + ') but not the copy recorded in the installation state; nothing changed.' });
  }
  if (state.collector && supportsCollector(ctx)) refusals.push(...managedCollectorRefusals(ctx, deps, state));
  if (refusals.length) throw Object.assign(new Error('refused'), { refusals });
  return { state, prevHash: plugin.state === 'installed' ? plugin.source_hash : null };
}

/**
 * Read-only collector checks for a recorded (managed) collector before a switch (review m4): foreign candidate tasks,
 * the checks installCollector applies later (git checkout, legacy task when unguarded, hook mismatch).
 */
function managedCollectorRefusals(ctx, deps, state) {
  const refusals = [];
  const add = (reason, message) => refusals.push({ component: 'collector', reason, message });
  const c = state.collector;
  for (const name of c.task_candidates) {
    const info = deps.scheduler.query(name);
    if (info.exists && !mentionsPath(info.actionCommand, c.install_dir)) add('collector-task-foreign', `The scheduled task ${name} does not run the managed collector install; nothing changed.`);
  }
  if (existsSync(join(c.install_dir, '.git'))) add('collector-in-git-checkout', 'The collector install directory is a git checkout; nothing changed.');
  if (!ctx.guard && !ctx.wsl) {
    for (const name of LEGACY_TASK_NAMES) {
      if (deps.scheduler.query(name).exists) add('collector-legacy-task', `The legacy collector task ${name} exists; replacing an existing collector is a later roadmap step. Nothing changed.`);
    }
  }
  const hook = hookDataDir(ctx.env);
  if (!hook || hook.error || !sameDir(hook, c.data_dir)) {
    add('collector-hook-mismatch', 'Audit hooks would not find the collector data: set KORDRUN_AUDIT_HOME (or DAYFLOW_AUDIT_HOME) to the recorded collector data directory'
      + ' and restart Claude and VS Code first. Nothing changed.');
  }
  return refusals;
}

/** The plugin and collector switch of update and rollback (R1 2.6 order with R2 D2/D3). */
async function switchRelease(ctx, deps, home, state, target, action, prevHash, result) {
  const from = state.current;
  const fromRelease = (() => { try { return readRelease(home, from); } catch { return null; } })();
  const configHome = state.config_home;
  const retiredName = '.kordrun-retired-' + randomUUID();
  const targetHash = target.manifest.plugin.source_hash;
  const prevCollector = state.collector ? readInstall(state.collector.install_dir)?.version ?? null : null;
  state.pending = pendingRecord(ctx, action, from, target.version, { prev_source_hash: prevHash, target_source_hash: targetHash, retired_name: retiredName },
    state.collector && supportsCollector(ctx) ? { prev_version: prevCollector, target_version: target.manifest.collector.version, marker: SWITCH_MARKER } : {});
  writeState(home, state);
  const step = stepper(home, state, deps);
  const restorePluginNow = () => {
    try {
      restorePlugin(configHome, { targetSourceHash: prevHash, retiredName, fallbackArtifact: fromRelease ? join(fromRelease.dir, 'plugin') : undefined });
      return true;
    } catch { return false; }
  };
  // 1. Plugin.
  let pluginState = 'unchanged';
  try {
    if (prevHash === null) {
      installPlugin(join(target.dir, 'plugin'), configHome, { configHomeSource: state.config_home_source ?? 'flag' });
      pluginState = 'installed';
      step('plugin-published');
    } else {
      const replaced = replacePlugin(join(target.dir, 'plugin'), configHome, { expectedSourceHash: prevHash, retiredName, onStep: step });
      pluginState = replaced.unchanged ? 'unchanged' : 'replaced';
      if (!replaced.unchanged && !replaced.retired_deleted) warn(result, 'leftover-retired', 'The previous plugin copy ' + retiredName + ' was kept in the Claude configuration directory because it no longer verified; inspect and remove it.');
    }
  } catch (error) {
    restorePluginNow();
    state.pending = null;
    history(ctx, state, action, from, target.version, 'refused');
    writeState(home, state);
    throw fromPluginError(error);
  }
  if (pluginState !== 'unchanged') result.changed.push('plugin');
  result.components.plugin = { state: pluginState, version: target.manifest.plugin.version, source_hash: targetHash };
  // 2. Collector.
  let exit = EXIT.OK;
  if (state.collector && supportsCollector(ctx)) {
    let switched;
    try {
      switched = await installCollector(collectorOpts(state, target, null), collectorDeps(ctx, deps, { sourceDir: join(target.dir, 'collector'), checkpoint: step }));
    } catch (error) {
      // Review MA1: a thrown switch is never "nothing changed". It counts as restored only when the previous collector
      // is verified healthy again; otherwise the pending record is kept (exit 6, kordrun recover).
      const back = await verifyPreviousCollector(ctx, deps, state, prevCollector);
      const message = 'The collector switch failed (' + errorText(error) + ')' + (back.healthy ? '; the previous collector ' + versionShown(prevCollector) + ' was restored and is healthy.' : '.');
      switched = back.healthy
        ? { outcome: 'restored', reason: 'collector-switch-failed', failure: 'switch-error', message, version: target.manifest.collector.version, previous_version: prevCollector, restored_healthy: true, instance_id: back.instance_id, started_at: back.started_at }
        : { outcome: 'restore-failed', reason: 'collector-switch-failed', message: message + ' The interruption is kept; run kordrun recover.' };
    }
    result.components.collector = { ...collectorComponent(state, switched.outcome, switched.version), healthy: Boolean(switched.healthy || switched.restored_healthy),
      instance_id: switched.instance_id ?? null, started_at: switched.started_at ?? null };
    if (switched.outcome === 'restored' || switched.outcome === 'refused' || switched.outcome === 'restore-failed') {
      const pluginBack = pluginState === 'unchanged' || restorePluginNow();
      result.components.plugin = { state: pluginBack ? (pluginState === 'unchanged' ? 'unchanged' : 'restored') : 'replaced', version: null, source_hash: pluginBack ? prevHash : targetHash };
      if (switched.outcome === 'restored') result.components.collector.version = switched.previous_version ?? prevCollector;
      result.changed = result.changed.filter(item => item !== 'plugin');
      if (switched.outcome === 'restore-failed' || !pluginBack) {
        // Keep the pending record: kordrun recover retries the restore.
        writeState(home, state);
        result.refusals.push({ component: 'collector', reason: switched.reason ?? 'restore-failed', message: switched.message ?? 'The previous release could not be restored.' });
        result.next.push('kordrun recover');
        return finish(result, EXIT.RESTORE_FAILED, 'restore-failed');
      }
      state.pending = null;
      history(ctx, state, action, from, target.version, switched.outcome === 'restored' ? 'restored' : 'refused');
      prune(home, state, result); // a failed candidate that is neither current nor previous leaves the store
      writeState(home, state);
      if (switched.outcome === 'refused') return refuse(result, [collectorRefusal(switched)]);
      result.refusals.push({ component: 'collector', reason: switched.failure === 'health-timeout' ? 'collector-unhealthy' : 'collector-switch-failed', message: switched.message ?? 'The collector switch failed; the previous collector was restored.' });
      cliRollbackNext(ctx, home, state, from, result);
      return finish(result, EXIT.RESTORED, 'restored');
    }
    if (switched.outcome === 'upgraded' || switched.outcome === 'installed') result.changed.push('collector');
    if (!switched.healthy) { exit = EXIT.UNHEALTHY; warn(result, 'collector-unhealthy', 'The collector did not report healthy within the wait; run kordrun status.'); }
  }
  // 3. Commit.
  state.previous = [from, ...state.previous.filter(version => version !== from && version !== target.version)].slice(0, KEEP_PREVIOUS);
  state.current = target.version;
  state.pending = null;
  const outcome = action === 'rollback' ? 'rolled-back' : 'upgraded';
  history(ctx, state, action, from, target.version, outcome);
  prune(home, state, result);
  writeState(home, state);
  result.changed.push('state');
  result.active = activeOf(state);
  if (action === 'rollback') cliRollbackNext(ctx, home, state, target.version, result);
  return finish(result, exit, outcome);
}

export async function update(ctx, deps) {
  const result = newResult(ctx);
  const home = homeOf(ctx).dir;
  result.candidate = ctx.manifest ? candidateOf(ctx.manifest) : null;
  let checked;
  const preflight = async () => {
    requireRelease(ctx);
    verifyPackage(ctx.pkgRoot, { rebuildPlugin: false });
    const state = installedState(home);
    result.active = activeOf(state);
    // Decision 004 (1): only a lower base version refuses; re-applying a newer retained release or the same base version
    // with another hash is a normal (re-verified) update.
    if (state.current !== ctx.cli.version && compareVersions(stripRelease(ctx.cli.version), stripRelease(state.current)) < 0) {
      fail('use-rollback', 'This kordrun (' + versionShown(ctx.cli.version) + ') is older than the active release ' + versionShown(state.current)
        + '; use kordrun rollback to switch back, or install a newer CLI. Nothing changed.', 'state');
    }
    checkOwnTarball(ctx);
    checked = switchPreflight(ctx, deps, home, ctx.manifest);
  };
  return mutating(ctx, deps, result, home, {
    preflight,
    act: async state => {
      if (state.current === ctx.cli.version && ctx.flags.tarball === undefined) {
        result.components.plugin = { state: 'unchanged', version: ctx.manifest.plugin.version, source_hash: ctx.manifest.plugin.source_hash };
        let exit = EXIT.OK;
        if (state.collector && supportsCollector(ctx)) {
          const running = await ensureCollectorRunning(state.collector.install_dir, collectorDeps(ctx, deps));
          result.components.collector = { ...collectorComponent(state, 'unchanged', running.version), healthy: running.healthy, instance_id: running.instance_id, started_at: running.started_at };
          if (!running.healthy) { exit = EXIT.UNHEALTHY; warn(result, 'collector-unhealthy', 'The collector is not healthy; run kordrun status.'); }
        }
        return finish(result, exit, 'unchanged');
      }
      const stage = stageRelease(ctx.pkgRoot, home, { tarball: ctx.flags.tarball !== undefined ? resolve(ctx.cwd, ctx.flags.tarball) : undefined, now: ctx.nowMs });
      if (!stage.unchanged) result.changed.push('release');
      state.releases[stage.version] = releaseEntry(stage.manifest);
      if (state.current === stage.version) {
        writeState(home, state);
        return finish(result, EXIT.OK, 'unchanged');
      }
      return switchRelease(ctx, deps, home, state, { version: stage.version, dir: stage.dir, manifest: stage.manifest }, 'update', checked.prevHash, result);
    },
  }).catch(settle(result));
}

export async function rollback(ctx, deps) {
  const result = newResult(ctx);
  const home = homeOf(ctx).dir;
  let target, checked;
  const preflight = async () => {
    requireRelease(ctx);
    const state = installedState(home);
    result.active = activeOf(state);
    const version = ctx.flags.to ?? state.previous[0];
    if (!version) fail('no-previous-release', 'No previous release is retained, so there is nothing to roll back to. Nothing changed.', 'release');
    if (version === state.current) fail('release-not-retained', 'Release ' + versionShown(version) + ' is already active; pass --to with a previous release. Nothing changed.', 'release');
    if (!Object.hasOwn(state.releases, version)) fail('release-not-retained', 'Release ' + versionShown(version) + ' is not retained in this installation (retained: ' + (state.previous.map(versionShown).join(', ') || 'none') + '). Nothing changed.', 'release');
    const retained = readRelease(home, version);
    target = { version, dir: retained.dir, manifest: retained.manifest };
    result.candidate = candidateOf(retained.manifest);
    checked = switchPreflight(ctx, deps, home, retained.manifest);
  };
  return mutating(ctx, deps, result, home, {
    preflight,
    act: async state => switchRelease(ctx, deps, home, state, target, 'rollback', checked.prevHash, result),
  }).catch(settle(result));
}

// --------------------------------------------------------------------------------------------------
// remove
// --------------------------------------------------------------------------------------------------
export async function remove(ctx, deps) {
  const result = newResult(ctx);
  const home = homeOf(ctx).dir;
  const preflight = async () => {
    requireRelease(ctx);
    const state = installedState(home);
    guardState(ctx, state);
    result.active = activeOf(state);
    const refusals = [];
    const plugin = inspectPlugin(state.config_home);
    const recorded = state.releases[state.current]?.plugin_source_hash ?? null;
    if (plugin.state === 'installed' && plugin.source_hash !== recorded) {
      refusals.push({ component: 'plugin', reason: 'plugin-unmanaged-version', message: 'skills/kordrun is not the plugin copy recorded in the installation state; nothing was removed.' });
    }
    if (state.collector && supportsCollector(ctx)) {
      for (const name of state.collector.task_candidates) {
        const info = deps.scheduler.query(name);
        if (info.exists && !mentionsPath(info.actionCommand, state.collector.install_dir)) {
          refusals.push({ component: 'collector', reason: 'collector-task-foreign', message: `The scheduled task ${name} does not run the managed collector install; nothing was removed.` });
        }
      }
    }
    // Review MA2: an installation recorded before the overlap check is refused before anything is removed.
    if (state.collector) refusals.push(...overlapRefusals(ctx, home, state.config_home, state.collector.install_dir, state.collector.data_dir));
    if (refusals.length) throw Object.assign(new Error('refused'), { refusals });
  };
  const outcome = await mutating(ctx, deps, result, home, {
    preflight,
    act: async state => {
      state.pending = pendingRecord(ctx, 'remove', state.current, null, { prev_source_hash: state.releases[state.current]?.plugin_source_hash ?? null, retired_name: '.kordrun-retired-' + randomUUID() }, {});
      writeState(home, state);
      return removeForward(ctx, deps, home, state, result);
    },
  }).catch(settle(result));
  if (outcome?.outcome === 'removed') { try { if (readdirSync(home).length === 0) rmdirSync(home); } catch { /* kept: not empty */ } }
  return outcome;
}

/**
 * Step 8 (plan 003 M4): `remove` keeps <home>/permissions/ (so the home is kept too), warns permissions-records-kept and puts
 * one `kordrun permissions remove --settings <target>` line per record before the npm uninstall line.
 */
function permissionsRecordsKept(ctx, home, result) {
  let records = [];
  try { records = listRecords(home); } catch { records = [{ target: null }]; }
  if (!records.length) {
    // D013 (3): an empty permissions/ is removed so that the empty-home check deletes the home as before step 8. D016 (2):
    // temporary files a hard kill left there (older than 10 minutes) are cleaned first; if the folder still cannot be
    // removed, say so (no path in the message).
    const dir = join(home, 'permissions');
    if (!existsSync(dir)) return;
    cleanStaleTemporaries(dir);
    try { rmdirSync(dir); } catch {
      if (existsSync(dir)) {
        warn(result, 'permissions-dir-kept', 'The permissions folder in the Kordrun home holds other files (for example a recent temporary file), so it and the home were kept.');
        if (!result.next.includes('inspect <kordrun-home>/permissions')) result.next.push('inspect <kordrun-home>/permissions');
      }
    }
    return;
  }
  warn(result, 'permissions-records-kept', records.length + ' Kordrun permissions ' + (records.length === 1 ? 'record was' : 'records were')
    + ' kept in <kordrun-home>/permissions; the profile rules stay in the Claude settings until kordrun permissions remove runs for each settings file (before npm uninstall).');
  const home_ = ctx.flags.home !== undefined ? ' --home ' + shellArg(home) : '';
  for (const item of records) {
    // D013 (6d): an invalid record (no trustworthy target) gets the status line, never a path from the record.
    const line = typeof item.target === 'string' ? 'kordrun permissions remove --settings ' + shellArg(item.target) + home_ : 'kordrun permissions status' + home_;
    if (!result.next.includes(line)) result.next.push(line);
  }
}

/** The forward steps of remove (also used to resume an interrupted remove). Never deletes the data directory. */
async function removeForward(ctx, deps, home, state, result) {
  const step = stepper(home, state, deps);
  if (state.collector) {
    if (supportsCollector(ctx) || existsSync(state.collector.install_dir)) {
      const removed = await uninstallCollector({
        installDir: state.collector.install_dir, installed: readInstall(state.collector.install_dir), candidates: state.collector.task_candidates, dataDir: state.collector.data_dir,
        protect: [home, ...homeEntries(home)], around: [state.config_home],
      }, { platform: ctx.platform, probe: deps.probe, exec: deps.exec, scheduler: deps.scheduler, out: sink, err: sink, stopWaitMs: ctx.stopWaitMs });
      if (removed.reason === 'collector-location-overlap') {
        // Nothing was changed by uninstallCollector and the plugin comes after the collector: drop the interruption.
        state.pending = null;
        writeState(home, state);
        return refuse(result, [{ component: 'collector', reason: 'collector-location-overlap', message: removed.message }]);
      }
      if (removed.reason === 'collector-stop-failed') {
        writeState(home, state);
        result.next.push('kordrun recover');
        return refuse(result, [{ component: 'collector', reason: 'collector-stop-failed', message: removed.message }]);
      }
      if (removed.reason === 'telemetry-revert-failed') warn(result, 'telemetry-revert-failed', removed.message);
      // F001: only the collector's own files were deleted; unrelated entries keep the install directory in place.
      // '.' stands for the install directory itself (a link, or an emptied folder that could not be removed).
      const keptList = removed.kept_entries ?? [];
      const kept = keptList.filter(name => name !== '.').length;
      if (kept) warn(result, 'collector-dir-kept', `The collector was removed; ${kept} unrelated ${kept === 1 ? 'entry was' : 'entries were'} kept in its install directory, which was left in place.`);
      else if (keptList.length) warn(result, 'collector-dir-kept', 'The collector was removed; its install directory could not be removed (it is a link, or still in use) and was left in place.');
      result.components.collector = { ...collectorComponent(state, 'removed', null), healthy: false };
      result.changed.push('collector');
      if (removed.telemetry_reverted?.length) result.changed.push('telemetry');
    }
    step('collector-removed');
  }
  const prevHash = state.pending?.plugin?.prev_source_hash ?? state.releases[state.current]?.plugin_source_hash ?? null;
  if (prevHash && state.config_home) {
    const removed = (() => {
      try { return removePlugin(state.config_home, { expectedSourceHash: prevHash, retiredName: state.pending?.plugin?.retired_name ?? '.kordrun-retired-' + randomUUID() }); }
      catch (error) { throw fromPluginError(error); }
    })();
    if (!removed.unchanged) result.changed.push('plugin');
    result.components.plugin = { state: removed.unchanged ? 'absent' : 'removed', version: null, source_hash: prevHash };
    step('plugin-removed');
  }
  for (const version of Object.keys(state.releases)) {
    try { deleteRelease(home, version); } catch (error) {
      if (!(error instanceof KordrunError) || error.reason !== 'release-not-retained') warn(result, 'release-store-invalid', 'Retained release ' + versionShown(version) + ' was kept (' + (error.reason ?? error.code) + ').');
    }
  }
  try { rmdirSync(join(home, 'releases')); } catch { /* not empty or absent */ }
  deleteState(home);
  result.changed.push('state');
  result.active = null;
  permissionsRecordsKept(ctx, home, result);
  result.next.push('npm uninstall -g kordrun');
  if (state.collector) warn(result, 'data-kept', 'The audit data directory, its events and project registrations were kept.');
  return finish(result, EXIT.OK, 'removed');
}

// --------------------------------------------------------------------------------------------------
// recovery (R2 D3)
// --------------------------------------------------------------------------------------------------
function retainedOrNull(home, version) {
  if (!version) return null;
  try { return readRelease(home, version); } catch { return null; }
}

function deleteRetiredCopy(configHome, retiredName, hash) {
  if (!set(retiredName) || !/^\.kordrun-retired-[0-9a-f-]{36}$/.test(retiredName) || !hash) return;
  const folder = join(configHome, retiredName);
  if (existsSync(folder) && pluginVerifiesAt(folder, hash)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}

async function recoverPending(ctx, deps, home, state, result) {
  const pending = state.pending;
  result.active = activeOf(state);
  const done = outcome => { result.recovered = { action: pending.action, outcome }; return outcome; };
  if (pending.action === 'remove') {
    const removed = await removeForward(ctx, deps, home, state, result);
    if (removed.exit !== EXIT.OK) return removed;
    done('recovered-finished');
    return finish(result, EXIT.OK, 'recovered-finished');
  }
  if (pending.action === 'init') {
    let release = retainedOrNull(home, pending.to);
    if (!release && pending.to === ctx.cli.version && ctx.manifest) {
      const stage = stageRelease(ctx.pkgRoot, home, { now: ctx.nowMs });
      release = { dir: stage.dir, manifest: stage.manifest };
      state.releases[stage.version] = releaseEntry(stage.manifest);
    }
    if (!release) {
      // Nothing can be resumed: the release was never staged and this CLI is another release.
      state.pending = null;
      history(ctx, state, 'init', pending.from, pending.to, 'recovered-restored');
      if (!state.current && !Object.keys(state.releases).length) deleteState(home); else writeState(home, state);
      done('recovered-restored');
      return finish(result, EXIT.OK, 'recovered-restored');
    }
    const forward = await initForward(ctx, deps, home, state, release, null, result);
    if (forward.outcome === 'refused') return forward;
    done('recovered-finished');
    return finish(result, forward.exit === EXIT.UNHEALTHY ? EXIT.UNHEALTHY : EXIT.OK, 'recovered-finished');
  }
  // update / rollback: finish when both components are at the target, otherwise restore both.
  const configHome = state.config_home;
  const targetHash = pending.plugin.target_source_hash;
  const prevHash = pending.plugin.prev_source_hash;
  const pluginAtTarget = targetHash ? pluginVerifiesAt(join(configHome, 'skills', 'kordrun'), targetHash) : !existsSync(join(configHome, 'skills', 'kordrun'));
  const withCollector = Boolean(state.collector && supportsCollector(ctx) && pending.collector.target_version);
  const installDir = state.collector?.install_dir;
  let collectorAtTarget = true;
  if (withCollector && pluginAtTarget) {
    const installed = readInstall(installDir);
    if (installed?.version === pending.collector.target_version) {
      const running = await ensureCollectorRunning(installDir, collectorDeps(ctx, deps, { recreate: true }));
      collectorAtTarget = running.healthy && running.version === pending.collector.target_version;
    } else collectorAtTarget = false;
  }
  if (pluginAtTarget && collectorAtTarget && retainedOrNull(home, pending.to)) {
    if (withCollector) {
      rmSync(join(installDir, SWITCH_MARKER), { force: true });
      rmSync(join(installDir, 'app.old'), { recursive: true, force: true, maxRetries: 5 });
      rmSync(join(installDir, 'app.failed'), { recursive: true, force: true, maxRetries: 5 });
    }
    deleteRetiredCopy(configHome, pending.plugin.retired_name, prevHash);
    if (!state.releases[pending.to]) state.releases[pending.to] = releaseEntry(readRelease(home, pending.to).manifest);
    state.previous = [pending.from, ...state.previous.filter(version => version !== pending.from && version !== pending.to)].filter(Boolean).slice(0, KEEP_PREVIOUS);
    state.current = pending.to;
    state.pending = null;
    history(ctx, state, pending.action, pending.from, pending.to, 'recovered-finished');
    prune(home, state, result);
    writeState(home, state);
    result.active = activeOf(state);
    result.changed.push('state');
    done('recovered-finished');
    return finish(result, EXIT.OK, 'recovered-finished');
  }
  // Restore both components to `from`.
  let collectorOk = true, collectorMessage = null;
  if (state.collector && supportsCollector(ctx)) {
    const restored = await restoreInterruptedSwitch(installDir, collectorDeps(ctx, deps));
    if (restored.outcome === 'restore-failed') { collectorOk = false; collectorMessage = restored.message; }
    else {
      rmSync(join(installDir, 'app.new'), { recursive: true, force: true, maxRetries: 5 });
      const running = await ensureCollectorRunning(installDir, collectorDeps(ctx, deps, { waitMs: restoreWaitOf(ctx.restoreWaitMs) }));
      collectorOk = running.healthy && (!pending.collector.prev_version || running.version === pending.collector.prev_version);
      if (!collectorOk) collectorMessage = 'The previous collector ' + versionShown(pending.collector.prev_version) + ' did not report healthy.';
    }
    result.components.collector = { ...collectorComponent(state, collectorOk ? 'restored' : 'restore-failed', pending.collector.prev_version), healthy: collectorOk };
  }
  let pluginOk = true;
  try {
    const fromRelease = retainedOrNull(home, pending.from);
    restorePlugin(configHome, {
      targetSourceHash: prevHash ?? null,
      retiredName: set(pending.plugin.retired_name) ? pending.plugin.retired_name : '.kordrun-retired-' + randomUUID(),
      fallbackArtifact: fromRelease ? join(fromRelease.dir, 'plugin') : undefined,
    });
    result.components.plugin = { state: 'restored', version: null, source_hash: prevHash ?? null };
  } catch (error) {
    pluginOk = false;
    result.refusals.push(refusalOf(error) ?? { component: 'plugin', reason: 'artifact-invalid', message: 'The previous plugin could not be restored.' });
  }
  if (!collectorOk || !pluginOk) {
    if (!collectorOk) result.refusals.push({ component: 'collector', reason: 'restore-failed', message: collectorMessage ?? 'The previous collector could not be restored.' });
    result.recovered = { action: pending.action, outcome: 'restore-failed' };
    result.next.push('kordrun recover');
    return finish(result, EXIT.RESTORE_FAILED, 'restore-failed');
  }
  state.pending = null;
  history(ctx, state, pending.action, pending.from, pending.to, 'recovered-restored');
  prune(home, state, result); // review m10: the candidate leaves the store, as on the direct failure path
  writeState(home, state);
  done('recovered-restored');
  return finish(result, EXIT.OK, 'recovered-restored');
}

export async function recover(ctx, deps) {
  const result = newResult(ctx);
  const home = homeOf(ctx).dir;
  return mutating(ctx, deps, result, home, {
    recoverOnly: true,
    preflight: async () => {
      requireRelease(ctx);
      const state = installedStateOrPending(home);
      guardState(ctx, state);
      result.active = activeOf(state);
      refuseMarker(ctx, state.collector?.install_dir);
    },
    act: async state => {
      leftoverWarnings(result, state?.config_home);
      // No pending record: only an interrupted collector switch (marker) can still be restored.
      if (state?.collector && supportsCollector(ctx) && existsSync(join(state.collector.install_dir, SWITCH_MARKER))) {
        const restored = await restoreInterruptedSwitch(state.collector.install_dir, collectorDeps(ctx, deps));
        result.components.collector = { ...collectorComponent(state, restored.outcome, restored.version), healthy: restored.healthy };
        if (restored.outcome === 'restore-failed') {
          result.refusals.push({ component: 'collector', reason: restored.reason ?? 'restore-failed', message: restored.message ?? 'The interrupted switch could not be restored.' });
          return finish(result, EXIT.RESTORE_FAILED, 'restore-failed');
        }
        result.recovered = { action: 'collector-switch', outcome: 'recovered-restored' };
        return finish(result, EXIT.OK, 'recovered-restored');
      }
      return finish(result, EXIT.OK, 'unchanged');
    },
  }).then(value => {
    // recover is the explicit command: a finished or restored recovery exits 0.
    if (value.recovered && (value.outcome === 'recovered-finished' || value.outcome === 'recovered-restored')) return finish(value, value.exit === EXIT.REFUSED ? EXIT.OK : value.exit);
    return value;
  });
}

function installedStateOrPending(home) {
  const state = readStateOrRefuse(home);
  if (!state || (!state.current && !state.pending)) fail('not-installed', 'Kordrun is not installed in this home; nothing to recover.', 'state');
  return state;
}

// --------------------------------------------------------------------------------------------------
// Read-only commands: version, verify, check, status, doctor
// --------------------------------------------------------------------------------------------------
function readStateQuiet(ctx) {
  try {
    const home = resolveHome({ flag: ctx.flags.home, env: ctx.env, cwd: ctx.cwd, platform: process.platform, home: userHome(ctx.env) });
    if (ctx.guard && (home.source === 'default' || insideRealDefault(home.dir, { env: ctx.env, platform: process.platform, home: userHome(ctx.env) }))) return { home: null, state: null };
    return { home: home.dir, state: readState(home.dir) };
  } catch (error) { return { home: null, state: null, error }; }
}

export async function version(ctx) {
  const result = newResult(ctx);
  const { state } = readStateQuiet(ctx);
  result.active = activeOf(state);
  if (ctx.manifest) {
    result.components.plugin = { state: 'release', version: ctx.manifest.plugin.version, source_hash: ctx.manifest.plugin.source_hash };
    result.components.collector = { state: 'release', version: ctx.manifest.collector.version, task_name: null, port: null, healthy: null, instance_id: null, started_at: null };
  }
  result.details = { compat: COMPAT, node: ctx.nodeVersion };
  if (result.active && ctx.cli.released && result.active.version !== ctx.cli.version) {
    warn(result, 'cli-differs-from-active', 'This kordrun is release ' + versionShown(ctx.cli.version) + ', but release ' + versionShown(result.active.version) + ' is active; run kordrun update or kordrun rollback.');
  }
  return finish(result, EXIT.OK, 'checked');
}

export async function verify(ctx) {
  const result = newResult(ctx);
  if (ctx.flags.tarball !== undefined) {
    // Review m7/m1: --release-hash is compared through checkTarball's expectReleaseHash (release-mismatch).
    const checked = checkTarball(resolve(ctx.cwd, ctx.flags.tarball), { expectSha256: ctx.flags.sha256?.toLowerCase(), expectReleaseHash: ctx.flags['release-hash'] });
    result.candidate = candidateOf(checked.manifest);
    result.details = { tarball_sha256: checked.sha256 };
    return finish(result, EXIT.OK, 'checked');
  }
  if (ctx.flags.sha256 !== undefined) fail('usage', '--sha256 needs --tarball.');
  const verified = verifyPackage(ctx.pkgRoot, { expectHash: ctx.flags['release-hash'] });
  result.details = { file_count: verified.file_count };
  result.components.plugin = { state: 'release', version: verified.manifest.plugin.version, source_hash: verified.manifest.plugin.source_hash };
  return finish(result, EXIT.OK, 'checked');
}

/**
 * `kordrun check <tgz>` (review MA3): verifies the tarball (sha256 and --release-hash when given), then runs the
 * read-only inspection that update (state present) or init (no state) would run against the candidate manifest:
 * compatibility, the installed plugin and the collector (foreign and legacy tasks, git checkout, hook mismatch; for a
 * first install also unmanaged installs, location overlap and the port). It never writes: no home, lock or state.
 */
export async function check(ctx, deps) {
  const result = newResult(ctx);
  const file = ctx.args[0];
  if (!set(file) || ctx.args.length > 1) fail('usage', 'Use kordrun check <tarball> [--sha256 <hex>] [--release-hash <hex>].');
  const checked = checkTarball(resolve(ctx.cwd, file), { expectSha256: ctx.flags.sha256?.toLowerCase(), expectReleaseHash: ctx.flags['release-hash'] });
  const candidate = checked.manifest;
  result.candidate = candidateOf(candidate);
  result.details = { tarball_sha256: checked.sha256 };
  const { home, state, error } = readStateQuiet(ctx);
  if (error instanceof KordrunError) return refuse(result, error);
  result.active = activeOf(state);
  const refusals = [];
  if (state?.current) {
    // As update: the recorded locations, the candidate's compatibility, the recorded plugin and the managed collector.
    guardState(ctx, state);
    const marker = markerRefusal(ctx, state.collector?.install_dir);
    if (marker) { refusals.push(marker); result.next.push(MARKER_NOT_FILE_STEP); }
    if (state.pending) warn(result, 'pending-recovery', 'An interrupted ' + state.pending.action + ' is pending; update and the other changing commands recover it first.');
    if (state.current !== candidate.version && compareVersions(stripRelease(candidate.version), stripRelease(state.current)) < 0) {
      refusals.push({ component: 'state', reason: 'use-rollback', message: 'Release ' + versionShown(candidate.version) + ' is older than the active release ' + versionShown(state.current) + '; its update would be refused (use kordrun rollback).' });
    }
    try { refusals.push(...compatRefusals(ctx, candidate.compat, state, pluginStoreDir(ctx, state), state.collector?.install_dir ?? null)); }
    catch (failure) { const refusal = refusalOf(failure); if (!refusal) throw failure; refusals.push(refusal); }
    if (!state.pending) {
      try {
        const plugin = inspectPlugin(state.config_home);
        const recorded = state.releases[state.current]?.plugin_source_hash ?? null;
        if (plugin.state === 'installed' && plugin.source_hash !== recorded) {
          refusals.push({ component: 'plugin', reason: 'plugin-unmanaged-version', message: 'skills/kordrun is a Kordrun plugin (version ' + versionShown(plugin.version) + ') but not the copy recorded in the installation state; update would refuse.' });
        }
      } catch (failure) { const refusal = refusalOf(failure); if (!refusal) throw failure; refusals.push(refusal); }
      if (state.collector && supportsCollector(ctx)) refusals.push(...managedCollectorRefusals(ctx, deps, state));
    }
  } else {
    // As init: the Claude directory's plugin and, unless --no-collector, the first collector install.
    try {
      const configHome = configHomeOf(ctx, state);
      const plugin = inspectPlugin(configHome.dir);
      if (plugin.state === 'installed' && plugin.source_hash !== candidate.plugin.source_hash) {
        refusals.push({ component: 'plugin', reason: 'plugin-unmanaged-version', message: 'skills/kordrun is a Kordrun plugin (version ' + versionShown(plugin.version) + ') that no installation recorded; init would refuse to replace it.' });
      }
      if (!ctx.flags['no-collector']) {
        if (!supportsCollector(ctx)) {
          refusals.push({ component: 'collector', reason: 'collector-unsupported-platform', message: 'The collector service is managed on Windows and WSL; pass --no-collector to check a plugin-only installation.' });
        } else {
          // Under the test guard the default task names and port are refused, not inspected: without --task-name or
          // --port those two checks are skipped (and reported), the other checks still run.
          const skip = { tasks: ctx.guard && ctx.flags['task-name'] === undefined, port: ctx.guard && ctx.flags.port === undefined };
          const flags = { ...ctx.flags, ...(skip.tasks ? { 'task-name': TEST_PREFIX + 'check' } : {}), ...(skip.port ? { port: String(65535) } : {}) };
          const loc = collectorLocations({ ...ctx, flags }, state);
          if (skip.tasks || skip.port) warn(result, 'check-partial', 'The ' + [skip.tasks && 'task name', skip.port && 'port'].filter(Boolean).join(' and ') + ' check was skipped under the test guard; pass --task-name and --port to include it.');
          const marker = markerRefusal(ctx, loc.installDir);
          if (marker) { refusals.push(marker); result.next.push(MARKER_NOT_FILE_STEP); }
          refusals.push(...compatRefusals(ctx, candidate.compat, state, loc.dataDir, loc.installDir));
          if (home) refusals.push(...overlapRefusals(ctx, home, configHome.dir, loc.installDir, loc.dataDir));
          refusals.push(...await collectorPreflight(ctx, deps, loc, state, skip));
        }
      } else refusals.push(...compatRefusals(ctx, candidate.compat, state, pluginStoreDir(ctx, state), null));
    } catch (failure) { const refusal = refusalOf(failure); if (!refusal) throw failure; refusals.push(refusal); }
  }
  if (refusals.length) {
    const unsupported = refusals.every(item => item.reason === 'collector-unsupported-platform');
    return refuse(result, refusals, unsupported ? EXIT.UNSUPPORTED : exitForReason(refusals[0].reason) === EXIT.USAGE ? EXIT.USAGE : EXIT.REFUSED);
  }
  return finish(result, EXIT.OK, 'checked');
}

function readOnlyHome(ctx) {
  return homeOf(ctx).dir;
}

async function collectorReport(ctx, deps, state) {
  const c = state.collector;
  const installed = readInstall(c.install_dir);
  const { code, report } = await collectorStatus({ installed, installDir: c.install_dir, dataDir: c.data_dir, port: c.port, settingsPath: null },
    { scheduler: deps.scheduler, probe: deps.probe, exec: deps.exec, platform: ctx.platform, env: ctx.env });
  return { code, report, installed };
}

export async function status(ctx, deps) {
  const result = newResult(ctx);
  const home = readOnlyHome(ctx);
  const state = readState(home);
  guardState(ctx, state);
  result.active = activeOf(state);
  if (!state || !state.current) {
    if (state?.pending) warn(result, 'pending-recovery', 'An interrupted ' + state.pending.action + ' is pending; run kordrun recover.');
    if (state) leftoverWarnings(result, state.config_home);
    result.refusals.push({ component: 'state', reason: 'not-installed', message: 'Kordrun is not installed in this home; run kordrun init.' });
    return finish(result, EXIT.NOT_INSTALLED, 'checked');
  }
  const details = { releases: listReleases(home).map(item => ({ ...item, current: item.version === state.current, previous: state.previous.includes(item.version) })), pending: state.pending, history: state.history.slice(-5) };
  result.details = details;
  if (state.pending) warn(result, 'pending-recovery', 'An interrupted ' + state.pending.action + ' is pending; run kordrun recover.');
  if (ctx.cli.released && ctx.cli.version !== state.current) {
    warn(result, 'cli-differs-from-active', 'This kordrun is release ' + versionShown(ctx.cli.version) + ', but release ' + versionShown(state.current) + ' is active.');
  }
  const recorded = state.releases[state.current]?.plugin_source_hash ?? null;
  try {
    const plugin = inspectPlugin(state.config_home);
    result.components.plugin = { state: plugin.state === 'absent' ? 'absent' : plugin.source_hash === recorded ? 'installed' : 'unmanaged', version: plugin.version ?? null, source_hash: plugin.source_hash ?? null };
    if (plugin.state === 'absent') warn(result, 'plugin-missing', 'The managed plugin is missing from the Claude configuration directory.');
    else if (plugin.source_hash !== recorded) warn(result, 'plugin-unmanaged-version', 'skills/kordrun is not the recorded plugin copy.');
  } catch (error) {
    const refusal = refusalOf(error);
    result.components.plugin = { state: 'invalid', version: null, source_hash: null };
    warn(result, refusal?.reason ?? 'plugin-invalid', refusal?.message ?? 'The plugin could not be verified.');
  }
  leftoverWarnings(result, state.config_home);
  let exit = EXIT.OK;
  if (state.collector) {
    if (!supportsCollector(ctx)) {
      result.components.collector = { ...collectorComponent(state, 'unsupported', null), healthy: null };
    } else {
      const { report, installed } = await collectorReport(ctx, deps, state);
      details.collector = report;
      result.components.collector = {
        state: !installed ? 'missing' : report.healthy ? 'running' : 'stopped', version: installed?.version ?? null, task_name: state.collector.task_name, port: state.collector.port,
        healthy: report.healthy, instance_id: report.health?.instance_id ?? null, started_at: report.health?.started_at ?? null,
      };
      if (report.app_changed) warn(result, 'content-changed', 'The installed collector app/ files changed since install; the collector refuses to start.');
      if (report.interrupted_switch) warn(result, 'interrupted-switch', 'An interrupted collector switch was found; run kordrun recover.');
      if (report.marker_not_file) {
        warn(result, 'marker-not-file', 'install.previous.json in the collector install directory is not a regular file (a folder or a link); changing commands refuse until it is removed by hand.');
        if (!result.next.includes(MARKER_NOT_FILE_STEP)) result.next.push(MARKER_NOT_FILE_STEP);
      }
      if (!report.healthy) exit = EXIT.UNHEALTHY;
    }
  }
  // Central audit sync (plan revision 3 section 5.4): only when a central settings file or a sync store layout exists, so the
  // output stays byte-identical otherwise. No network; counts, times and codes only (never the service URL or a path).
  const auditSync = await auditSyncSection(ctx.env ?? process.env);
  if (auditSync) details.audit_sync = auditSync;
  return finish(result, exit, 'checked');
}

async function auditSyncSection(env) {
  const sync = await import('../workflow/audit-sync.mjs');
  if (!sync.syncSectionWanted({ env })) return null;
  const { resolveAuditCentral } = await import('../workflow/audit-central-config.mjs');
  let central;
  try { central = resolveAuditCentral({ env }); } catch { return { state: 'settings-invalid', service_configured: null, layout: null, tasks: null, pending_tasks: null, pending_documents: null, pending_revisions: null, pending_requests: null, outbox_batches: null, blocked: null, rejected: null, last_success_at: null, last_error: null }; }
  const status = sync.syncStatus({ syncDir: central.sync_dir.value, env });
  return { state: status.layout ? 'store' : 'no-store', service_configured: Boolean(central.service_url.value), layout: status.layout, ...status.totals,
    last_success_at: status.last_success_at, last_error: status.last_error };
}

export async function doctor(ctx, deps) {
  const result = await status(ctx, deps);
  result.command = 'doctor';
  if (result.exit === EXIT.NOT_INSTALLED) return result;
  const home = readOnlyHome(ctx);
  const state = readState(home);
  const problems = [];
  const problem = (reason, message) => { problems.push(reason); warn(result, reason, message); };
  let storeDir = null;
  try { storeDir = pluginStoreDir(ctx, state); } catch (failure) { const refusal = refusalOf(failure); if (!refusal) throw failure; problem(refusal.reason, refusal.message); }
  for (const refusal of compatRefusals(ctx, ctx.manifest?.compat ?? COMPAT, state, storeDir, state.collector?.install_dir ?? null)) problem(refusal.reason, refusal.message);
  for (const version of new Set([state.current, ...state.previous])) {
    try { readRelease(home, version); } catch (error) { problem(error.reason ?? 'release-store-invalid', error.message ?? 'A retained release failed verification.'); }
  }
  const lock = readHomeLock(home);
  if (lock) problem('kordrun-locked', lock.invalid ? `An invalid ${LOCK_LABEL} exists.` : `${LOCK_LABEL} is held by process ${lock.pid}${lock.created_at ? ' since ' + lock.created_at : ''}.`);
  for (const item of result.warnings) if (['pending-recovery', 'content-changed', 'interrupted-switch', 'marker-not-file', 'plugin-missing', 'plugin-unmanaged-version', 'plugin-invalid', 'metadata-invalid', 'missing-files', 'unowned-files', 'not-managed', 'link-target', 'identity-mismatch'].includes(item.reason)) problems.push(item.reason);
  result.details = { ...(result.details ?? {}), problems: [...new Set(problems)] };
  if (problems.length) return finish(result, EXIT.REFUSED, 'checked');
  return result;
}

// --------------------------------------------------------------------------------------------------
// service, project, telemetry, report (reuse the collector and runtime commands)
// --------------------------------------------------------------------------------------------------
async function runCollector(ctx, deps, args, extra = {}) {
  const out = [], err = [];
  const code = await collectorMain(args, {
    scheduler: deps.scheduler, probe: deps.probe, exec: deps.exec, platform: ctx.platform, waitMs: ctx.waitMs, env: ctx.env,
    out: line => out.push(String(line)), err: line => err.push(String(line)), ...extra,
  });
  return { code, out, err };
}

function notPending(state) {
  if (state?.pending) fail('pending-recovery', 'An interrupted ' + state.pending.action + ' is pending; run kordrun recover first. Nothing changed.', 'state');
}

async function maybeLocked(ctx, home, locked, fn) {
  if (!locked) return fn();
  return withHomeLock(home, ctx.command + ' ' + (ctx.args[0] ?? ''), fn);
}

export async function service(ctx, deps) {
  const result = newResult(ctx, 'service');
  const action = ctx.args[0];
  if (!['start', 'stop', 'status'].includes(action) || ctx.args.length > 1) fail('usage', 'Use kordrun service start|stop|status.');
  if (!supportsCollector(ctx)) {
    return refuse(result, [{ component: 'collector', reason: 'collector-unsupported-platform', message: 'The collector service is managed on Windows and WSL.' }], EXIT.UNSUPPORTED);
  }
  const home = readOnlyHome(ctx);
  const state = installedState(home);
  guardState(ctx, state);
  result.active = activeOf(state);
  if (!state.collector) return refuse(result, [{ component: 'state', reason: 'not-installed', message: 'This installation has no collector (init --no-collector).' }], EXIT.NOT_INSTALLED);
  if (action !== 'status') notPending(state);
  const c = state.collector;
  return maybeLocked(ctx, home, action !== 'status', async () => {
    // What start/stop actually change: the task's enabled flag and the running collector instance.
    const observe = async () => {
      if (action === 'status') return null;
      const installed = readInstall(c.install_dir);
      const task = installed?.task_name ? deps.scheduler.query(installed.task_name) : { exists: false };
      const health = await deps.probe(c.port, { timeoutMs: 1000 });
      return { enabled: task.exists ? task.enabled !== false : null, instance: health?.instance_id ?? (health ? 'unidentified' : null) };
    };
    const before = await observe();
    const run = await runCollector(ctx, deps, [action, '--install-dir', c.install_dir, '--data-dir', c.data_dir, ...(action === 'status' ? ['--json'] : [])]);
    if (action === 'status') { try { result.details = { collector: JSON.parse(run.out.join('\n')) }; } catch { /* text only */ } }
    const report = action === 'status' ? result.details?.collector : null;
    result.components.collector = { ...collectorComponent(state, action === 'stop' ? 'stopped' : 'running', readInstall(c.install_dir)?.version ?? null),
      healthy: report ? Boolean(report.healthy) : run.code === 0 && action !== 'stop', instance_id: report?.health?.instance_id ?? null, started_at: report?.health?.started_at ?? null };
    if (action !== 'status') {
      // `changed` lists the collector only when the task flag or the running instance differs afterwards (even on failure).
      const after = await observe();
      if (before.enabled !== after.enabled || before.instance !== after.instance || (after.instance === 'unidentified' && action === 'start' && before.instance === null)) result.changed.push('collector');
      if (after.instance && after.instance !== 'unidentified' && action === 'start') result.components.collector.instance_id = after.instance;
    }
    const exit = run.code === 0 ? EXIT.OK : run.code === 2 ? EXIT.NOT_INSTALLED : run.code === 3 ? EXIT.UNHEALTHY : EXIT.REFUSED;
    if (exit === EXIT.REFUSED) result.refusals.push({ component: 'collector', reason: action === 'stop' ? 'collector-stop-failed' : 'collector-unhealthy', message: run.err.filter(line => !/[\\/]/.test(line)).join(' ') || 'The collector command failed.' });
    if (action === 'status' && report?.healthy === false) result.components.collector.state = 'stopped';
    if (action === 'start' && exit !== EXIT.OK) result.components.collector.state = 'stopped';
    // Like init, a start whose collector is not healthy within the wait keeps its outcome with exit 4.
    const outcome = action === 'status' ? 'checked' : exit === EXIT.OK || (action === 'start' && exit === EXIT.UNHEALTHY) ? (action === 'start' ? 'started' : 'stopped') : 'refused';
    return finish(result, exit, outcome);
  });
}

function projectDataDir(ctx, state) {
  if (ctx.flags['data-dir'] !== undefined) return guardPath(ctx, resolve(ctx.cwd, ctx.flags['data-dir']), 'audit data directory');
  if (state?.collector?.data_dir) return guardPath(ctx, state.collector.data_dir, 'audit data directory');
  const resolved = machineDir(ctx, '/machine/audit_data_dir', undefined);
  if (!resolved.dir) refuseGuardedDefault(ctx, 'audit data directory', 'pass --data-dir or set KORDRUN_AUDIT_HOME');
  return guardPath(ctx, resolved.dir, 'audit data directory');
}

export async function project(ctx, deps) {
  const result = newResult(ctx, 'project');
  const [action, path, ...extra] = ctx.args;
  if (!['register', 'unregister', 'list'].includes(action) || extra.length || (action === 'list' && path !== undefined)) fail('usage', 'Use kordrun project register [path] | unregister [path] | list.');
  const home = readOnlyHome(ctx);
  const state = readState(home);
  guardState(ctx, state);
  result.active = activeOf(state);
  if (action !== 'list') notPending(state);
  const dataDir = projectDataDir(ctx, state);
  const managedPlugin = Boolean(state?.current && state.releases[state.current]?.plugin_source_hash);
  const lock = action !== 'list' && existsSync(home);
  return maybeLocked(ctx, home, lock, async () => {
    const args = action === 'list' ? ['projects', '--data-dir', dataDir, '--json'] : [action, resolve(ctx.cwd, path ?? '.'), '--data-dir', dataDir];
    const run = await runCollector(ctx, deps, args, { managedPlugin });
    if (action === 'list') { try { result.details = { projects: JSON.parse(run.out.join('\n')) }; } catch { result.details = { projects: [] }; } }
    else {
      result.details = { output: run.out };
      if (run.code === 0) result.changed.push('registrations');
      const note = run.out.find(line => /^Note: |^Warning: /.test(line));
      if (note) warn(result, managedPlugin ? 'attribution-by-binding' : 'no-attribution-hook', note.replace(/^(Note|Warning): /, ''));
    }
    if (run.code === 0) return finish(result, EXIT.OK, action === 'list' ? 'checked' : 'installed');
    if (run.code === 4) return refuse(result, [{ component: 'compat', reason: 'incompatible-audit-layout', message: 'The audit data directory has an unsupported layout. Nothing changed.' }]);
    return refuse(result, [{ component: 'usage', reason: 'usage', message: run.err.join(' ').slice(0, 400) || 'The project command failed.' }]);
  });
}

export async function telemetry(ctx, deps) {
  const result = newResult(ctx, 'telemetry');
  const action = ctx.args[0];
  if (!['setup', 'revert', 'status'].includes(action) || ctx.args.length > 1) fail('usage', 'Use kordrun telemetry setup|revert|status.');
  const home = readOnlyHome(ctx);
  const state = installedState(home);
  guardState(ctx, state);
  result.active = activeOf(state);
  if (!state.collector) return refuse(result, [{ component: 'state', reason: 'not-installed', message: 'Telemetry needs the collector; this installation has none (init --no-collector).' }], EXIT.NOT_INSTALLED);
  if (action !== 'status') notPending(state);
  const c = state.collector;
  const settings = settingsOf(ctx, state.config_home);
  return maybeLocked(ctx, home, action !== 'status', async () => {
    const args = ['telemetry', action, '--install-dir', c.install_dir, '--data-dir', c.data_dir];
    if (action === 'setup') args.push('--settings', settings, '--port', String(c.port));
    else if (ctx.flags.settings !== undefined || action === 'status') args.push('--settings', settings);
    const run = await runCollector(ctx, deps, args);
    if (action === 'status') { try { result.details = { telemetry: JSON.parse(run.out.join('\n')) }; } catch { /* text */ } }
    if (run.code === 0 && action !== 'status') result.changed.push('telemetry');
    if (run.code === 0) return finish(result, EXIT.OK, action === 'status' ? 'checked' : 'installed');
    return refuse(result, [{ component: 'collector', reason: run.code === 2 ? 'not-installed' : 'usage', message: run.err.filter(line => !/[A-Za-z]:\\|\/home\/|\/Users\//.test(line)).join(' ').slice(0, 400) || 'Telemetry ' + action + ' failed (names only are reported).' }],
      run.code === 2 ? EXIT.NOT_INSTALLED : EXIT.REFUSED);
  });
}

// The runtime report reads process.env; the CLI's environment is overlaid for the audit-store variables during the call.
const REPORT_ENV = ['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME', 'KORDRUN_MACHINE_FILE', 'KORDRUN_REQUIRE_OVERRIDES', 'DAYFLOW_REQUIRE_OVERRIDES', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME'];

export async function report(ctx, deps) {
  const result = newResult(ctx, 'report');
  if (ctx.args.length !== 1) fail('usage', 'Use kordrun report <task-dir> (docs/tasks/<task-id>) from inside the repository.');
  if (ctx.guard) {
    const state = readState(homeOf(ctx).dir);
    projectDataDir(ctx, state);
  }
  const lines = [];
  const saved = {};
  for (const key of REPORT_ENV) { saved[key] = process.env[key]; if (ctx.env[key] === undefined) delete process.env[key]; else process.env[key] = ctx.env[key]; }
  const log = console.log, error = console.error;
  console.log = (...items) => lines.push(items.join(' '));
  console.error = (...items) => lines.push(items.join(' '));
  let code;
  try {
    const runtime = await import('../workflow/plugin-runtime.mjs');
    code = await runtime.main(['report', ctx.args[0]], ctx.cwd);
  } catch (failure) {
    code = 1;
    lines.push(String(failure?.message ?? failure).split('\n')[0]);
  } finally {
    console.log = log;
    console.error = error;
    for (const key of REPORT_ENV) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
  const count = lines.map(line => /Observed API requests: (\d+)/.exec(line)).find(Boolean);
  result.details = { output: lines, api_request_count: count ? Number(count[1]) : null };
  if ((code ?? 0) !== 0) return refuse(result, [{ component: 'usage', reason: 'usage', message: lines.at(-1)?.slice(0, 400) ?? 'The report failed.' }]);
  return finish(result, EXIT.OK, 'checked');
}

export { dataDirId };
export { probeHealth } from './health-probe.mjs';

// Internal bridge for the coordinated client. Keep all service and plugin
// mutations in the established lifecycle, with its own crash records.
export const clientLifecycle = {
  inspectPlugin, guardState, collectorLocations, pluginStoreDir, compatRefusals,
  supportsCollector, switchPreflight, initPreflight,
  // Inspect a possible orphan without requiring collector setup options or a service manager.
  collectorInstallDir(ctx) { return machineDir(ctx, '/machine/collector_install_dir', ctx.flags['install-dir']).dir; },
  context(ctx, selection, pkg) {
    return { ...ctx, [CLIENT_LOCKED]: true, command: 'client', pkgRoot: pkg.pkgRoot, manifest: pkg.manifest,
      cli: { released: true, version: pkg.manifest.version, release_hash: pkg.manifest.release_hash },
      flags: { ...ctx.flags, 'no-collector': !selection.collector, tarball: pkg.tarball ?? undefined } };
  },
  async apply(ctx, deps, home, state, stage) {
    if (!state?.current || (!state.collector && !ctx.flags['no-collector'])) return init(ctx, deps);
    if (state.current === stage.version) return newResult(ctx);
    const { prevHash } = switchPreflight(ctx, deps, home, stage.manifest);
    if (!prevHash) fail('not-managed', 'The managed Claude plugin disappeared. Restore it first.', 'plugin');
    state.releases[stage.version] = releaseEntry(stage.manifest);
    const action = state.previous.includes(stage.version) ? 'rollback' : 'update';
    return switchRelease(ctx, deps, home, state, stage, action, prevHash, newResult(ctx));
  },
  async recover(ctx, deps, home, state, staged) {
    recoveryPreflight(ctx, home, newResult(ctx));
    state.releases[staged.version] = releaseEntry(staged.manifest);
    return recoverPending(ctx, deps, home, state, newResult(ctx));
  },
  commit(home) {
    const state = installedState(home);
    const result = newResult({ command: 'prune' });
    prune(home, state, result);
    writeState(home, state);
    return result.warnings;
  },
};
