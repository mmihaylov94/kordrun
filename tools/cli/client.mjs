// The outer transaction finishes forward. Its journal and rollback archives live
// outside both the replaceable package and the independently removable providers.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { renameWithRetry } from '../../scripts/plugin-package.mjs';
import { pathWithin } from '../workflow/machine-local.mjs';
import { acquireOwnerLock } from '../workflow/owner-lock.mjs';
import { COMPAT, checkCompatibility } from './compat.mjs';
import { fail, lockError, refusalLock, toRefusal } from './errors.mjs';
import { compareVersions, EXIT, exitForReason, homeOf, newResult, refuse } from './lifecycle.mjs';
import { readRelease, sha256, sha256File, verifyPackage } from './release.mjs';
import { MAX_TARBALL_BYTES } from './tar.mjs';
import { lockStat, readHomeLock, readState, withHomeLock } from './state.mjs';
import { packageRoot, withArchive, stagePackage, switchPackage, finishPackage, verifyCommand } from './client-package.mjs';
import { checkRemoved, inspectProviders, withProviderLocks, preflightProviders, applyProviders, verifyProviders, commitProviders } from './client-providers.mjs';

const stat = path => lstatSync(path, { throwIfNoEntry: false });
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identity = m => ({ version: m.version, release_hash: m.release_hash });
const reference = pkg => ({ ...identity(pkg.manifest), sha256: pkg.sha256 });
const archive = (paths, ref) => join(paths.store, ref.sha256 + '.tgz');
const same = (a, b) => a.release_hash === b.release_hash;
const invalid = () => fail('state-invalid', 'Invalid client record or changed installation location. Restore the original files and environment.');
const missing = () => fail('no-retained-tarball', 'Supply the installed CLI package with --previous-tarball and its independently trusted --previous-release-hash.');

function options(ctx) {
  const [action] = ctx.args;
  const f = ctx.flags;
  const allowed = ['prefix', 'json', 'wait-seconds'];
  if (['plan', 'apply'].includes(action)) {
    allowed.push('providers', 'collector', 'port', 'task-name', 'bundle', 'bundle-hash', 'tarball', 'release-hash');
    if (f.bundle !== undefined || f['bundle-hash'] !== undefined) {
      if (!f.bundle || !hex(f['bundle-hash']) || f.tarball !== undefined || f['release-hash'] !== undefined) {
        fail('usage', 'Use --bundle MANIFEST --bundle-hash HASH or --tarball FILE --release-hash HASH.');
      }
    } else if (!f.tarball || !hex(f['release-hash'])) fail('usage', 'Supply a local package and its independent release or bundle hash.');
  } else if (action === 'rollback') allowed.push('to');
  else if (!['recover', 'status', 'doctor'].includes(action)) fail('usage', 'Use client plan, apply, status, doctor, rollback or recover.');
  if (['plan', 'apply', 'rollback'].includes(action)) allowed.push('previous-tarball', 'previous-release-hash', 'confirm-codex');
  if (ctx.args.length !== 1 || Object.keys(f).some(k => !allowed.includes(k))) fail('usage', 'Unexpected client arguments. See kordrun --help.');
  if (f['previous-tarball'] !== undefined || f['previous-release-hash'] !== undefined) {
    if (!f['previous-tarball'] || !hex(f['previous-release-hash'])) fail('usage', 'Supply both previous package and previous release hash.');
  }
  return action;
}

function readRecord(path, kind) {
  const s = stat(path);
  if (!s) return null;
  if (!s.isFile() || s.nlink !== 1 || s.size > 65536) invalid();
  let record;
  try { record = JSON.parse(readFileSync(path, 'utf8')); } catch { invalid(); }
  if (record?.value?.kind !== kind || record.digest !== sha256(JSON.stringify(record.value))) invalid();
  return record.value;
}

