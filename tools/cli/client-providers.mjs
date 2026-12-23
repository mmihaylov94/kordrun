// The caller binds locations in the outer journal. Keep provider pending
// records authoritative across a crash between a switch and the next step.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { COLLECTOR_APP_DIRS, COLLECTOR_APP_FILES, dataDirId, foreignInstallEntries, readInstall, SWITCH_MARKER } from '../workflow/collector.mjs';
import { nativeAbsolute, pathWithin } from '../workflow/machine-local.mjs';
import { clientCodex } from './codex.mjs';
import { COMPAT } from './compat.mjs';
import { fail } from './errors.mjs';
import { clientLifecycle as lifecycle, configHomeOf, guardPath, homeOf } from './lifecycle.mjs';
import { readRelease, sha256File, stageRelease } from './release.mjs';
import { readState } from './state.mjs';

const stat = path => lstatSync(path, { throwIfNoEntry: false });
const mismatch = () => fail('identity-mismatch', 'The managed provider and CLI identities differ. Restore the matching files first.', 'state');
const pending = () => fail('pending-recovery', 'Recover the interrupted provider operation first.', 'state');

export function inspectProviders(ctx) {
  const state = readState(homeOf(ctx).dir);
  lifecycle.guardState(ctx, state);
  const codex = clientCodex(ctx);
  const claude = ctx.guard && !ctx.env.CLAUDE_CONFIG_DIR && !state?.config_home ? null : configHomeOf(ctx, state).dir;
  const loc = state?.collector || ctx.flags.collector ? lifecycle.collectorLocations(ctx, state) : null;
  const interrupted = state?.collector && stat(join(state.collector.install_dir, SWITCH_MARKER));
  return {
    codex: codex?.active?.hash ?? null,
    legacy: !!codex?.active && codex.active.release_hash === undefined,
    claude: state?.current ? state.releases[state.current].plugin_source_hash ?? 'unknown' : null,
    collector: state?.collector ? state.releases[state.current]?.collector_version ?? 'unknown' : null,
    pending: !!(state?.pending || interrupted || codex?.pending),
    locations: { codex: codex?.store ?? null, claude, collector: loc?.installDir ?? null, audit: lifecycle.pluginStoreDir(ctx, state) },
  };
}

// Independent removal can leave parked skills and unrelated collector files.
// A missing record alone does not establish that the live components went away.
export function checkRemoved(ctx, history, current) {
  if (current.pending) return;
  // Independent setup can add any component after the last client transaction.
  if (!current.codex && clientCodex(ctx)?.hasLiveSkills()) {
    fail('not-managed', 'Live Codex skills remain without their installation record. Restore the Codex state.json before continuing.', 'state');
  }
  if (!current.claude && current.locations.claude && stat(join(current.locations.claude, 'skills', 'kordrun'))) {
    fail('not-managed', 'The Claude plugin remains without its installation record. Restore installation.json before continuing.', 'plugin');
  }
  if (current.collector) return;
  // A previously managed collector may have used a different install directory.
  const locations = new Set();
  if (history && (history.locations.collector !== null || history.selection.collector)) {
    locations.add(history.locations.collector); // A missing required location still fails validation below.
  }
  const resolved = lifecycle.collectorInstallDir(ctx);
  if (resolved !== null) locations.add(resolved); // A guarded trial may have no collector location.
  for (const location of locations) {
    if (!nativeAbsolute(process.platform, location)) fail('state-invalid', 'Restore the recorded collector location.');
    const dir = guardPath(ctx, location, 'collector install directory');
    if (stat(dir)?.isSymbolicLink() || stat(join(dir, 'install.json')) || stat(join(dir, SWITCH_MARKER)) ||
        COLLECTOR_APP_DIRS.some(name => {
          const app = join(dir, name);
          return stat(app)?.isSymbolicLink() || (stat(app)?.isDirectory() && COLLECTOR_APP_FILES.some(file => stat(join(app, file))));
        })) {
      fail('not-managed', 'Collector files remain without their installation record. Restore installation.json before continuing.', 'collector');
    }
  }
}

