// Step 7 (wave 2): the managed collector upgrade, driven through the real CLI with a file-backed fake Task Scheduler and the
// REAL supervisor process (tests/kordrun-fixtures.mjs). Covers AC-10 (the order of an upgrade), AC-12 (a candidate that
// cannot start is restored, exit 5, with the npm command for the previous CLI) and AC-13 (stop, create, health and restore
// failures). Nothing here touches a real scheduled task, a real port or the user's profile.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLI_EXIT, HEX64, buildRelease, createWorld, getHealth, packageRoot, readJson, runCli, sha256, tarballEntries, waitFor, suiteOf
} from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('collector upgrade', { prebuild: ['base', 't2', 't3'] });

const WAIT = '25';
const SHORT = '4'; // a candidate that cannot start: the candidate's health wait is short, the restore has its own wait
const RESTORE = { restoreWaitMs: 25000 }; // decision 005 (m8): the restore's wait is independent of --wait-seconds

/** Initializes a world with release `from` (the CLI of `from` runs init). */
async function installed(t, from = 'base') {
  const world = await createWorld(t);
  const first = await runCli(world, await packageRoot(from), world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  assert.equal(first.result.components.collector.healthy, true);
  // init reported healthy: one slow probe on a busy machine must not make the baseline null.
  return { world, first: first.result, health: await waitFor(() => world.health(), { what: 'the first collector', timeoutMs: 20000 }) };
}

const updateArgs = (world, wait = WAIT, ...extra) => ['update', '--home', world.home, '--wait-seconds', wait, ...extra];
const appHash = world => sha256(readFileSync(join(world.installDir, 'app', 'collector.mjs')));
const packedCollectorHash = async name => sha256((await tarballEntries(name)).get('tools/workflow/collector.mjs'));
const nothingLeft = world => {
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no switch marker');
  assert.equal(existsSync(join(world.installDir, 'app.old')), false, 'no app.old');
  assert.equal(existsSync(join(world.installDir, 'app.new')), false, 'no app.new');
};
const ops = world => world.ops().map(entry => entry.replace(world.taskBase, '<task>').replace(/-[ab]$/, ''));

test('the three release variants carry three different collector versions (the premise of the upgrade tests)', async () => {
  const entries = await Promise.all(['base', 't2', 't3'].map(tarballEntries));
  const ids = entries.map(map => JSON.parse(map.get('kordrun-release.json').toString('utf8')).collector.version);
  assert.equal(new Set(ids).size, 3, JSON.stringify(ids));
  for (const id of ids) assert.match(id, /^1\.1\.0\+[0-9a-f]{12}$/);
});

test('AC-10: an upgrade disables the task, stops the old collector, swaps the files, recreates the task, enables and runs it; the new collector has a new identity', { timeout: 300000 }, async t => {
  const { world, first, health: before } = await installed(t);
  const oldHash = appHash(world);
  const t2 = await packageRoot('t2');
  const oldVersion = first.components.collector.version;
  assert.equal(before.collector_version, oldVersion);
  const oldPid = before.pid;
  world.clearCalls();
  const run = await runCli(world, t2, updateArgs(world));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'upgraded');
  assert.equal(run.result.components.collector.state, 'upgraded');
  assert.equal(run.result.components.collector.healthy, true);
  assert.deepEqual(ops(world), ['disable:<task>', 'create:<task>', 'enable:<task>', 'run:<task>']);
  // The order is observable in what the fake scheduler saw at each call (it records the disk and process state).
  const [disable, create, enable, runTask] = world.calls().filter(call => call.op !== 'query');
  assert.equal(disable.lock, true, 'the old collector was still running when the task was disabled');
  assert.equal(disable.app, oldHash.slice(0, 12), 'the old files were still in place when the task was disabled');
  assert.equal(create.lock, false, 'the old collector had stopped before the task was recreated');
  assert.notEqual(create.app, disable.app, 'the files were swapped before the task was recreated');
  assert.equal(create.marker, true, 'the switch marker existed while the switch was in flight');
  assert.equal(create.install_version, run.result.components.collector.version, 'install.json named the new version when the task was recreated');
  assert.equal(enable.marker, true);
  assert.equal(runTask.marker, true);
  // Afterwards: the new identity, no marker, no leftovers.
  const after = await world.health();
  assert.equal(after.collector_version, run.result.components.collector.version);
  assert.notEqual(after.collector_version, oldVersion);
  assert.notEqual(after.instance_id, before.instance_id);
  assert.notEqual(after.started_at, before.started_at);
  assert.equal(after.instance_id, run.result.components.collector.instance_id);
  assert.equal(after.started_at, run.result.components.collector.started_at);
  assert.equal(after.port, world.port);
  assert.equal(after.pid === oldPid, false);
  assert.equal(world.installJson().version, after.collector_version);
  assert.equal(appHash(world), await packedCollectorHash('t2'));
  nothingLeft(world);
  assert.deepEqual(world.taskNames().length, 1, 'one task');
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true);
  assert.equal(world.stateFile().current, run.result.active.version);
});