function publish(path, value) {
  const temp = path + '.' + randomUUID();
  const digest = sha256(JSON.stringify(value));
  writeFileSync(temp, JSON.stringify({ value, digest }) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  renameWithRetry(temp, path);
}

function checkRef(ref) {
  if (!hex(ref?.release_hash) || !hex(ref.sha256) || typeof ref.version !== 'string' ||
      !/^[\w.+-]{1,120}$/.test(ref.version) || !ref.version.endsWith('.r' + ref.release_hash.slice(0, 12))) invalid();
}

function checkHistory(paths, record) {
  if (record.root !== paths.root || !Array.isArray(record.previous) || record.previous.length > 2) invalid();
  for (const ref of [record.current, ...record.previous]) checkRef(ref);
  return record;
}

function available(paths, ref) {
  checkRef(ref);
  const file = archive(paths, ref);
  const s = stat(file);
  if (!s) return false;
  if (!s.isFile() || s.nlink !== 1 || s.size > MAX_TARBALL_BYTES || sha256File(file) !== ref.sha256) {
    fail('release-store-invalid', 'A retained client archive changed. Restore the verified copy before continuing.');
  }
  return true;
}

function retain(paths, pkg) {
  const ref = reference(pkg);
  if (available(paths, ref)) return;
  const file = archive(paths, ref);
  const bytes = readFileSync(pkg.tarball);
  if (sha256(bytes) !== ref.sha256) invalid();
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
  if (stat(file)) invalid();
  renameWithRetry(temp, file);
}

function retained(paths, ref) {
  if (!available(paths, ref)) missing();
  return { tarball: archive(paths, ref), releaseHash: ref.release_hash };
}

// import only recorded Claude tarballs. Its release store independently
// verifies the archive digest, collector files and plugin before we use it.
function legacy(home, version, expected) {
  const { dir, manifest } = readRelease(home, version, { allowMissingTarball: true });
  if (manifest.release_hash !== expected) invalid();
  return manifest.tarball ? { tarball: join(dir, manifest.tarball.file), releaseHash: expected } : null;
}

function previousInput(ctx, paths, active, history, state) {
  const f = ctx.flags;
  const cached = history && available(paths, history.current); // Never mask tampering by supplying another archive.
  if (f['previous-tarball']) return { tarball: resolve(ctx.cwd, f['previous-tarball']), releaseHash: f['previous-release-hash'] };
  if (cached) return { tarball: archive(paths, history.current), releaseHash: active.release_hash };
  if (state?.current === active.version) return legacy(paths.home, active.version, active.release_hash);
  return null;
}

function selectionFor(ctx, current) {
  const { providers, collector, port } = ctx.flags;
  const existing = !!(current.codex || current.claude);
  const selected = { codex: !!current.codex, claude: !!current.claude, collector: !!current.collector };
  if (!existing && !providers) fail('usage', 'Choose --providers codex, claude or both for first setup.');
  if (providers !== undefined) {
    if (!['codex', 'claude', 'both'].includes(providers)) fail('usage', 'Choose --providers codex, claude or both.');
    const requested = { codex: providers !== 'claude', claude: providers !== 'codex' };
    if (existing && (requested.codex !== selected.codex || requested.claude !== selected.claude)) {
      fail('selection-changed', 'Use the independent provider setup or removal commands first.');
    }
    Object.assign(selected, requested);
  }
  if (collector && (!selected.claude || (existing && !selected.collector))) fail('usage', 'Enable the collector only during initial Claude setup.');
  if (port !== undefined || ctx.flags['task-name'] !== undefined) {
    // collectorLocations already rejects a changed port or task on an existing service.
    if (!collector) fail('usage', 'Port and task name require --collector.');
  }
  if (!existing) selected.collector = !!collector;
  if (current.legacy && !ctx.flags['confirm-codex']) {
    fail('codex-origin-unknown', 'Codex provenance is unknown. Confirm the matching packaged installation with --confirm-codex or remove the source setup separately.');
  }
  return selected;
}

function compatible(ctx, manifest) {
  const c = manifest.compat;
  const check = checkCompatibility({ candidate: c, nodeVersion: ctx.nodeVersion });
  if (!check.ok) throw Object.assign(new Error('compatibility'), { refusals: check.refusals });
  for (const key of ['plugin_artifact_schema', 'collector_install_schema', 'collector_protocol', 'collector_service']) {
    if (c[key] !== COMPAT[key]) fail('client-incompatible', 'Unsupported ' + key + '. Use a compatible client release.', 'compat');
  }
}

function describe(result, current, selection, target) {
  const d = result.details;
  d.selection = selection;
  d.current = { cli: result.active.release_hash, codex: current.codex, claude: current.claude, collector: current.collector };
  d.targets = { cli: target.release_hash, codex: selection.codex ? target.plugin.source_hash : null,
    claude: selection.claude ? target.plugin.source_hash : null, collector: selection.collector ? target.collector.version : null };
  d.changes = Object.keys(d.targets).filter(key => d.current[key] !== d.targets[key]);
  result.candidate = identity(target);
}

function providerCheck(active, current) {
  if (current.pending) fail('pending-recovery', 'Complete the outstanding independent provider recovery first.');
  if ([current.claude, current.codex].some(hash => hash && hash !== active.plugin.source_hash) ||
      (current.collector && current.collector !== active.collector.version)) {
    fail('mixed-versions', 'Installed components differ from the CLI. Align them with the independent provider commands first.');
  }
}

async function finish(ctx, deps, paths, journal, from, to, result, recovering, history) {
  const { id, selection, next } = journal;
  if (!isDeepStrictEqual(reference(from), journal.from) || !isDeepStrictEqual(reference(to), next.current)) invalid();
  compatible(ctx, from.manifest);
  compatible(ctx, to.manifest);
  const current = inspectProviders(ctx);
  if (!isDeepStrictEqual(journal.locations, current.locations)) invalid();
  if (recovering) checkRemoved(ctx, history, current);
  const marker = readRecord(paths.marker, 'client-prefix-v1');
  if (marker && (marker.id !== id || marker.home !== paths.home)) invalid();
  if (!marker) publish(paths.marker, { kind: 'client-prefix-v1', id, home: paths.home });

  // A checkpoint is a diagnostic hint only. The provider and package
  // transitions reconcile actual files even if the last write was interrupted.
  const step = phase => {
    journal.phase = phase;
    result.details.recovery = phase;
    publish(paths.pending, journal);
  };
  step('providers');
  await applyProviders(ctx, deps, selection, from, to, recovering);
  deps.checkpoint?.('client-providers-applied');
  step('cli');
  switchPackage(paths.root, id, from, to, deps);
  step('verification');
  verifyCommand(paths.root, to.manifest, ctx.env);
  await verifyProviders(ctx, deps, selection, to, history);
  const observed = inspectProviders(ctx);
  providerCheck(to.manifest, observed);
  for (const key of ['codex', 'claude', 'collector']) if (!!observed[key] !== selection[key]) invalid();

  step('retention');
  publish(paths.history, next);
  result.warnings.push(...commitProviders(ctx, selection));
  for (const old of journal.retire) {
    if (![next.current, ...next.previous].some(item => item.sha256 === old.sha256) && available(paths, old)) {
      unlinkSync(archive(paths, old));
    }
  }
  unlinkSync(paths.marker);
  unlinkSync(paths.pending);
  // Disposal is outside the commit boundary. A hard exit halfway through
  // removing an owned copy must never make the next recovery depend on it.
  try {
    if (!same(from.manifest, to.manifest)) deps.checkpoint?.('client-cleanup');
    finishPackage(paths.root, id, from, to);
  } catch {
    result.warnings.push({ reason: 'client-cleanup',
      message: 'Client verified. Inspect the inactive kordrun.old-' + id + ' directory beside the installed package.' });
  }
  result.active = identity(to.manifest);
  result.cli = { ...result.active, released: true };
  result.details.recovery = null;
  result.details.rollback = next.previous.map(ref => ref.version);
  result.details.compatibility = 'verified locally';
  result.changed = result.details.changes;
  result.outcome = recovering ? 'recovered' : journal.action === 'rollback' ? 'rolled-back' : 'applied';
  result.next.push('Restart selected clients and check discovery in a fresh session.');
  return result;
}

function recover(ctx, deps, paths, journal, result, history) {
  if (!/^[a-f0-9-]{36}$/.test(journal.id) || !['apply', 'rollback'].includes(journal.action) ||
      !Array.isArray(journal.retire) || journal.retire.length > 3 ||
      !['codex', 'claude', 'collector'].every(k => typeof journal.selection?.[k] === 'boolean')) invalid();
  checkHistory(paths, journal.next);
  journal.retire.forEach(checkRef);
  const flags = { ...ctx.flags };
  for (const k of ['collector', 'port', 'task-name']) if (journal.options[k] !== undefined) flags[k] = journal.options[k];
  const saved = { ...ctx, flags };
  return withArchive(retained(paths, journal.from), from =>
    withArchive(retained(paths, journal.next.current), to => withProviderLocks(saved, journal.selection, async () => {
      result.active = identity(from.manifest);
      describe(result, inspectProviders(saved), journal.selection, to.manifest);
      return finish(saved, deps, paths, journal, from, to, result, true, history);
    })));
}

async function importHistory(paths, prior, target) {
  const state = readState(paths.home);
  for (const version of state?.previous ?? []) {
    if (prior.length >= 2) break;
    if (version === target.version || prior.some(item => item.version === version)) continue;
    const input = legacy(paths.home, version, state.releases[version]?.release_hash);
    if (!input) continue;
    await withArchive(input, pkg => {
      if (pkg.manifest.version !== version) invalid();
      retain(paths, pkg);
      prior.push(reference(pkg));
    });
  }
}

async function start(ctx, deps, paths, history, selection, from, to, result) {
  const f = ctx.flags;
  const id = randomUUID();
  const locations = inspectProviders(ctx).locations;
  const prior = [reference(from), ...(history?.previous ?? [])].filter(ref => !same(ref, to.manifest) &&
    (same(ref, from.manifest) || available(paths, ref)));
  mkdirSync(paths.store, { recursive: true, mode: 0o700 });
  if (!history) await importHistory(paths, prior, to.manifest);
  const next = { kind: 'client-history-v1', root: paths.root, current: reference(to), selection, locations, previous: prior.slice(0, 2) };
  const keep = [next.current, ...next.previous].map(ref => ref.sha256);
  const retire = history ? [history.current, ...history.previous].filter(ref => !keep.includes(ref.sha256)) : [];
  const journal = { kind: 'client-change-v1', id, action: ctx.args[0], phase: 'staged', selection,
    locations, options: { collector: f.collector, port: f.port, 'task-name': f['task-name'] },
    from: reference(from), next, retire };
  retain(paths, from);
  retain(paths, to);
  stagePackage(paths.root, id, from, to);
  publish(paths.pending, journal);
  result.details.recovery = journal.phase;
  return finish(ctx, deps, paths, journal, from, to, result, false, history);
}

function targetInput(ctx, paths, history, state) {
  const f = ctx.flags;
  if (ctx.args[0] !== 'rollback') {
    return f.bundle ? { bundle: resolve(ctx.cwd, f.bundle), bundleHash: f['bundle-hash'] }
      : { tarball: resolve(ctx.cwd, f.tarball), releaseHash: f['release-hash'] };
  }
  const version = f.to ?? (history ? history.previous[0]?.version : state?.previous[0]);
  const ref = history?.previous.find(x => x.version === version);
  if (ref && available(paths, ref)) return retained(paths, ref);
  if (!history && version && state?.previous.includes(version)) {
    const input = legacy(paths.home, version, state.releases[version]?.release_hash);
    if (input) return input;
  }
  fail('no-previous-release', 'No verified rollback archive for this version. Check client status for retained versions.');
}

async function operate(ctx, deps, paths, action, result) {
  const readOnly = ['status', 'doctor', 'plan'].includes(action);
  const history = readRecord(paths.history, 'client-history-v1');
  if (history) checkHistory(paths, history);
  const journal = readRecord(paths.pending, 'client-change-v1');
  const d = result.details;
  if (journal) {
    checkHistory(paths, journal.next);
    checkRef(journal.from);
    d.recovery = journal.phase;
    d.selection = journal.selection;
    d.transition = { from: identity(journal.from), to: identity(journal.next.current) };
    if (action !== 'recover') fail('pending-recovery', 'Run client recover with the original prefix and environment.');
    return recover(ctx, deps, paths, journal, result, history);
  }
  if (stat(paths.marker)) fail('pending-recovery', 'Another client home has unfinished work in this prefix. Recover it first.');
  const active = verifyPackage(paths.root).manifest;
  result.active = identity(active);
  const current = inspectProviders(ctx);
  const state = readState(paths.home);
  const existing = { codex: !!current.codex, claude: !!current.claude, collector: !!current.collector };
  describe(result, current, existing, active);
  if (readOnly && (readHomeLock(paths.home) || lockStat(paths.lock, 'cli-prefix', 'client-' + action) ||
      (current.locations.codex && lockStat(join(current.locations.codex, 'install.lock'), 'codex-install', 'client-' + action)))) {
    result.warnings.push({ reason: 'kordrun-locked', message: 'A lock is present. Wait for any active changes and recheck before applying.' });
  }
  if (history && !same(history.current, active)) fail('mixed-versions', 'The CLI changed outside client management. Restore the recorded CLI package first.');
  checkRemoved(ctx, history, current);
  for (const key of ['codex', 'claude']) {
    if (history?.selection[key] && history.locations[key] !== current.locations[key]) {
      fail('location-changed', 'Restore the original provider home before managing this client.');
    }
  }
  for (const path of Object.values(current.locations)) {
    if (pathWithin(path, paths.root) || pathWithin(path, paths.store)) invalid();
  }
  providerCheck(active, current);
  compatible(ctx, active);
  if (history) {
    d.rollback = history.previous.filter(ref => available(paths, ref)).map(ref => ref.version);
  } else if (state) {
    d.rollback = state.previous.filter(v => legacy(paths.home, v, state.releases[v]?.release_hash));
  }
  const previous = previousInput(ctx, paths, active, history, state);
  if (!previous) result.warnings.push({ reason: 'no-retained-tarball',
    message: 'No retained current CLI archive. Supply --previous-tarball and --previous-release-hash to change versions.' });
  if (current.legacy) result.warnings.push({ reason: 'codex-origin-unknown', message: 'Codex installation provenance was not recorded.' });
  if (['doctor', 'status', 'recover'].includes(action)) {
    const installed = { manifest: active, pkgRoot: paths.root, tarball: null };
    await verifyProviders(ctx, deps, existing, installed, history);
    d.compatibility = 'verified locally';
    result.outcome = 'checked';
    return result;
  }

  const selection = selectionFor(ctx, current);
  return withArchive(targetInput(ctx, paths, history, state), async to => {
    describe(result, current, selection, to.manifest);
    compatible(ctx, to.manifest);
    if (action !== 'rollback' && compareVersions(to.manifest.base_version, active.base_version) < 0) {
      fail('use-rollback', 'Use client rollback --to with a retained older version.');
    }
    const change = async from => {
      if (!same(from.manifest, active)) fail('release-mismatch', 'The previous package must match the installed CLI.');
      await preflightProviders(ctx, deps, selection, from, to);
      d.compatibility = 'verified locally';
      if (readOnly) {
        result.outcome = 'planned';
        return result;
      }
      return withProviderLocks(ctx, selection, async () => {
        verifyPackage(paths.root, { expectHash: active.release_hash });
        const locked = inspectProviders(ctx);
        if (!isDeepStrictEqual(current, locked)) fail('state-invalid', 'Provider state changed. Plan again.');
        checkRemoved(ctx, history, locked);
        await preflightProviders(ctx, deps, selection, from, to);
        if (!d.changes.length && history && isDeepStrictEqual(history.selection, selection) && previous && !current.legacy && available(paths, history.current)) {
          verifyCommand(paths.root, active, ctx.env);
          await verifyProviders(ctx, deps, selection, to, history);
          result.outcome = 'unchanged';
          return result;
        }
        return start(ctx, deps, paths, history, selection, from, to, result);
      });
    };
    if (same(to.manifest, active) && !ctx.flags['previous-tarball']) return change(to);
    if (!previous) missing();
    return withArchive(previous, change);
  });
}

export async function client(ctx, deps) {
  const result = newResult(ctx);
  result.details = { changes: [], rollback: [], recovery: null, compatibility: 'unknown',
    remote_compatibility: 'unknown', client_discovery: 'unknown' };
  try {
    const action = options(ctx);
    const home = homeOf(ctx).dir;
    const root = packageRoot(ctx);
    const paths = { home, root, lock: join(dirname(root), '.kordrun-client.lock'), store: join(home, 'client-packages'), history: join(home, 'client.json'),
      pending: join(home, 'client-pending.json'), marker: join(dirname(root), '.kordrun-pending.json') };
    if (pathWithin(home, root) || pathWithin(root, paths.store)) invalid();
    for (const path of [home, paths.store]) if (stat(path) && !stat(path).isDirectory()) invalid();
    const run = () => operate(ctx, deps, paths, action, result);
    if (['status', 'doctor', 'plan'].includes(action)) return await run();
    const lock = acquireOwnerLock({ file: paths.lock, kind: 'kordrun-client', label: 'CLI prefix' });
    if (!lock.held) throw lockError('cli-prefix', 'client-' + action, lock.report?.diagnostic);
    try {
      // A lost installation record can mean the entire home disappeared.
      // Refuse stranded live files before creating the home for its lock.
      if (!stat(home) && !stat(paths.marker)) checkRemoved(ctx, null, inspectProviders(ctx));
      mkdirSync(home, { recursive: true, mode: 0o700 });
      return await withHomeLock(home, 'client', run, 'client-' + action);
    } finally { lock.release(); }
  } catch (error) {
    const pending = result.details.recovery;
    const refusals = error.refusals ?? [toRefusal(error) ??
      { component: 'client', reason: 'client-failed', message: 'Client check failed. Verify the input, permissions and files (' + (error.code ?? 'unknown') + ').' },
    ];
    if (pending) result.next.push('Run kordrun client recover, using the trusted bootstrap with --prefix if the CLI is unavailable.');
    if (refusals.some(item => item.component === 'compat')) result.details.compatibility = 'incompatible';
    return refuse(result, refusals.map(({ component, reason, message, lock }) => ({
      component, reason, message, ...(lock && { lock: refusalLock(lock) }),
    })),
      pending ? EXIT.RESTORE_FAILED : exitForReason(refusals[0].reason));
  }
}
