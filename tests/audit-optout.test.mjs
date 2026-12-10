// Projects that have not opted in to central audit stay byte-for-byte unchanged (plan revision 005 criteria 18 and 25): even when a
// central settings file, a sync directory and a service URL exist on the machine, a repository project makes no network call,
// creates no sync store, adds no output fields, and `kordrun status` prints exactly what main 77db725 printed. No PostgreSQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProject, defaultConfig, mergeConfig, readTree } from './runtime-fixtures.mjs';
import { tempDir } from './config-fixtures.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const MAIN_COMMIT = '77db725';
const mustHaveBase = () => process.env.CI !== undefined && process.env.CI !== '' || process.env.KORDRUN_TEST_PG === 'require';


/** A listening socket that counts connections: a central service that must never be contacted. */
async function trap(t) {
  const state = { connections: 0 };
  const server = net.createServer(socket => { state.connections += 1; socket.destroy(); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(() => done())));
  state.port = server.address().port;
  return state;
}

/** Machine-local central settings that would opt a project in if it had asked for it. */
function centralSettings(t, port) {
  const dir = tempDir(t, 'kordrun-optout-central-');
  const syncDir = join(dir, 'sync store');
  const credentialDir = join(dir, 'credentials');
  const file = join(dir, 'audit-central.json');
  writeFileSync(file, JSON.stringify({ schema_version: 1, sync_dir: syncDir, credential_dir: credentialDir, service_url: 'http://127.0.0.1:' + port }, null, 2));
  return { dir, syncDir, credentialDir, file, env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: file, KORDRUN_AUDIT_SYNC_HOME: syncDir } };
}

const route = { type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null };

/** One start / record / resume / report flow; returns what it printed and what it left behind. */
function flow(p, options = {}) {
  const started = p.json(['start', 'opt-out', '--prompt-file', p.prompt], options);
  p.write('.scratch/route.json', JSON.stringify(route));
  const recorded = p.ok(['record', started.taskPath, '--input', '.scratch/route.json', '--adopt-legacy'], options);
  const resumed = p.ok(['resume', started.taskPath], options);
  const report = p.run(['report', started.taskPath], options);
  return { started, recorded, resumed, report, files: Object.keys(p.taskFiles(started.taskPath)).sort() };
}
const keysOf = value => JSON.stringify(Object.keys(value).sort());

function assertUnchanged(label, plain, withMachine) {
  assert.equal(keysOf(withMachine.started), keysOf(plain.started), label + ': start prints the same fields');
  for (const key of ['audit', 'audit_sync']) assert.equal(key in withMachine.started, false, label + ': no ' + key + ' in the start output');
  assert.deepEqual(withMachine.files, plain.files, label + ': the same task files');
  for (const step of ['recorded', 'resumed', 'report']) {
    assert.equal(withMachine[step].status, plain[step].status, label + ': ' + step + ' exit code');
    assert.ok(!/audit[_ -]?sync|audit-central|sync store|kordrun-audit/i.test(withMachine[step].out), label + ': ' + step + ' mentions no central audit');
    assert.equal(withMachine[step].stderr.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>'), plain[step].stderr.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>'), label + ': ' + step + ' stderr');
  }
}

test('an unconfigured project ignores central settings entirely', async t => {
  const service = await trap(t);
  const machine = centralSettings(t, service.port);
  const plainProject = createProject(t, { config: null, remoteName: 'origin', name: 'plain' });
  const plain = flow(plainProject);
  const p = createProject(t, { config: null, remoteName: 'origin', name: 'with-central' });
  const withMachine = flow(p, { env: machine.env });
  assertUnchanged('unconfigured', plain, withMachine);
  assert.equal(existsSync(machine.syncDir), false, 'no sync store was created');
  assert.equal(existsSync(machine.credentialDir), false);
  assert.equal(service.connections, 0, 'the central service was never contacted');
  assert.equal(existsSync(join(p.root, '.kordrun')), existsSync(join(plainProject.root, '.kordrun')), 'the legacy scratch directory is the same as without central settings');
});

