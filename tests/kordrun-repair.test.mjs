// Step 7 repair round 1 (decision 005): tests for the review findings MA1 to MA4 and m1 to m7, m10. They run the CLI of a
// packed release against isolated fixtures (a file-backed fake Task Scheduler and the real collector supervisor on a free
// port, temporary home, Claude directory, install and data directories). Nothing here reaches a real scheduled task, a real
// port or the user's profile.
//
// Finding map:
//   MA1  a fault in the window after the collector was stopped never ends as "nothing changed" with a dead collector
//   MA2  install/home/data/Claude directory overlap is refused by init; remove refuses a recursive delete over foreign data
//   MA3  check runs the plugin, collector and hook inspection of init/update against the candidate and changes nothing
//   MA4  a 1.0.0+ install is not reported as an edited app (app_changed null and the "predates F-05" note)
//   m1   checkTarball binds compat and collector_version; check --release-hash
//   m2   init after a collector failure: exit 4, plugin kept, state recorded, collector-install-failed
//   m3   no absolute path in refusal and warning messages
//   m4   update/rollback preflight: hook mismatch, legacy task, git checkout
//   m5   init --tarball of another release is refused before any change
//   m6   report --data-dir is a usage error
//   m7   verify --tarball honors --release-hash
//   m10  the recovery restore prunes the candidate release
// Repair round 2 (decision 007):
//   B1   the install directory may lie inside the home (default layout); equal/containing the home or equal to a home entry stays refused
//   n1   the MA1 checkpoint tests pin exit 5 and a finished recovery; a marker path that is not a file is refused before any change
//   n2   a recovery or restore enables the task of a collector that already answers
//   n3   a thrown first install is exit 6 with collector-install-failed and kordrun recover
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import {
  CLI_EXIT, HEX64, assertRefused, buildRelease, createWorld, importProduct, packageRoot, readJson, rewriteTarball, runCli, runCliChild, snapshotTree,
  tarballEntries, waitFor, suiteOf
} from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('repair round 1', { prebuild: ['base', 't2'] });

const WAIT = '25';
const MANIFEST = 'kordrun-release.json';
const withHome = (world, ...args) => [...args, '--home', world.home];
const updateArgs = (world, wait = WAIT) => ['update', '--home', world.home, '--wait-seconds', wait];
const manifestOf = async name => JSON.parse((await tarballEntries(name)).get(MANIFEST).toString('utf8'));
const pluginFolder = world => join(world.configHome, 'skills', 'kordrun');
const withFlag = (args, flag, value) => {
  const copy = [...args];
  const index = copy.indexOf(flag);
  assert.ok(index >= 0, flag + ' is part of the standard arguments');
  copy[index + 1] = value;
  return copy;
};

