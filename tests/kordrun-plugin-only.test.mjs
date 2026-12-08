// Step 7 repair round 3 (decision 010): audit store compatibility without a collector.
//
// Without a collector (check --no-collector, init --no-collector, or an installation whose state records no collector) the store the
// compatibility check looks at is the one the plugin runtime and `kordrun project` use: --data-dir where the command accepts it, otherwise the
// machine-local resolution (KORDRUN_AUDIT_HOME first; under the guard only the environment and an explicit machine file count). A candidate whose
// audit_layouts excludes the store's layout is refused with incompatible-audit-layout (component compat, exit 1) and nothing changes; no
// store, or no resolution, is no refusal; a resolution error is audit-store-unresolved (component compat, exit 1). The collector path is unchanged.
//
// Fixtures: the packed releases of tests/kordrun-fixtures.mjs (T1 = base, layouts [1]; T4 = layouts [2]), a temporary home, Claude directory
// and data directory per world, the file-backed fake scheduler. A platform value of 'win32' and of 'linux' is injected where no collector is used.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_EXIT, assertRefused, buildRelease, createWorld, packageRoot, runCli, suiteOf, tarballEntries, waitFor } from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('plugin-only audit store', { prebuild: ['base', 't4'] });

const WAIT = '25';
const PLATFORMS = ['win32', 'linux'];
const manifestOf = async name => JSON.parse((await tarballEntries(name)).get('kordrun-release.json').toString('utf8'));
const writeLayout = (world, version) => {
  mkdirSync(world.dataDir, { recursive: true });
  writeFileSync(join(world.dataDir, 'layout.json'), JSON.stringify({ layout_version: version }) + '\n');
};
const noScheduling = world => assert.deepEqual(world.calls().filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change was attempted');
const stateText = world => readFileSync(join(world.home, 'installation.json'), 'utf8');
const reasonsOf = result => [...(result.refusals ?? []), ...(result.warnings ?? [])].map(item => item.reason);

/** A plugin-only installation (init --no-collector) of `variant`; the store is the world's data directory through KORDRUN_AUDIT_HOME. */
async function pluginOnly(world, variant, platform) {
  const run = await runCli(world, await packageRoot(variant), world.initArgs('--no-collector'), { deps: { platform } });
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.components.collector ?? null, null, 'no collector component');
  assert.equal(world.stateFile().collector ?? null, null, 'the state records no collector');
  return run.result;
}

for (const platform of PLATFORMS) {
  test(`check <T4> --no-collector before init (${platform}): a layout 1 store at --data-dir is incompatible-audit-layout, exit 1, nothing changed; no store is exit 0`, { timeout: 300000 }, async t => {
    const world = await createWorld(t);
    const base = await packageRoot('base');
    const tgz = buildRelease('t4').tgz;
    const args = ['check', tgz, '--home', world.home, '--data-dir', world.dataDir, '--no-collector'];
    // No store yet: nothing to refuse.
    const none = await runCli(world, base, args, { deps: { platform } });
    assert.equal(none.code, CLI_EXIT.OK, none.text);
    assert.equal(none.result.outcome, 'checked');
    assert.equal(none.result.ok, true);
    // A layout 1 store: T4 declares only layout 2.
    writeLayout(world, 1);
    const before = world.snapshot();
    const run = await runCli(world, base, args, { deps: { platform } });
    assertRefused(run, 'incompatible-audit-layout', { component: 'compat' });
    assert.deepEqual(world.snapshot(), before, 'nothing changed');
    assert.equal(world.hasState(), false);
    assert.equal(existsSync(world.home), false, 'a refused check creates no home');
    noScheduling(world);
    // The same store is fine for a release that supports layout 1 (the check is about the candidate).
    const same = await runCli(world, base, ['check', buildRelease('base').tgz, '--home', world.home, '--data-dir', world.dataDir, '--no-collector'], { deps: { platform } });
    assert.equal(same.code, CLI_EXIT.OK, same.text);
  });

  test(`plugin-only installation (${platform}): check <T4> and update with the T4 CLI are refused for a layout 1 store from KORDRUN_AUDIT_HOME, and change nothing`, { timeout: 400000 }, async t => {
    const world = await createWorld(t);
    await pluginOnly(world, 'base', platform);
    writeLayout(world, 1);
    const before = world.snapshot();
    const state = stateText(world);
    const t4 = await packageRoot('t4');
    world.clearCalls();
    // check without --data-dir and without --no-collector: the installation has no collector, the store resolves through the environment.
    const checked = await runCli(world, t4, ['check', buildRelease('t4').tgz, '--home', world.home], { deps: { platform } });
    assertRefused(checked, 'incompatible-audit-layout', { component: 'compat' });
    const updated = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT], { deps: { platform } });
    assertRefused(updated, 'incompatible-audit-layout', { component: 'compat' });
    assert.deepEqual(world.snapshot(), before, 'nothing changed');
    assert.equal(stateText(world), state);
    assert.equal(world.stateFile().current, (await manifestOf('base')).version);
    noScheduling(world);
    // Without a store the same update is not refused for its layout.
    const free = await createWorld(t);
    await pluginOnly(free, 'base', platform);
    const ok = await runCli(free, t4, ['update', '--home', free.home, '--wait-seconds', WAIT], { deps: { platform } });
    assert.equal(ok.code, CLI_EXIT.OK, ok.text);
    assert.equal(free.stateFile().current, (await manifestOf('t4')).version);
  });
}

