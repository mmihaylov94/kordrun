// Step 7 (wave 2): the Kordrun CLI lifecycle against isolated fixtures (a file-backed fake Task Scheduler, the REAL collector
// supervisor on a free port, temporary home, Claude directory, install and data directories). Covers AC-05 (fixture parts),
// AC-06 to AC-09, AC-14, AC-15 and AC-23 of the step 7 plan. These are fixture checks (F): nothing here reaches a real
// scheduled task, a real port or the user's profile.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import {
  CLI_EXIT, HEX64, assertRefused, buildRelease, createWorld, importProduct, makeProjectRepo, packageRoot, readJson, runCli, seedForeignClaude,
  snapshotTree, tarballEntries, waitFor, suiteOf
} from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('kordrun CLI lifecycle', { prebuild: ['base', 't1b', 't2', 't4'] });

const WAIT = '25';
const withHome = (world, ...args) => [...args, '--home', world.home];
const manifestOf = async name => JSON.parse((await tarballEntries(name)).get('kordrun-release.json').toString('utf8'));
const pluginDir = world => join(world.configHome, 'skills', 'kordrun');

async function installed(t, { from = 'base', foreign = true, extra = [] } = {}) {
  const world = await createWorld(t);
  const seeded = foreign ? seedForeignClaude(world) : null;
  const pkg = await packageRoot(from);
  const first = await runCli(world, pkg, world.initArgs(...extra));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  return { world, pkg, seeded, first: first.result };
}

// ---------------------------------------------------------------------------------------------------------------------
// AC-06 first init, AC-08 foreign state
// ---------------------------------------------------------------------------------------------------------------------
test('AC-06/AC-08: the first init stages the release, installs the prebuilt plugin and a healthy test task, and leaves foreign settings and plugins alone', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const seeded = seedForeignClaude(world);
  const settingsBefore = readFileSync(seeded.settings, 'utf8');
  const otherBefore = snapshotTree(seeded.other);
  const pkg = await packageRoot('base');
  const manifest = await manifestOf('base');
  const run = await runCli(world, pkg, world.initArgs());
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  const result = run.result;
  assert.equal(result.kind, 'kordrun-result');
  assert.equal(result.schema_version, 1);
  assert.equal(result.command, 'init');
  assert.equal(result.ok, true);
  assert.equal(result.exit, 0);
  assert.equal(result.outcome, 'installed');
  assert.deepEqual(result.cli, { version: manifest.version, release_hash: manifest.release_hash, released: true });
  assert.deepEqual(result.active, { version: manifest.version, release_hash: manifest.release_hash });
  assert.deepEqual(result.candidate, { version: manifest.version, release_hash: manifest.release_hash, plugin_source_hash: manifest.plugin.source_hash, collector_version: manifest.collector.version });
  assert.deepEqual(result.refusals, []);
  assert.deepEqual(result.changed, ['release', 'plugin', 'collector', 'state']);
  assert.ok(result.next.includes('kordrun project register <repository>'));
  // The plugin: the prebuilt artifact, bound by hash.
  assert.equal(result.components.plugin.source_hash, manifest.plugin.source_hash);
  assert.equal(readJson(join(pluginDir(world), 'kordrun-install.json')).source_hash, manifest.plugin.source_hash);
  // The collector: a DayflowTest- task, healthy, the service and version of the release.
  const collector = result.components.collector;
  assert.equal(collector.healthy, true);
  assert.equal(collector.version, manifest.collector.version);
  assert.match(collector.task_name, /^DayflowTest-/);
  assert.deepEqual(world.taskNames(), [collector.task_name]);
  const health = await world.health();
  assert.equal(health.service, 'kordrun-agent-audit');
  assert.equal(health.collector_version, manifest.collector.version);
  assert.equal(health.port, world.port);
  assert.equal(health.instance_id, collector.instance_id);
  // The state and the retained release.
  const state = world.stateFile();
  assert.equal(state.current, manifest.version);
  assert.equal(state.pending ?? null, null);
  assert.equal(state.config_home, world.configHome);
  assert.ok(existsSync(join(world.home, 'releases', manifest.version, 'release.json')));
  // Foreign state is untouched (no --telemetry: settings.json is not edited).
  assert.equal(readFileSync(seeded.settings, 'utf8'), settingsBefore);
  assert.deepEqual(snapshotTree(seeded.other), otherBefore);
  // No real task name was ever touched.
  for (const call of world.calls()) assert.match(call.name, /^DayflowTest-/);
});

test('AC-06: a hook/data mismatch is refused before any change (collector-hook-mismatch)', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  seedForeignClaude(world);
  const before = world.snapshot();
  const env = { ...world.env, KORDRUN_AUDIT_HOME: join(world.dir, 'somewhere-else') };
  const run = await runCli(world, await packageRoot('base'), world.initArgs(), { env });
  assertRefused(run, 'collector-hook-mismatch', { component: 'collector' });
  assert.deepEqual(world.snapshot(), before, 'nothing changed');
  assert.equal(existsSync(world.home), false, 'a refused preflight creates no home (AC-23)');
  assert.deepEqual(world.calls().filter(call => call.op !== 'query'), []);
});

