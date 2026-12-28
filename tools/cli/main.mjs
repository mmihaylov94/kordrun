// The packaged `kordrun` command (step 7). main(argv, deps) parses the command line, resolves the release this CLI belongs
// to (kordrun-release.json in the package root; a checkout or pack:local archive has none and reports released: false),
// dispatches to tools/cli/lifecycle.mjs and prints exactly one result: a JSON object with --json, else short text.
// deps: { pkgRoot, env, platform, scheduler, probe, exec, now, out, err, waitMs, restoreWaitMs, checkpoint, cwd, nodeVersion, managedRoot,
// permissionsHooks }; every
// dependency is injectable so fixtures run without real services. The exit code is the result's `exit`.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { KordrunError, refusalLock, toRefusal } from './errors.mjs';
import { readManifest } from './release.mjs';
import * as lifecycle from './lifecycle.mjs';
import { permissions } from './permissions.mjs';
import { codex } from './codex.mjs';
import { TEST_PREFIX, createScheduler } from '../workflow/collector-windows.mjs';
import { release as kernelRelease } from 'node:os';
import { createSystemdScheduler } from './collector-systemd.mjs';
import { probeHealth } from './health-probe.mjs';
import { requireOverridesGuard } from '../workflow/machine-local.mjs';
import { execFileSync } from 'node:child_process';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { EXIT, newResult, refuse, exitForReason } = lifecycle;

const OPTIONS = {
  providers: { type: 'string' }, collector: { type: 'boolean' }, prefix: { type: 'string' },
  bundle: { type: 'string' }, 'bundle-hash': { type: 'string' }, 'confirm-codex': { type: 'boolean' },
  'previous-tarball': { type: 'string' }, 'previous-release-hash': { type: 'string' },
  json: { type: 'boolean' }, help: { type: 'boolean' },
  home: { type: 'string' }, 'config-home': { type: 'string' }, 'install-dir': { type: 'string' }, 'data-dir': { type: 'string' },
  port: { type: 'string' }, 'task-name': { type: 'string' }, 'no-collector': { type: 'boolean' }, telemetry: { type: 'boolean' },
  settings: { type: 'string' }, 'wait-seconds': { type: 'string' }, tarball: { type: 'string' }, sha256: { type: 'string' },
  'release-hash': { type: 'string' }, to: { type: 'string' }, 'plan-hash': { type: 'string' }, remove: { type: 'boolean' },
};

// Which flags each command accepts (anything else is a usage error).
const ACCEPTS = {
  client: ['providers', 'collector', 'prefix', 'bundle', 'bundle-hash', 'tarball', 'release-hash', 'confirm-codex',
    'previous-tarball', 'previous-release-hash', 'to', 'wait-seconds', 'port', 'task-name'],
  codex: ['home'],
  version: ['home'], verify: ['release-hash', 'tarball', 'sha256'],
  check: ['sha256', 'release-hash', 'home', 'config-home', 'install-dir', 'data-dir', 'port', 'task-name', 'no-collector'],
  doctor: ['home'], status: ['home'], recover: ['home', 'wait-seconds'],
  init: ['home', 'config-home', 'install-dir', 'data-dir', 'port', 'task-name', 'no-collector', 'telemetry', 'settings', 'wait-seconds', 'tarball'],
  update: ['home', 'wait-seconds', 'tarball'], rollback: ['home', 'to', 'wait-seconds'], remove: ['home', 'wait-seconds'],
  service: ['home', 'wait-seconds'], project: ['home', 'data-dir'], report: ['home'], telemetry: ['home', 'settings'],
  permissions: ['home', 'config-home', 'settings', 'plan-hash', 'remove'],
};

const HANDLERS = {
  client: async (ctx, deps) => (await import('./client.mjs')).client(ctx, deps),
  codex,
  version: lifecycle.version, verify: lifecycle.verify, check: lifecycle.check, doctor: lifecycle.doctor, status: lifecycle.status,
  init: lifecycle.init, update: lifecycle.update, rollback: lifecycle.rollback, remove: lifecycle.remove, recover: lifecycle.recover,
  service: lifecycle.service, project: lifecycle.project, report: lifecycle.report, telemetry: lifecycle.telemetry, permissions,
};

