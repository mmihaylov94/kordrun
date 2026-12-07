// Step 7 (wave 2): crash recovery of the lifecycle commands (AC-13, crash children). A child process runs the real CLI with a
// checkpoint that exits the process (code 99) at one named step of the switch; the file-backed fake scheduler and the real
// collector supervisor keep their state across the crash. Then `kordrun recover` (or the next mutating command) must finish
// or restore the whole release (plugin, collector and the installation record) and leave no marker or leftover.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_EXIT, assertRefused, buildRelease, createWorld, packageRoot, runCli, runCliChild, sha256, tarballEntries, waitFor, suiteOf } from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('kordrun crash recovery', { prebuild: ['base', 't2'] });

const withHome = (world, ...args) => [...args, '--home', world.home];

const WAIT = '25';

const pluginHash = world => {
  const record = join(world.configHome, 'skills', 'kordrun', 'kordrun-install.json');
  return existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')).source_hash ?? null : null;
};
// The plugin staging folders and the retired copy live in the Claude configuration directory itself (stageArtifact), not under skills/.
const inConfigHome = (world, prefix) => (existsSync(world.configHome) ? readdirSync(world.configHome).filter(name => name.startsWith(prefix)) : []);
const retiredCopies = world => inConfigHome(world, '.kordrun-retired-');
const stagingFolders = world => inConfigHome(world, '.kordrun-install-');
const nothingLeft = world => {
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no switch marker');
  assert.equal(existsSync(join(world.installDir, 'app.old')), false, 'no app.old');
  assert.equal(existsSync(join(world.installDir, 'app.new')), false, 'no app.new');
  assert.deepEqual(retiredCopies(world), [], 'no retired plugin copy');
  assert.equal(world.stateFile().pending ?? null, null, 'no pending record');
};
const appHash = world => sha256(readFileSync(join(world.installDir, 'app', 'collector.mjs')));
const collectorHash = async name => sha256((await tarballEntries(name)).get('tools/workflow/collector.mjs'));
const versionOf = async name => JSON.parse((await tarballEntries(name)).get('kordrun-release.json').toString('utf8')).collector.version;
const pluginOf = async name => JSON.parse((await tarballEntries(name)).get('kordrun-release.json').toString('utf8')).plugin.source_hash;