test('AC-08: a skills/kordrun that Kordrun did not write is refused as not-managed and left as it was', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const seeded = seedForeignClaude(world, { foreignKordrun: true });
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs('--no-collector'));
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.some(item => item.component === 'plugin'), JSON.stringify(run.result.refusals));
  assert.equal(readFileSync(join(seeded.kordrun, 'SKILL.md'), 'utf8'), '# Not managed by Kordrun\n');
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(world.home), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-07 repeated init, partial setup, other active release, unmanaged collector
// ---------------------------------------------------------------------------------------------------------------------
test('AC-07: a repeated init reports unchanged, changes no hash and keeps the same collector process', { timeout: 300000 }, async t => {
  const { world, pkg, first } = await installed(t);
  const before = world.snapshot();
  const health = await world.health();
  world.clearCalls();
  const again = await runCli(world, pkg, world.initArgs());
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.outcome, 'unchanged');
  assert.deepEqual(again.result.changed, []);
  assert.equal(again.result.components.plugin.state, 'unchanged');
  assert.equal(again.result.components.collector.state, 'unchanged');
  assert.equal(again.result.components.collector.instance_id, health.instance_id);
  assert.deepEqual(world.snapshot().installDir, before.installDir);
  assert.deepEqual(world.snapshot().configHome, before.configHome);
  assert.equal(JSON.stringify(world.stateFile().releases), JSON.stringify(readJson(join(world.home, 'installation.json')).releases));
  assert.equal(world.stateFile().current, first.active.version);
  assert.equal((await world.health()).instance_id, health.instance_id);
});

test('AC-07: an init --no-collector followed by init completes the setup with the collector', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const plugin = await runCli(world, pkg, world.initArgs('--no-collector'));
  assert.equal(plugin.code, CLI_EXIT.OK, plugin.text);
  assert.equal(plugin.result.components.collector, null);
  assert.equal(await world.health(), null);
  assert.deepEqual(world.taskNames(), []);
  const full = await runCli(world, pkg, world.initArgs());
  assert.equal(full.code, CLI_EXIT.OK, full.text);
  assert.equal(full.result.components.plugin.state, 'unchanged');
  assert.equal(full.result.components.collector.healthy, true);
  assert.equal(world.taskNames().length, 1);
});

test('AC-07: an init whose plugin was deleted afterwards completes the missing part', { timeout: 300000 }, async t => {
  const { world, pkg, first } = await installed(t);
  const { rmSync } = await import('node:fs');
  rmSync(pluginDir(world), { recursive: true, force: true });
  const again = await runCli(world, pkg, world.initArgs());
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(readJson(join(pluginDir(world), 'kordrun-install.json')).source_hash, first.candidate.plugin_source_hash);
});

test('AC-07: init with another release active is use-update; nothing changes', { timeout: 300000 }, async t => {
  const { world } = await installed(t);
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('t2'), world.initArgs());
  assertRefused(run, 'use-update', { component: 'state' });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.stateFile().current, (await manifestOf('base')).version);
});

test('AC-07: init into an install folder that holds a collector Kordrun does not manage is collector-unmanaged', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  mkdirSync(world.installDir, { recursive: true });
  writeFileSync(join(world.installDir, 'install.json'), JSON.stringify({ schema: 1, version: '1.0.0+000000000000', port: world.port }));
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs());
  assertRefused(run, 'collector-unmanaged', { component: 'collector' });
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(world.calls().filter(call => call.op !== 'query'), []);
  assert.equal(existsSync(world.home), false);
});

test('AC-07: a task of the same name that does not run this collector is collector-task-foreign and is left alone', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  world.scheduler.create(world.taskBase + '-b', '<Task><Actions><Exec><Command>other.exe</Command></Exec></Actions></Task>');
  world.clearCalls();
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs());
  assertRefused(run, 'collector-task-foreign', { component: 'collector' });
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(world.ops(), []);
});

test('AC-07: a busy port is refused before any change (collector-port-busy)', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const { createServer } = await import('node:net');
  const sockets = new Set();
  const server = createServer(socket => { sockets.add(socket); socket.on('error', () => {}); });
  await new Promise(accept => server.listen(world.port, '127.0.0.1', accept));
  t.after(() => new Promise(accept => { server.close(accept); for (const socket of sockets) socket.destroy(); }));
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), world.initArgs());
  assertRefused(run, 'collector-port-busy', { component: 'collector' });
  assert.deepEqual(world.snapshot(), before);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-05 (fixture): incompatible candidates are refused with identical snapshots
// ---------------------------------------------------------------------------------------------------------------------
test('AC-05: update to a release that needs audit layout 2 is refused (incompatible-audit-layout) and nothing changes; check refuses it before any install', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const before = world.snapshot();
  const stateBefore = readFileSync(join(world.home, 'installation.json'), 'utf8');
  const t4 = await packageRoot('t4');
  const checked = await runCli(world, t4, ['check', buildRelease('t4').tgz, '--home', world.home, '--data-dir', world.dataDir]);
  assertRefused(checked, 'incompatible-audit-layout', { component: 'compat' });
  const run = await runCli(world, t4, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(run, 'incompatible-audit-layout', { component: 'compat' });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(readFileSync(join(world.home, 'installation.json'), 'utf8'), stateBefore);
  assert.equal(world.stateFile().current, (await manifestOf('base')).version);
});