async function installed(t, from = 'base', extra = []) {
  const world = await createWorld(t);
  const pkg = await packageRoot(from);
  const first = await runCli(world, pkg, world.initArgs(...extra));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  return { world, pkg, first: first.result };
}
const noScheduling = world => assert.deepEqual(world.calls().filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change was attempted');
const reasons = result => [...(result.refusals ?? []), ...(result.warnings ?? [])].map(item => item.reason);
// A message must never carry a path of the machine (m3): a drive path, a home folder, or any folder of this run.
function assertNoPaths(world, result, label) {
  const forms = [world.dir, world.dir.replace(/\\/g, '/'), world.dir.replace(/\//g, '\\')];
  for (const item of [...(result.refusals ?? []), ...(result.warnings ?? [])]) {
    for (const form of forms) assert.ok(!item.message.toLowerCase().includes(form.toLowerCase()), label + ': ' + item.reason + ' names a folder of this run: ' + item.message);
    assert.doesNotMatch(item.message, /[A-Za-z]:[\\/]/, label + ': ' + item.reason + ' carries a drive path: ' + item.message);
    assert.doesNotMatch(item.message, /(^|[\s"'(])\/(?:home|Users|tmp|var|private)\//, label + ': ' + item.reason + ' carries a POSIX path: ' + item.message);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// MA1: a fault anywhere after the old collector was stopped
// ---------------------------------------------------------------------------------------------------------------------
for (const step of ['collector-stopped', 'install-json-replaced', 'collector-started']) {
  test(`MA1/n1: an exception after ${step} (the collector is already stopped) is restored with exit 5, the previous collector runs and nothing is left to recover`, { timeout: 400000 }, async t => {
    const { world, first } = await installed(t);
    const t1Collector = (await manifestOf('base')).collector.version;
    const t2 = await packageRoot('t2');
    const checkpoint = name => { if (name === step) throw new Error('injected fault after ' + name); };
    const run = await runCli(world, t2, updateArgs(world, '4'), { checkpoint, deps: { restoreWaitMs: 25000 } });
    // The restore verified the previous collector healthy: exactly exit 5, a finished restore (no pending record, marker or failed copy).
    assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
    assert.equal(run.result.outcome, 'restored');
    assert.ok(!run.result.refusals.some(item => /nothing changed/i.test(item.message)), 'a half-switched collector is not described as unchanged: ' + JSON.stringify(run.result.refusals));
    const state = world.stateFile();
    assert.equal(state.pending ?? null, null);
    assert.equal(state.current, first.active.version);
    await assertPreviousHealthy(world, t1Collector);
    for (const leftover of ['install.previous.json', 'app.failed']) assert.equal(existsSync(join(world.installDir, leftover)), false, leftover + ' is gone');
    // Recovery has nothing left to do and changes nothing.
    const snapshot = world.snapshot();
    world.clearCalls();
    const recovered = await runCli(world, t2, ['recover', '--home', world.home, '--wait-seconds', WAIT]);
    assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
    assert.equal(recovered.result.recovered ?? null, null, 'nothing to recover');
    assert.deepEqual(world.snapshot(), snapshot);
    assert.equal((await world.health()).collector_version, t1Collector);
  });
}

// The switch window with faults the checkpoints cannot express: a failed scheduler step and a folder that cannot be cleared. Each test pins its
// exit: 5 where the restore verified the previous collector healthy, 6 where the restore failed too (pending record kept, kordrun recover).
async function assertPreviousHealthy(world, version) {
  await waitFor(async () => (await world.health())?.collector_version === version, { what: 'the previous collector' });
  assert.equal(world.installJson().version, version, 'install.json is the previous one');
  assert.equal(world.taskNames().length, 1);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true, 'the task is enabled again');
}

test('MA1: a scheduler step that throws during the switch is restored (exit 5) with the previous collector healthy', { timeout: 400000 }, async t => {
  const { world, first } = await installed(t);
  const previous = (await manifestOf('base')).collector.version;
  const t2 = await packageRoot('t2');
  world.fault('create', 1); // the switch cannot create the new task; the restore creates the previous one
  const run = await runCli(world, t2, updateArgs(world, '4'), { deps: { restoreWaitMs: 25000 } });
  assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
  assert.equal(run.result.outcome, 'restored');
  assert.equal(world.stateFile().pending ?? null, null);
  assert.equal(world.stateFile().current, first.active.version);
  await assertPreviousHealthy(world, previous);
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no marker is left');
});

test('MA1: a switch fault and a failing restore end in exit 6 with the pending record, and kordrun recover restores the previous collector', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const previous = (await manifestOf('base')).collector.version;
  const t2 = await packageRoot('t2');
  world.fault('create', 1);
  world.fault('enable', 1); // the restore cannot enable the previous task either
  const run = await runCli(world, t2, updateArgs(world, '4'), { deps: { restoreWaitMs: 3000 } });
  assert.equal(run.code, CLI_EXIT.RESTORE_FAILED, run.text);
  assert.equal(run.result.outcome, 'restore-failed');
  assert.ok(world.stateFile().pending, 'the pending record is kept');
  assert.ok(run.result.next.includes('kordrun recover'), JSON.stringify(run.result.next));
  assert.ok(!run.result.refusals.some(item => /nothing changed/i.test(item.message)), JSON.stringify(run.result.refusals));
  world.clearFaults();
  const recovered = await runCli(world, t2, ['recover', '--home', world.home, '--wait-seconds', WAIT], { deps: { restoreWaitMs: 25000 } });
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  assert.equal(world.stateFile().pending ?? null, null);
  await assertPreviousHealthy(world, previous);
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no marker is left');
});

test('MA1/n1: a switch marker path that is not a regular file is refused before any change, with the collector running and a way forward', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const previous = (await manifestOf('base')).collector.version;
  const t2 = await packageRoot('t2');
  const marker = join(world.installDir, 'install.previous.json');
  mkdirSync(marker);
  const before = world.snapshot();
  world.clearCalls();
  const run = await runCli(world, t2, updateArgs(world, '4'));
  assertRefused(run, 'marker-not-file'); // exit 1, outcome refused (decision 007, D029)
  assert.equal(run.result.outcome, 'refused');
  assert.ok(run.result.refusals.every(item => item.message.length > 0));
  // Before any change: no scheduler change (nothing was disabled or stopped), no file changed, the collector keeps running.
  assert.deepEqual(world.snapshot(), before);
  noScheduling(world);
  assert.equal(world.stateFile().pending ?? null, null);
  await assertPreviousHealthy(world, previous);
  assert.equal(existsSync(marker), true, 'the foreign folder was not touched');
  // With the folder gone the same update works.
  rmSync(marker, { recursive: true });
  const again = await runCli(world, t2, updateArgs(world));
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.outcome, 'upgraded');
});

test('MA1: a folder that cannot be cleared after the stop (EBUSY on app.old) is restored with exit 5', { timeout: 400000, skip: process.platform !== 'win32' && 'a process cwd locks a folder only on Windows' }, async t => {
  const { world } = await installed(t);
  const previous = (await manifestOf('base')).collector.version;
  const t2 = await packageRoot('t2');
  let holder = null;
  // A process of this test whose working directory is app.old keeps Windows from removing or renaming that folder.
  const checkpoint = name => {
    if (name !== 'collector-stopped') return;
    const old = join(world.installDir, 'app.old');
    mkdirSync(old, { recursive: true });
    const ready = join(world.dir, 'holder-ready');
    holder = spawn(process.execPath, ['-e', "require('node:fs').writeFileSync(process.argv[1], 'ready'); setInterval(() => {}, 1000)", ready], { cwd: old, stdio: 'ignore', windowsHide: true });
    holder.on('error', () => {});
    // The folder is locked once the process runs: wait for its ready file before the switch goes on (the cwd handle is taken at start).
    for (let waited = 0; !existsSync(ready) && waited < 15000; waited += 50) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  };
  try {
    const run = await runCli(world, t2, updateArgs(world, '4'), { checkpoint, deps: { restoreWaitMs: 25000 } });
    assert.ok(holder?.pid, 'the folder holder started');
    assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
    assert.equal(world.stateFile().pending ?? null, null);
    await assertPreviousHealthy(world, previous);
    assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no marker is left');
  } finally {
    if (holder?.pid) try { holder.kill(); } catch { /* gone */ }
  }
});

test('MA1: an exception in the first collector install (initForward) after the plugin was installed is exit 6 with kordrun recover, and recover finishes init', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const base = await packageRoot('base');
  const checkpoint = name => { if (name === 'app-renamed') throw new Error('injected fault after ' + name); };
  const run = await runCli(world, base, world.initArgs(), { checkpoint });
  assert.equal(run.code, CLI_EXIT.RESTORE_FAILED, run.text);
  assert.equal(run.result.outcome, 'restore-failed');
  assert.ok(world.stateFile().pending, 'the pending record is kept');
  assert.ok(run.result.next.includes('kordrun recover'), JSON.stringify(run.result.next));
  assert.ok(run.result.refusals.some(item => item.reason === 'collector-install-failed'), JSON.stringify(run.result.refusals));
  assert.ok(existsSync(pluginFolder(world)), 'the plugin stays installed');
  const again = await runCli(world, base, ['recover', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  const health = await waitFor(() => world.health(), { what: 'the collector' });
  assert.equal(health.collector_version, (await manifestOf('base')).collector.version);
  assert.equal(world.stateFile().pending ?? null, null);
});

test('MA1/n3: an exception after install.json was written in the first collector install is exit 6 with kordrun recover, and recover finishes init', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const base = await packageRoot('base');
  const checkpoint = name => { if (name === 'install-json-replaced') throw new Error('injected fault after ' + name); };
  const run = await runCli(world, base, world.initArgs(), { checkpoint });
  assert.equal(run.code, CLI_EXIT.RESTORE_FAILED, run.text);
  assert.equal(world.hasState(), true, 'the installation record exists');
  assert.ok(world.stateFile().pending, 'the pending record is kept');
  assert.deepEqual(run.result.next, ['kordrun recover']);
  assert.ok(run.result.refusals.some(item => item.reason === 'collector-install-failed'), JSON.stringify(run.result.refusals));
  assert.equal(run.result.components.collector.state, 'install-failed');
  const again = await runCli(world, base, ['recover', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  const health = await waitFor(() => world.health(), { what: 'the collector' });
  assert.equal(health.collector_version, (await manifestOf('base')).collector.version);
  assert.equal(world.stateFile().pending ?? null, null);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true);
});

// n2: the switch disabled the task and then a thrown error (here: the probe of the stop) left the OLD collector alive and healthy. The
// verification that follows must enable the task of its own again, even though the collector already answers.
test('n2: after a fault between "task disabled" and "collector stopped" the previous collector is alive and its task is enabled again', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const previous = (await manifestOf('base')).collector.version;
  const before = await waitFor(() => world.health(), { what: 'the first collector' });
  const t2 = await packageRoot('t2');
  const { probeHealth } = await importProduct('tools/workflow/collector.mjs');
  let thrown = 0;
  const probe = async (port, options) => {
    const task = Object.values(world.tasks())[0];
    if (thrown === 0 && task && task.enabled === false) { thrown += 1; throw new Error('injected probe fault while the task is disabled'); }
    return probeHealth(port, options);
  };
  const run = await runCli(world, t2, updateArgs(world, '4'), { deps: { probe, restoreWaitMs: 25000 } });
  assert.equal(thrown, 1, 'the fault was injected once, after the task was disabled');
  assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
  assert.equal(world.stateFile().pending ?? null, null);
  const after = await waitFor(() => world.health(), { what: 'the previous collector' });
  assert.equal(after.collector_version, previous);
  assert.equal(after.instance_id, before.instance_id, 'the collector was never stopped');
  assert.equal(world.taskNames().length, 1);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true, 'the task is enabled again');
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// MA2: directory overlap
// ---------------------------------------------------------------------------------------------------------------------
test('MA2: init refuses an install directory that equals or contains the home, the data directory or the Claude directory, or lies inside the data or Claude directory', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const outer = join(world.dir, 'outer');
  const cases = [
    ['install = home', withFlag(world.initArgs(), '--install-dir', world.home)],
    ['install = data', withFlag(world.initArgs(), '--install-dir', world.dataDir)],
    ['install inside data', withFlag(world.initArgs(), '--install-dir', join(world.dataDir, 'collector'))],
    ['install = Claude directory', withFlag(world.initArgs(), '--install-dir', world.configHome)],
    ['install inside Claude directory', withFlag(world.initArgs(), '--install-dir', join(world.configHome, 'collector'))],
    ['install contains data', withFlag(withFlag(world.initArgs(), '--install-dir', outer), '--data-dir', join(outer, 'data'))],
    ['install contains the Claude directory', withFlag(withFlag(world.initArgs(), '--install-dir', outer), '--config-home', join(outer, 'claude'))],
    ['install contains the home', withFlag(withFlag(world.initArgs(), '--install-dir', outer), '--home', join(outer, 'home'))],
  ];
  const before = world.snapshot();
  for (const [label, args] of cases) {
    const run = await runCli(world, pkg, args);
    assertRefused(run, 'collector-location-overlap');
    assert.deepEqual(world.snapshot(), before, label + ': nothing changed');
    assert.equal(world.hasState(), false, label + ': no state');
    assertNoPaths(world, run.result, label);
  }
  noScheduling(world);
  assert.equal(existsSync(outer), false);
  assert.equal(existsSync(world.home), false, 'a refused preflight creates no home');
});

// B1 (decision 007): the default Windows layout keeps the collector INSIDE the home (home H, install H\collector, data H\agent-audit). Only an
// install directory that equals or contains the home, or equals one of the home's own entries, overlaps it.
test('MA2/B1: init, check and remove accept the default layout with the install and data directories inside the home', { timeout: 500000 }, async t => {
  // The world is bound to the default shape: install <home>/collector, data <home>/agent-audit (scheduler, environment and arguments).
  const world = await createWorld(t, { layout: 'default' });
  const pkg = await packageRoot('base');
  const { installDir, dataDir } = world;
  assert.equal(installDir, join(world.home, 'collector'));
  assert.equal(dataDir, join(world.home, 'agent-audit'));
  const layout = world.initArgs();
  const checked = await runCli(world, pkg, ['check', buildRelease('base').tgz, '--home', world.home, '--data-dir', dataDir, '--install-dir', installDir, '--task-name', world.taskBase, '--port', String(world.port)]);
  assert.equal(checked.code, CLI_EXIT.OK, 'check before init: ' + checked.text);
  const init = await runCli(world, pkg, layout);
  assert.equal(init.code, CLI_EXIT.OK, 'init: ' + init.text);
  assert.equal(init.result.components.collector.healthy, true);
  assert.equal(existsSync(join(installDir, 'install.json')), true);
  assert.equal(world.stateFile().collector.install_dir.toLowerCase(), installDir.toLowerCase());
  const again = await runCli(world, pkg, ['check', buildRelease('base').tgz, '--home', world.home]);
  assert.equal(again.code, CLI_EXIT.OK, 'check of the installed home: ' + again.text);
  const removed = await runCli(world, pkg, withHome(world, 'remove'));
  assert.equal(removed.code, CLI_EXIT.OK, 'remove: ' + removed.text);
  assert.equal(existsSync(installDir), false, 'the install directory is removed');
  assert.equal(world.taskNames().length, 0);
  assert.equal(existsSync(join(dataDir, 'layout.json')), true, 'the audit data next to it is untouched');
  assert.equal(existsSync(world.home), true, 'the home itself is not removed with the install directory');
});

test('MA2/B1: an install directory that equals one of the home entries (releases, installation.json, kordrun.lock) is refused with nothing changed', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const before = world.snapshot();
  for (const entry of ['releases', 'installation.json', 'kordrun.lock']) {
    const run = await runCli(world, pkg, withFlag(world.initArgs(), '--install-dir', join(world.home, entry)));
    assertRefused(run, 'collector-location-overlap');
    assert.deepEqual(world.snapshot(), before, entry + ': nothing changed');
    assertNoPaths(world, run.result, entry);
  }
  noScheduling(world);
  assert.equal(existsSync(world.home), false, 'a refused preflight creates no home');
});

test('MA2: the data directory inside the Kordrun home stays allowed', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const dataInHome = join(world.home, 'audit-data');
  world.env.KORDRUN_AUDIT_HOME = dataInHome;
  const run = await runCli(world, await packageRoot('base'), withFlag(world.initArgs(), '--data-dir', dataInHome));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
});

test('MA2: remove refuses a recursive delete of an install directory that holds the audit data or the installation record, and keeps them', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  for (const planted of ['layout.json', 'installation.json']) {
    const file = join(world.installDir, planted);
    writeFileSync(file, planted === 'layout.json' ? '{"layout_version":1}\n' : '{}\n');
    const run = await runCli(world, pkg, withHome(world, 'remove'));
    assert.equal(run.code, CLI_EXIT.REFUSED, planted + ': ' + run.text);
    assert.equal(run.result.ok, false);
    assert.ok(run.result.refusals.length > 0, planted);
    assert.equal(readFileSync(file, 'utf8').length > 0, true, planted + ' survived the refused remove');
    assert.equal(existsSync(join(world.dataDir, 'layout.json')), true, 'the real data directory is intact');
    assert.equal(world.hasState(), true, 'the installation record is intact');
    rmSync(file);
  }
  // With the foreign file gone the same command works: the refusal did not leave a half removal behind.
  const removed = await runCli(world, pkg, withHome(world, 'remove'));
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(world.taskNames().length, 0);
  assert.equal(existsSync(join(world.dataDir, 'layout.json')), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// MA3: check inspects the installation like init and update
// ---------------------------------------------------------------------------------------------------------------------
test('MA3: check refuses an edited, unmanaged plugin copy of an installed home (plugin-unmanaged-version) and changes nothing', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  writeFileSync(join(pluginFolder(world), 'EXTRA.md'), 'added by hand\n');
  const before = world.snapshot();
  world.clearCalls();
  const run = await runCli(world, pkg, ['check', buildRelease('t2').tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.ok(run.result.refusals.some(item => item.component === 'plugin'), JSON.stringify(run.result.refusals));
  assert.deepEqual(world.snapshot(), before);
  noScheduling(world);
});

test('MA3: check refuses a schema 1 (legacy) plugin before npm install, in a home that is not installed, and changes nothing', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const target = pluginFolder(world);
  const text = '# Legacy task\n';
  const { sha256 } = await import('./kordrun-fixtures.mjs');
  mkdirSync(join(target, '.claude-plugin'), { recursive: true });
  mkdirSync(join(target, 'skills', 'task'), { recursive: true });
  writeFileSync(join(target, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'kordrun', version: '0.2.0-dev.0.2c26b796b737' }, null, 2) + '\n');
  writeFileSync(join(target, 'skills', 'task', 'SKILL.md'), text);
  writeFileSync(join(target, 'kordrun-install.json'), JSON.stringify({ owner: 'kordrun', schema_version: 1, source_hash: '2c26b796b737'.padEnd(64, '0'), version: '0.2.0-dev.0.2c26b796b737',
    files: { '.claude-plugin/plugin.json': sha256(readFileSync(join(target, '.claude-plugin', 'plugin.json'))), 'skills/task/SKILL.md': sha256(text) } }, null, 2) + '\n');
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), ['check', buildRelease('base').tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.ok(run.result.refusals.some(item => item.component === 'plugin'), JSON.stringify(run.result.refusals));
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.hasState(), false);
  assert.equal(existsSync(world.home), false, 'a refused check creates no home');
  noScheduling(world);
});

test('MA3: check refuses a collector install of an unsupported schema and a hook that would not find the data, and changes nothing', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const tgz = buildRelease('base').tgz;
  mkdirSync(world.installDir, { recursive: true });
  writeFileSync(join(world.installDir, 'install.json'), JSON.stringify({ schema: 2, version: '1.1.0+000000000000' }));
  const before = world.snapshot();
  const schema = await runCli(world, pkg, ['check', tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assertRefused(schema, 'collector-install-schema-unsupported', { component: 'compat' });
  assert.deepEqual(world.snapshot(), before);
  rmSync(join(world.installDir, 'install.json'));
  rmSync(world.installDir, { recursive: true, force: true });
  // The hook (KORDRUN_AUDIT_HOME) points elsewhere than the data directory the check was asked about.
  const mismatch = await runCli(world, pkg, ['check', tgz, '--home', world.home, '--data-dir', join(world.dir, 'another-data')], { env: { ...world.env, KORDRUN_AUDIT_HOME: world.dataDir } });
  assertRefused(mismatch, 'collector-hook-mismatch');
  assertNoPaths(world, mismatch.result, 'hook mismatch');
  assert.equal(existsSync(world.home), false);
  noScheduling(world);
});

test('MA3: check of a compatible release on a clean world passes and still changes nothing', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), ['check', buildRelease('base').tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(world.home), false);
  noScheduling(world);
});

// ---------------------------------------------------------------------------------------------------------------------
// MA4: a 1.0.0+ collector install predates F-05
// ---------------------------------------------------------------------------------------------------------------------
test('MA4: status of a 1.0.0+ install reports app_changed null and the predates-F-05 note, not a false version-mismatch', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const stopped = await runCli(world, pkg, withHome(world, 'service', 'stop'));
  assert.equal(stopped.code, CLI_EXIT.OK, stopped.text);
  await waitFor(async () => (await world.health()) === null, { what: 'the collector to stop' });
  const record = world.installJson();
  writeFileSync(join(world.installDir, 'install.json'), JSON.stringify({ ...record, version: '1.0.0+000000000000' }, null, 2) + '\n');
  const status = await runCli(world, pkg, withHome(world, 'status'));
  const collector = status.result.details.collector;
  assert.equal(collector.installed_version, '1.0.0+000000000000');
  assert.equal(collector.app_changed, null, 'not checked, not "changed"');
  const notes = JSON.stringify(collector.notes);
  assert.match(notes, /predates the F-05 version identity/i);
  assert.doesNotMatch(notes, /version-mismatch|edited|missing from app/i);
});

