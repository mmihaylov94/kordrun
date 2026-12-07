// F-05 (AC-16): the collector version identity does not depend on line endings or a BOM, changes with code, never skips a
// missing file and never treats a corrupt file as identical; the supervisor refuses to run code that is not the recorded
// version (`version-mismatch`), tested with a real supervisor process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import { cleanEnv, freePort, getHealth, importProduct, REPO, waitFor, withTimeout } from './kordrun-fixtures.mjs';

const WORKFLOW = join(REPO, 'tools', 'workflow');
const collector = await importProduct('tools/workflow/collector.mjs');
const { collectorVersion } = collector;
// The seven files an installed collector consists of (the spec of F-05); the test fails if the product list changes.
const APP_FILES = ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'config-json.mjs', 'machine-local.mjs'];

function appCopy(t) {
  const dir = tempDir(t, 'kordrun-f05-');
  const app = join(dir, 'app');
  mkdirSync(app);
  for (const name of APP_FILES) copyFileSync(join(WORKFLOW, name), join(app, name));
  return { dir, app };
}
const edit = (app, name, change) => writeFileSync(join(app, name), change(readFileSync(join(app, name))));
const text = bytes => bytes.toString('utf8');

test('the identity is 1.1.0+<hash12> and the product list of app files is the expected one', () => {
  const version = collectorVersion(WORKFLOW);
  assert.match(version, /^1\.1\.0\+[0-9a-f]{12}$/);
  if (collector.COLLECTOR_APP_FILES) assert.deepEqual([...collector.COLLECTOR_APP_FILES], APP_FILES);
  assert.equal(collectorVersion(), version, 'the default directory is the one next to collector.mjs');
});

test('the identity is stable: the same files give the same id on every call and from a copy in another folder', t => {
  const { app } = appCopy(t);
  assert.equal(collectorVersion(app), collectorVersion(WORKFLOW));
  assert.equal(collectorVersion(app), collectorVersion(app));
});

test('CRLF line endings and a BOM do not change the id (F-05), alone or together, in any file', t => {
  const { app } = appCopy(t);
  const original = collectorVersion(app);
  for (const name of APP_FILES) edit(app, name, bytes => Buffer.from(text(bytes).replace(/\r?\n/g, '\r\n'), 'utf8'));
  assert.equal(collectorVersion(app), original, 'CRLF everywhere');
  for (const name of APP_FILES) edit(app, name, bytes => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]));
  assert.equal(collectorVersion(app), original, 'CRLF and a BOM everywhere');
  for (const name of APP_FILES) edit(app, name, bytes => Buffer.from(text(bytes).slice(1).replace(/\r\n/g, '\n'), 'utf8'));
  assert.equal(collectorVersion(app), original, 'back to LF without BOM');
  // One file at a time, so a file-specific mistake cannot hide.
  for (const name of APP_FILES) {
    edit(app, name, bytes => Buffer.from('﻿' + text(bytes).replace(/\n/g, '\r\n'), 'utf8'));
    assert.equal(collectorVersion(app), original, name);
    edit(app, name, bytes => Buffer.from(text(bytes).slice(1).replace(/\r\n/g, '\n'), 'utf8'));
  }
});

test('any code change gives a different id: one byte, trailing whitespace, in each of the app files', t => {
  const { app } = appCopy(t);
  const original = collectorVersion(app);
  const seen = new Set([original]);
  for (const name of APP_FILES) {
    const saved = readFileSync(join(app, name));
    edit(app, name, bytes => Buffer.concat([bytes, Buffer.from('// x\n')]));
    const changed = collectorVersion(app);
    assert.notEqual(changed, original, name + ' (comment appended)');
    assert.ok(!seen.has(changed), 'distinct per file: ' + name);
    seen.add(changed);
    writeFileSync(join(app, name), saved);
    edit(app, name, bytes => Buffer.concat([bytes, Buffer.from(' ')]));
    assert.notEqual(collectorVersion(app), original, name + ' (one space appended)');
    writeFileSync(join(app, name), saved);
    assert.equal(collectorVersion(app), original, name + ' restored');
  }
});