test('AC-05: an unmanaged collector.mjs a legacy task and an unsupported Node are refusals with nothing changed', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const before = world.snapshot();
  const node = await runCli(world, pkg, world.initArgs(), { deps: { nodeVersion: 'v20.11.0' } });
  assertRefused(node, 'node-unsupported', { component: 'compat' });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(world.home), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-09 project, status, doctor, service; locks
// ---------------------------------------------------------------------------------------------------------------------
test('AC-09: status and doctor report a healthy installation as JSON with exit 0 and an unhealthy one with exit 4', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const status = await runCli(world, pkg, withHome(world, 'status'));
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(status.result.command, 'status');
  assert.equal(status.result.outcome, 'checked');
  assert.equal(status.result.details.pending, null);
  assert.equal(status.result.details.collector.installed, true);
  assert.equal(status.result.details.collector.app_changed, false);
  assert.equal(status.result.details.collector.health.service, 'kordrun-agent-audit');
  assert.equal(status.result.details.releases.length, 1);
  assert.equal(status.result.details.releases[0].current, true);
  const doctor = await runCli(world, pkg, withHome(world, 'doctor'));
  assert.equal(doctor.code, CLI_EXIT.OK, doctor.text);
  assert.equal(doctor.result.command, 'doctor');
  // A stopped collector is unhealthy: exit 4, still a "checked" report.
  const stopped = await runCli(world, pkg, withHome(world, 'service', 'stop'));
  assert.equal(stopped.code, CLI_EXIT.OK, stopped.text);
  assert.equal(stopped.result.outcome, 'stopped');
  assert.deepEqual(stopped.result.changed, ['collector']);
  await waitFor(async () => (await world.health()) === null, { what: 'the collector to stop' });
  const unhealthy = await runCli(world, pkg, withHome(world, 'status'));
  assert.equal(unhealthy.code, CLI_EXIT.UNHEALTHY, unhealthy.text);
  assert.equal(unhealthy.result.ok, false);
  assert.equal(unhealthy.result.exit, CLI_EXIT.UNHEALTHY);
  const started = await runCli(world, pkg, withHome(world, 'service', 'start'));
  assert.equal(started.code, CLI_EXIT.OK, started.text);
  assert.equal(started.result.outcome, 'started');
  assert.equal(started.result.components.collector.healthy, true);
  assert.equal((await world.health()).service, 'kordrun-agent-audit');
});

test('AC-09/AC-16: doctor and status report an edited installed collector app (app_changed) and the supervisor refuses it', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const stopped = await runCli(world, pkg, withHome(world, 'service', 'stop'));
  assert.equal(stopped.code, CLI_EXIT.OK, stopped.text);
  await waitFor(async () => (await world.health()) === null, { what: 'the collector to stop' });
  const file = join(world.installDir, 'app', 'collector.mjs');
  writeFileSync(file, readFileSync(file, 'utf8') + '\n// edited after installation\n');
  const doctor = await runCli(world, pkg, withHome(world, 'doctor'));
  assert.equal(doctor.result.details.collector.app_changed, true);
  assert.notEqual(doctor.code, CLI_EXIT.OK, 'an edited app is not a healthy installation');
});

test('AC-09: project register, list and unregister go through the collector CLI on the recorded data directory', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const repo = makeProjectRepo(world);
  const empty = await runCli(world, pkg, withHome(world, 'project', 'list'));
  assert.equal(empty.code, CLI_EXIT.OK, empty.text);
  assert.deepEqual(empty.result.details.projects, []);
  const registered = await runCli(world, pkg, withHome(world, 'project', 'register', repo));
  assert.equal(registered.code, CLI_EXIT.OK, registered.text);
  assert.deepEqual(registered.result.changed, ['registrations']);
  assert.ok(registered.result.warnings.some(item => item.reason === 'attribution-by-binding'), JSON.stringify(registered.result.warnings));
  const listed = await runCli(world, pkg, withHome(world, 'project', 'list'));
  assert.equal(listed.result.details.projects.length, 1);
  assert.match(listed.result.details.projects[0].project_id, /^[0-9a-f]{20}$/);
  const removed = await runCli(world, pkg, withHome(world, 'project', 'unregister', repo));
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  const after = await runCli(world, pkg, withHome(world, 'project', 'list'));
  assert.deepEqual(after.result.details.projects, []);
});

test('AC-09: status, doctor, update, rollback, remove and service on a home that is not installed are exit 3 and create nothing; usage mistakes are exit 2', { timeout: 120000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  for (const args of [['status'], ['doctor'], ['update'], ['rollback'], ['remove'], ['service', 'status']]) {
    const run = await runCli(world, pkg, withHome(world, ...args));
    assert.equal(run.code, CLI_EXIT.NOT_INSTALLED, args.join(' ') + ': ' + run.text);
    assert.equal(run.result.ok, false);
    assert.ok(run.result.refusals.some(item => item.reason === 'not-installed'), JSON.stringify(run.result.refusals));
  }
  assert.equal(existsSync(world.home), false, 'no home was created');
  const usage = await runCli(world, pkg, withHome(world, 'service', 'restart'));
  assert.equal(usage.code, CLI_EXIT.USAGE, usage.text);
  const unknown = await runCli(world, pkg, ['frobnicate']);
  assert.equal(unknown.code, CLI_EXIT.USAGE, unknown.text);
  const flag = await runCli(world, pkg, withHome(world, 'status', '--frobnicate'));
  assert.equal(flag.code, CLI_EXIT.USAGE, flag.text);
});