// ---------------------------------------------------------------------------------------------------------------------
// m1: the manifest fields bound into the release hash; check --release-hash
// ---------------------------------------------------------------------------------------------------------------------
const { checkTarball } = await importProduct('tools/cli/tar.mjs');
const TAMPER_REASONS = new Set(['release-mismatch', 'content-changed', 'release-manifest-invalid']);
const tampered = async (t, label, edit) => {
  const dir = tempDir(t, 'kordrun-repair-');
  return rewriteTarball(await tarballEntries('base'), join(dir, label + '.tgz'), map => {
    const manifest = JSON.parse(map.get(MANIFEST).toString('utf8'));
    edit(manifest);
    map.set(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
    return map;
  });
};
const refusedTarball = file => assert.throws(() => checkTarball(file), error => {
  assert.ok(TAMPER_REASONS.has(error.reason), error.reason + ': ' + error.message);
  assert.equal(error.component, 'release');
  return true;
});

test('m1: checkTarball refuses a manifest whose compat was edited (an audit layout the release never declared)', async t => {
  refusedTarball(await tampered(t, 'compat-layouts', manifest => { manifest.compat.audit_layouts = [...manifest.compat.audit_layouts, 2]; }));
  refusedTarball(await tampered(t, 'compat-node', manifest => { manifest.compat.node_min = 18; }));
  refusedTarball(await tampered(t, 'compat-collector', manifest => { manifest.compat.collector_install_schema = 2; }));
});

test('m1: checkTarball refuses a manifest whose collector version was edited, even when every file hash still matches', async t => {
  refusedTarball(await tampered(t, 'collector-version', manifest => { manifest.collector.version = '1.1.0+' + '0'.repeat(12); }));
  refusedTarball(await tampered(t, 'collector-files', manifest => { manifest.collector.files['collector.mjs'] = 'a'.repeat(64); }));
});

test('m1: check --release-hash passes with the release hash and is release-mismatch with another', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const build = buildRelease('base');
  const args = hash => ['check', build.tgz, '--release-hash', hash, '--home', world.home, '--data-dir', world.dataDir];
  const ok = await runCli(world, pkg, args(build.release_hash));
  assert.equal(ok.code, CLI_EXIT.OK, ok.text);
  assertRefused(await runCli(world, pkg, args('0'.repeat(64))), 'release-mismatch');
  assertRefused(await runCli(world, pkg, args(buildRelease('t2').release_hash)), 'release-mismatch');
});