const USAGE = [
  'kordrun <command> [--json]',
  '  client plan|apply (--bundle MANIFEST --bundle-hash H | --tarball FILE --release-hash H)',
  '       [--providers codex|claude|both] [--collector [--task-name NAME] [--port N]] [--confirm-codex]',
  '       [--previous-tarball FILE --previous-release-hash H]   verified CLI and providers together',
  '  client status|doctor|rollback [--to VERSION]|recover   all client commands accept --prefix GLOBAL_NPM_PREFIX',
  '  codex setup|status|doctor|update|rollback|remove|recover [--home USER_HOME]   explicit user skills only',
  '  version                                   CLI release, compatibility and the active release',
  '  verify [--release-hash H] | verify --tarball F [--sha256 H]   verify this package or a tarball',
  '  check <tarball> [--sha256 H] [--release-hash H]   read-only: verify a release tarball and inspect the installation as',
  '       update or init would (plugin, collector, compatibility) before npm install; location flags as for init',
  '  init [--home D] [--config-home D] [--install-dir D] [--data-dir D] [--port N] [--task-name B]',
  '       [--no-collector] [--telemetry [--settings F]] [--wait-seconds N] [--tarball F]   first setup (repeatable)',
  '  update [--tarball F] [--wait-seconds N]   apply this CLI\'s release (restores the previous one on failure)',
  '  rollback [--to V] [--wait-seconds N]      switch to a retained release',
  '  remove                                    remove the managed plugin, collector and release store; keep audit data',
  '  recover                                   finish or undo an interrupted init, update, rollback or remove',
  '  status | doctor                           installation, plugin, collector and integrity (read-only)',
  '  service start|stop|status                 the managed collector task (Windows)',
  '  project register [path] | unregister [path] | list [--data-dir D]',
  '  report <task-dir>                         audit report of a task in the current repository',
  '  audit <operation> --project ID            read central or explicit --local evidence as JSON (audit --help)',
  '  audit monitor --project ID --client NAME --repo OWNER/NAME    temporary local viewer',
  '  audit access <grant|list|revoke>          manage project review keys (audit access --help)',
  '  mcp serve --project ID                     read-only local audit tools on stdio',
  '  sync-launcher run|status|task-xml|notify-test | unlock --token T',
  '       [--config F] [--json]   scheduled central audit sync and its monitoring',
  '  telemetry setup|revert|status [--settings F]',
  '  permissions preview [--remove] | apply --plan-hash H | status | remove [--plan-hash H]',
  '       [--settings F] [--config-home D] [--home D] [--json]   the owner-reviewed permission profile in the user-level Claude settings',
  '       (preview shows the exact rules and a plan hash; only apply and remove write)',
  'Exit: 0 ok, 1 refused (nothing changed), 2 usage, 3 not installed, 4 unhealthy, 5 failed and restored, 6 restore failed, 7 unsupported platform.',
];

