// Follow-up F001 (collector install directory ownership), regression tests through the packaged CLI.
//
// Reported defect: `kordrun init --install-dir <dir>` succeeded although <dir> already held unrelated files, and `kordrun remove` then deleted
// them (the whole install directory, recursively). The rules under test (follow-ups/F001/plan.md):
//   - check (no installation) and a first init refuse an existing, non-empty install directory that this installation does not manage:
//     reason collector-dir-not-empty, exit 1, before any change;
//   - an empty pre-existing directory is accepted;
//   - remove deletes only what Kordrun owns (app*, install.json, the switch marker, its temporary files) and keeps everything else, with a
//     warning collector-dir-kept; the directory itself goes only when nothing else is left;
//   - an interrupted first init (a pending record that names the directory) stays recoverable.
// Everything runs in an isolated world: temporary directories, the file-backed fake scheduler (DayflowTest-* task names), a free port.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test as nodeTest } from 'node:test';
import {
  CLI_EXIT, REPO, assertRefused, buildRelease, createDenyScheduler, createWorld, freePort, importProduct, makeProjectRepo, packageRoot, readCalls, runCli, runCliChild, seedForeignClaude,
  snapshotTree, suiteOf, waitFor, workspace
} from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('collector install directory ownership', { prebuild: ['base'] });

const NOTES = 'unrelated notes the user keeps here\n';
const BYTES = Buffer.from([0, 1, 2, 250, 251, 252, 10, 13, 0]);
const reasons = result => [...(result.refusals ?? []), ...(result.warnings ?? [])].map(item => item.reason);
const noScheduling = world => assert.deepEqual(world.calls().filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change was attempted');

/** An install directory that already holds an unrelated file and an unrelated subfolder with a file. */
function plantForeign(world) {
  mkdirSync(join(world.installDir, 'foreign-folder'), { recursive: true });
  writeFileSync(join(world.installDir, 'notes.txt'), NOTES);
  writeFileSync(join(world.installDir, 'foreign-folder', 'data.bin'), BYTES);
}
const checkArgs = world => ['check', buildRelease('base').tgz, '--home', world.home, '--data-dir', world.dataDir, '--install-dir', world.installDir,
  '--task-name', world.taskBase, '--port', String(world.port)];

async function installed(t) {
  const world = await createWorld(t);
  const seeded = seedForeignClaude(world);
  const pkg = await packageRoot('base');
  const first = await runCli(world, pkg, world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  await waitFor(() => world.health(), { what: 'the first collector' });
  return { world, pkg, seeded };
}

test('F001-1: check refuses an existing install directory with unrelated files (collector-dir-not-empty, exit 1) and changes nothing', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const seeded = seedForeignClaude(world);
  const pkg = await packageRoot('base');
  plantForeign(world);
  const before = world.snapshot();
  const settingsBefore = readFileSync(seeded.settings, 'utf8');
  const run = await runCli(world, pkg, checkArgs(world));
  assertRefused(run, 'collector-dir-not-empty');
  assert.equal(run.result.exit, CLI_EXIT.REFUSED);
  assert.deepEqual(world.snapshot(), before, 'listing and bytes of every location are unchanged');
  assert.equal(readFileSync(join(world.installDir, 'notes.txt'), 'utf8'), NOTES);
  assert.deepEqual(readFileSync(join(world.installDir, 'foreign-folder', 'data.bin')), BYTES);
  assert.equal(existsSync(world.home), false, 'no Kordrun home, no state, no release store');
  assert.equal(existsSync(join(world.configHome, 'skills', 'kordrun')), false, 'no plugin');
  assert.equal(readFileSync(seeded.settings, 'utf8'), settingsBefore, 'the Claude settings are unchanged');
  assert.deepEqual(world.taskNames(), [], 'no scheduled task');
  noScheduling(world);
});

test('F001-1: the first init refuses it before any change (collector-dir-not-empty, exit 1)', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const seeded = seedForeignClaude(world);
  const pkg = await packageRoot('base');
  plantForeign(world);
  const before = world.snapshot();
  const settingsBefore = readFileSync(seeded.settings, 'utf8');
  const run = await runCli(world, pkg, world.initArgs());
  assertRefused(run, 'collector-dir-not-empty');
  assert.equal(run.result.exit, CLI_EXIT.REFUSED);
  assert.deepEqual(run.result.changed, [], 'nothing changed');
  assert.deepEqual(world.snapshot(), before, 'listing and bytes of every location are unchanged');
  assert.equal(readFileSync(join(world.installDir, 'notes.txt'), 'utf8'), NOTES);
  assert.deepEqual(readFileSync(join(world.installDir, 'foreign-folder', 'data.bin')), BYTES);
  assert.equal(world.hasState(), false, 'no installation.json');
  assert.equal(existsSync(world.home), false, 'no release store');
  assert.equal(existsSync(join(world.configHome, 'skills', 'kordrun')), false, 'no plugin under the Claude directory');
  assert.equal(readFileSync(seeded.settings, 'utf8'), settingsBefore, 'no settings or telemetry change');
  assert.deepEqual(world.taskNames(), [], 'no scheduled task');
  noScheduling(world);
  assert.equal(await world.health(), null, 'no collector was started');
  assert.equal(existsSync(join(world.installDir, 'install.json')), false);
  assert.equal(existsSync(join(world.installDir, 'app')), false);
});