// ---------------------------------------------------------------------------------------------------------------------
// m2: init after a collector failure
// ---------------------------------------------------------------------------------------------------------------------
test('m2: a collector failure after the plugin was installed is exit 4 with the plugin kept and the state recorded; init finishes it', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const manifest = await manifestOf('base');
  // A collector REFUSAL after the plugin was installed (the install directory became a git checkout in between). A thrown install is a
  // different case: exit 6 with kordrun recover (see the MA1 initForward test).
  const checkpoint = name => { if (name === 'plugin-published') mkdirSync(join(world.installDir, '.git'), { recursive: true }); };
  const run = await runCli(world, pkg, world.initArgs(), { checkpoint });
  assert.equal(run.code, CLI_EXIT.UNHEALTHY, run.text);
  assert.equal(run.result.ok, false);
  assert.equal(run.result.exit, CLI_EXIT.UNHEALTHY);
  assert.ok(run.result.next.includes('kordrun init'), JSON.stringify(run.result.next));
  assert.ok(reasons(run.result).includes('collector-in-git-checkout'), JSON.stringify([run.result.refusals, run.result.warnings]));
  assert.ok(!reasons(run.result).includes('collector-stop-failed'), 'a failed first install is not a stop failure');
  assert.ok(run.result.changed.includes('plugin'), JSON.stringify(run.result.changed));
  assert.equal(readJson(join(pluginFolder(world), 'kordrun-install.json')).source_hash, manifest.plugin.source_hash, 'the plugin is kept');
  assert.equal(world.hasState(), true, 'the state is recorded');
  assert.equal(world.stateFile().current, manifest.version);
  assertNoPaths(world, run.result, 'init collector failure');
  assert.equal(await world.health(), null);
  // The rerun the result names completes the installation.
  rmSync(join(world.installDir, '.git'), { recursive: true, force: true });
  const again = await runCli(world, pkg, world.initArgs());
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.components.plugin.state, 'unchanged');
  assert.equal(again.result.components.collector.healthy, true);
});

