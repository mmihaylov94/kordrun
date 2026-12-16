// `kordrun sync-launcher run | status | task-xml | notify-test [--config F] [--json]` and the pinned direct-script entry
// `node <app>/tools/cli/sync-launcher-cli.mjs run --config <cfg>` (plan revision 003, section 3.9; decision 003, C-6).
// main.mjs routes `sync-launcher` here before its own option parser, so this module parses its own arguments.
// Exit codes: run 0 (also overlap), 2 invalid or missing config or usage, 1 unexpected internal failure; status 0, 3 not
// configured, 4 incident open, notification pending or stale; task-xml 0 or 2; notify-test 0 shown, 1 failed.
// Imports only node: builtins and the pinned closure (tools/workflow/sync-launcher.mjs and what it imports).
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  createDefaultDeps, createToastNotifier, defaultConfigPath, notificationText, readLauncherConfig, readLauncherStatus, renderTaskXml, runLauncher,
  stateDirFor,
} from '../workflow/sync-launcher.mjs';

const SELF = fileURLToPath(import.meta.url);
export const USAGE = 'usage: sync-launcher run | status | task-xml | notify-test [--config <file>] [--json]';
const VERBS = ['run', 'status', 'task-xml', 'notify-test'];

export const PIN_WARNING = 'warning (not-pinned): this entry is not a pinned copy (no manifest.json at its app root); render the task from a pinned copy, see "Scheduled sync and monitoring" in docs/AUDIT_BACKEND.md.';

/** True when `entry` is `<app>/tools/cli/<file>` and `<app>/manifest.json` exists (the pinned deployment of plan section 3.9). */
export function isPinnedEntry(entry) {
  if (typeof entry !== 'string' || !entry) return false;
  const cliDir = dirname(entry), toolsDir = dirname(cliDir);
  if (basename(cliDir) !== 'cli' || basename(toolsDir) !== 'tools') return false;
  try { return statSync(join(dirname(toolsDir), 'manifest.json')).isFile(); } catch { return false; }
}

function locateConfig(values, env) {
  if (typeof values.config === 'string' && values.config) return resolve(values.config);
  return defaultConfigPath({ env });
}

/**
 * Runs one sync-launcher command and returns its exit code. `argv` excludes the `sync-launcher` word.
 * deps (all optional): { env, out(line), err(line), now(), platform, launcherDeps (merged over the real runLauncher deps),
 * notify({ title, body }) -> { ok, code } (notify-test), execPath (task-xml node path), entry (task-xml script path) }.
 */