async function installedBase(t) {
  const world = await createWorld(t);
  const first = await runCli(world, await packageRoot('base'), world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  return { world, first: first.result };
}

const updateArgs = world => ['update', '--home', world.home, '--wait-seconds', WAIT];
const recoverArgs = world => ['recover', '--home', world.home, '--wait-seconds', WAIT];

// What recovery must do per crash point of an update from T1 to T2 (see recoverPending in tools/cli/lifecycle.mjs): when the
// plugin and the collector files are both at the target the update is finished, otherwise both are put back.
const UPDATE_CRASHES = [
  { at: 'plugin-retired', outcome: 'recovered-restored', staging: true },
  { at: 'plugin-published', outcome: 'recovered-restored' },
  { at: 'collector-stopped', outcome: 'recovered-restored' },
  { at: 'app-renamed', outcome: 'recovered-restored' },
  { at: 'install-json-replaced', outcome: 'recovered-finished' },
  { at: 'collector-started', outcome: 'recovered-finished' },
];

for (const { at, outcome, staging: leavesStaging = false } of UPDATE_CRASHES) {
  test(`AC-13: an update that dies after ${at} is ${outcome === 'recovered-finished' ? 'finished' : 'restored'} by kordrun recover, whole release and nothing left behind`, { timeout: 400000 }, async t => {
    const { world, first } = await installedBase(t);
    const t2 = await packageRoot('t2');
    const crashed = await runCliChild(world, t2, updateArgs(world), { crashAt: at });
    assert.equal(crashed.crashed, true, 'the child died at the checkpoint: ' + crashed.text);
    assert.equal(crashed.exit, 99);
    const pending = world.stateFile().pending;
    assert.ok(pending, 'the pending record survived the crash');
    assert.equal(pending.action, 'update');
    assert.ok(pending.steps_done.includes(at), JSON.stringify(pending.steps_done));
    // A read-only command during the interruption does not repair and does not crash.
    const status = await runCli(world, t2, ['status', '--home', world.home]);
    assert.ok(status.result, status.text);
    assert.ok(world.stateFile().pending, 'status does not clear the pending record');
    if (leavesStaging) assert.ok(status.result.warnings.some(item => item.reason === 'leftover-staging'), 'status reports the staging folder: ' + JSON.stringify(status.result.warnings));

    const staging = stagingFolders(world);
    if (leavesStaging) assert.equal(staging.length, 1, 'a crash right after the old plugin was retired leaves the staged copy behind (not a vacuous check): ' + staging);
    else assert.deepEqual(staging, [], 'later crash points have published the staged copy');
    const recovered = await runCli(world, t2, recoverArgs(world));
    assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
    assert.equal(recovered.result.ok, true);
    assert.equal(recovered.result.outcome, outcome);
    // Decision 004: a staging folder the crash left behind is reported by name and never deleted (step 6 policy).
    assert.deepEqual(stagingFolders(world), staging, 'recovery does not delete a staging folder');
    for (const folder of staging) assert.ok(recovered.result.warnings.some(item => item.reason === 'leftover-staging' && item.message.includes(folder)), folder + ' is reported: ' + JSON.stringify(recovered.result.warnings));
    assert.deepEqual(recovered.result.recovered, { action: 'update', outcome });
    assert.ok(recovered.result.warnings.some(item => item.reason === 'stale-lock'), 'the dead process left a stale home lock that was taken over: ' + JSON.stringify(recovered.result.warnings));

    const finished = outcome === 'recovered-finished';
    const name = finished ? 't2' : 'base';
    const state = world.stateFile();
    assert.equal(state.current, finished ? recovered.result.cli.version : first.active.version);
    assert.equal(pluginHash(world), await pluginOf(name), 'the plugin of the ' + (finished ? 'new' : 'previous') + ' release');
    assert.equal(appHash(world), await collectorHash(name));
    assert.equal(world.installJson().version, await versionOf(name));
    const health = await waitFor(async () => { const value = await world.health(); return value?.collector_version === (await versionOf(name)) ? value : null; }, { what: 'the ' + name + ' collector to answer' });
    assert.equal(health.port, world.port);
    nothingLeft(world);
    assert.equal(world.taskNames().length, 1, 'one task: ' + world.taskNames());
    assert.equal(world.tasks()[world.taskNames()[0]].enabled, true);
    // The status afterwards is healthy and reports no interruption.
    const after = await runCli(world, t2, ['status', '--home', world.home]);
    assert.equal(after.code, CLI_EXIT.OK, after.text);
    assert.equal(after.result.ok, true);
  });
}

test('AC-13: any other mutating command first recovers an interrupted update, then stops with exit 1 and names the command to run again', { timeout: 400000 }, async t => {
  const { world } = await installedBase(t);
  const t2 = await packageRoot('t2');
  const crashed = await runCliChild(world, t2, updateArgs(world), { crashAt: 'collector-stopped' });
  assert.equal(crashed.crashed, true, crashed.text);
  const again = await runCli(world, t2, updateArgs(world));
  assert.equal(again.code, CLI_EXIT.REFUSED, again.text);
  assert.equal(again.result.ok, false);
  assert.ok(again.result.recovered, JSON.stringify(again.result));
  assert.ok(again.result.next.includes('kordrun update'), JSON.stringify(again.result.next));
  assert.equal(world.stateFile().pending ?? null, null, 'the interruption is resolved');
  nothingLeft(world);
  // Running it again now performs the update.
  const third = await runCli(world, t2, updateArgs(world));
  assert.equal(third.code, CLI_EXIT.OK, third.text);
  assert.equal(third.result.outcome, 'upgraded');
  assert.equal(world.installJson().version, await versionOf('t2'));
});

test('AC-13: an update that dies once the old collector has stopped does not leave the service dead: recover starts the previous collector again', { timeout: 400000 }, async t => {
  const { world, first } = await installedBase(t);
  const crashed = await runCliChild(world, await packageRoot('t2'), updateArgs(world), { crashAt: 'collector-stopped' });
  assert.equal(crashed.crashed, true, crashed.text);
  assert.equal(await world.health(), null, 'at the crash the old collector is stopped and no new one runs');
  const recovered = await runCli(world, await packageRoot('t2'), recoverArgs(world));
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  const health = await waitFor(() => world.health(), { what: 'a collector' });
  assert.equal(health.collector_version, first.components.collector.version);
});

// An interrupted init: the same release finishes the installation.
for (const at of ['plugin-published', 'app-renamed', 'install-json-replaced', 'collector-started']) {
  test(`AC-13: an init that dies after ${at} is finished by kordrun recover`, { timeout: 400000 }, async t => {
    const world = await createWorld(t);
    const base = await packageRoot('base');
    const crashed = await runCliChild(world, base, world.initArgs(), { crashAt: at });
    assert.equal(crashed.crashed, true, 'the child died at the checkpoint: ' + crashed.text);
    assert.ok(world.stateFile().pending, 'a pending record survived');
    assert.equal(world.stateFile().pending.action, 'init');
    const recovered = await runCli(world, base, recoverArgs(world));
    assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
    assert.equal(recovered.result.outcome, 'recovered-finished');
    assert.deepEqual(recovered.result.recovered, { action: 'init', outcome: 'recovered-finished' });
    const state = world.stateFile();
    assert.equal(state.current, buildRelease('base').version);
    assert.equal(pluginHash(world), await pluginOf('base'));
    assert.equal(world.installJson().version, await versionOf('base'));
    const health = await waitFor(() => world.health(), { what: 'the collector' });
    assert.equal(health.collector_version, await versionOf('base'));
    nothingLeft(world);
    assert.equal(world.taskNames().length, 1);
    const status = await runCli(world, base, ['status', '--home', world.home]);
    assert.equal(status.code, CLI_EXIT.OK, status.text);
  });
}

test('AC-13: recover with nothing to recover changes nothing and exits 0', { timeout: 300000 }, async t => {
  const { world } = await installedBase(t);
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), recoverArgs(world));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'unchanged');
  assert.equal(run.result.recovered, null);
  assert.deepEqual(run.result.changed, []);
  const after = world.snapshot();
  assert.deepEqual({ ...after, home: undefined }, { ...before, home: undefined }, 'only the home lock file may have moved');
});