test('m2: init that is refused before any change still exits 1 and creates nothing', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs(), { env: { ...world.env, KORDRUN_AUDIT_HOME: join(world.dir, 'elsewhere') } });
  assertRefused(run, 'collector-hook-mismatch');
  assert.deepEqual(world.snapshot(), before);
});

// ---------------------------------------------------------------------------------------------------------------------
// m3: no absolute path in messages
// ---------------------------------------------------------------------------------------------------------------------
test('m3: refusal and warning messages carry no absolute path (init, update, remove, status, project)', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  const t2 = await packageRoot('t2');
  const results = [];
  // use-update (init with another release), plugin-unmanaged-version, content-changed through check, staging warning.
  results.push(['use-update', (await runCli(world, t2, world.initArgs())).result]);
  writeFileSync(join(pluginFolder(world), 'EXTRA.md'), 'by hand\n');
  results.push(['update with an edited plugin', (await runCli(world, t2, updateArgs(world))).result]);
  results.push(['remove with an edited plugin', (await runCli(world, pkg, withHome(world, 'remove'))).result]);
  rmSync(join(pluginFolder(world), 'EXTRA.md'));
  mkdirSync(join(world.configHome, '.kordrun-install-00000000-0000-4000-8000-000000000000'));
  results.push(['status with a staging folder', (await runCli(world, pkg, withHome(world, 'status'))).result]);
  const repo = world.dir;
  results.push(['project register of a non-repository', (await runCli(world, pkg, withHome(world, 'project', 'register', join(repo, 'not-a-repository')))).result]);
  results.push(['check of a missing file', (await runCli(world, pkg, ['check', join(repo, 'missing.tgz'), '--home', world.home])).result]);
  for (const [label, result] of results) {
    assert.ok(result, label);
    assertNoPaths(world, result, label);
  }
  assert.ok(results.some(([, result]) => result.refusals.length > 0), 'the battery contains refusals');
});