export async function syncLauncherCommand(argv = [], deps = {}) {
  const out = deps.out ?? (line => process.stdout.write(line + '\n'));
  const err = deps.err ?? (line => process.stderr.write(line + '\n'));
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: { config: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } }, allowPositionals: true, strict: true }));
  } catch {
    err(USAGE);
    return 2;
  }
  const json = values.json === true;
  const print = (value, text) => { if (json) out(JSON.stringify(value, null, 2)); else for (const line of [].concat(text)) out(line); };
  if (values.help) { out(USAGE); return 0; }
  const [verb, ...rest] = positionals;
  if (!VERBS.includes(verb) || rest.length) { err(USAGE); return 2; }

  if (verb === 'notify-test') {
    // Sends one toast and touches no state (no config needed).
    const notify = deps.notify ?? createToastNotifier({ platform, env });
    let sent;
    try { sent = await notify(notificationText({ kind: 'test' })); } catch { sent = { ok: false, code: 'notify-error' }; }
    const ok = sent?.ok === true;
    print({ kind: 'kordrun-sync-launcher-notify-test', ok, code: ok ? null : sent?.code ?? 'failed' }, 'sync-launcher notify-test: ' + (ok ? 'shown' : 'failed (' + (sent?.code ?? 'failed') + ')'));
    return ok ? 0 : 1;
  }

  const configPath = locateConfig(values, env);
  const loaded = configPath ? readLauncherConfig(configPath, { platform }) : { missing: true };
  if (loaded.missing) {
    const result = { kind: 'kordrun-sync-launcher-config', configured: false, problems: [{ pointer: '', code: 'not-configured' }] };
    if (verb === 'status') {
      print({ kind: 'kordrun-sync-launcher-status', schema_version: 1, configured: false }, 'sync-launcher status: not configured (exit 3)');
      return 3;
    }
    print(result, 'sync-launcher ' + verb + ': not configured (pass --config or create the machine-local sync-launcher.json) (exit 2)');
    return 2;
  }
  if (loaded.problems) {
    print({ kind: 'kordrun-sync-launcher-config', configured: true, problems: loaded.problems },
      ['sync-launcher ' + verb + ': invalid config (exit 2)', ...loaded.problems.map(item => '  ' + (item.pointer || '/') + ': ' + item.code)]);
    return 2;
  }
  const config = loaded.config;
  const root = stateDirFor(config, configPath);

  if (verb === 'status') {
    const { exitCode, status } = readLauncherStatus({ root, config, nowMs: now() });
    print(status, [
      'sync-launcher status: ' + (status.health ?? 'no run yet') + ', incident ' + status.incident.status + (status.stale ? ', stale' : '') +
        (status.notification_pending ? ', notification pending' : '') + ' (exit ' + exitCode + ')',
      '  last run: ' + (status.last_run_at ?? 'never') + '; last healthy: ' + (status.last_healthy_at ?? 'never'),
      ...status.projects.map(project => '  ' + project.name + ': ' + project.category + ' (' + project.health + '), pending ' + (project.pending_after ?? 'unknown')),
    ]);
    return exitCode;
  }

  if (verb === 'task-xml') {
    const userId = platform === 'win32' && env.USERNAME ? (env.USERDOMAIN ? env.USERDOMAIN + '\\' + env.USERNAME : env.USERNAME) : null;
    let xml;
    try {
      xml = renderTaskXml({ node: deps.execPath ?? process.execPath, entry: deps.entry ?? SELF, config: configPath, userId,
        systemRoot: env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows', intervalMinutes: config.interval_minutes });
    } catch (error) {
      print({ kind: 'kordrun-sync-launcher-task-xml', problems: [{ pointer: '', code: 'render-failed' }] }, 'sync-launcher task-xml: ' + String(error?.message ?? 'render failed') + ' (exit 2)');
      return 2;
    }
    // D020: report whether the entry is a pinned copy (a manifest.json at the app root that holds tools/cli/); never refuse.
    const pinned = isPinnedEntry(deps.entry ?? SELF);
    if (json) out(JSON.stringify({ kind: 'kordrun-sync-launcher-task-xml', xml, pinned }, null, 2));
    else out(xml.replace(/\n$/, ''));
    if (!pinned) err(PIN_WARNING);
    return 0;
  }

  // run
  const launcherDeps = { ...createDefaultDeps({ root, env, platform }), ...(deps.launcherDeps ?? {}) };
  let result;
  try { result = await runLauncher({ config, deps: launcherDeps }); } catch (error) {
    err('sync-launcher run: unexpected failure (' + String(error?.code ?? error?.name ?? 'error').replace(/[^A-Za-z0-9_-]/g, '') + ')');
    return 1;
  }
  const latest = result.latest;
  print(latest ?? { kind: 'kordrun-sync-launcher-latest', health: null }, 'sync-launcher run: ' + (latest?.health ?? 'failed') + (latest?.notification_pending ? ', notification pending' : '') + ' (exit ' + result.exitCode + ')');
  return result.exitCode;
}

/** True when this file is the script node was started with (the pinned direct-script entry). */
function invokedDirectly() {
  if (!process.argv[1]) return false;
  const canon = path => { try { return realpathSync(path); } catch { return resolve(path); } };
  const a = canon(process.argv[1]), b = canon(SELF);
  return process.platform === 'win32' ? win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase() : a === b;
}

if (invokedDirectly()) {
  syncLauncherCommand(process.argv.slice(2)).then(code => { process.exitCode = code ?? 0; }, error => {
    process.stderr.write('sync-launcher: unexpected failure (' + String(error?.code ?? error?.name ?? 'error').replace(/[^A-Za-z0-9_-]/g, '') + ')\n');
    process.exitCode = 1;
  });
}