// ---------------------------------------------------------------------------------------------------------------------
// Recovery first (decision of D010): every mutating command recovers a pending record before it does anything else, stops
// with recovered-* (exit 1) and names the command to run again; the reduced preflight still enforces the guard.
// ---------------------------------------------------------------------------------------------------------------------
async function interruptedUpdate(t, at = 'collector-stopped') {
  const { world, first } = await installedBase(t);
  const t2 = await packageRoot('t2');
  const crashed = await runCliChild(world, t2, updateArgs(world), { crashAt: at });
  assert.equal(crashed.crashed, true, crashed.text);
  assert.ok(world.stateFile().pending, 'a pending record survived');
  return { world, first, t2 };
}

test('recovery first: init with a pending update recovers it, stops with recovered-restored (exit 1) and names the rerun', { timeout: 400000 }, async t => {
  const { world, first, t2 } = await interruptedUpdate(t);
  const run = await runCli(world, t2, world.initArgs());
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.equal(run.result.outcome, 'recovered-restored');
  assert.deepEqual(run.result.recovered, { action: 'update', outcome: 'recovered-restored' });
  assert.ok(run.result.next.includes('kordrun init'), JSON.stringify(run.result.next));
  assert.equal(world.stateFile().current, first.active.version);
  nothingLeft(world);
  // The rerun is now the init of a T2 CLI over an active T1: use-update, not a crash or a half state.
  const again = await runCli(world, t2, world.initArgs());
  assert.equal(again.code, CLI_EXIT.REFUSED, again.text);
  assert.ok(again.result.refusals.some(item => item.reason === 'use-update'), JSON.stringify(again.result.refusals));
});