test('the file names are part of the id: swapping the contents of two files changes it', t => {
  const { app } = appCopy(t);
  const original = collectorVersion(app);
  renameSync(join(app, 'machine-local.mjs'), join(app, 'swap.tmp'));
  renameSync(join(app, 'config-json.mjs'), join(app, 'machine-local.mjs'));
  renameSync(join(app, 'swap.tmp'), join(app, 'config-json.mjs'));
  assert.notEqual(collectorVersion(app), original);
});

test('a missing app file is an error with code collector-files-missing, never skipped, for every file', t => {
  const { app } = appCopy(t);
  for (const name of APP_FILES) {
    const saved = readFileSync(join(app, name));
    rmSync(join(app, name));
    assert.throws(() => collectorVersion(app), error => {
      assert.equal(error.code, 'collector-files-missing', name);
      return true;
    }, name);
    writeFileSync(join(app, name), saved);
  }
  assert.throws(() => collectorVersion(join(app, 'does-not-exist')), error => error.code === 'collector-files-missing');
  assert.doesNotThrow(() => collectorVersion(app));
});

test('invalid UTF-8 never hashes like valid text: a corrupt file gives a different id, and different corruptions differ', t => {
  const { app } = appCopy(t);
  const original = collectorVersion(app);
  const ids = new Set([original]);
  for (const [label, tail] of Object.entries({ 'lone 0xff': [0xff], 'truncated sequence': [0xe2, 0x82], 'lone continuation': [0x80], 'overlong': [0xc0, 0xaf] })) {
    edit(app, 'config-json.mjs', bytes => Buffer.concat([bytes, Buffer.from([0x0a, ...tail, 0x0a])]));
    const id = collectorVersion(app);
    assert.ok(!ids.has(id), label + ' must not equal the valid file or another corruption');
    ids.add(id);
    writeFileSync(join(app, 'config-json.mjs'), readFileSync(join(WORKFLOW, 'config-json.mjs')));
  }
  assert.equal(collectorVersion(app), original);
  // Corrupt bytes are hashed raw: line endings next to them are NOT normalized away.
  edit(app, 'config-json.mjs', bytes => Buffer.concat([bytes, Buffer.from([0xff, 0x0a])]));
  const lf = collectorVersion(app);
  writeFileSync(join(app, 'config-json.mjs'), Buffer.concat([readFileSync(join(WORKFLOW, 'config-json.mjs')), Buffer.from([0xff, 0x0d, 0x0a])]));
  assert.notEqual(collectorVersion(app), lf);
});

// --------------------------------------------------------------------------------------------------
// The supervisor refuses code that is not the recorded version (real processes)
// --------------------------------------------------------------------------------------------------
async function install(t, { versionOverride } = {}) {
  const { dir, app } = appCopy(t);
  const installDir = join(dir, 'install');
  mkdirSync(installDir);
  renameSync(app, join(installDir, 'app'));
  const dataDir = join(dir, 'audit-data');
  const { openStore } = await importProduct('tools/workflow/audit-store.mjs');
  openStore(dataDir, { create: true });
  const port = await freePort();
  const version = collectorVersion(join(installDir, 'app'));
  const config = { schema: 1, version: versionOverride ?? version, port, data_dir: dataDir, install_dir: installDir, node_path: process.execPath,
    task_name: 'DayflowTest-f05', task_candidates: ['DayflowTest-f05-a', 'DayflowTest-f05-b'], settings_path: null, installed_at: new Date().toISOString() };
  const configFile = join(installDir, 'install.json');
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
  return { dir, installDir, appDir: join(installDir, 'app'), dataDir, port, version, configFile, config };
}