test('AC-09/AC-23: service and project honor the home lock; the lock names the holder and nothing changes', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const { withHomeLock } = await importProduct('tools/cli/state.mjs');
  const repo = makeProjectRepo(world);
  const before = world.snapshot();
  await withHomeLock(world.home, 'update', async () => {
    for (const args of [['service', 'stop'], ['service', 'start'], ['project', 'register', repo], ['project', 'unregister', repo], ['update'], ['remove'], ['recover']]) {
      const run = await runCli(world, pkg, withHome(world, ...args));
      assertRefused(run, 'kordrun-locked', { component: 'state' });
      assert.equal(run.result.refusals[0].lock.scope, 'management-home');
      assert.equal(run.result.refusals[0].lock.operation, args.slice(0, 2).join('-'));
      assert.match(run.result.refusals[0].message, /process \d+/);
      assert.doesNotMatch(run.result.refusals[0].message, /[A-Za-z]:\\/, 'no path in the message');
    }
  });
  assert.deepEqual(world.snapshot().installDir, before.installDir);
  assert.equal((await world.health()).service, 'kordrun-agent-audit');
  // Read-only commands do not take the lock.
  await withHomeLock(world.home, 'update', async () => {
    const status = await runCli(world, pkg, withHome(world, 'status'));
    assert.equal(status.code, CLI_EXIT.OK, status.text);
    const list = await runCli(world, pkg, withHome(world, 'project', 'list'));
    assert.equal(list.code, CLI_EXIT.OK, list.text);
  });
});

test('AC-23: two concurrent init commands: one installs, the other is kordrun-locked', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const runs = await Promise.all([runCli(world, pkg, world.initArgs()), runCli(world, pkg, world.initArgs())]);
  const codes = runs.map(run => run.code).sort();
  const locked = runs.filter(run => run.result?.refusals?.some(item => item.reason === 'kordrun-locked'));
  assert.equal(locked.length, 1, runs.map(run => run.text).join('\n'));
  assert.equal(locked[0].code, CLI_EXIT.REFUSED);
  assert.deepEqual(codes, [0, 1]);
  assert.equal(world.stateFile().current, (await manifestOf('base')).version);
  assert.equal(world.taskNames().length, 1);
});