test('F001-1: an empty pre-existing install directory is accepted (the refusal is not over-broad)', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  mkdirSync(world.installDir, { recursive: true });
  const checked = await runCli(world, pkg, checkArgs(world));
  assert.equal(checked.code, CLI_EXIT.OK, 'check: ' + checked.text);
  assert.ok(!reasons(checked.result).includes('collector-dir-not-empty'), JSON.stringify(checked.result));
  const run = await runCli(world, pkg, world.initArgs());
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.components.collector.healthy, true);
  assert.equal(existsSync(join(world.installDir, 'install.json')), true);
  assert.equal(existsSync(join(world.installDir, 'app', 'collector.mjs')), true);
});

test('F001-2: remove keeps unrelated entries added after a managed install, and removes only what Kordrun owns', { timeout: 400000 }, async t => {
  const { world, pkg, seeded } = await installed(t);
  // Foreign entries appear next to the managed ones after the setup.
  mkdirSync(join(world.installDir, 'keep'), { recursive: true });
  writeFileSync(join(world.installDir, 'after.txt'), NOTES);
  writeFileSync(join(world.installDir, 'keep', 'data.bin'), BYTES);
  const repo = makeProjectRepo(world);
  const registered = await runCli(world, pkg, ['project', 'register', repo, '--home', world.home]);
  assert.equal(registered.code, CLI_EXIT.OK, registered.text);
  const registrations = snapshotTree(join(world.dataDir, 'projects'));
  assert.ok(registrations && Object.keys(registrations).length > 0, 'the registration is on disk');
  const settingsBefore = readFileSync(seeded.settings, 'utf8');
  assert.ok(world.taskNames().length === 1);

  const removed = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(removed.result.ok, true);
  assert.equal(removed.result.components.collector.state, 'removed');
  // The service is gone: no task, nothing answers on the port.
  assert.deepEqual(world.taskNames(), [], 'the scheduled task is gone');
  await waitFor(async () => (await world.health()) === null, { timeoutMs: 20000, what: 'the collector to stop' });
  // Owned entries are gone, unrelated ones are exactly as they were.
  assert.equal(existsSync(join(world.installDir, 'app')), false, 'app/ is gone');
  assert.equal(existsSync(join(world.installDir, 'install.json')), false, 'install.json is gone');
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false);
  assert.equal(existsSync(world.installDir), true, 'the install directory stays (it is not empty)');
  assert.equal(readFileSync(join(world.installDir, 'after.txt'), 'utf8'), NOTES);
  assert.deepEqual(readFileSync(join(world.installDir, 'keep', 'data.bin')), BYTES);
  assert.deepEqual(Object.keys(snapshotTree(world.installDir)).sort(), ['after.txt', 'keep', 'keep/data.bin'], 'only the unrelated entries remain');
  // The audit data, the registration and the unrelated Claude settings are untouched.
  assert.equal(existsSync(join(world.dataDir, 'layout.json')), true, 'the audit data directory is kept');
  assert.deepEqual(snapshotTree(join(world.dataDir, 'projects')), registrations, 'the project registration is kept');
  assert.equal(readFileSync(seeded.settings, 'utf8'), settingsBefore, 'unrelated keys of the Claude settings remain');
  const listed = await runCli(world, pkg, ['project', 'list', '--home', world.home, '--data-dir', world.dataDir]);
  assert.equal(listed.code, CLI_EXIT.OK, listed.text);
  assert.equal(listed.result.details.projects.length, 1, 'the project is still registered');
  assert.ok(reasons(removed.result).includes('collector-dir-kept'), 'a warning names the kept entries: ' + JSON.stringify(removed.result.warnings));
});