test('doctor reports an incompatible store for the active T4 release, and rollback to a retained release that excludes the store layout is refused', { timeout: 500000 }, async t => {
  const world = await createWorld(t);
  const baseManifest = await manifestOf('base'), t4Manifest = await manifestOf('t4');
  await pluginOnly(world, 'base', 'win32');
  const t4 = await packageRoot('t4');
  // No store yet, so T4 can be installed (update retains the base release).
  const updated = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(updated.code, CLI_EXIT.OK, updated.text);
  assert.equal(world.stateFile().current, t4Manifest.version);
  assert.deepEqual(world.stateFile().previous, [baseManifest.version]);
  // A layout 1 store appears: the active release (layout 2 only) no longer fits it, and doctor says so.
  writeLayout(world, 1);
  const before = world.snapshot();
  const state = stateText(world);
  const doctor = await runCli(world, t4, ['doctor', '--home', world.home]);
  // A problem of the installation is a warning, and doctor exits 1 when it has problems.
  assert.equal(doctor.code, CLI_EXIT.REFUSED, doctor.text);
  assert.ok((doctor.result.warnings ?? []).some(item => item.reason === 'incompatible-audit-layout'), 'doctor names the problem: ' + doctor.text);
  assert.deepEqual(world.snapshot(), before, 'doctor changes nothing');
  assert.equal(stateText(world), state);
  // A layout 2 store fits T4 but not the retained base release (layout 1 only): rollback is refused and changes nothing.
  writeLayout(world, 2);
  const stateBefore = stateText(world), snapshotBefore = world.snapshot();
  const back = await runCli(world, t4, ['rollback', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(back, 'incompatible-audit-layout', { component: 'compat' });
  assert.deepEqual(world.snapshot(), snapshotBefore, 'nothing changed');
  assert.equal(stateText(world), stateBefore);
  assert.equal(world.stateFile().current, t4Manifest.version);
});

test('a store resolution error is audit-store-unresolved (compat, exit 1) for check --no-collector and for update of a plugin-only installation', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const base = await packageRoot('base');
  const machine = join(world.dir, 'machine.json');
  writeFileSync(machine, '{ not valid json');
  // The guard counts the environment and an explicit machine file only; an invalid explicit file is a resolution error.
  const broken = { ...world.env, KORDRUN_MACHINE_FILE: machine };
  delete broken.KORDRUN_AUDIT_HOME;
  const before = world.snapshot();
  const checked = await runCli(world, base, ['check', buildRelease('t4').tgz, '--home', world.home, '--no-collector'], { env: broken });
  assertRefused(checked, 'audit-store-unresolved', { component: 'compat' });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(world.home), false);
  // An installed plugin-only home: update resolves the store at command time and refuses.
  await pluginOnly(world, 'base', 'win32');
  const installedBefore = world.snapshot();
  const state = stateText(world);
  const t4 = await packageRoot('t4');
  const updated = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT], { env: broken });
  assertRefused(updated, 'audit-store-unresolved', { component: 'compat' });
  assert.deepEqual(world.snapshot(), installedBefore);
  assert.equal(stateText(world), state);
});

test('a store conflict (KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME naming different stores) is audit-store-unresolved for a plugin-only installation: update and doctor', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  await pluginOnly(world, 'base', 'win32');
  const t4 = await packageRoot('t4');
  const other = join(world.dir, 'other-store');
  mkdirSync(other, { recursive: true });
  const conflict = { ...world.env, DAYFLOW_AUDIT_HOME: other };
  const before = world.snapshot();
  const state = stateText(world);
  const updated = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT], { env: conflict });
  assertRefused(updated, 'audit-store-unresolved', { component: 'compat' });
  const doctor = await runCli(world, await packageRoot('base'), ['doctor', '--home', world.home], { env: conflict });
  assert.equal(doctor.code, CLI_EXIT.REFUSED, doctor.text);
  assert.ok((doctor.result.warnings ?? []).some(item => item.reason === 'audit-store-unresolved'), doctor.text);
  assert.deepEqual(world.snapshot(), before);
  assert.equal(stateText(world), state);
});

test('the collector path is unchanged: with a collector the recorded data directory decides, and update with the T4 CLI is refused for its layout 1 store', { timeout: 500000 }, async t => {
  const world = await createWorld(t);
  const first = await runCli(world, await packageRoot('base'), world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  await waitFor(() => world.health(), { what: 'the collector' });
  assert.equal(JSON.parse(readFileSync(join(world.dataDir, 'layout.json'), 'utf8')).layout_version, 1, 'the collector created a layout 1 store');
  const before = world.snapshot();
  const state = stateText(world);
  const t4 = await packageRoot('t4');
  const checked = await runCli(world, t4, ['check', buildRelease('t4').tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assertRefused(checked, 'incompatible-audit-layout', { component: 'compat' });
  const updated = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(updated, 'incompatible-audit-layout', { component: 'compat' });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(stateText(world), state);
  assert.equal((await world.health()).collector_version, (await manifestOf('base')).collector.version, 'the collector keeps running');
});

flush();