function startSupervisor(t, setup) {
  const home = join(setup.dir, 'home');
  mkdirSync(home, { recursive: true });
  const env = cleanEnv({ HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'local'), APPDATA: join(home, 'roaming'), KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: setup.dataDir });
  const child = spawn(process.execPath, [join(setup.appDir, 'collector.mjs'), 'run', '--config', setup.configFile], {
    cwd: setup.dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  });
  const run = { child, stdout: '', stderr: '' };
  child.stdout.on('data', chunk => { run.stdout += chunk; });
  child.stderr.on('data', chunk => { run.stderr += chunk; });
  run.exited = new Promise(accept => child.once('exit', (code, signal) => accept({ code, signal })));
  run.kill = async () => {
    const health = await getHealth(setup.port);
    for (const pid of [child.pid, health?.pid].filter(Boolean)) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
    }
    await withTimeout(run.exited, 10000, 'the supervisor to exit').catch(() => {});
    await waitFor(async () => (await getHealth(setup.port)) === null, { timeoutMs: 15000, what: 'the fixture collector to stop' }).catch(() => {});
  };
  t.after(() => run.kill());
  return run;
}

const collectorLog = dataDir => {
  const dir = join(dataDir, 'collector');
  return existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.log')).map(name => readFileSync(join(dir, name), 'utf8')).join('\n') : '';
};

async function refusal(t, setup) {
  const run = startSupervisor(t, setup);
  const exit = await withTimeout(run.exited, 60000, 'the supervisor to exit');
  return { exit, run, text: run.stdout + '\n' + run.stderr + '\n' + collectorLog(setup.dataDir) };
}

test('control: a supervisor whose code matches install.json starts and reports that version (service kordrun-agent-audit)', { timeout: 120000 }, async t => {
  const setup = await install(t);
  const run = startSupervisor(t, setup);
  const health = await waitFor(() => getHealth(setup.port), { timeoutMs: 60000, what: 'the supervisor to become healthy' });
  assert.equal(health.service, 'kordrun-agent-audit');
  assert.equal(health.collector_version, setup.version);
  assert.match(health.collector_version, /^1\.1\.0\+[0-9a-f]{12}$/);
  await run.kill();
});

test('the same code with CRLF and BOM files still starts: line endings never trigger version-mismatch', { timeout: 120000 }, async t => {
  const setup = await install(t);
  for (const name of APP_FILES) {
    // A BOM is not valid in front of the shebang of collector.mjs for Node, so only CRLF is applied to that one.
    const body = readFileSync(join(setup.appDir, name), 'utf8').replace(/\r?\n/g, '\r\n');
    writeFileSync(join(setup.appDir, name), name === 'collector.mjs' ? body : '﻿' + body);
  }
  assert.equal(collectorVersion(setup.appDir), setup.version, 'the identity is unchanged by the conversion');
  const run = startSupervisor(t, setup);
  const health = await waitFor(() => getHealth(setup.port), { timeoutMs: 60000, what: 'the converted copy to become healthy' });
  assert.equal(health.collector_version, setup.version);
  await run.kill();
});

test('version-mismatch: install.json names another version than the code next to it (exit 1, no start, nothing locked)', { timeout: 120000 }, async t => {
  const setup = await install(t, { versionOverride: '1.1.0+000000000000' });
  assert.notEqual(setup.config.version, setup.version);
  const { exit, text } = await refusal(t, setup);
  assert.equal(exit.code, 1, text);
  assert.match(text, /version-mismatch/);
  assert.equal(await getHealth(setup.port), null, 'nothing is serving');
  assert.equal(existsSync(join(setup.dataDir, 'collector', 'instance.lock')), false, 'no instance lock was taken');
  assert.equal(existsSync(join(setup.dataDir, 'collector', 'control.token')), false, 'no control token was written');
});

test('version-mismatch: an installed app file edited after install is refused with a real process', { timeout: 120000 }, async t => {
  const setup = await install(t);
  edit(setup.appDir, 'agent-audit.mjs', bytes => Buffer.concat([bytes, Buffer.from('\n// edited after install\n')]));
  assert.notEqual(collectorVersion(setup.appDir), setup.config.version);
  const { exit, text } = await refusal(t, setup);
  assert.equal(exit.code, 1, text);
  assert.match(text, /version-mismatch/);
  assert.equal(await getHealth(setup.port), null);
  assert.equal(existsSync(join(setup.dataDir, 'collector', 'instance.lock')), false);
  // The stored identity was not changed to match the edit.
  assert.equal(JSON.parse(readFileSync(setup.configFile, 'utf8')).version, setup.config.version);
});
