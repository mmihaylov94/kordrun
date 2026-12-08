// AC-18: the test guard (KORDRUN_REQUIRE_OVERRIDES=1 or DAYFLOW_REQUIRE_OVERRIDES=1) for the step 7 CLI.
//  - pure: realDefaultRoots / insideRealDefault in machine-local.mjs (R2 D8);
//  - CLI: every command refuses defaults, paths inside the real account's default roots, non-DayflowTest- task names and
//    ports 4319/4320. The CLI runs in a CHILD process whose HOME, USERPROFILE, LOCALAPPDATA, APPDATA and XDG_* are redirected
//    into a temporary profile (so the "real roots" it computes from the environment are temporary directories), with a
//    scheduler that refuses every change. Nothing here can reach the real account even if the product failed to refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import {
  CLI_EXIT, LEGACY_TASK_NAMES, assertRefused, buildRelease, createWorld, importProduct, packageRoot, readCalls, runCliChild, snapshotTree,
} from './kordrun-fixtures.mjs';

const WINDOWS = process.platform === 'win32';
const { realDefaultRoots, insideRealDefault } = await importProduct('tools/workflow/machine-local.mjs');
const key = path => (WINDOWS ? path.toLowerCase() : path);

// --------------------------------------------------------------------------------------------------
// Pure: the real default roots
// --------------------------------------------------------------------------------------------------
function fakeAccount(t, { withEnvironment = true } = {}) {
  const base = tempDir(t, 'kordrun-guard-');
  const home = join(base, 'home');
  const local = join(base, 'local'), roaming = join(base, 'roaming'), xdgData = join(base, 'xdg-data'), xdgConfig = join(base, 'xdg-config');
  for (const dir of [home, local, roaming, xdgData, xdgConfig]) mkdirSync(dir, { recursive: true });
  const env = withEnvironment ? (WINDOWS ? { LOCALAPPDATA: local, APPDATA: roaming } : { XDG_DATA_HOME: xdgData, XDG_CONFIG_HOME: xdgConfig }) : {};
  const dataBase = withEnvironment ? (WINDOWS ? local : xdgData) : (WINDOWS ? join(home, 'AppData', 'Local') : join(home, '.local', 'share'));
  const configBase = withEnvironment ? (WINDOWS ? roaming : xdgConfig) : (WINDOWS ? join(home, 'AppData', 'Roaming') : join(home, '.config'));
  const roots = {
    kordrun: join(dataBase, WINDOWS ? 'Kordrun' : 'kordrun'), dayflow: join(dataBase, WINDOWS ? 'Dayflow' : 'dayflow'),
    machine: join(configBase, WINDOWS ? 'Kordrun' : 'kordrun'), claude: join(home, '.claude'),
  };
  return { base, home, env, roots, options: { env, platform: process.platform, home } };
}

test('realDefaultRoots lists the Kordrun and Dayflow data homes, the machine-file folder and ~/.claude', t => {
  for (const withEnvironment of [true, false]) {
    const account = fakeAccount(t, { withEnvironment });
    const listed = [...realDefaultRoots(account.options)].map(key);
    for (const [name, root] of Object.entries(account.roots)) assert.ok(listed.includes(key(root)), `${name} root (${withEnvironment ? 'from the environment' : 'from the home directory'}) is listed`);
  }
});