test('a version 1 project ignores central settings entirely', async t => {
  const service = await trap(t);
  const machine = centralSettings(t, service.port);
  const plain = flow(createProject(t, { name: 'plain' }));
  const p = createProject(t, { name: 'with-central' });
  assertUnchanged('v1', plain, flow(p, { env: machine.env }));
  assert.equal(existsSync(machine.syncDir), false);
  assert.equal(service.connections, 0);
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'no .kordrun directory in the checkout');
});

test('a version 3 project with audit.storage "repository" (or no audit block) behaves like version 1', async t => {
  const service = await trap(t);
  const machine = centralSettings(t, service.port);
  const base = flow(createProject(t, { name: 'v1' }));
  for (const audit of [{ storage: 'repository', summary: false }, undefined]) {
    const config = { ...defaultConfig(), schema_version: 3, ...(audit ? { audit } : {}) };
    const p = createProject(t, { config, name: 'v3' + (audit ? '-repository' : '-bare') });
    assertUnchanged('v3 ' + (audit ? 'repository' : 'bare'), base, flow(p, { env: machine.env }));
    assert.equal(existsSync(join(p.root, '.kordrun')), false);
  }
  assert.equal(existsSync(machine.syncDir), false, 'no sync store');
  assert.equal(service.connections, 0);
});

test('a repository project keeps its audit in the checkout and never writes under the sync directory', async t => {
  const service = await trap(t);
  const machine = centralSettings(t, service.port);
  mkdirSync(machine.syncDir, { recursive: true });
  const before = readTree(machine.syncDir);
  const p = createProject(t, { name: 'local-audit' });
  const result = flow(p, { env: machine.env });
  assert.ok(result.files.includes('task.json') && result.files.some(name => name.startsWith('records/')), 'the task lives in the checkout');
  assert.deepEqual(readTree(machine.syncDir), before, 'the existing sync directory is untouched');
  assert.deepEqual(readdirSync(machine.syncDir), []);
  const task = p.taskJson(result.started.taskPath);
  assert.equal('audit' in task, false, 'task.json has no audit marker');
  assert.equal(service.connections, 0);
});

test('an invalid central settings file does not affect a repository project', async t => {
  const dir = tempDir(t, 'kordrun-optout-invalid-');
  const bad = join(dir, 'audit-central.json');
  writeFileSync(bad, '{ "schema_version": 1, "surprise": true }');
  const plain = flow(createProject(t, { name: 'plain' }));
  const withBad = flow(createProject(t, { name: 'with-bad' }), { env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: bad } });
  assertUnchanged('invalid central file', plain, withBad);
});

test('the legacy hook capture of a repository project is unchanged by central settings', async t => {
  const service = await trap(t);
  const machine = centralSettings(t, service.port);
  const p = createProject(t, { name: 'hook' });
  const started = p.start('hook-task');
  const payload = JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'optout-session', agent_id: 'optout-agent', agent_type: 'kordrun:planner' });
  const result = p.run(['hook'], { input: payload, env: machine.env });
  assert.equal(result.status, 0, result.out);
  assert.equal(existsSync(machine.syncDir), false);
  assert.equal(service.connections, 0);
  assert.ok(started.taskPath);
});

// ---------------------------------------------------------------------------------------------------------------------
// kordrun status