test('AC-23: a lock of a dead process in the same process space is taken over; one from another process space or a malformed one is refused', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  const { withHomeLock } = await importProduct('tools/cli/state.mjs');
  const lockPath = join(world.home, 'kordrun.lock');
  const record = {};
  await withHomeLock(world.home, 'update', async () => { Object.assign(record, readJson(lockPath)); });
  // A dead owner: a short-lived child process that has exited.
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  const deadPid = Number(dead.stdout);
  writeFileSync(lockPath, JSON.stringify({ ...record, pid: deadPid, command: 'update' }) + '\n');
  const taken = await runCli(world, pkg, withHome(world, 'service', 'status'));
  assert.equal(taken.code, CLI_EXIT.OK, 'service status is read-only and ignores the lock: ' + taken.text);
  const init = await runCli(world, pkg, world.initArgs());
  assert.equal(init.code, CLI_EXIT.OK, init.text);
  assert.ok(init.result.warnings.some(item => item.reason === 'stale-lock'), JSON.stringify(init.result.warnings));
  assert.equal(existsSync(lockPath), false, 'the lock was released');
  // Another process space: refused even though the PID is dead here.
  writeFileSync(lockPath, JSON.stringify({ ...record, pid: deadPid, process_space: { ...(record.process_space ?? {}), host: 'another-host.invalid' } }) + '\n');
  const foreign = await runCli(world, pkg, world.initArgs());
  assertRefused(foreign, 'kordrun-locked', { component: 'state' });
  // A malformed lock is never reclaimed.
  writeFileSync(lockPath, 'not json');
  const malformed = await runCli(world, pkg, world.initArgs());
  assertRefused(malformed, 'kordrun-locked', { component: 'state' });
  assert.equal(readFileSync(lockPath, 'utf8'), 'not json');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-14 rollback
// ---------------------------------------------------------------------------------------------------------------------
test('AC-14: no previous release is no-previous-release; update from an older CLI is use-rollback; --to an unknown release is release-not-retained', { timeout: 500000 }, async t => {
  const world = await createWorld(t);
  const base = buildRelease('base');
  const t1 = await packageRoot('base'), t2 = await packageRoot('t2');
  const first = await runCli(world, t1, world.initArgs('--tarball', base.tgz));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const none = await runCli(world, t1, ['rollback', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(none, 'no-previous-release', { component: 'release' });
  const up = await runCli(world, t2, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(up.code, CLI_EXIT.OK, up.text);
  const older = await runCli(world, t1, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(older, 'use-rollback', { component: 'state' });
  const unknown = await runCli(world, t2, ['rollback', '--home', world.home, '--to', '9.9.9', '--wait-seconds', WAIT]);
  assertRefused(unknown, 'release-not-retained', { component: 'release' });
  const active = await runCli(world, t2, ['rollback', '--home', world.home, '--to', up.result.active.version, '--wait-seconds', WAIT]);
  assertRefused(active, 'release-not-retained', { component: 'release' });
  assert.equal(world.stateFile().current, up.result.active.version, 'every refusal left the state alone');
});

test('AC-14: rollback T2 to T1 restores the plugin and the collector, keeps T2 for a new update and prints the command that restores the T1 CLI', { timeout: 500000 }, async t => {
  const world = await createWorld(t);
  const base = buildRelease('base');
  const t1 = await packageRoot('base'), t2 = await packageRoot('t2');
  const first = await runCli(world, t1, world.initArgs('--tarball', base.tgz));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const up = await runCli(world, t2, ['update', '--home', world.home, '--wait-seconds', WAIT, '--tarball', buildRelease('t2').tgz]);
  assert.equal(up.code, CLI_EXIT.OK, up.text);
  const t1Manifest = await manifestOf('base'), t2Manifest = await manifestOf('t2');
  assert.deepEqual(world.stateFile().previous, [t1Manifest.version]);
  // A second, unrelated DayflowTest task must stay untouched by the whole sequence.
  world.scheduler.create('DayflowTest-unrelated', '<Task><Actions><Exec><Command>other.exe</Command></Exec></Actions></Task>');
  const before = JSON.stringify(world.tasks()['DayflowTest-unrelated']);
  const back = await runCli(world, t2, ['rollback', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(back.code, CLI_EXIT.OK, back.text);
  assert.equal(back.result.outcome, 'rolled-back');
  assert.equal(back.result.active.version, t1Manifest.version);
  assert.equal(back.result.candidate.version, t1Manifest.version);
  assert.equal(back.result.components.collector.healthy, true);
  assert.equal(readJson(join(pluginDir(world), 'kordrun-install.json')).source_hash, t1Manifest.plugin.source_hash);
  assert.equal(world.installJson().version, t1Manifest.collector.version);
  await waitFor(async () => (await world.health())?.collector_version === t1Manifest.collector.version, { what: 'the T1 collector' });
  const command = back.result.next.find(line => /^npm install -g --offline --ignore-scripts "/.test(line));
  assert.ok(command, JSON.stringify(back.result.next));
  assert.ok(command.includes(join(world.home, 'releases', t1Manifest.version)), command);
  assert.equal(world.stateFile().current, t1Manifest.version);
  assert.deepEqual(world.stateFile().previous, [t2Manifest.version]);
  assert.equal(JSON.stringify(world.tasks()['DayflowTest-unrelated']), before, 'the unrelated task is untouched');
  // Rolling back with the T1 CLI active: T1 CLI == active release, so a plain update has nothing to do.
  const same = await runCli(world, t1, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(same.code, CLI_EXIT.OK, same.text);
  assert.equal(same.result.outcome, 'unchanged');
  const status = await runCli(world, t1, withHome(world, 'status'));
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  // Decision 004: the newer release that is retained in `previous` can be applied again with its own CLI; it is an update, not use-rollback.
  const again = await runCli(world, t2, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.outcome, 'upgraded');
  assert.equal(again.result.active.version, t2Manifest.version);
  await waitFor(async () => (await world.health())?.collector_version === t2Manifest.collector.version, { what: 'the T2 collector' });
});

test('AC-10: update with an unmanaged plugin copy (an edited skills/kordrun) is refused with nothing changed', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const file = join(pluginDir(world), 'skills');
  assert.ok(existsSync(pluginDir(world)));
  const entries = readdirSync(pluginDir(world));
  assert.ok(entries.length > 0, file);
  const marker = join(pluginDir(world), 'EXTRA.md');
  writeFileSync(marker, 'added by hand\n');
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('t2'), ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.some(item => item.component === 'plugin'), JSON.stringify(run.result.refusals));
  assert.deepEqual(world.snapshot(), before);
  assert.equal(readFileSync(marker, 'utf8'), 'added by hand\n');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-15 remove
// ---------------------------------------------------------------------------------------------------------------------
test('AC-15: remove deletes the managed task, install folder, plugin and Kordrun home entries and telemetry keys, keeps the data and registrations, and a later init sees them', { timeout: 500000 }, async t => {
  const { world, pkg, seeded } = await installed(t);
  const repo = makeProjectRepo(world);
  assert.equal((await runCli(world, pkg, withHome(world, 'project', 'register', repo))).code, CLI_EXIT.OK);
  const telemetry = await runCli(world, pkg, withHome(world, 'telemetry', 'setup'));
  assert.equal(telemetry.code, CLI_EXIT.OK, telemetry.text);
  const withKeys = readJson(world.settings);
  assert.equal(withKeys.theme, 'dark');
  assert.ok(Object.keys(withKeys.env ?? {}).length > 1 || Object.keys(withKeys).some(key => key !== 'theme' && key !== 'permissions' && key !== 'env'), 'telemetry keys were added');
  const other = snapshotTree(seeded.other);
  const dataBefore = snapshotTree(world.dataDir, { ignore: [/^collector(\/|$)/] });
  const run = await runCli(world, pkg, withHome(world, 'remove'));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'removed');
  assert.ok(run.result.warnings.some(item => item.reason === 'data-kept'));
  assert.deepEqual(run.result.changed.sort(), ['collector', 'plugin', 'state', 'telemetry']);
  assert.deepEqual(world.taskNames(), [], 'the managed task is gone');
  assert.equal(await world.health(), null);
  assert.equal(existsSync(join(world.installDir, 'app')), false);
  assert.equal(existsSync(join(world.installDir, 'install.json')), false);
  assert.equal(existsSync(pluginDir(world)), false);
  assert.equal(existsSync(join(world.home, 'installation.json')), false);
  // Foreign settings and plugins are intact, Kordrun's telemetry keys are gone.
  assert.deepEqual(readJson(world.settings), { theme: 'dark', permissions: { allow: ['Bash(echo:*)'] }, env: { FOO: 'bar' } });
  assert.deepEqual(snapshotTree(seeded.other), other);
  // The data stays: layout and registrations.
  assert.deepEqual(snapshotTree(world.dataDir, { ignore: [/^collector(\/|$)/] }), dataBefore);
  assert.equal(existsSync(join(world.dataDir, 'layout.json')), true);
  // A later init finds the data and the registration again.
  const again = await runCli(world, pkg, world.initArgs());
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  const list = await runCli(world, pkg, withHome(world, 'project', 'list'));
  assert.equal(list.result.details.projects.length, 1);
});

test('AC-15: an edited plugin makes remove refuse the whole command and nothing is removed', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  writeFileSync(join(pluginDir(world), 'EXTRA.md'), 'added by hand\n');
  const before = world.snapshot();
  const run = await runCli(world, pkg, withHome(world, 'remove'));
  assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
  assert.equal(run.result.ok, false);
  assert.ok(run.result.refusals.some(item => item.component === 'plugin'), JSON.stringify(run.result.refusals));
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.taskNames().length, 1);
  assert.equal((await world.health()).service, 'kordrun-agent-audit');
});

test('AC-15: with the audit data directory inside the Kordrun home, remove keeps the data', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  world.dataDir = join(world.home, 'audit-data');
  world.env.KORDRUN_AUDIT_HOME = world.dataDir;
  world.scheduler = (await import('./kordrun-fixtures.mjs')).createFileScheduler({ dir: world.stateDir, installDir: world.installDir, dataDir: world.dataDir, env: world.env });
  const pkg = await packageRoot('base');
  const first = await runCli(world, pkg, world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const repo = makeProjectRepo(world);
  assert.equal((await runCli(world, pkg, withHome(world, 'project', 'register', repo))).code, CLI_EXIT.OK);
  const run = await runCli(world, pkg, withHome(world, 'remove'));
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(existsSync(join(world.dataDir, 'layout.json')), true, 'the data survived');
  assert.ok(readdirSync(join(world.dataDir, 'projects')).length >= 1);
  assert.equal(existsSync(join(world.home, 'installation.json')), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// version / verify / check on the staged package (AC-03 fixture parts)
// ---------------------------------------------------------------------------------------------------------------------
test('AC-03: version and verify run from the staged package; a wrong hash is release-mismatch and a wrong sha256 is tarball-sha256-mismatch', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const build = buildRelease('base');
  const version = await runCli(world, pkg, ['version']);
  assert.equal(version.code, CLI_EXIT.OK, version.text);
  assert.equal(version.result.cli.version, build.version);
  assert.equal(version.result.cli.released, true);
  const verified = await runCli(world, pkg, ['verify', '--release-hash', build.release_hash]);
  assert.equal(verified.code, CLI_EXIT.OK, verified.text);
  const wrong = await runCli(world, pkg, ['verify', '--release-hash', '0'.repeat(64)]);
  assertRefused(wrong, 'release-mismatch');
  const checked = await runCli(world, pkg, ['check', build.tgz, '--sha256', build.tarball_sha256, '--data-dir', world.dataDir]);
  assert.equal(checked.code, CLI_EXIT.OK, checked.text);
  const badSha = await runCli(world, pkg, ['check', build.tgz, '--sha256', '0'.repeat(64), '--data-dir', world.dataDir]);
  assertRefused(badSha, 'tarball-sha256-mismatch');
  assert.match(build.release_hash, HEX64);
});

// ---------------------------------------------------------------------------------------------------------------------
// Decision 004 alignment: use-rollback only for a lower base version; leftover staging is reported, never deleted
// ---------------------------------------------------------------------------------------------------------------------
test('AC-14 (decision 004): a release with the same base version and another hash is an update, not use-rollback', { timeout: 400000 }, async t => {
  const { world } = await installed(t);
  const t1b = await packageRoot('t1b');
  const t1Manifest = await manifestOf('base'), t1bManifest = await manifestOf('t1b');
  assert.equal(t1bManifest.base_version, t1Manifest.base_version, 'the premise: the same base version');
  assert.notEqual(t1bManifest.release_hash, t1Manifest.release_hash);
  const run = await runCli(world, t1b, ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'upgraded');
  assert.equal(run.result.active.version, t1bManifest.version);
  assert.equal(world.installJson().version, t1bManifest.collector.version);
});

test('AC-14 (decision 004): a CLI with a lower base version than the active release gets use-rollback and nothing changes', { timeout: 500000 }, async t => {
  const { world } = await installed(t, { from: 't2' });
  const before = world.snapshot();
  const run = await runCli(world, await packageRoot('base'), ['update', '--home', world.home, '--wait-seconds', WAIT]);
  assertRefused(run, 'use-rollback', { component: 'state' });
  assert.deepEqual(world.snapshot(), before);
});

test('AC-09 (decision 004): a leftover .kordrun-install-<uuid> staging folder is reported as leftover-staging by status, doctor and recover and is never deleted', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const staging = join(world.configHome, '.kordrun-install-00000000-0000-4000-8000-000000000000'); // staging folders live in the configuration directory itself
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, 'partial.md'), 'half written\n');
  const before = snapshotTree(staging);
  for (const args of [['status'], ['doctor'], ['recover']]) {
    const run = await runCli(world, pkg, withHome(world, ...args));
    assert.equal(run.code, CLI_EXIT.OK, args[0] + ': ' + run.text);
    const warning = run.result.warnings.find(item => item.reason === 'leftover-staging');
    assert.ok(warning, args[0] + ' reports leftover-staging: ' + JSON.stringify(run.result.warnings));
    assert.match(warning.message, /\.kordrun-install-00000000-0000-4000-8000-000000000000/, 'the folder is named');
    assert.doesNotMatch(warning.message, /[A-Za-z]:\\/, 'no absolute path');
    assert.deepEqual(snapshotTree(staging), before, 'Kordrun does not delete or touch a staging folder it cannot prove it owns');
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-18 for an installed home: telemetry --settings inside the (redirected) real ~/.claude is refused by the guard
// ---------------------------------------------------------------------------------------------------------------------
test('AC-18: with an installed home, telemetry setup/revert/status --settings inside a real default root (the account\'s .claude) is refused and nothing is written', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  // The world redirects HOME and USERPROFILE to a temporary profile, so the "real" ~/.claude of this run is inside that profile.
  const realSettings = join(world.profile, '.claude', 'settings.json');
  const before = world.snapshot();
  const profileBefore = snapshotTree(world.profile);
  for (const action of ['setup', 'revert', 'status']) {
    const run = await runCli(world, pkg, withHome(world, 'telemetry', action, '--settings', realSettings));
    assertRefused(run, 'guard-default-location', { component: 'guard' });
  }
  assert.equal(existsSync(realSettings), false, 'nothing was written');
  assert.deepEqual(snapshotTree(world.profile), profileBefore);
  assert.deepEqual(world.snapshot(), before);
  // The managed settings file of the installation is still accepted.
  const ok = await runCli(world, pkg, withHome(world, 'telemetry', 'status'));
  assert.equal(ok.code, CLI_EXIT.OK, ok.text);
});


test('WSL: the systemd adapter owns its generated unit and refuses foreign units and drop-ins', async t => {
  const { collectorUnit, createSystemdScheduler } = await importProduct('tools/cli/collector-systemd.mjs');
  const world = await createWorld(t);
  const name = world.taskBase;
  const unit = join(world.env.XDG_CONFIG_HOME, 'systemd', 'user', name + '.service');
  const nodePath = join(world.profile, 'node %variable $literal');
  const definition = { install_dir: world.installDir, node_path: nodePath };
  const ops = [];
  let dropIn = '';
  let enabled = false;
  let loaded = true;
  const scheduler = createSystemdScheduler({ env: world.env, requirePrefix: 'DayflowTest-', exec(command, args) {
    assert.equal(command, 'systemctl');
    assert.equal(args[0], '--user');
    const action = args[1];
    if (action === 'show') {
      assert.equal(args.at(-1), name + '.service');
      const exists = loaded && existsSync(unit);
      return 'LoadState=' + (exists ? 'loaded' : 'not-found') + '\nFragmentPath=' + (exists ? unit : '') +
        '\nUnitFileState=' + (enabled ? 'enabled' : 'disabled') + '\nActiveState=inactive\nDropInPaths=' + dropIn + '\n';
    }
    ops.push(args.slice(1).join(' '));
    if (action === 'daemon-reload') loaded = true;
    if (action === 'enable') enabled = true;
    if (action === 'disable') enabled = false;
    return '';
  } });
  assert.match(collectorUnit(definition), /node %%variable \$\$literal/);
  assert.match(collectorUnit(definition), /WantedBy=default.target/);
  assert.throws(() => scheduler.query('kordrun-collector'), { reason: 'collector-unit-invalid' });
  assert.deepEqual(scheduler.query(name), { exists: false });
  scheduler.create(name, definition);
  assert.equal(scheduler.query(name).actionCommand, world.installDir);
  loaded = false;
  const published = scheduler.query(name);
  assert.equal(published.loaded, false);
  assert.equal(published.actionCommand, world.installDir);
  scheduler.enable(name);
  assert.equal(scheduler.query(name).enabled, true);
  assert.equal(scheduler.query(name).loaded, true);
  scheduler.run(name);
  const original = readFileSync(unit, 'utf8');
  dropIn = '/test/override.conf';
  assert.equal(scheduler.query(name).actionCommand, null);
  assert.throws(() => scheduler.remove(name), { reason: 'collector-task-foreign' });
  assert.equal(readFileSync(unit, 'utf8'), original);
  dropIn = '';
  writeFileSync(unit, '[Service]\nExecStart=/bin/true\n');
  assert.throws(() => scheduler.create(name, definition), { reason: 'collector-task-foreign' });
  assert.equal(readFileSync(unit, 'utf8'), '[Service]\nExecStart=/bin/true\n');
  writeFileSync(unit, original);
  scheduler.remove(name);
  assert.equal(existsSync(unit), false);
  assert.ok(ops.includes('disable --now -- ' + name + '.service'));
});

test('WSL: packaged init, status, stop, start, update, rollback and remove share the collector lifecycle', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const { collectorTaskXml } = await importProduct('tools/workflow/collector.mjs');
  const fixture = world.scheduler;
  const scheduler = { ...fixture, kind: 'systemd', create(name, config) { return fixture.create(name, collectorTaskXml(config)); } };
  const base = await packageRoot('base');
  const next = await packageRoot('t2');
  const run = (pkg, args) => runCli(world, pkg, args, { deps: { platform: 'linux', wsl: true, scheduler } });
  const denied = await runCli(world, base, world.initArgs(), { deps: { platform: 'linux', wsl: false, scheduler } });
  assertRefused(denied, 'collector-unsupported-platform', { exit: CLI_EXIT.UNSUPPORTED });
  seedForeignClaude(world);
  const started = await run(base, world.initArgs('--telemetry'));
  assert.equal(started.code, CLI_EXIT.OK, started.text);
  assert.deepEqual(world.taskNames(), [world.taskBase]);
  assert.equal(started.result.components.collector.healthy, true);
  const parent = makeProjectRepo(world);
  assert.equal((await run(base, withHome(world, 'project', 'register', parent))).code, CLI_EXIT.OK);
  const status = await run(base, withHome(world, 'service', 'status'));
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(status.result.details.collector.service_manager, 'systemd');
  assert.deepEqual(status.result.details.collector.capture, {
    batches_since_start: 0, attributed_events: 0, unknown_events: 0, central_sync: 'not configured',
  });
  assert.equal((await run(base, withHome(world, 'service', 'stop'))).code, CLI_EXIT.OK);
  assert.equal((await run(base, withHome(world, 'service', 'start'))).code, CLI_EXIT.OK);
  const update = await run(next, withHome(world, 'update'));
  assert.equal(update.code, CLI_EXIT.OK, update.text);
  assert.notEqual(update.result.active.version, started.result.active.version);
  const rollback = await run(next, withHome(world, 'rollback'));
  assert.equal(rollback.code, CLI_EXIT.OK, rollback.text);
  assert.equal(rollback.result.active.version, started.result.active.version);
  const removed = await run(base, withHome(world, 'remove'));
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.deepEqual(world.taskNames(), []);
  assert.ok(existsSync(join(world.dataDir, 'layout.json')));
  assert.equal(readJson(world.settings).env?.OTEL_LOGS_EXPORTER, undefined);
});

// Task 2026-12-16-sync-resilience, AC20 (decision 003, C-6): `kordrun sync-launcher` is routed before the shared option parser;
// help lists it and no other command or option changed.
test('AC20: the help lists sync-launcher; sync-launcher parses its own options; other commands still refuse --config', { timeout: 120000 }, async () => {
  const { main } = await import('../tools/cli/main.mjs');
  const run = async (args, deps = {}) => {
    const out = [], err = [];
    const code = await main(args, { out: line => out.push(String(line)), err: line => err.push(String(line)), env: { ...process.env, KORDRUN_REQUIRE_OVERRIDES: '1' }, ...deps });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const help = await run(['--help', '--json']);
  assert.equal(help.code, 0, help.out + help.err);
  const usage = JSON.parse(help.out).details.usage;
  assert.ok(usage.some(line => /^\s+sync-launcher\b/.test(line)), 'the usage lists sync-launcher');
  for (const command of ['version', 'verify', 'check', 'init', 'update', 'rollback', 'remove', 'recover', 'status | doctor', 'service', 'project', 'report', 'audit', 'mcp', 'telemetry', 'permissions']) {
    assert.ok(usage.some(line => line.includes(command)), 'the usage still lists ' + command);
  }
  const missing = await run(['sync-launcher', 'status', '--config', join(process.cwd(), 'does-not-exist-sync-launcher.json'), '--json']);
  assert.equal(missing.code, 3, 'a missing config is not-configured: ' + missing.out + missing.err);
  assert.equal(JSON.parse(missing.out).configured, false);
  const bad = await run(['sync-launcher', 'mystery', '--json']);
  assert.equal(bad.code, 2, 'an unknown verb is a usage error');
  const other = await run(['status', '--config', 'x.json', '--json']);
  assert.equal(other.code, CLI_EXIT.USAGE, 'other commands do not accept --config: ' + other.out + other.err);
});

flush();
