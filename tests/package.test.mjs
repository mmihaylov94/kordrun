import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin } from '../scripts/plugin-package.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));

test('private archive installs offline without activating hooks or including audit data', t => {
  assert.ok(process.env.npm_execpath, 'Run package tests through npm test');
  const temp = mkdtempSync(join(tmpdir(), 'kordrun-package-test-'));
  t.after(() => {
    const rel = relative(resolve(tmpdir()), resolve(temp));
    assert.ok(rel.startsWith('kordrun-package-test-') && !rel.includes(sep) && !rel.includes('..'));
    rmSync(temp, { recursive: true, force: true });
  });
  const config = join(temp, 'empty.npmrc');
  writeFileSync(config, '');
  const env = { ...process.env, npm_config_cache: join(temp, 'cache'), npm_config_userconfig: config,
    npm_config_registry: 'http://127.0.0.1:1', npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false' };
  const npm = args => {
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, env, encoding: 'utf8', timeout: 180000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout;
  };
  const [packed] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--offline', '--pack-destination', temp]));
  const files = packed.files.map(item => item.path);
  assert.ok(files.includes('tools/workflow/audit-report.mjs'));
  for (const required of ['scripts/pack.mjs', 'scripts/plugin-package.mjs', 'plugin/.claude-plugin/plugin.json', 'tests/plugin.test.mjs', 'tests/plugin-install.test.mjs', 'tests/package.test.mjs', '.github/workflows/workflow-tools.yml']) assert.ok(files.includes(required), required);
  assert.ok(files.includes('templates/dayflow/.claude/skills/dayflow-task/SKILL.md'));
  assert.ok(files.includes('docs/workflow-config/project-config.v1.schema.json'));
  // Machine-local resolution (imported by agent-audit.mjs) and CI inventory derivation ship with the runtime.
  for (const required of ['tools/workflow/machine-local.mjs', 'tools/workflow/ci-inventory.mjs']) assert.ok(files.includes(required), required);
  // Step 8: the permission profile data file and its engine ship with the package (tools/cli/*.mjs does not match a .json file).
  for (const required of ['tools/cli/permission-profile.v1.json', 'tools/cli/permissions-settings.mjs', 'tools/cli/permissions.mjs', 'tests/permission-profile.test.mjs', 'tests/permissions-settings.test.mjs', 'tests/kordrun-permissions.test.mjs']) assert.ok(files.includes(required), required);
  for (const required of ['tools/workflow/config-loader.mjs', 'tools/workflow/config-json.mjs', 'tools/workflow/config-schema.mjs', 'tools/workflow/config-defaults.v1.json',
    'tests/config-fixtures.mjs', 'tests/config-json.test.mjs', 'tests/config-loader.test.mjs', 'tests/config-contract.test.mjs']) assert.ok(files.includes(required), required);
  // Central audit backend: the private service package and its dependency never ship in the root tarball; the dependency-free
  // runtime modules do.
  for (const required of ['tools/workflow/audit-hash.mjs', 'tools/workflow/audit-central-config.mjs', 'tools/workflow/task-files.mjs', 'tools/workflow/audit-sync.mjs', 'tools/workflow/owner-lock.mjs',
    'tests/pg-harness.mjs', 'tests/audit-service-unit.test.mjs', 'tests/audit-invariants.test.mjs']) assert.ok(files.includes(required), required);
  assert.deepEqual(files.filter(name => name === 'service' || name.startsWith('service/')), [], 'the root tarball has no service/ path');
  for (const name of files) {
    assert.ok(!/(^|\/)(?:node_modules|dist|\.git|\.dayflow|\.kordrun)(?:\/|$)/.test(name), name);
    assert.ok(!name.startsWith('docs/tasks/'), name);
    assert.ok(!name.startsWith('.claude/'), name);
    assert.ok(!/(^|\/)(?:\.env(?:\..*)?|settings\.local\.json|hosts\.yml|.*\.tgz)$/.test(name), name);
  }
  const install = join(temp, 'install with spaces');
  mkdirSync(install);
  writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'kordrun-offline-smoke', private: true }));
  npm(['install', '--prefix', install, '--ignore-scripts', '--offline', '--no-audit', '--no-fund', '--package-lock=false', '--no-save', join(temp, packed.filename)]);
  const installed = join(install, 'node_modules', 'kordrun');
  const pkg = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.name, 'kordrun');
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts?.[hook], undefined);
  assert.ok(!existsSync(join(install, '.claude')));
  // Exercise the installed entry point from outside Git, before any upload.
  const store = join(temp, 'review store'), project = join(store, 'projects', 'example');
  const id = '2026-01-02-example', audit_id = '734932aa-2ce8-4277-962d-7539657e186e';
  const task_path = 'docs/tasks/' + id, tree = join(project, 'tree'), task = join(tree, task_path);
  const created_at = '2026-01-02T03:04:05.000Z', head_sha = 'a'.repeat(40);
  function put(dir, name, data) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), JSON.stringify({ schema_version: 1, ...data }));
  }
  put(store, 'layout.json', { kind: 'kordrun-audit-sync-store', machine_id: '744932aa-2ce8-4277-962d-7539657e186e' });
  put(project, 'project.json', { project: 'example', repository_slug: 'owner/repo' });
  put(tree, 'kordrun-audit-tree.json', { kind: 'kordrun-audit-tree', project: 'example' });
  put(join(project, 'index'), id + '.json', { task_path, audit_id, created_at });
  put(task, 'task.json', { id, created_at, workflow: 'feature' });
  put(join(task, 'records'), '000001.json', { sequence: 1, recorded_at: created_at, evidence: null,
    event: { type: 'delivery', state: 'published', pr_url: 'https://github.com/owner/repo/pull/42', head_sha } });
  const local = spawnSync(process.execPath, [join(installed, 'bin/kordrun.mjs'), 'audit', 'find', '--local',
    '--project', 'example', '--repo', 'owner/repo', '--pr', '42', '--head', head_sha], {
    cwd: install, encoding: 'utf8', timeout: 10000,
    env: { ...env, KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: '', KORDRUN_AUDIT_SYNC_HOME: store },
  });
  assert.equal(local.status, 0, local.stderr + local.stdout);
  const found = JSON.parse(local.stdout);
  assert.equal(found.source, 'local');
  assert.equal(found.items[0].audit_id, audit_id);
  assert.equal(found.items[0].delivery_head, 'match');
  const help = spawnSync(process.execPath, [join(installed, 'tools/workflow/audit-report.mjs'), '--help'], { cwd: install, env, encoding: 'utf8', timeout: 10000 });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--saved/);
  const built = spawnSync(process.execPath, [join(installed, 'scripts/plugin-package.mjs'), 'build'], { cwd: install, env, encoding: 'utf8', timeout: 10000 });
  assert.equal(built.status, 0, built.stderr);
  const artifact = JSON.parse(built.stdout);
  assert.match(artifact.source_hash, /^[0-9a-f]{64}$/);
  assert.equal(artifact.digest, artifact.source_hash);
  assert.ok(Number.isInteger(artifact.file_count) && artifact.file_count > 0, 'build reports file_count');
  assert.ok(artifact.version.endsWith('.' + artifact.source_hash.slice(0, 12)));
  // The private archive reproduces the identity of the source tree, and verify and install --artifact work from it offline.
  const sourceBuild = buildPlugin({ output: join(temp, 'source-artifact') });
  assert.equal(artifact.source_hash, sourceBuild.source_hash);
  assert.equal(artifact.file_count, sourceBuild.file_count);
  const verified = spawnSync(process.execPath, [join(installed, 'scripts/plugin-package.mjs'), 'verify', artifact.destination], { cwd: install, env, encoding: 'utf8', timeout: 10000 });
  assert.equal(verified.status, 0, verified.stderr);
  const verifiedLines = verified.stdout.split('\n').filter(Boolean);
  assert.equal(verifiedLines.length, 1);
  const verifiedJson = JSON.parse(verifiedLines[0]);
  assert.equal(verifiedJson.source_hash, artifact.source_hash);
  assert.equal(verifiedJson.version, artifact.version);
  assert.equal(verifiedJson.file_count, artifact.file_count);
  assert.match(verifiedJson.install_record_sha256, /^[0-9a-f]{64}$/);
  const claudeHome = join(temp, 'Claude home');
  for (const unchanged of [false, true]) {
    const placed = spawnSync(process.execPath, [join(installed, 'scripts/plugin-package.mjs'), 'install', '--artifact', artifact.destination, '--config-home', claudeHome], { cwd: install, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(placed.status, 0, placed.stderr);
    const placedJson = JSON.parse(placed.stdout);
    assert.equal(placedJson.unchanged, unchanged);
    assert.equal(placedJson.source_hash, artifact.source_hash);
    assert.equal(placedJson.config_home_source, 'flag');
  }
  assert.ok(existsSync(join(claudeHome, 'skills/kordrun/kordrun-install.json')));
  assert.ok(existsSync(join(artifact.destination, 'skills/task/SKILL.md')));
  assert.ok(existsSync(join(artifact.destination, 'tools/workflow/plugin-runtime.mjs')));
  for (const name of ['machine-local.mjs', 'ci-inventory.mjs', 'config-json.mjs']) assert.ok(existsSync(join(artifact.destination, 'tools/workflow', name)), name);
  assert.equal(existsSync(join(install, '.claude')), false);

  // Configuration loader (AC-16): the installed copy ships its modules, defaults and schema, and an offline import
  // validates a fixture configuration in a temporary git repository (isolated git configuration).
  for (const name of ['config-loader.mjs', 'config-json.mjs', 'config-schema.mjs', 'config-defaults.v1.json']) assert.ok(existsSync(join(installed, 'tools/workflow', name)), name);
  assert.ok(existsSync(join(installed, 'docs/workflow-config/project-config.v1.schema.json')));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies', 'workspaces']) assert.equal(pkg[field], undefined, field);
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack']) assert.equal(pkg.scripts?.[hook], undefined, hook);
  assert.equal(existsSync(join(installed, 'service')), false, 'the installed package has no service/');
  assert.equal(existsSync(join(installed, 'node_modules')), false, 'the installed package has no node_modules');
  const gitConfig = join(temp, 'empty.gitconfig');
  writeFileSync(gitConfig, '');
  const gitEnv = { ...env, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const repo = join(temp, 'config smoke repo');
  mkdirSync(join(repo, '.dayflow'), { recursive: true });
  const init = spawnSync('git', ['init', '-q'], { cwd: repo, env: gitEnv, encoding: 'utf8', timeout: 30000 });
  assert.equal(init.status, 0, init.stderr);
  writeFileSync(join(repo, '.gitignore'), '/.dayflow/\n');
  const configFile = join(repo, 'kordrun.config.json');
  const smoke = join(temp, 'config-smoke.mjs');
  writeFileSync(smoke, [
    "import { pathToFileURL } from 'node:url';",
    'const [loaderPath, repository] = process.argv.slice(2);',
    'const { loadConfig, platformFromNode } = await import(pathToFileURL(loaderPath).href);',
    'const result = loadConfig({ repositoryRoot: repository, platform: platformFromNode(process.platform) });',
    'console.log(JSON.stringify({ ok: result.ok, project: result.config?.project?.id ?? null, label: result.resolution?.shared_defaults?.label ?? null, base: result.config?.tasks?.new_task?.base ?? null, messages: result.diagnostics.map(d => d.message) }));'
  ].join('\n'));
  const smokeRun = () => {
    const out = spawnSync(process.execPath, [smoke, join(installed, 'tools/workflow/config-loader.mjs'), repo], { cwd: install, env: gitEnv, encoding: 'utf8', timeout: 30000 });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  };
  const valid = { schema_version: 1, project: { id: 'smoke', name: 'Smoke' }, repository: { host: 'github', slug: 'owner/smoke', default_branch: 'main' }, tasks: { root: 'docs/tasks', scratch_dir: '.dayflow' } };
  writeFileSync(configFile, JSON.stringify(valid, null, 2) + '\n');
  assert.deepEqual(smokeRun(), { ok: true, project: 'smoke', label: 'shared:' + pkg.version, base: 'origin/main', messages: [] });
  writeFileSync(configFile, JSON.stringify({ ...valid, repository: { ...valid.repository, hostt: 'x' } }, null, 2) + '\n');
  const invalid = smokeRun();
  assert.equal(invalid.ok, false);
  assert.equal(invalid.project, null);
  assert.deepEqual(invalid.messages.length, 1);
  assert.match(invalid.messages[0], /^kordrun\.config\.json:\/repository\/hostt: unknown key 'hostt'/);
  assert.equal(existsSync(join(install, 'kordrun.config.json')), false);
});

test('the private service package pins pg exactly, has a lockfile and no lifecycle scripts, and the root package stays dependency-free', () => {
  const service = JSON.parse(readFileSync(join(root, 'service', 'package.json'), 'utf8'));
  assert.equal(service.private, true);
  assert.equal(service.scripts, undefined, 'no scripts block, so no lifecycle scripts');
  assert.equal(service.workspaces, undefined);
  assert.deepEqual(Object.keys(service.dependencies ?? {}), ['pg']);
  assert.match(service.dependencies.pg, /^\d+\.\d+\.\d+$/, 'pg is pinned without range characters');
  for (const field of ['devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) assert.equal(service[field], undefined, field);
  const lock = JSON.parse(readFileSync(join(root, 'service', 'package-lock.json'), 'utf8'));
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.packages['node_modules/pg'].version, service.dependencies.pg);
  assert.match(lock.packages['node_modules/pg'].integrity, /^sha(?:256|512)-/);
  const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(rootPackage.private, true);
  assert.equal(rootPackage.workspaces, undefined);
  assert.equal(rootPackage.dependencies, undefined);
  assert.ok(!rootPackage.files.some(entry => /^service(?:\/|$)/.test(entry)), 'the files allowlist has no service entry');
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack']) assert.equal(rootPackage.scripts[hook], undefined, hook);
});

// ---------------------------------------------------------------------------------------------------------------------
// Step 7 (AC-03, AC-19 hosted scope): the release tarball built by `release:pack` installs offline into an isolated npm
// prefix, and the INSTALLED CLI (not the checkout) runs: version, verify, check, init --no-collector, project, report,
// status and remove, once through `node bin/kordrun.mjs` and once through the npm shim in a shell. No collector service,
// scheduled task or real port is involved, so this runs on both hosted operating systems. The scheduler-order and
// restore checks are in collector-upgrade.test.mjs and kordrun-recovery.test.mjs (fixtures).
// ---------------------------------------------------------------------------------------------------------------------
test('AC-03/AC-19: an offline prefix install of the release tarball runs the installed CLI end to end (no collector)', { timeout: 420000 }, async t => {
  const fixtures = await import('./kordrun-fixtures.mjs');
  const { buildRelease, npmEnvironment, runNpm, initRepository, isolatedGitEnv, REAL_TMP } = { ...fixtures, ...(await import('./config-fixtures.mjs')) };
  const dir = mkdtempSync(join(REAL_TMP, 'kordrun-s7-pkg-'));
  t.after(() => {
    const rel = relative(resolve(REAL_TMP), resolve(dir));
    assert.ok(rel.startsWith('kordrun-s7-pkg-') && !rel.includes(sep) && !rel.includes('..'));
    rmSync(dir, { recursive: true, force: true });
  });
  const build = buildRelease('base');
  const prefix = join(dir, 'npm prefix');
  const home = join(dir, 'kordrun home'), configHome = join(dir, 'claude config'), dataDir = join(dir, 'audit data');
  const profile = join(dir, 'profile');
  mkdirSync(join(profile, 'local'), { recursive: true });
  mkdirSync(join(profile, 'roaming'), { recursive: true });
  const env = { ...npmEnvironment(join(dir, 'npm')), HOME: profile, USERPROFILE: profile, LOCALAPPDATA: join(profile, 'local'), APPDATA: join(profile, 'roaming'),
    KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_HOME: home, CLAUDE_CONFIG_DIR: configHome, KORDRUN_AUDIT_HOME: dataDir };

  const install = runNpm(['install', '-g', '--prefix', prefix, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', build.tgz], { cwd: dir, env });
  assert.equal(install.status, 0, install.stderr || install.error?.message);
  const installed = process.platform === 'win32' ? join(prefix, 'node_modules', 'kordrun') : join(prefix, 'lib', 'node_modules', 'kordrun');
  const bin = join(installed, 'bin', 'kordrun.mjs');
  assert.ok(existsSync(bin), 'the bin file is in the installed package');
  assert.ok(existsSync(join(installed, 'kordrun-release.json')), 'the manifest is in the installed package');
  assert.equal(existsSync(join(installed, '.git')), false);
  const monitor = spawnSync(process.execPath, [bin, 'audit', 'monitor', '--help'],
    { cwd: dir, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.equal(monitor.status, 0, monitor.stderr);
  assert.match(monitor.stdout, /audit monitor --project ID --client NAME --repo OWNER\/NAME/);

  const cli = (args, { cwd = dir } = {}) => {
    const run = spawnSync(process.execPath, [bin, ...args, '--json'], { cwd, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
    let result;
    try { result = JSON.parse(run.stdout); } catch { assert.fail('stdout is one JSON object: ' + run.stdout + run.stderr); }
    return { code: run.status, result, stderr: run.stderr };
  };

  const version = cli(['version']);
  assert.equal(version.code, 0, JSON.stringify(version.result));
  assert.equal(version.result.cli.version, build.version);
  assert.equal(version.result.cli.release_hash, build.release_hash);
  assert.equal(version.result.cli.released, true);
  assert.ok(!JSON.stringify(version.result).includes(prefix), 'no installation path in the result');

  assert.equal(cli(['verify', '--release-hash', build.release_hash]).code, 0);
  const wrongHash = cli(['verify', '--release-hash', '0'.repeat(64)]);
  assert.equal(wrongHash.code, 1);
  assert.ok(wrongHash.result.refusals.some(item => item.reason === 'release-mismatch'));

  // check now inspects the collector location too (review MA3), so under the guard the install directory is explicit as well.
  const installDir = join(dir, 'collector install');
  // The portable package trial uses --no-collector. Only platforms without a service backend refuse the collector.
  const platformFlags = process.platform === 'win32' ? [] : ['--no-collector'];
  const checked = cli(['check', build.tgz, '--sha256', build.tarball_sha256, '--data-dir', dataDir, '--install-dir', installDir, ...platformFlags]);
  assert.equal(checked.code, 0, JSON.stringify(checked.result));
  if (process.platform !== 'win32' && !/microsoft|wsl/i.test(release())) {
    const unsupported = cli(['check', build.tgz, '--sha256', build.tarball_sha256, '--data-dir', dataDir, '--install-dir', installDir]);
    assert.equal(unsupported.code, 7, JSON.stringify(unsupported.result));
    assert.ok(unsupported.result.refusals.some(item => item.reason === 'collector-unsupported-platform'), JSON.stringify(unsupported.result.refusals));
  }
  const wrongSha = cli(['check', build.tgz, '--sha256', 'f'.repeat(64), '--data-dir', dataDir, '--install-dir', installDir, ...platformFlags]);
  assert.equal(wrongSha.code, 1);
  assert.ok(wrongSha.result.refusals.some(item => item.reason === 'tarball-sha256-mismatch'));

  // init --no-collector: the plugin from the prebuilt artifact, the release staged in the home.
  const initArgs = ['init', '--no-collector', '--home', home, '--config-home', configHome, '--data-dir', dataDir];
  const init = cli(initArgs);
  assert.equal(init.code, 0, JSON.stringify(init.result));
  assert.equal(init.result.outcome, 'installed');
  assert.equal(init.result.components.collector, null);
  assert.equal(JSON.parse(readFileSync(join(configHome, 'skills', 'kordrun', 'kordrun-install.json'), 'utf8')).source_hash, build.plugin_source_hash ?? init.result.candidate.plugin_source_hash);
  assert.equal(cli(initArgs).result.outcome, 'unchanged');

  const status = cli(['status', '--home', home]);
  assert.equal(status.code, 0, JSON.stringify(status.result));
  assert.equal(status.result.details.releases[0].current, true);

  // project and report (the collector CLI and the runtime report ship in the package).
  const gitEnv = isolatedGitEnv(dir);
  const repo = join(dir, 'project repo');
  initRepository(repo, gitEnv);
  const registered = cli(['project', 'register', repo, '--home', home, '--data-dir', dataDir]);
  assert.equal(registered.code, 0, JSON.stringify(registered.result));
  const listed = cli(['project', 'list', '--home', home, '--data-dir', dataDir]);
  assert.equal(listed.code, 0, JSON.stringify(listed.result));
  assert.equal(listed.result.details.projects.length, 1);
  const report = cli(['report', 'docs/tasks/does-not-exist', '--home', home, '--data-dir', dataDir], { cwd: repo });
  assert.equal(report.result.command, 'report');
  assert.notEqual(report.code, 0, 'a report of a task that does not exist is refused, not invented');

  // The npm shim in a shell (Windows kordrun.cmd, POSIX bin/kordrun).
  const shim = process.platform === 'win32' ? join(prefix, 'kordrun.cmd') : join(prefix, 'bin', 'kordrun');
  assert.ok(existsSync(shim), 'npm created the shim ' + shim);
  const viaShell = spawnSync('"' + shim + '" version --json', { cwd: dir, env, encoding: 'utf8', shell: true, timeout: 120000, windowsHide: true });
  assert.equal(viaShell.status, 0, viaShell.stderr);
  assert.equal(JSON.parse(viaShell.stdout.trim()).cli.release_hash, build.release_hash);

  // remove: plugin and state go, the data and registrations stay.
  const removed = cli(['remove', '--home', home]);
  assert.equal(removed.code, 0, JSON.stringify(removed.result));
  assert.equal(existsSync(join(configHome, 'skills', 'kordrun')), false);
  assert.equal(existsSync(join(home, 'installation.json')), false);
  assert.equal(existsSync(join(dataDir, 'layout.json')), true);

  // An edited installed file is content-changed (and verify names it without printing a path).
  const target = join(installed, 'tools', 'workflow', 'fingerprint.mjs');
  writeFileSync(target, readFileSync(target, 'utf8') + '\n// edited\n');
  const edited = cli(['verify']);
  assert.equal(edited.code, 1);
  assert.ok(edited.result.refusals.some(item => item.reason === 'content-changed'), JSON.stringify(edited.result.refusals));
});