test('m3: project register output uses labels, not paths', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const { makeProjectRepo } = await import('./kordrun-fixtures.mjs');
  const repo = makeProjectRepo(world);
  const run = await runCli(world, pkg, withHome(world, 'project', 'register', repo));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  const text = JSON.stringify(run.result.details.output);
  const plain = run.result.details.output.join('\n').toLowerCase();
  for (const form of [world.dir, world.dir.replace(/\\/g, '/'), world.dir.replace(/\//g, '\\')]) assert.ok(!plain.includes(form.toLowerCase()), 'the output names a folder: ' + text);
  assert.doesNotMatch(text, /[A-Za-z]:[\\/]/);
});

// ---------------------------------------------------------------------------------------------------------------------
// m4: update/rollback preflight
// ---------------------------------------------------------------------------------------------------------------------
test('m4: update refuses a hook mismatch (collector-hook-mismatch) and changes nothing', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const before = world.snapshot();
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world), { env: { ...world.env, KORDRUN_AUDIT_HOME: join(world.dir, 'elsewhere') } });
  assertRefused(run, 'collector-hook-mismatch');
  assert.deepEqual(world.snapshot(), before);
  noScheduling(world);
  assert.equal((await world.health()).collector_version, (await manifestOf('base')).collector.version);
});