test('a path equal to a real default root, or inside one, is inside; siblings, parents and unrelated paths are not', t => {
  const { roots, options, base } = fakeAccount(t);
  for (const [name, root] of Object.entries(roots)) {
    assert.equal(insideRealDefault(root, options), true, name + ' itself');
    assert.equal(insideRealDefault(join(root, 'child'), options), true, name + ' child');
    assert.equal(insideRealDefault(join(root, 'a', 'b', 'c.json'), options), true, name + ' descendant');
    assert.equal(insideRealDefault(join(root, 'a', '..'), options), true, name + ' through ..');
    assert.equal(insideRealDefault(join(root, 'x', '..', '..', 'sibling'), options), false, name + ' escaped through ..');
    assert.equal(insideRealDefault(root + '-other', options), false, name + ' with a shared name prefix');
    assert.equal(insideRealDefault(root + '2', options), false, name + ' with a longer last segment');
    assert.equal(insideRealDefault(join(root, '..'), options), false, name + ' parent');
  }
  assert.equal(insideRealDefault(join(roots.claude, 'settings.json'), options), true);
  assert.equal(insideRealDefault(join(roots.claude, 'skills', 'kordrun'), options), true);
  assert.equal(insideRealDefault(join(base, 'unrelated', 'folder'), options), false);
  assert.equal(insideRealDefault(options.home, options), false, 'the home directory itself is not a root');
  assert.equal(insideRealDefault(join(options.home, '.claude2'), options), false);
  assert.equal(insideRealDefault('', options), false);
});

test('on Windows the comparison ignores case and trailing separators', { skip: !WINDOWS }, t => {
  const { roots, options } = fakeAccount(t);
  assert.equal(insideRealDefault(roots.kordrun.toUpperCase(), options), true);
  assert.equal(insideRealDefault(join(roots.dayflow, 'agent-audit').toLowerCase(), options), true);
  assert.equal(insideRealDefault(roots.claude + '\\', options), true);
  assert.equal(insideRealDefault(roots.claude.replace(/\\/g, '/') + '/settings.json', options), true);
});

test('with no injected account the roots are the real ones: the real ~/.claude and the real profile directory count, a temporary directory does not', () => {
  const profile = userInfo().homedir;
  assert.equal(insideRealDefault(join(profile, '.claude', 'settings.json')), true);
  assert.equal(insideRealDefault(join(profile, '.claude')), true);
  const dataRoot = WINDOWS ? join(process.env.LOCALAPPDATA ?? join(profile, 'AppData', 'Local'), 'Kordrun') : join(process.env.XDG_DATA_HOME ?? join(profile, '.local', 'share'), 'kordrun');
  assert.equal(insideRealDefault(join(dataRoot, 'agent-audit')), true);
  assert.equal(insideRealDefault(join(tmpdir(), 'kordrun-not-a-root')), false);
});

// --------------------------------------------------------------------------------------------------
// CLI: every command, child process, redirected profile, refusing scheduler
// --------------------------------------------------------------------------------------------------
const roots = world => ({
  kordrun: WINDOWS ? join(world.local, 'Kordrun') : join(world.env.XDG_DATA_HOME, 'kordrun'),
  dayflow: WINDOWS ? join(world.local, 'Dayflow') : join(world.env.XDG_DATA_HOME, 'dayflow'),
  machine: WINDOWS ? join(world.roaming, 'Kordrun') : join(world.env.XDG_CONFIG_HOME, 'kordrun'),
  claude: join(world.profile, '.claude'),
});

const guardEnv = (world, extra = {}) => {
  const env = { ...world.env };
  for (const name of ['KORDRUN_HOME', 'CLAUDE_CONFIG_DIR', 'KORDRUN_AUDIT_HOME', 'KORDRUN_COLLECTOR_HOME']) delete env[name];
  Object.assign(env, extra);
  for (const [name, value] of Object.entries(extra)) if (value === undefined) delete env[name];
  return env;
};

const withFlag = (args, flag, value) => {
  const copy = [...args];
  const index = copy.indexOf(flag);
  assert.ok(index >= 0, flag + ' is part of the standard arguments');
  copy[index + 1] = value;
  return copy;
};
const withoutFlag = (args, flag) => {
  const copy = [...args];
  const index = copy.indexOf(flag);
  assert.ok(index >= 0, flag + ' is part of the standard arguments');
  copy.splice(index, 2);
  return copy;
};