test('F001-2: remove deletes the install directory when only owned entries exist', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  assert.equal(existsSync(join(world.installDir, 'install.json')), true);
  const removed = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(removed.result.components.collector.state, 'removed');
  assert.ok(!reasons(removed.result).includes('collector-dir-kept'), 'nothing was kept: ' + JSON.stringify(removed.result.warnings));
  assert.equal(existsSync(world.installDir), false, 'no install directory is left');
  assert.deepEqual(world.taskNames(), []);
  assert.equal(existsSync(join(world.dataDir, 'layout.json')), true, 'the audit data directory is kept');
});

test('F001-1: an interrupted first init (crash after app-renamed) leaves owned entries that kordrun recover completes, not collector-dir-not-empty', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const crashed = await runCliChild(world, pkg, world.initArgs(), { crashAt: 'app-renamed' });
  assert.equal(crashed.crashed, true, 'the child died at the checkpoint: ' + crashed.text + crashed.stderr);
  assert.ok(world.stateFile().pending, 'the pending init record names the install');
  assert.equal(existsSync(join(world.installDir, 'app')), true, 'owned leftovers are in the directory');
  const recovered = await runCli(world, pkg, ['recover', '--home', world.home, '--wait-seconds', '25']);
  assert.ok(!reasons(recovered.result).includes('collector-dir-not-empty'), 'recover is not refused for owned leftovers: ' + recovered.text);
  assert.equal(recovered.code, CLI_EXIT.OK, recovered.text);
  assert.equal(world.stateFile().pending ?? null, null);
  const health = await waitFor(() => world.health(), { what: 'the collector after recovery' });
  assert.ok(health.collector_version);
  assert.equal(existsSync(join(world.installDir, 'install.json')), true);
});

test('F001-1: init after that crash recovers the pending init first (recovered-finished, exit 1) and is not refused for owned leftovers; a second init then reports the collector installed', { timeout: 400000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const crashed = await runCliChild(world, pkg, world.initArgs(), { crashAt: 'app-renamed' });
  assert.equal(crashed.crashed, true, crashed.text + crashed.stderr);
  const again = await runCli(world, pkg, world.initArgs());
  assert.ok(!reasons(again.result).includes('collector-dir-not-empty'), 'the rerun is not refused for owned leftovers: ' + again.text);
  // init recovers an interrupted init before anything else and then asks for a rerun (recovery-first: exit 1, next kordrun init).
  assert.equal(again.code, CLI_EXIT.REFUSED, again.text);
  assert.equal(again.result.outcome, 'recovered-finished');
  assert.deepEqual(again.result.refusals, []);
  assert.ok(again.result.next.includes('kordrun init'), JSON.stringify(again.result.next));
  assert.equal(world.stateFile().pending ?? null, null);
  const second = await runCli(world, pkg, world.initArgs());
  assert.equal(second.code, CLI_EXIT.OK, second.text);
  assert.ok(!reasons(second.result).includes('collector-dir-not-empty'), second.text);
  assert.equal((await waitFor(() => world.health(), { what: 'the collector' })).collector_version, second.result.components.collector.version);
});

test('F001-1: a regular file named app in a pre-existing directory is collector-dir-not-empty for check, not collector-unmanaged', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  mkdirSync(world.installDir, { recursive: true });
  writeFileSync(join(world.installDir, 'app'), 'this is a file, not a collector app folder\n');
  const before = world.snapshot();
  const run = await runCli(world, pkg, checkArgs(world));
  assertRefused(run, 'collector-dir-not-empty');
  assert.ok(!reasons(run.result).includes('collector-unmanaged'), 'a file named app is not a collector: ' + JSON.stringify(run.result.refusals));
  assert.deepEqual(world.snapshot(), before);
  noScheduling(world);
});

flush();

// ---------------------------------------------------------------------------------------------------------------------
// The collector module and the collector.mjs CLI directly (acceptance 3, 4 and 5 of the plan, and the remove edge cases)
// ---------------------------------------------------------------------------------------------------------------------
const NOTE_FILE = 'notes.txt';
const module = () => importProduct('tools/workflow/collector.mjs');
const scratch = () => mkdtempSync(join(workspace(), 'own-')); // below the process workspace, removed at exit
const quiet = { out: () => {}, err: () => {}, warn: () => {} };
const sorted = list => [...list].sort();
/** The collector app files with their real names (content irrelevant for ownership). */
const writeAppFiles = (dir, names) => { mkdirSync(dir, { recursive: true }); for (const name of names) writeFileSync(join(dir, name), '// ' + name + String.fromCharCode(10)); };
/** A link (junction on Windows) to `target` at `path`; null when this machine cannot create it. */
function link(target, path) {
  try { symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir'); return path; } catch { return null; }
}
const firstInstall = async (installDir, dataDir, scheduler) => {
  const { installCollector } = await module();
  return installCollector({
    installDir, dataDir, port: await freePort(), settingsPath: null, candidates: ['DayflowTest-ownership-a', 'DayflowTest-ownership-b'], legacyCandidates: [], managed: false, requireService: false,
  }, {
    scheduler, platform: 'win32', sourceDir: join(REPO, 'tools', 'workflow'), ...quiet, probe: async () => null,
    exec: () => { throw new Error('no process may be touched'); }, env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: dataDir }, waitMs: 1000,
  });
};
const uninstall = async (installDir, extra = {}) => (await module()).uninstallCollector({ installDir, installed: null, candidates: [], dataDir: null, ...extra }, { platform: 'linux', ...quiet });