test('m4: update refuses an install directory that became a git checkout (collector-in-git-checkout) and changes nothing', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  mkdirSync(join(world.installDir, '.git'));
  const before = world.snapshot();
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world));
  assertRefused(run, 'collector-in-git-checkout');
  assert.deepEqual(world.snapshot(), before);
  noScheduling(world);
});

test('m4: update and rollback refuse while a legacy collector task exists, when the test guard is off', { timeout: 500000 }, async t => {
  const { world } = await installed(t);
  // A legacy-named task exists in the FAKE scheduler. The guard is switched off for this run only so that the legacy names are
  // consulted; every location is explicit and the scheduler is the fixture, so the real machine is never queried.
  const tasks = world.tasks();
  tasks.DayflowTokenCollector = { xml: '<Task><Actions><Exec><Command>legacy.exe</Command></Exec></Actions></Task>', enabled: true };
  writeFileSync(join(world.stateDir, 'tasks.json'), JSON.stringify(tasks));
  const env = { ...world.env };
  delete env.KORDRUN_REQUIRE_OVERRIDES;
  const before = world.snapshot();
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world), { env });
  assertRefused(run, 'collector-legacy-task');
  const back = await runCli(world, await packageRoot('base'), ['rollback', '--home', world.home, '--wait-seconds', WAIT], { env });
  assert.equal(back.code, CLI_EXIT.REFUSED, back.text);
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(world.ops(), [], 'no scheduler change');
});