async function scenario(t) {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const before = snapshotTree(world.profile);
  const run = async (args, { env = guardEnv(world), reason = 'guard-default-location', exit, component = 'guard' } = {}) => {
    const outcome = await runCliChild(world, pkg, args, { scheduler: 'deny', env, waitMs: 3000 });
    assertRefused(outcome, reason, { component, ...(exit === undefined ? {} : { exit }) });
    return outcome;
  };
  const verifyNothingHappened = () => {
    assert.deepEqual(snapshotTree(world.profile), before, 'the temporary profile (home, local, roaming, Claude directory) is unchanged');
    for (const dir of [world.home, world.configHome, world.installDir, world.dataDir]) assert.equal(existsSync(dir), false, 'not created: ' + dir);
    const calls = readCalls(world.stateDir);
    assert.deepEqual(calls.filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change was attempted');
    for (const call of calls) assert.ok(!LEGACY_TASK_NAMES.includes(call.name), 'the legacy task ' + call.name + ' was queried under the guard');
  };
  return { world, pkg, run, verifyNothingHappened, roots: roots(world) };
}

test('without any explicit location every command refuses the defaults (guard-default-location) and changes nothing', { timeout: 240000 }, async t => {
  const { world, run, verifyNothingHappened } = await scenario(t);
  const repo = world.dir;
  const commands = [
    ['init', '--port', String(world.port), '--task-name', world.taskBase], ['init', '--no-collector'],
    ['update'], ['rollback'], ['remove'], ['recover'], ['status'], ['doctor'],
    ['service', 'start'], ['service', 'stop'], ['service', 'status'],
    ['project', 'list'], ['project', 'register', repo], ['project', 'unregister', repo],
    ['telemetry', 'setup'], ['telemetry', 'revert'], ['telemetry', 'status'],
    ['report', repo],
  ];
  for (const args of commands) {
    const outcome = await run(args);
    assert.ok(outcome.result.refusals.every(item => item.component === 'guard'), args.join(' '));
  }
  verifyNothingHappened();
});

test('the legacy guard variable DAYFLOW_REQUIRE_OVERRIDES=1 refuses the same way', { timeout: 120000 }, async t => {
  const { world, run, verifyNothingHappened } = await scenario(t);
  const env = guardEnv(world, { KORDRUN_REQUIRE_OVERRIDES: undefined, DAYFLOW_REQUIRE_OVERRIDES: '1' });
  for (const args of [['init', '--no-collector'], ['update'], ['status'], ['project', 'list']]) await run(args, { env });
  verifyNothingHappened();
});

test('an explicit location inside a real default root is refused for the home, the Claude directory, the install and data directories and the settings file', { timeout: 300000 }, async t => {
  const { world, run, verifyNothingHappened, roots: real } = await scenario(t);
  const standard = world.initArgs();
  const inside = {
    '--home': [join(real.kordrun, 'home'), real.kordrun, join(real.dayflow, 'kordrun-home'), join(real.machine, 'home')],
    '--config-home': [real.claude, join(real.claude, 'nested')],
    '--install-dir': [join(real.kordrun, 'collector'), join(real.dayflow, 'collector'), real.dayflow],
    '--data-dir': [join(real.dayflow, 'agent-audit'), join(real.kordrun, 'agent-audit'), real.kordrun, join(real.claude, 'audit')],
  };
  for (const [flag, values] of Object.entries(inside)) {
    for (const value of values) await run(withFlag(standard, flag, value));
  }
  for (const value of [join(real.claude, 'settings.json'), join(real.kordrun, 'settings.json')]) await run(world.initArgs('--telemetry', '--settings', value));
  // The other commands take the home (and, where they have one, the data directory or settings file) the same way.
  for (const home of [join(real.kordrun, 'home'), real.kordrun, join(real.machine, 'home')]) {
    for (const args of [['update'], ['rollback'], ['remove'], ['recover'], ['status'], ['doctor'], ['service', 'status'], ['service', 'start'], ['service', 'stop'],
      ['project', 'list'], ['telemetry', 'status'], ['telemetry', 'setup'], ['telemetry', 'revert']]) {
      await run([...args, '--home', home]);
    }
  }
  for (const dataDir of [join(real.dayflow, 'agent-audit'), join(real.kordrun, 'agent-audit')]) {
    await run(['project', 'list', '--home', world.home, '--data-dir', dataDir]);
    await run(['project', 'register', world.dir, '--home', world.home, '--data-dir', dataDir]);
    await run(['project', 'unregister', world.dir, '--home', world.home, '--data-dir', dataDir]);
  }
  // --settings inside the real ~/.claude is checked once an installation exists (telemetry has nothing to act on in a
  // home that is not installed: exit 3, nothing changed); that case is covered in kordrun-cli.test.mjs with an installed world.
  verifyNothingHappened();
});

test('the same locations given through KORDRUN_HOME, CLAUDE_CONFIG_DIR and KORDRUN_AUDIT_HOME are refused too', { timeout: 120000 }, async t => {
  const { world, run, verifyNothingHappened, roots: real } = await scenario(t);
  await run(['status'], { env: guardEnv(world, { KORDRUN_HOME: join(real.kordrun, 'home') }) });
  await run(['update'], { env: guardEnv(world, { KORDRUN_HOME: join(real.dayflow, 'home') }) });
  const args = withoutFlag(world.initArgs(), '--config-home');
  await run(args, { env: guardEnv(world, { CLAUDE_CONFIG_DIR: real.claude }) });
  await run(withoutFlag(world.initArgs(), '--data-dir'), { env: guardEnv(world, { KORDRUN_AUDIT_HOME: join(real.dayflow, 'agent-audit') }) });
  await run(['project', 'list', '--home', world.home], { env: guardEnv(world, { KORDRUN_AUDIT_HOME: join(real.dayflow, 'agent-audit') }) });
  verifyNothingHappened();
});

test('init refuses task names outside the DayflowTest- prefix, including the live legacy task names (guard-task-name)', { timeout: 120000 }, async t => {
  const { world, run, verifyNothingHappened } = await scenario(t);
  for (const name of ['Kordrun', 'DayflowTokenCollector', 'KordrunTokenCollector', 'dayflowtest-lowercase', 'Other-DayflowTest-x']) {
    await run(withFlag(world.initArgs(), '--task-name', name), { reason: 'guard-task-name' });
  }
  // Names that are not even a simple task name base are a usage error before the guard looks at the prefix.
  for (const name of ['Dayflow\\TokenCollector', 'DayflowTest-ok\\child', '']) {
    await run(withFlag(world.initArgs(), '--task-name', name), { reason: 'usage', exit: 2, component: 'usage' });
  }
  verifyNothingHappened();
});

test('init refuses the live receiver and collector ports 4319 and 4320 (guard-port), also when no port is given', { timeout: 120000 }, async t => {
  const { world, run, verifyNothingHappened } = await scenario(t);
  for (const port of ['4319', '4320']) await run(withFlag(world.initArgs(), '--port', port), { reason: 'guard-port' });
  await run(withoutFlag(world.initArgs(), '--port'), { reason: 'guard-port' });
  verifyNothingHappened();
});

test('the guard does not block what has no location: version and verify work without any explicit location', { timeout: 120000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const build = buildRelease('base');
  const version = await runCliChild(world, pkg, ['version'], { scheduler: 'deny', env: guardEnv(world) });
  assert.equal(version.code, CLI_EXIT.OK, version.text);
  assert.equal(version.result.cli.version, build.version);
  assert.equal(version.result.cli.release_hash, build.release_hash);
  assert.equal(version.result.cli.released, true);
  const verified = await runCliChild(world, pkg, ['verify', '--release-hash', build.release_hash], { scheduler: 'deny', env: guardEnv(world) });
  assert.equal(verified.code, CLI_EXIT.OK, verified.text);
  assert.equal(verified.result.ok, true);
});

test('with every location explicit and outside the real roots the guard lets the command through (no collector needed)', { timeout: 120000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const status = await runCliChild(world, pkg, ['status', '--home', world.home], { scheduler: 'deny', env: guardEnv(world) });
  assert.equal(status.code, CLI_EXIT.NOT_INSTALLED, status.text);
  assert.equal(status.result.ok, false);
  assert.ok(!status.result.refusals.some(item => item.component === 'guard'), JSON.stringify(status.result.refusals));
  assert.equal(existsSync(world.home), false, 'status never creates the home');
});
