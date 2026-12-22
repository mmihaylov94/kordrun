// Exercise a real offline npm installation outside a checkout. Only the collector
// uses a fake scheduler and health probe. No provider process is started.
import { before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyPlugin } from '../scripts/plugin-package.mjs';
import { put, tempDir } from './config-fixtures.mjs';
import { buildRelease, npmEnvironment, runNpm, snapshotTree } from './kordrun-fixtures.mjs';

export { A, B, install, input, previous, selection, result };
let A, B;
before(() => {
  A = buildRelease('base');
  B = buildRelease('t2');
  assert.notEqual(A.info.plugin_source_hash, B.info.plugin_source_hash);
  assert.notEqual(A.info.collector_version, B.info.collector_version);
});

const windows = process.platform === 'win32';
const input = release => ['--tarball', release.tgz, '--release-hash', release.release_hash];
const previous = release => ['--previous-tarball', release.tgz, '--previous-release-hash', release.release_hash];
const selection = (providers, collector = false) => ({
  codex: providers !== 'claude', claude: providers !== 'codex', collector,
});

function result(run, ok = true) {
  assert.ifError(run.error);
  assert.ok(run.stdout, run.stderr);
  const value = JSON.parse(run.stdout);
  assert.equal(value.exit, run.status, run.stdout);
  assert.equal(value.ok, ok, run.stdout);
  assert.equal(run.status === 0, ok, run.stdout);
  if (!ok) {
    assert.ok(value.refusals.length, run.stdout);
    assert.ok(!value.refusals.some(item => item.reason === 'unexpected'), run.stdout);
  }
  return value;
}

function install(t) {
  const dir = tempDir(t, 'kr-client-');
  const prefix = join(dir, 'npm prefix');
  const pkg = join(prefix, windows ? '' : 'lib', 'node_modules', 'kordrun');
  const user = join(dir, 'user'), scratch = join(dir, 'tmp');
  mkdirSync(user);
  mkdirSync(scratch);
  const env = {
    ...npmEnvironment(join(dir, 'npm')), HOME: user, USERPROFILE: user, APPDATA: user, LOCALAPPDATA: user,
    TEMP: scratch, TMP: scratch, TMPDIR: scratch, KORDRUN_REQUIRE_OVERRIDES: '1',
    KORDRUN_HOME: join(dir, 'managed'), CODEX_HOME: join(dir, 'codex'), CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    KORDRUN_AUDIT_HOME: join(dir, 'audit'), KORDRUN_AUDIT_SYNC_HOME: join(dir, 'sync'),
    KORDRUN_COLLECTOR_HOME: join(dir, 'collector'),
  };
  const options = { env, cwd: dir, windowsHide: true, encoding: 'utf8', timeout: 120000 };
  function installCli(release) {
    const run = runNpm(['install', '--global', '--offline', '--ignore-scripts', '--prefix', prefix, release.tgz], options);
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
  }
  installCli(A);
  for (const path of [env.KORDRUN_HOME, env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, env.KORDRUN_COLLECTOR_HOME]) {
    assert.ok(!existsSync(path), 'npm must not activate components');
  }
  const sentinels = [
    put(env.CODEX_HOME, 'config.toml', 'model = "fixture"\n'),
    put(env.CODEX_HOME, 'skills/other/SKILL.md'),
    put(env.CLAUDE_CONFIG_DIR, 'settings.json', '{"permissions":{"allow":["Read"]}}\n'),
    put(env.CLAUDE_CONFIG_DIR, 'skills/other/SKILL.md'),
    put(env.KORDRUN_AUDIT_SYNC_HOME, 'projects/demo/sync/2026-01-01-test/outbox/000001.json', '{"batch_seq":1}\n'),
    put(env.KORDRUN_AUDIT_HOME, 'history.txt', 'synthetic evidence\n'),
  ];
  const foreign = () => sentinels.map(file => readFileSync(file, 'utf8'));
  const original = foreign();
  const launch = (root, args) => spawnSync(process.execPath, [join(root, 'bin/kordrun.mjs'), ...args, '--json'], options);
  const cli = (...args) => result(launch(pkg, args));
  const client = (...args) => cli('client', ...args);
  const refuse = (...args) => result(launch(pkg, ['client', ...args]), false);
  const snapshot = () => [prefix, env.KORDRUN_HOME, env.CLAUDE_CONFIG_DIR, env.CODEX_HOME,
    env.KORDRUN_COLLECTOR_HOME, env.KORDRUN_AUDIT_HOME, env.KORDRUN_AUDIT_SYNC_HOME].map(path => snapshotTree(path));
  function active(release, providers, collector = false) {
    const launched = windows
      ? spawnSync(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/c', '.\\kordrun.cmd', 'version', '--json'], { ...options, cwd: prefix })
      : spawnSync(join(prefix, 'bin/kordrun'), ['version', '--json'], options);
    assert.deepEqual(result(launched).cli, { version: release.version, release_hash: release.release_hash, released: true });
    assert.ok(!existsSync(join(pkg, 'service')));
    const hash = release.info.plugin_source_hash;
    const plugin = join(env.CLAUDE_CONFIG_DIR, 'skills', 'kordrun');
    if (providers === 'codex') assert.ok(!existsSync(plugin));
    else assert.equal(verifyPlugin(plugin).source_hash, hash);
    for (const name of ['kordrun-task', 'kordrun-bug', 'kordrun-follow-up']) {
      const file = join(env.CODEX_HOME, 'skills', name, 'SKILL.md');
      if (providers === 'claude') assert.ok(!existsSync(file));
      else {
        const { runtime } = JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1));
        assert.equal(runtime, join(env.CODEX_HOME, 'kordrun', 'releases', hash, 'tools/workflow/plugin-runtime.mjs'));
        assert.ok(existsSync(runtime));
      }
    }
    if (providers !== 'claude') assert.equal(cli('codex', 'doctor').components.codex.source_hash, hash);
    if (!collector) assert.ok(!existsSync(env.KORDRUN_COLLECTOR_HOME));
    assert.deepEqual(foreign(), original);
  }
  return { dir, prefix, pkg, env, options, installCli, launch, cli, client, refuse, snapshot, active };
}