export async function withProviderLocks(ctx, selection, fn) {
  // The caller already holds the management home lock. Also serialize with
  // standalone setup that started before this management home existed.
  const codex = clientCodex(ctx, selection.codex);
  return codex && stat(codex.store) ? codex.locked(fn) : fn();
}

function checkLayout(ctx, state, selection, manifest) {
  const { compat } = manifest;
  const refusals = lifecycle.compatRefusals(ctx, compat, state, lifecycle.pluginStoreDir(ctx, state), state?.collector?.install_dir);
  if (refusals.length) throw Object.assign(new Error('refused'), { refusals });
  if (selection.collector && !lifecycle.supportsCollector(ctx)) {
    fail('collector-unsupported-platform', 'A managed collector requires Windows or WSL2. Use that installation environment.');
  }
}

// Do not run any executable named by an install record to decide whether it is trusted.
async function checkCollector(deps, c, manifest) {
  const dir = c.install_dir;
  const installed = readInstall(dir);
  const task = deps.scheduler.query(c.task_name);
  const app = join(dir, 'app');
  const files = manifest.collector.files;
  if (stat(join(dir, SWITCH_MARKER))) pending();
  if (!stat(dir)?.isDirectory() || !stat(join(dir, 'install.json'))?.isFile() || !stat(app)?.isDirectory() ||
      !installed?.managed || installed.version !== manifest.collector.version ||
      !['port', 'task_name', 'install_dir', 'data_dir', 'task_candidates'].every(k => isDeepStrictEqual(installed[k], c[k])) ||
      !task.exists || task.enabled === false || !c.task_candidates.includes(c.task_name) ||
      readdirSync(app).length !== Object.keys(files).length ||
      Object.entries(files).some(([name, hash]) => !stat(join(app, name))?.isFile() || sha256File(join(app, name)) !== hash) ||
      ['app.new', 'app.old', 'app.failed'].some(name => stat(join(dir, name)))) {
    fail('collector-unmanaged', 'The managed collector files, task or installation record changed. Inspect and restore them first.');
  }
  const health = await deps.probe(c.port, { timeoutMs: 1000 }) ?? await deps.probe(c.port, { timeoutMs: 3000 });
  if (health?.collector_version !== installed.version || health.service !== COMPAT.collector_service ||
      health.data_dir_id !== dataDirId(c.data_dir)) {
    fail('collector-unhealthy', 'Start the recorded collector and verify its health before continuing.', 'collector');
  }
}

function checkTarget(home, manifest) {
  const retained = readRelease(home, manifest.version, { allowMissingTarball: true }).manifest;
  if (retained.release_hash !== manifest.release_hash || !isDeepStrictEqual(retained.plugin, manifest.plugin) ||
      !isDeepStrictEqual(retained.collector, manifest.collector) || !isDeepStrictEqual(retained.files, manifest.files)) mismatch();
}

function checkClaude(home, state, manifest) {
  const record = state.releases[state.current];
  if (state.current !== manifest.version || record.release_hash !== manifest.release_hash ||
      record.plugin_source_hash !== manifest.plugin.source_hash || record.collector_version !== manifest.collector.version ||
      lifecycle.inspectPlugin(state.config_home).source_hash !== manifest.plugin.source_hash) mismatch();
  checkTarget(home, manifest);
}