function extractMain(t) {
  const present = spawnSync('git', ['cat-file', '-e', MAIN_COMMIT + '^{commit}'], { cwd: REPO });
  if (present.status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-optout-main-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const archive = join(dir, 'main.tar');
  const made = spawnSync('git', ['archive', '--format=tar', '-o', archive, MAIN_COMMIT, 'bin', 'tools', 'package.json', 'scripts', 'docs/workflow-config', 'plugin'], { cwd: REPO });
  assert.equal(made.status, 0, 'git archive of ' + MAIN_COMMIT + ' failed: ' + String(made.stderr).slice(0, 200));
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  const extracted = spawnSync('tar', ['-xf', 'main.tar', '-C', 'tree'], { cwd: dir });
  assert.equal(extracted.status, 0, 'tar could not extract the archive: ' + String(extracted.stderr).slice(0, 200));
  return tree;
}

function status(tree, home, env, args = []) {
  const clean = { ...process.env, ...env };
  for (const name of ['KORDRUN_AUDIT_CENTRAL_FILE', 'KORDRUN_AUDIT_SYNC_HOME', 'KORDRUN_HOME', 'KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME', 'KORDRUN_COLLECTOR_HOME']) if (!(name in env)) delete clean[name];
  const run = spawnSync(process.execPath, [join(tree, 'bin', 'kordrun.mjs'), 'status', '--home', home, ...args], { encoding: 'utf8', env: { ...clean, KORDRUN_REQUIRE_OVERRIDES: '1' }, timeout: 60000 });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

test('kordrun status without central settings or a sync store is byte-identical to main ' + MAIN_COMMIT, t => {
  const main = extractMain(t);
  if (!main && mustHaveBase()) assert.fail('commit ' + MAIN_COMMIT + ' is not in this clone; CI checkouts must fetch the full history');
  if (!main) { t.skip('commit ' + MAIN_COMMIT + ' is not in this clone'); return; }
  const dir = tempDir(t, 'kordrun-optout-status-');
  const home = join(dir, 'home');
  for (const args of [[], ['--json']]) {
    const current = status(REPO, home, {}, args), baseline = status(main, home, {}, args);
    assert.equal(current.stdout, baseline.stdout, 'stdout ' + args.join(' '));
    assert.equal(current.stderr, baseline.stderr, 'stderr ' + args.join(' '));
    assert.equal(current.code, baseline.code);
    assert.ok(!/audit sync/i.test(current.stdout), 'no audit sync section');
  }
});

test('kordrun status of an installed home prints the audit sync section only when a central settings file or a sync store exists', { timeout: 300000 }, async t => {
  const { createWorld, packageRoot, runCli, CLI_EXIT } = await import('./kordrun-fixtures.mjs');
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const first = await runCli(world, pkg, world.initArgs('--no-collector'));
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const dir = tempDir(t, 'kordrun-optout-status-on-');
  const statusText = async extra => {
    const run = await runCli(world, pkg, ['status', '--home', world.home], { json: false, env: { ...world.env, ...extra } });
    assert.equal(run.code, CLI_EXIT.OK, run.text);
    return run.text;
  };
  const none = await statusText({});
  assert.ok(!/audit sync/i.test(none), 'no section without central settings');
  const syncDir = join(dir, 'sync');
  mkdirSync(syncDir, { recursive: true });
  const emptyDir = await statusText({ KORDRUN_AUDIT_SYNC_HOME: syncDir });
  assert.ok(!/audit sync/i.test(emptyDir), 'an empty sync directory without layout.json does not make the section appear');
  writeFileSync(join(syncDir, 'layout.json'), JSON.stringify({ kind: 'kordrun-audit-sync-store', schema_version: 1, machine_id: '00000000-0000-4000-8000-000000000000' }));
  assert.match(await statusText({ KORDRUN_AUDIT_SYNC_HOME: syncDir }), /audit sync/i, 'a sync store layout.json makes the section appear');
  const file = join(dir, 'audit-central.json');
  writeFileSync(file, JSON.stringify({ schema_version: 1, service_url: 'http://127.0.0.1:1', sync_dir: join(dir, 'other') }));
  const withFile = await statusText({ KORDRUN_AUDIT_CENTRAL_FILE: file });
  assert.match(withFile, /audit sync/i, 'a central settings file makes the section appear');
  assert.ok(!withFile.includes('127.0.0.1') && !withFile.includes(dir), 'neither the service URL nor a path is printed');
});