describe('collector module and collector.mjs directly', () => {
  nodeTest('acceptance 3: a first installCollector refuses a foreign top-level entry before anything is staged', async () => {
    const dir = scratch(), installDir = join(dir, 'install'), dataDir = join(dir, 'data'), stateDir = join(dir, 'state');
    mkdirSync(join(installDir, 'foreign-folder'), { recursive: true });
    writeFileSync(join(installDir, NOTE_FILE), NOTES);
    writeFileSync(join(installDir, 'foreign-folder', 'data.bin'), BYTES);
    const before = snapshotTree(installDir);
    const run = await firstInstall(installDir, dataDir, createDenyScheduler({ dir: stateDir }));
    assert.equal(run.outcome, 'refused');
    assert.equal(run.reason, 'collector-dir-not-empty');
    assert.equal(run.code, 1);
    assert.deepEqual(snapshotTree(installDir), before, 'the directory is unchanged');
    assert.equal(existsSync(join(installDir, 'app.new')), false, 'nothing was staged');
    assert.equal(existsSync(dataDir), false, 'no audit store was created');
    assert.deepEqual(readCalls(stateDir).filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change');
  });

  nodeTest('acceptance 3: a first installCollector refuses a foreign file inside app/', async () => {
    const dir = scratch(), installDir = join(dir, 'install'), dataDir = join(dir, 'data'), stateDir = join(dir, 'state');
    mkdirSync(join(installDir, 'app'), { recursive: true });
    writeFileSync(join(installDir, 'app', 'extra.txt'), NOTES);
    const before = snapshotTree(installDir);
    const run = await firstInstall(installDir, dataDir, createDenyScheduler({ dir: stateDir }));
    assert.equal(run.reason, 'collector-dir-not-empty', JSON.stringify(run));
    assert.equal(run.code, 1);
    assert.deepEqual(snapshotTree(installDir), before);
    assert.equal(existsSync(join(installDir, 'app.new')), false);
    assert.equal(existsSync(dataDir), false);
  });

  nodeTest('acceptance 3: owned leftovers (app.new with collector files, an owned temporary file) are accepted by a first installCollector', async () => {
    const { COLLECTOR_APP_FILES } = await module();
    const dir = scratch(), installDir = join(dir, 'install'), dataDir = join(dir, 'data'), stateDir = join(dir, 'state');
    writeAppFiles(join(installDir, 'app.new'), COLLECTOR_APP_FILES);
    writeFileSync(join(installDir, '.0a1b2c3d-0000-4000-8000-0123456789ab.tmp'), '{}');
    // The deny scheduler fails at the first task creation, which is after the ownership check: the install got past it.
    await assert.rejects(firstInstall(installDir, dataDir, createDenyScheduler({ dir: stateDir })), /the scheduler must not be reached: create/);
  });

  nodeTest('acceptance 5: the standalone collector.mjs uninstall keeps an unrelated top-level file and folder and removes the owned entries', async () => {
    const { main, COLLECTOR_APP_FILES } = await module();
    const dir = scratch(), installDir = join(dir, 'install'), dataDir = join(dir, 'data');
    writeAppFiles(join(installDir, 'app'), COLLECTOR_APP_FILES);
    writeFileSync(join(installDir, 'install.json'), '{}');
    mkdirSync(join(installDir, 'keep'), { recursive: true });
    writeFileSync(join(installDir, NOTE_FILE), NOTES);
    writeFileSync(join(installDir, 'keep', 'data.bin'), BYTES);
    const lines = [];
    const code = await main(['uninstall', '--install-dir', installDir, '--data-dir', dataDir], {
      platform: 'linux', env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: dataDir }, out: line => lines.push(line), err: line => lines.push(line), probe: async () => null,
      exec: () => { throw new Error('no process may be touched'); },
    });
    assert.equal(code, 0, lines.join(String.fromCharCode(10)));
    assert.equal(existsSync(join(installDir, 'app')), false);
    assert.equal(existsSync(join(installDir, 'install.json')), false);
    assert.equal(readFileSync(join(installDir, NOTE_FILE), 'utf8'), NOTES);
    assert.deepEqual(readFileSync(join(installDir, 'keep', 'data.bin')), BYTES);
    assert.deepEqual(sorted(readdirSync(installDir)), ['keep', NOTE_FILE], 'only the unrelated entries remain, and the directory itself');
  });

  nodeTest('remove edge: a foreign file inside app/ is kept as app/<name>, the other collector files go, app/ remains', async () => {
    const { COLLECTOR_APP_FILES } = await module();
    const installDir = join(scratch(), 'install');
    writeAppFiles(join(installDir, 'app'), COLLECTOR_APP_FILES);
    writeFileSync(join(installDir, 'app', 'extra.txt'), NOTES);
    writeFileSync(join(installDir, 'install.json'), '{}');
    const result = await uninstall(installDir);
    assert.equal(result.code, 0);
    assert.deepEqual(result.kept_entries, ['app/extra.txt']);
    assert.equal(result.install_removed, false);
    assert.deepEqual(readdirSync(join(installDir, 'app')), ['extra.txt']);
    assert.equal(readFileSync(join(installDir, 'app', 'extra.txt'), 'utf8'), NOTES);
    assert.equal(existsSync(join(installDir, 'install.json')), false);
  });

  nodeTest('remove edge: a regular file named app and a folder named install.json are not owned and are kept', async () => {
    const installDir = join(scratch(), 'install');
    mkdirSync(join(installDir, 'install.json'), { recursive: true });
    writeFileSync(join(installDir, 'install.json', 'inner.txt'), NOTES);
    writeFileSync(join(installDir, 'app'), 'a file named app' + String.fromCharCode(10));
    const before = snapshotTree(installDir);
    const result = await uninstall(installDir);
    assert.equal(result.install_removed, false);
    assert.ok(result.kept_entries.includes('app') && result.kept_entries.includes('install.json'), JSON.stringify(result.kept_entries));
    assert.deepEqual(snapshotTree(installDir), before, 'nothing was deleted');
  });

  nodeTest('remove edge: a junction or symlink named app.old is kept and its target is untouched', async t => {
    const { COLLECTOR_APP_FILES } = await module();
    const dir = scratch(), installDir = join(dir, 'install'), outside = join(dir, 'outside');
    writeAppFiles(join(installDir, 'app'), COLLECTOR_APP_FILES);
    writeFileSync(join(installDir, 'install.json'), '{}');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'collector.mjs'), 'outside file, must survive');
    writeFileSync(join(outside, 'precious.txt'), NOTES);
    if (!link(outside, join(installDir, 'app.old'))) return t.skip('a link cannot be created here');
    const outsideBefore = snapshotTree(outside);
    const result = await uninstall(installDir);
    assert.ok(result.kept_entries.includes('app.old'), JSON.stringify(result.kept_entries));
    assert.equal(lstatSync(join(installDir, 'app.old')).isSymbolicLink(), true, 'the link itself remains');
    assert.deepEqual(snapshotTree(outside), outsideBefore, 'the target of the link is untouched');
    assert.equal(existsSync(join(installDir, 'app')), false, 'the owned app folder was removed');
    assert.equal(result.install_removed, false);
  });

  nodeTest('linked install directory: owned entries in the target are removed, the foreign file and the link remain, install_removed is false', async t => {
    const { COLLECTOR_APP_FILES } = await module();
    const dir = scratch(), real = join(dir, 'real-install'), linked = join(dir, 'install-link');
    writeAppFiles(join(real, 'app'), COLLECTOR_APP_FILES);
    writeFileSync(join(real, 'install.json'), '{}');
    writeFileSync(join(real, NOTE_FILE), NOTES);
    if (!link(real, linked)) return t.skip('a link cannot be created here');
    const result = await uninstall(linked);
    assert.equal(result.code, 0, JSON.stringify(result));
    assert.equal(result.install_removed, false);
    assert.equal(existsSync(join(real, 'app')), false, 'the owned app folder in the target is removed');
    assert.equal(existsSync(join(real, 'install.json')), false);
    assert.equal(readFileSync(join(real, NOTE_FILE), 'utf8'), NOTES, 'the foreign file in the target remains');
    assert.equal(lstatSync(linked).isSymbolicLink(), true, 'the link itself remains');
    assert.equal(existsSync(real), true);
  });
});
