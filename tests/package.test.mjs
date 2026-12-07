import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, env, encoding: 'utf8', timeout: 60000 });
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
  for (const required of ['tools/workflow/config-loader.mjs', 'tools/workflow/config-json.mjs', 'tools/workflow/config-schema.mjs', 'tools/workflow/config-defaults.v1.json',
    'tests/config-fixtures.mjs', 'tests/config-json.test.mjs', 'tests/config-loader.test.mjs', 'tests/config-contract.test.mjs']) assert.ok(files.includes(required), required);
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
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) assert.equal(pkg[field], undefined, field);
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