// Redacts absolute paths (drive and UNC paths, POSIX paths with two or more segments) from a message.
const redactText = text => String(text ?? '').split('\n')[0]
  .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s'"`]*/g, '<path>')
  .replace(/(^|[\s'"`(=])\\\\[^\s'"`]+/g, '$1<path>')
  .replace(/(^|[\s'"`(=])\/(?:[^\s'"`/]+\/)+[^\s'"`)]*/g, '$1<path>');
const redact = text => redactText(text).slice(0, 400);

/**
 * Review m3: every refusal and warning message, and collector or runtime output lines, are redacted in the output step
 * (paths from flags, the environment, the machine-local file or error text never reach the output). `next` is kept.
 */
function redactResult(result) {
  for (const item of [...(result.refusals ?? []), ...(result.warnings ?? [])]) {
    if (item?.lock) item.lock = refusalLock(item.lock);
    if (item && typeof item.message === 'string') item.message = redactText(item.message).slice(0, 1000);
  }
  if (Array.isArray(result.details?.output)) result.details.output = result.details.output.map(line => redactText(line).slice(0, 1000));
  return result;
}

/** A label for a registered repository: its folder name (never the full path). */
function repositoryLabel(commonDir) {
  if (typeof commonDir !== 'string') return '<repository>';
  const parts = commonDir.split(/[\\/]/).filter(part => part && part !== '.git');
  return parts.at(-1) ?? '<repository>';
}

function packageVersion(pkgRoot) {
  try { const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')); return typeof pkg.version === 'string' ? pkg.version : null; } catch { return null; }
}

function waitMsOf(values, deps) {
  if (values['wait-seconds'] === undefined) return deps.waitMs ?? 30000;
  const seconds = Number(values['wait-seconds']);
  if (!/^\d+$/.test(values['wait-seconds']) || seconds < 1 || seconds > 3600) throw new KordrunError('usage', '--wait-seconds must be a whole number from 1 to 3600.');
  return seconds * 1000;
}

function printText(result, out, err) {
  const line = `kordrun ${result.command}: ${result.outcome ?? 'done'} (exit ${result.exit})`;
  (result.ok ? out : err)(line);
  if (result.command === 'version' || result.command === 'help') {
    out(`  cli: ${result.cli.version ?? 'unknown'}${result.cli.released ? ' release_hash=' + result.cli.release_hash : ' (released: false)'}`);
  }
  if (result.active) out(`  active: ${result.active.version}`);
  if (result.candidate) out(`  candidate: ${result.candidate.version} release_hash=${result.candidate.release_hash}`);
  for (const [name, component] of Object.entries(result.components ?? {})) {
    if (component) out(`  ${name}: ${component.state}${component.version ? ' ' + component.version : ''}${component.healthy === true ? ' (healthy)' : component.healthy === false && name === 'collector' ? ' (not healthy)' : ''}`);
  }
  if (result.command === 'client' && result.details) {
    const d = result.details;
    if (result.active) out('    release_hash=' + result.active.release_hash);
    for (const [name, target] of Object.entries(d.targets ?? {})) {
      out('  ' + name + ': ' + (d.current[name] ?? 'absent') + ' -> ' + (target ?? 'absent'));
    }
    out('  changes: ' + (d.changes.join(', ') || 'none'));
    out('  rollback: ' + (d.rollback.join(', ') || 'unavailable'));
    out('  compatibility: ' + d.compatibility + ', remote unknown, live discovery unknown');
    if (d.recovery) out('  recovery required: ' + d.recovery);
    if (d.transition) out('  pending CLI: ' + d.transition.from.version + ' -> ' + d.transition.to.version);
  }
  const capture = result.details?.collector?.capture;
  if (capture) {
    out('  capture: ' + (capture.batches_since_start ?? 'unavailable') + ' batches since start, ' +
      (capture.attributed_events ?? 'unavailable') + ' attributed events, ' +
      (capture.unknown_events ?? 'unavailable') + ' unattributed events retained');
    out('  central sync: ' + capture.central_sync);
  }
  const sync = result.details?.audit_sync;
  if (sync) {
    // Shown only when a central settings file or a sync store exists (lifecycle auditSyncSection); counts and codes only.
    out('  audit sync: ' + (sync.state === 'settings-invalid' ? 'central settings invalid' : sync.layout ? 'store present' : 'no store yet') +
      ', service ' + (sync.service_configured ? 'configured' : sync.service_configured === false ? 'not configured' : 'unknown'));
    if (sync.layout) {
      out('    pending: ' + sync.pending_tasks + ' of ' + sync.tasks + ' tasks, ' + sync.pending_documents + ' documents (' + (sync.pending_revisions ?? 0) + ' revisions), ' + sync.pending_requests + ' requests, ' +
        sync.outbox_batches + ' outbox batches; blocked ' + sync.blocked + ', rejected ' + sync.rejected);
      out('    last upload: ' + (sync.last_success_at ?? 'never') + (sync.last_error ? '; last error: ' + sync.last_error : ''));
    }
  }
  if (result.recovered) out(`  recovered: ${result.recovered.action} -> ${result.recovered.outcome}`);
  if (result.command === 'project' && Array.isArray(result.details?.projects)) {
    if (!result.details.projects.length) out('  No registered repositories.');
    for (const project of result.details.projects) out(`  ${repositoryLabel(project.common_dir)} (project ${project.project_id})`);
  }
  if ((result.command === 'report' || result.command === 'project') && Array.isArray(result.details?.output)) for (const item of result.details.output) out('  ' + item);
  if (result.command === 'help' && Array.isArray(result.details?.usage)) for (const item of result.details.usage) out(item);
  if (result.command === 'permissions' && result.details?.permissions) printPermissions(result.details.permissions, out);
  for (const refusal of result.refusals) err(`  refused (${refusal.component}/${refusal.reason}): ${refusal.message}`);
  for (const warning of result.warnings) out(`  warning (${warning.reason}): ${warning.message}`);
  for (const next of result.next) out(`  next: ${next}`);
}

const PRESENT_LISTED = 10;

/** Text lines of `kordrun permissions` (Kordrun rule strings and the target path only; never foreign settings values). */
function printPermissions(p, out) {
  out(`  target: ${p.target}`);
  if (p.settings) out(`  file: ${p.file_created ? 'created' : p.file_deleted ? 'deleted' : p.settings === 'absent' ? 'absent' : 'existing'}  reformat: ${p.reformat ? 'true' : 'false'}`);
  for (const item of p.add ?? []) out(`  + ${item.list} ${item.rule}`);
  // D009: more than PRESENT_LISTED present rules collapse into one count line (153 on a machine that already holds the
  // profile); a few are listed one per line. --json always lists them.
  const present = p.present ?? [];
  if (present.length <= PRESENT_LISTED) {
    for (const item of present) out(`  = ${item.list} ${item.rule} (already present, ${item.owned ? 'owned' : 'not owned'})`);
  } else {
    const owned = present.filter(item => item.owned).length;
    out(`  = ${present.length} ${present.length === 1 ? 'rule' : 'rules'} already present (${owned} owned, ${present.length - owned} not owned; --json lists them)`);
  }
  for (const item of p.remove ?? []) out(`  - ${item.list} ${item.rule} (owned${p.operation === 'remove' ? '' : ', no longer in profile'})`);
  for (const item of p.drifted ?? []) out(`  ! ${item.list} ${item.rule} (owned, ${item.state}; left as it is)`);
  for (const item of p.conflicts ?? []) out(`  conflict: ${item.list} ${item.rule} vs ${item.found_in} ${item.found_rule}`);
  if (p.managed) out(`  managed: ${p.managed.status}${p.managed.rules_only ? ' (rules only)' : ''}`);
  for (const note of p.notes ?? []) out(`  note: ${note}`);
  if (p.record) out(`  record: ${p.record.state}${p.record.pending ? ' (pending)' : ''}${p.record.profile_outdated ? ' (profile outdated)' : ''}`);
  for (const item of p.other_records ?? []) out(`  other record: ${item.target ?? '<invalid record>'} (${item.state})`);
  if (p.plan_hash) out(`  plan-hash: ${p.plan_hash}`);
}

/** Runs one kordrun command and returns its exit code (deps as described above). */
export async function main(argv = process.argv.slice(2), deps = {}) {
  if (argv[0] === 'audit' && argv[1] === 'monitor') {
    const { monitorCommand } = await import('./monitor.mjs');
    return monitorCommand(argv.slice(2), deps);
  }
  if (argv[0] === 'audit' && argv[1] === 'access') {
    const { accessCommand } = await import('./review-access.mjs');
    return accessCommand(argv.slice(2), deps);
  }
  if (argv[0] === 'audit' || argv[0] === 'mcp') {
    const { reviewCommand } = await import('./audit-review.mjs');
    return reviewCommand(argv, deps);
  }
  if (argv[0] === 'sync-launcher') {
    // Decision 003 (C-6): routed before the shared option parser; the module parses --config and --json itself.
    const { syncLauncherCommand } = await import('./sync-launcher-cli.mjs');
    return syncLauncherCommand(argv.slice(1), deps);
  }
  const out = deps.out ?? (line => process.stdout.write(line + '\n'));
  const err = deps.err ?? (line => process.stderr.write(line + '\n'));
  const env = deps.env ?? process.env;
  const pkgRoot = resolve(deps.pkgRoot ?? DEFAULT_ROOT);
  const json = argv.includes('--json');
  let manifest = null, manifestError = null;
  try { manifest = readManifest(pkgRoot); } catch (error) { manifestError = error; }
  const cli = manifest ? { version: manifest.version, release_hash: manifest.release_hash, released: true } : { version: packageVersion(pkgRoot), release_hash: null, released: false };
  const base = { command: 'help', cli };
  const emit = result => {
    redactResult(result);
    if (json) out(JSON.stringify(result, null, 2));
    else printText(result, out, err);
    return result.exit;
  };

  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true }));
  } catch (error) {
    return emit(refuse(newResult(base, positionals?.[0] ?? argv.find(item => !item.startsWith('-')) ?? 'help'), [{ component: 'usage', reason: 'usage', message: redact(error.message) + ' Run kordrun --help.' }], EXIT.USAGE));
  }
  const [command, ...args] = positionals;
  if (!command || command === 'help' || values.help) {
    const result = newResult(base, 'help');
    result.outcome = 'checked';
    result.details = { usage: USAGE };
    if (command && command !== 'help' && !HANDLERS[command]) return emit(refuse(result, [{ component: 'usage', reason: 'usage', message: 'Unknown command ' + redact(command) + '.' }], EXIT.USAGE));
    return emit(result);
  }
  const ctxBase = { command, cli };
  if (!HANDLERS[command]) return emit(refuse(newResult(ctxBase, command), [{ component: 'usage', reason: 'usage', message: 'Unknown command ' + redact(command) + '. Run kordrun --help.' }], EXIT.USAGE));
  const extra = Object.keys(values).filter(name => name !== 'json' && name !== 'help' && !ACCEPTS[command].includes(name));
  if (extra.length) return emit(refuse(newResult(ctxBase, command), [{ component: 'usage', reason: 'usage', message: `kordrun ${command} does not accept --${extra.join(', --')}.` }], EXIT.USAGE));
  if (!['check', 'service', 'project', 'report', 'telemetry', 'permissions', 'codex', 'client'].includes(command) && args.length) {
    return emit(refuse(newResult(ctxBase, command), [{ component: 'usage', reason: 'usage', message: `kordrun ${command} takes no positional arguments.` }], EXIT.USAGE));
  }

  const guard = requireOverridesGuard(env);
  const exec = deps.exec ?? execFileSync;
  let result;
  try {
    // A manifest that exists but is invalid stops every command that relies on it; version and status still report.
    // m6: kordrun permissions status and remove still work (remove must stay possible); preview and apply stop.
    // D013 (6b): preview --remove is exempt exactly as remove is.
    const manifestExempt = ['version', 'status', 'doctor', 'check', 'project', 'report', 'service'].includes(command)
      || (command === 'codex' && !['setup', 'update'].includes(args[0]))
      || (command === 'permissions' && (['status', 'remove'].includes(args[0]) || (args[0] === 'preview' && values.remove === true)));
    if (manifestError && !manifestExempt) throw manifestError;
    const nowMs = typeof deps.now === 'function' ? deps.now : () => (deps.now ?? Date.now());
    const platform = deps.platform ?? process.platform;
    const wsl = platform === 'linux' && (deps.wsl ?? (!deps.platform && /microsoft|wsl/i.test(kernelRelease())));
    const ctx = {
      command, args, flags: values, pkgRoot, env, cwd: deps.cwd ?? process.cwd(), platform, wsl, guard,
      manifest, cli, nowMs, waitMs: waitMsOf(values, deps), stopWaitMs: deps.stopWaitMs ?? 10000, nodeVersion: deps.nodeVersion ?? process.version,
      restoreWaitMs: deps.restoreWaitMs, // the restore's health wait (collector RESTORE_WAIT_MS by default, clamped), independent of --wait-seconds
    };
    const run = {
      scheduler: deps.scheduler ?? (wsl
        ? createSystemdScheduler({ exec, env, requirePrefix: guard ? TEST_PREFIX : undefined })
        : createScheduler({ exec, ...(guard ? { requirePrefix: TEST_PREFIX } : {}) })),
      probe: deps.probe ?? probeHealth, exec, checkpoint: deps.checkpoint, managedRoot: deps.managedRoot, permissionsHooks: deps.permissionsHooks,
    };
    result = await HANDLERS[command](ctx, run);
    if (manifestError && result) result.warnings.push({ reason: manifestError.reason ?? 'release-manifest-invalid', message: manifestError.message });
  } catch (error) {
    result = newResult(ctxBase, command);
    if (error instanceof KordrunError || error?.name === 'KordrunPluginError' || error?.refusals) {
      const refusals = error.refusals ?? [error instanceof KordrunError
        ? toRefusal(error)
        : { component: 'plugin', reason: error.reason, message: error.sentence ?? error.reason }];
      refuse(result, refusals, exitForReason(refusals[0]?.reason));
    } else if (['ERR_KORDRUN_STORE_CONFLICT', 'ERR_KORDRUN_STORE_SPLIT', 'ERR_KORDRUN_MACHINE_INVALID'].includes(error?.code)) {
      refuse(result, [{ component: 'compat', reason: 'audit-store-unresolved', message: 'The audit store could not be resolved (' + error.code + '). Nothing changed.' }]);
    } else {
      refuse(result, [{ component: 'state', reason: 'unexpected', message: 'Unexpected failure (' + redact(error?.code ?? error?.name ?? 'error') + '): ' + redact(error?.message) }]);
    }
  }
  return emit(result);
}