export async function preflightProviders(ctx, deps, selection, from, to) {
  const home = homeOf(ctx).dir;
  const state = readState(home);
  const view = inspectProviders(ctx);
  if (view.pending) pending();
  checkLayout(ctx, state, selection, from.manifest);
  checkLayout(ctx, state, selection, to.manifest);
  if (selection.codex) {
    const codex = clientCodex(ctx);
    if (!codex) fail('guard-default-location', 'Set an isolated CODEX_HOME before installing Codex.');
    codex.check(from.manifest);
    const installDir = view.locations.collector;
    if (pathWithin(codex.store, installDir) || pathWithin(installDir, codex.store)) {
      fail('collector-location-overlap', 'Use separate collector and Codex directories.', 'collector');
    }
  }
  if (!selection.claude) return;
  const candidate = lifecycle.context(ctx, selection, to);
  const releases = stat(join(home, 'releases'));
  if (releases && !releases.isDirectory()) fail('link-target', 'The release store must be a real directory.');
  if (to.manifest.version !== state?.current && stat(join(home, 'releases', to.manifest.version))) {
    checkTarget(home, to.manifest);
  }
  if (view.locations.collector && stat(view.locations.collector)?.isSymbolicLink()) {
    fail('link-target', 'Choose a real collector directory without links or junctions.');
  }
  if (state?.current) {
    checkClaude(home, state, from.manifest);
    lifecycle.switchPreflight(candidate, deps, home, to.manifest);
    if (state.collector) await checkCollector(deps, state.collector, from.manifest);
  } else {
    await lifecycle.initPreflight(candidate, deps, home, { warnings: [] });
  }
}

function checkResult(result) {
  if (result.ok) return;
  if (result.refusals.length) throw Object.assign(new Error('refused'), { refusals: result.refusals });
  fail('provider-failed', 'The provider could not finish. Check collector health and retry client recovery.', 'state');
}

export async function applyProviders(ctx, deps, selection, from, to, recovering) {
  const home = homeOf(ctx).dir;
  let state = readState(home);
  lifecycle.guardState(ctx, state);
  checkLayout(ctx, state, selection, to.manifest);
  const candidate = lifecycle.context(ctx, selection, to);
  let publishCodex;
  if (selection.codex) {
    let codex = clientCodex(ctx);
    if (codex.pending) {
      if (!recovering || codex.pending.target?.hash !== to.manifest.plugin.source_hash) pending();
      codex.recover(deps.checkpoint);
      codex = clientCodex(ctx);
    }
    codex.check(codex.active?.hash === to.manifest.plugin.source_hash ? to.manifest : from.manifest);
    publishCodex = codex.prepare(candidate, deps.checkpoint);
  }
  if (selection.claude) {
    const stage = pkg => stageRelease(pkg.pkgRoot, home, { tarball: pkg.tarball, now: ctx.nowMs, repairArchive: true });
    if (stat(join(home, 'releases'))?.isSymbolicLink()) fail('link-target', 'Restore the original release store.');
    const target = stage(to);
    if (state?.pending) {
      const p = state.pending;
      if (!recovering || !['update', 'rollback', 'init'].includes(p.action) || p.to !== target.version ||
          p.plugin.target_source_hash !== target.manifest.plugin.source_hash ||
          (p.action !== 'init' && (p.from !== from.manifest.version || p.plugin.prev_source_hash !== from.manifest.plugin.source_hash))) pending();
      if (state.collector && foreignInstallEntries(state.collector.install_dir).some(name => /^(?:app(?:\.|\/|$)|install\.json$)/.test(name))) {
        fail('collector-unmanaged', 'Inspect unexpected entries in the interrupted collector installation.');
      }
      checkResult(await lifecycle.recover(candidate, deps, home, state, target));
      state = readState(home);
    }
    if (state?.current) {
      checkClaude(home, state, state.current === target.version ? to.manifest : from.manifest);
      if (state.current !== target.version) {
        const previous = stage(from);
        state.releases[state.current].tarball = previous.manifest.tarball;
        if (state.collector) await checkCollector(deps, state.collector, from.manifest);
      }
    }
    checkResult(await lifecycle.apply(candidate, deps, home, state, target));
  }
  publishCodex?.();
}

export async function verifyProviders(ctx, deps, selection, to, history) {
  const view = inspectProviders(ctx);
  checkRemoved(ctx, history, view);
  if (view.pending || !!view.codex !== selection.codex || !!view.claude !== selection.claude ||
      !!view.collector !== selection.collector) mismatch();
  await preflightProviders(ctx, deps, selection, to, to);
}

export function commitProviders(ctx, selection) {
  return selection.claude ? lifecycle.commit(homeOf(ctx).dir) : [];
}