test('AC-10: updating again to the same release changes nothing and keeps the running collector', { timeout: 300000 }, async t => {
  const { world, health: before } = await installed(t);
  const t1 = await packageRoot('base');
  world.clearCalls();
  const run = await runCli(world, t1, updateArgs(world));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'unchanged');
  assert.deepEqual(world.ops().filter(op => /^(disable|create|remove)/.test(op)), [], 'no task was disabled, recreated or removed');
  const after = await world.health();
  assert.equal(after.instance_id, before.instance_id, 'the same process is still serving');
});

test('AC-12: a candidate collector that cannot start is restored: exit 5, the previous collector healthy again, the plugin and state back, an npm command for the previous CLI', { timeout: 300000 }, async t => {
  const { world, first, health: before } = await installed(t);
  const t1Version = first.active.version;
  const oldHash = appHash(world);
  const oldPlugin = first.components.plugin.source_hash;
  const t3 = await packageRoot('t3');
  world.clearCalls();
  const run = await runCli(world, t3, updateArgs(world, SHORT), { deps: RESTORE });
  assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
  assert.equal(run.result.exit, CLI_EXIT.RESTORED);
  assert.equal(run.result.ok, false);
  assert.equal(run.result.outcome, 'restored');
  assert.ok(run.result.refusals.some(item => item.component === 'collector' && ['collector-unhealthy', 'collector-switch-failed'].includes(item.reason)), JSON.stringify(run.result.refusals));
  // The previous release is what is installed and what runs.
  assert.equal(run.result.active.version, t1Version);
  assert.equal(run.result.components.collector.healthy, true);
  assert.equal(run.result.components.collector.version, before.collector_version);
  assert.equal(run.result.components.plugin.state, 'restored');
  assert.equal(run.result.components.plugin.source_hash, oldPlugin);
  assert.ok(!run.result.changed.includes('plugin') && !run.result.changed.includes('collector'), JSON.stringify(run.result.changed));
  const after = await waitFor(async () => { const value = await world.health(); return value?.collector_version === before.collector_version ? value : null; }, { what: 'the previous collector to answer' });
  assert.equal(after.collector_version, before.collector_version);
  assert.equal(world.installJson().version, before.collector_version);
  assert.equal(appHash(world), oldHash, 'the previous app files are back');
  nothingLeft(world);
  assert.equal(world.stateFile().current, t1Version);
  assert.equal(world.stateFile().pending ?? null, null);
  assert.equal(world.taskNames().length, 1);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true);
  // The first init had no --tarball, so no tarball of the previous release is retained: the result says so (a warning) and shows no
  // npm command. The companion test below covers the retained-tarball case with the command.
  assert.ok(run.result.warnings.some(item => item.reason === 'no-retained-tarball'), JSON.stringify(run.result.warnings));
  assert.ok(!run.result.next.some(line => /^npm install /.test(line)), 'no command without a retained tarball: ' + JSON.stringify(run.result.next));
});

test('AC-12: when the previous release kept its tarball, the restored result names the offline npm command that reinstalls the previous CLI', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const base = buildRelease('base');
  const first = await runCli(world, await packageRoot('base'), world.initArgs('--tarball', base.tgz));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const run = await runCli(world, await packageRoot('t3'), updateArgs(world, SHORT), { deps: RESTORE });
  assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
  const command = run.result.next.find(line => /^npm install -g --offline --ignore-scripts "/.test(line));
  assert.ok(command, JSON.stringify(run.result.next));
  assert.ok(command.includes(join(world.home, 'releases', first.result.active.version)), command);
  assert.match(command, /\.tgz"$/);
  assert.equal(run.result.warnings.some(item => item.reason === 'no-retained-tarball'), false);
});

test('AC-13: a failed task creation during the switch is restored (exit 5) and leaves one enabled task of the previous release', { timeout: 300000 }, async t => {
  const { world, first, health: before } = await installed(t);
  world.fault('create', 1);
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world, SHORT), { deps: RESTORE });
  assert.equal(run.code, CLI_EXIT.RESTORED, run.text);
  assert.equal(run.result.outcome, 'restored');
  assert.equal(run.result.active.version, first.active.version);
  assert.ok(run.result.refusals.some(item => item.reason === 'collector-switch-failed'), JSON.stringify(run.result.refusals));
  assert.equal(world.installJson().version, before.collector_version);
  nothingLeft(world);
  assert.equal(world.taskNames().length, 1);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true);
  await waitFor(async () => (await world.health())?.collector_version === before.collector_version, { what: 'the previous collector to answer' });
  // disable -> create (failed) -> then the restore recreates, enables and runs the previous task.
  const sequence = ops(world);
  assert.deepEqual(sequence.slice(0, 2), ['disable:<task>', 'create:<task>']);
  assert.ok(sequence.slice(2).includes('run:<task>'), sequence.join(' '));
});

