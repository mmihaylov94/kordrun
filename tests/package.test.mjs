import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  for (const required of ['scripts/pack.mjs', 'scripts/plugin-package.mjs', 'plugin/.claude-plugin/plugin.json', 'tests/plugin.test.mjs', 'tests/package.test.mjs', '.github/workflows/workflow-tools.yml']) assert.ok(files.includes(required), required);
  assert.ok(files.includes('templates/dayflow/.claude/skills/dayflow-task/SKILL.md'));
  assert.ok(files.includes('docs/workflow-config/project-config.v1.schema.json'));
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
  assert.ok(existsSync(join(artifact.destination, 'skills/task/SKILL.md')));
  assert.ok(existsSync(join(artifact.destination, 'tools/workflow/plugin-runtime.mjs')));
  assert.equal(existsSync(join(install, '.claude')), false);
});