test('recovery first: rollback with a pending rollback recovers it, stops with recovered-* (exit 1) and names the rerun', { timeout: 500000 }, async t => {
  const { world, first } = await installedBase(t);
  const t2 = await packageRoot('t2');
  const up = await runCli(world, t2, updateArgs(world));
  assert.equal(up.code, CLI_EXIT.OK, up.text);
  const crashed = await runCliChild(world, t2, ['rollback', '--home', world.home, '--wait-seconds', WAIT], { crashAt: 'collector-stopped' });
  assert.equal(crashed.crashed, true, crashed.text);
  assert.equal(world.stateFile().pending.action, 'rollback');
  const run = await runCli(world, t2, ['rollback', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.match(run.result.outcome, /^recovered-(restored|finished)$/);
  assert.equal(run.result.recovered.action, 'rollback');
  assert.ok(run.result.next.includes('kordrun rollback'), JSON.stringify(run.result.next));
  assert.equal(world.stateFile().pending ?? null, null);
  nothingLeft(world);
  // The recovered state is consistent: the plugin, collector and record agree on one release (T2 when restored, T1 when finished).
  const current = world.stateFile().current;
  const name = current === first.active.version ? 'base' : 't2';
  assert.equal(pluginHash(world), await pluginOf(name));
  assert.equal(world.installJson().version, await versionOf(name));
  // Running it again performs the rollback (or has nothing to roll back to when it already finished).
  const again = await runCli(world, t2, ['rollback', '--home', world.home, '--wait-seconds', WAIT]);
  if (name === 't2') {
    assert.equal(again.code, CLI_EXIT.OK, again.text);
    assert.equal(again.result.outcome, 'rolled-back');
    assert.equal(world.stateFile().current, first.active.version);
  } else {
    assert.equal(again.code, CLI_EXIT.REFUSED, again.text);
  }
});

test('recovery first: remove with a pending update recovers it first and stops (exit 1); the installation is intact until the rerun removes it', { timeout: 400000 }, async t => {
  const { world, t2 } = await interruptedUpdate(t, 'plugin-published');
  const run = await runCli(world, t2, withHome(world, 'remove'));
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.match(run.result.outcome, /^recovered-(restored|finished)$/);
  assert.equal(run.result.recovered.action, 'update');
  assert.ok(run.result.next.includes('kordrun remove'), JSON.stringify(run.result.next));
  assert.equal(world.hasState(), true, 'nothing was removed by the recovering run');
  assert.equal(world.taskNames().length, 1);
  nothingLeft(world);
  const again = await runCli(world, t2, withHome(world, 'remove'));
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.outcome, 'removed');
  assert.equal(world.taskNames().length, 0);
});

test('recovery first: the reduced preflight still refuses a guard violation while a record is pending, and recovers nothing', { timeout: 500000 }, async t => {
  const { world, t2 } = await interruptedUpdate(t, 'plugin-published');
  const pendingBefore = JSON.stringify(world.stateFile().pending);
  const before = world.snapshot();
  world.clearCalls();
  const realClaude = join(world.profile, '.claude'); // the account's real ~/.claude as the guard sees it in this run
  const cases = [
    { args: world.initArgs('--config-home', realClaude), reason: 'guard-default-location', component: 'guard' },
    { args: world.initArgs('--port', '4319'), reason: 'guard-port', component: 'guard' },
    { args: world.initArgs('--task-name', 'DayflowTokenCollector'), reason: 'guard-task-name', component: 'guard' },
    { args: ['remove', '--home', join(world.profile, '.claude', 'kordrun-home')], reason: 'guard-default-location', component: 'guard' },
  ];
  for (const { args, reason, component } of cases) {
    const run = await runCli(world, t2, args);
    assertRefused(run, reason, { component });
    assert.equal(run.result.recovered, null, 'a guard refusal recovers nothing: ' + args.join(' '));
  }
  assert.equal(JSON.stringify(world.stateFile().pending), pendingBefore, 'the pending record is untouched');
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(world.ops(), [], 'no scheduler change was made');
  // The normal path still recovers.
  const recovered = await runCli(world, t2, recoverArgs(world));
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  nothingLeft(world);
});

flush();