test('AC-13: a collector that cannot be stopped is a refusal (exit 1, collector-stop-failed): nothing changed, the task enabled again, the plugin and state as before', { timeout: 300000 }, async t => {
  const { world, first, health: before } = await installed(t);
  // Make the graceful stop impossible (no control token) and the forced stop a no-op.
  rmSync(join(world.dataDir, 'collector', 'control.token'), { force: true });
  const exec = (file, args = [], options = {}) => {
    if (/taskkill/i.test(String(file))) return '';
    return world.exec(file, args, options);
  };
  const stateBefore = readJson(join(world.home, 'installation.json'));
  const appBefore = appHash(world);
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world, SHORT), { deps: { exec, stopWaitMs: 1500 } });
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.some(item => item.component === 'collector' && item.reason === 'collector-stop-failed'), JSON.stringify(run.result.refusals));
  assert.equal(world.installJson().version, before.collector_version);
  assert.equal(appHash(world), appBefore);
  nothingLeft(world);
  assert.equal(world.stateFile().current, first.active.version);
  assert.equal(world.stateFile().pending ?? null, null);
  assert.equal(world.tasks()[world.taskNames()[0]].enabled, true, 'the task was enabled again');
  assert.deepEqual(ops(world), ['disable:<task>', 'enable:<task>']);
  assert.equal(world.stateFile().current, stateBefore.current);
  assert.equal((await world.health()).instance_id, before.instance_id, 'the old collector kept running');
});

test('AC-13: when the restore fails too the result is exit 6 with the switch marker and a pending record kept, and kordrun recover brings the previous release back', { timeout: 400000 }, async t => {
  const { world, first, health: before } = await installed(t);
  // The new collector cannot start (task run fails) and neither can the restore (run fails again).
  world.fault('run', 2);
  world.clearCalls();
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world, SHORT), { deps: { restoreWaitMs: 3000 } });
  assert.equal(run.code, CLI_EXIT.RESTORE_FAILED, run.text);
  assert.equal(run.result.outcome, 'restore-failed');
  assert.equal(run.result.ok, false);
  assert.ok(run.result.next.includes('kordrun recover'), JSON.stringify(run.result.next));
  assert.ok(run.result.refusals.length > 0);
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), true, 'the marker is kept for recovery');
  const state = world.stateFile();
  assert.ok(state.pending, 'a pending record is kept');
  assert.equal(state.current, first.active.version, 'the previous release is still the active one');
  // Recovery with a working scheduler.
  world.clearFaults();
  const recovered = await runCli(world, await packageRoot('base'), ['recover', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  assert.equal(recovered.result.ok, true, recovered.text);
  assert.notEqual(recovered.result.recovered, null, 'the interrupted update was recovered: ' + recovered.text);
  const healed = await waitFor(async () => { const value = await world.health(); return value?.collector_version === before.collector_version ? value : null; }, { what: 'the previous collector' });
  assert.equal(healed.collector_version, before.collector_version);
  nothingLeft(world);
  assert.equal(world.stateFile().pending ?? null, null);
  assert.equal(world.stateFile().current, first.active.version);
});

test('AC-13 (ids): the upgrade result and the health endpoint agree on the new identity and the identity values are well formed', { timeout: 300000 }, async t => {
  const { world } = await installed(t);
  const run = await runCli(world, await packageRoot('t2'), updateArgs(world));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  const collector = run.result.components.collector;
  assert.match(collector.instance_id, /^[0-9a-f-]{36}$/);
  assert.ok(Number.isFinite(Date.parse(collector.started_at)));
  assert.match(run.result.candidate.release_hash, HEX64);
  const health = await getHealth(world.port);
  assert.equal(health.instance_id, collector.instance_id);
  const entries = readdirSync(join(world.home, 'releases'));
  assert.ok(entries.length >= 2, 'both releases are retained: ' + entries.join(', '));
});

flush();