// ---------------------------------------------------------------------------------------------------------------------
// m5, m6, m7
// ---------------------------------------------------------------------------------------------------------------------
test('m5: init --tarball of another release is refused before any change (nothing staged, no home, no task)', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs('--tarball', buildRelease('t2').tgz));
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.length > 0);
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.hasState(), false);
  assert.equal(existsSync(world.home), false);
  noScheduling(world);
  assert.deepEqual(run.result.changed, []);
});

test('m6: report --data-dir is a usage error (exit 2): the flag would be ignored', { timeout: 120000 }, async t => {
  const world = await createWorld(t);
  const run = await runCli(world, await packageRoot('base'), ['report', 'docs/tasks/does-not-exist', '--data-dir', world.dataDir, '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.USAGE, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.some(item => item.reason === 'usage'), JSON.stringify(run.result.refusals));
});

test('m7: verify --tarball honors --release-hash: the matching hash passes, another is release-mismatch', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const base = buildRelease('base'), t2 = buildRelease('t2');
  const ok = await runCli(world, pkg, ['verify', '--tarball', base.tgz, '--release-hash', base.release_hash]);
  assert.equal(ok.code, CLI_EXIT.OK, ok.text);
  assertRefused(await runCli(world, pkg, ['verify', '--tarball', base.tgz, '--release-hash', t2.release_hash]), 'release-mismatch');
  assertRefused(await runCli(world, pkg, ['verify', '--tarball', base.tgz, '--release-hash', '0'.repeat(64)]), 'release-mismatch');
  assert.match(base.release_hash, HEX64);
});

// ---------------------------------------------------------------------------------------------------------------------
// m10: the recovery restore prunes the candidate
// ---------------------------------------------------------------------------------------------------------------------
test('m10: after kordrun recover restored an interrupted update, the candidate release is no longer retained', { timeout: 400000 }, async t => {
  const { world, first } = await installed(t);
  const t1 = first.active.version;
  const t2Manifest = await manifestOf('t2');
  const t2 = await packageRoot('t2');
  const crashed = await runCliChild(world, t2, updateArgs(world), { crashAt: 'collector-stopped' });
  assert.equal(crashed.crashed, true, crashed.text);
  assert.ok(existsSync(join(world.home, 'releases', t2Manifest.version)), 'the candidate was staged before the crash');
  const recovered = await runCli(world, t2, ['recover', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  assert.equal(recovered.result.outcome, 'recovered-restored');
  assert.deepEqual(readdirSync(join(world.home, 'releases')).filter(name => !name.startsWith('.')), [t1], 'only the active release is retained');
  assert.deepEqual(Object.keys(world.stateFile().releases), [t1]);
  assert.deepEqual(world.stateFile().previous, []);
});

flush();
