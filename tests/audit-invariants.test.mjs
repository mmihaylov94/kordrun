// @structural
// Structural invariants of the central audit backend (plan revision 005 sections 5.1, 5.5, 6 and 7.2): the collector app files and
// their identity are unchanged, no task-file access bypasses the task-file abstraction, the plugin skills and docs carry the
// opted-in blocks, and `pg` is imported only by the private service package (and loaded only by the test harness).
// No PostgreSQL, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLLECTOR_APP_FILES, collectorVersion } from '../tools/workflow/collector.mjs';
import { buildPlugin } from '../scripts/plugin-package.mjs';
import { assertPluginInventory } from './plugin-inventory.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');
const walk = (dir, accept, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, accept, out);
    else if (accept(path)) out.push(path);
  }
  return out;
};
const rel = path => relative(root, path).split(sep).join('/');

// ---------------------------------------------------------------------------------------------------------------------
// Collector identity (criterion 16)

const MAIN_COMMIT = '77db725';
const mustHaveBase = () => process.env.CI !== undefined && process.env.CI !== '' || process.env.KORDRUN_TEST_PG === 'require';

const MAIN_COLLECTOR_VERSION = '1.1.0+44ac237a9ab2'; // collectorVersion() of main 77db725

test('the collector app files and their identity are the ones of main ' + MAIN_COMMIT, () => {
  assert.deepEqual([...COLLECTOR_APP_FILES], ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'config-json.mjs', 'machine-local.mjs']);
  assert.equal(collectorVersion(), MAIN_COLLECTOR_VERSION);
});

test('the collector app files equal main ' + MAIN_COMMIT + ' byte for byte when that commit is available', t => {
  const present = spawnSync('git', ['cat-file', '-e', MAIN_COMMIT + '^{commit}'], { cwd: root, encoding: 'utf8' });
  if (present.status !== 0 && mustHaveBase()) assert.fail('commit ' + MAIN_COMMIT + ' is not in this clone; CI checkouts must fetch the full history');
  if (present.status !== 0) { t.skip('commit ' + MAIN_COMMIT + ' is not in this clone'); return; }
  const files = COLLECTOR_APP_FILES.map(name => 'tools/workflow/' + name);
  const diff = spawnSync('git', ['diff', '--quiet', MAIN_COMMIT, '--', ...files], { cwd: root, encoding: 'utf8' });
  assert.equal(diff.status, 0, 'a collector app file differs from main ' + MAIN_COMMIT);
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-collector-identity-'));
  try {
    for (const name of COLLECTOR_APP_FILES) {
      const shown = spawnSync('git', ['show', MAIN_COMMIT + ':tools/workflow/' + name], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
      assert.equal(shown.status, 0, name);
      writeFileSync(join(dir, name), shown.stdout);
    }
    assert.equal(collectorVersion(dir), MAIN_COLLECTOR_VERSION);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the dependency-free audit modules import only node: built-ins and, for the central settings, the read-only collector helpers', () => {
  const allowed = {
    'tools/workflow/audit-hash.mjs': [],
    'tools/workflow/task-files.mjs': ['./task-record.mjs'],
    'tools/workflow/audit-central-config.mjs': ['./config-json.mjs', './machine-local.mjs'],
  };
  for (const [file, extras] of Object.entries(allowed)) {
    if (!existsSync(join(root, file))) { assert.fail(file + ' does not exist'); }
    const specifiers = [...read(file).matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map(match => match[1]);
    for (const specifier of specifiers) assert.ok(specifier.startsWith('node:') || extras.includes(specifier), file + ' imports ' + specifier);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Task-file abstraction source scan (criterion 17)

const TASK_PATH_ACCESS = /\b(join|resolve|safe|directory|directoryWithin)\(\s*(realpathSync(\.native)?\()?root\)?\s*,\s*(taskPath|binding\.task_path)\b/;
// The exact allowlist: repository-only code that runs for unconfigured (not opted in) tasks.
const ALLOWED_TASK_PATH_ACCESS = Object.freeze([
  { file: 'tools/workflow/start-task.mjs', fn: 'writeTask', reason: 'the unconfigured path writes the task into the repository' },
  { file: 'tools/workflow/start-task.mjs', fn: 'planTask', reason: 'the repository-only branch checks the repository for an existing task directory' },
]);

test('no tools/workflow or tools/cli module builds a task path from the repository root outside the task-file abstraction', () => {
  const files = [...walk(join(root, 'tools', 'workflow'), path => path.endsWith('.mjs') && !path.endsWith('.test.mjs') && !path.endsWith('task-files.mjs')),
    ...walk(join(root, 'tools', 'cli'), path => path.endsWith('.mjs') && !path.endsWith('.test.mjs'))];
  assert.ok(files.length > 20, 'the scan covers the runtime modules');
  assert.ok(existsSync(join(root, 'tools/workflow/task-files.mjs')), 'tools/workflow/task-files.mjs exists');
  const offenders = [];
  for (const file of files) {
    const lines = read(rel(file)).split('\n');
    lines.forEach((line, index) => {
      if (!TASK_PATH_ACCESS.test(line)) return;
      let fn = null;
      for (let at = index; at >= 0 && !fn; at -= 1) fn = /^(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/.exec(lines[at])?.[1] ?? null;
      if (ALLOWED_TASK_PATH_ACCESS.some(item => item.file === rel(file) && item.fn === fn)) return;
      offenders.push(rel(file) + ':' + (index + 1) + ' (in ' + (fn ?? 'module scope') + ')');
    });
  }
  assert.deepEqual(offenders, [], 'task paths must go through taskFiles()/repositoryTaskFiles(), not the repository root');
});

test('the task-file abstraction exports taskFiles and repositoryTaskFiles with the documented file operations', async () => {
  const { taskFiles, repositoryTaskFiles } = await import('../tools/workflow/task-files.mjs');
  assert.equal(typeof taskFiles, 'function');
  assert.equal(typeof repositoryTaskFiles, 'function');
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-task-files-'));
  try {
    const files = repositoryTaskFiles(dir);
    for (const name of ['path', 'read', 'write', 'create', 'remove', 'move', 'mkdir', 'list', 'exists', 'lock']) assert.equal(typeof files[name], 'function', name);
    assert.equal(files.central, false);
    assert.equal(files.repoRoot, files.auditRoot, 'the repository variant keeps the task files in the repository');
    const central = taskFiles({ repoRoot: dir, auditRoot: join(dir, 'tree'), central: true, lockDir: join(dir, 'locks'), durable: true });
    assert.equal(central.central, true);
    assert.notEqual(central.auditRoot, central.repoRoot);
    assert.throws(() => central.path('docs/tasks/x', '../escape'), /./, 'a path outside the tree is refused');
    assert.throws(() => central.path('docs/tasks/x', '..\\escape'), /./);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------------------
// Skill and doc blocks (criterion 24)

const OPEN = '<!-- kordrun:central-audit -->', CLOSE = '<!-- /kordrun:central-audit -->';
const BLOCKS = [
  ['plugin/skills/task/SKILL.md', [/audit\.storage/, /audit_dir/]],
  ['plugin/skills/bug/SKILL.md', [/audit\.storage/, /audit_dir/]],
  ['plugin/skills/follow-up/SKILL.md', [/audit_dir/, /follow-ups\/F/]],
  ['plugin/skills/commit/SKILL.md', [/runtime report/, /summary --write/, /audit-only/i]],
  ['plugin/skills/ci/SKILL.md', [/audit-only/i, /sync status/]],
  ['plugin/skills/test/SKILL.md', [/verify run/]],
  ['plugin/docs/OUTCOMES.md', [/summary/i, /store/i]],
  ['plugin/docs/AUDIT.md', [/audit_dir/, /sync status/, /sync verify/]],
  ['plugin/docs/WORKFLOW.md', [/audit_dir/, /runtime sync/]],
  ['plugin/docs/FOLLOW_UP.md', [/audit_dir/, /runtime sync/]],
];

for (const [file, patterns] of BLOCKS) {
  test('the opted-in block of ' + file + ' exists once and states its required rules', () => {
    const text = read(file);
    const opens = text.split(OPEN).length - 1, closes = text.split(CLOSE).length - 1;
    assert.equal(opens, 1, 'exactly one opening marker');
    assert.equal(closes, 1, 'exactly one closing marker');
    const block = text.slice(text.indexOf(OPEN) + OPEN.length, text.indexOf(CLOSE));
    assert.ok(text.indexOf(OPEN) < text.indexOf(CLOSE), 'markers are in order');
    for (const pattern of patterns) assert.match(block, pattern, 'the block lacks ' + pattern);
  });
}

test('the skills tell an opted-in task never to write task files in the checkout', () => {
  for (const file of ['plugin/skills/task/SKILL.md', 'plugin/skills/bug/SKILL.md', 'plugin/skills/follow-up/SKILL.md']) {
    const text = read(file);
    const block = text.slice(text.indexOf(OPEN), text.indexOf(CLOSE));
    assert.match(block, /never[^.\n]*(checkout|repository)|not[^.\n]*(in|into) the (checkout|repository)/i, file);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// pg isolation (criterion 14 and 28). Patterns are assembled from fragments so that this file, which ships in the root tarball,
// does not match itself.

const QUOTED_PG = "['\"]" + 'p' + 'g' + "['\"]";
const PG_IMPORTS = [new RegExp('\\bfrom\\s*' + QUOTED_PG), new RegExp('\\bimport\\s*\\(\\s*' + QUOTED_PG), new RegExp('\\brequire\\s*\\(\\s*' + QUOTED_PG)];
const CREATE_REQUIRE = new RegExp('create' + 'Require\\(');
const SERVICE_REFERENCE = new RegExp('\\bSERVICE_' + 'DIR\\b|[\'"]serv' + 'ice[\'"]|serv' + 'ice[\\\\/]package\\.json');

function tarballFileList() {
  const npm = process.env.npm_execpath;
  const args = ['pack', '--dry-run', '--json', '--ignore-scripts'];
  const run = npm
    ? spawnSync(process.execPath, [npm, ...args], { cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, encoding: 'utf8', timeout: 180000, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  return JSON.parse(run.stdout)[0].files.map(item => item.path);
}

test('no file of the root tarball imports pg, and only the test harness creates a require for the service package', () => {
  const files = tarballFileList();
  assert.ok(files.includes('package.json') && files.length > 50);
  assert.deepEqual(files.filter(name => name === 'service' || name.startsWith('service/')), []);
  const importers = [], loaders = [];
  for (const name of files.filter(item => /\.(?:mjs|js|cjs)$/.test(item))) {
    const text = read(name);
    if (PG_IMPORTS.some(pattern => pattern.test(text))) importers.push(name);
    if (CREATE_REQUIRE.test(text) && SERVICE_REFERENCE.test(text)) loaders.push(name);
  }
  assert.deepEqual(importers, [], 'a shipped file imports pg');
  assert.deepEqual(loaders, ['tests/pg-harness.mjs']);
});

test('the service package imports pg only in lib/db.mjs and only shared audit helpers and portable review projections from outside itself', () => {
  assert.ok(existsSync(join(root, 'service', 'lib', 'db.mjs')), 'service/lib/db.mjs exists');
  const files = walk(join(root, 'service'), path => /\.(?:mjs|js|cjs)$/.test(path));
  const importers = files.filter(path => PG_IMPORTS.some(pattern => pattern.test(readFileSync(path, 'utf8')))).map(rel);
  assert.deepEqual(importers, ['service/lib/db.mjs']);
  const allowedRoot = new Set(['tools/workflow/audit-hash.mjs', 'tools/workflow/audit-central-config.mjs',
    'tools/cli/monitor-core.mjs', 'tools/cli/monitor-usage.mjs', 'tools/cli/audit-view.mjs']);
  // A dashboard projection must never pull in the CLI's filesystem, credentials or local queue adapter.
  for (const name of ['tools/cli/monitor-core.mjs', 'tools/cli/monitor-usage.mjs', 'tools/cli/audit-view.mjs']) {
    for (const [, specifier] of read(name).matchAll(/(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)) {
      assert.ok(['../workflow/audit-hash.mjs', './monitor-usage.mjs'].includes(specifier), name + ' imports ' + specifier);
    }
  }
  for (const path of files) {
    const text = readFileSync(path, 'utf8');
    for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = rel(join(path, '..', match[1]));
      if (target.startsWith('service/')) continue;
      // audit-central-config.mjs reaches two more root modules; those are dependency-free helpers it already allows.
      assert.ok(allowedRoot.has(target), rel(path) + ' imports ' + target + ' from outside the service package');
    }
  }
});

test('no root module imports the service package statically', () => {
  const files = [...walk(join(root, 'tools'), path => path.endsWith('.mjs')), ...walk(join(root, 'scripts'), path => path.endsWith('.mjs')), ...walk(join(root, 'bin'), path => path.endsWith('.mjs'))]
    .filter(path => !path.endsWith('.test.mjs'));
  for (const path of files) {
    const text = readFileSync(path, 'utf8');
    assert.ok(!/(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"][^'"]*\bservice\/(?:lib|bin)\//.test(text), rel(path) + ' imports service/');
  }
});

test('the plugin artifact matches the closed inventory, imports no pg and holds no service package', () => {
  const temp = mkdtempSync(join(tmpdir(), 'kordrun-invariants-plugin-'));
  try {
    const built = buildPlugin({ output: join(temp, 'artifact') });
    const dest = built.destination;
    for (const name of ['task-files.mjs', 'audit-central-config.mjs', 'audit-hash.mjs', 'audit-sync.mjs', 'owner-lock.mjs']) assert.ok(existsSync(join(dest, 'tools', 'workflow', name)), name);
    assert.ok(existsSync(join(dest, 'docs', 'workflow-config', 'project-config.v3.schema.json')), 'the v3 schema ships in the artifact');
    const all = walk(dest, () => true).map(path => relative(dest, path).split(sep).join('/'));
    assertPluginInventory(all);
    assert.deepEqual(all.filter(name => /(^|\/)(?:service|node_modules)(\/|$)/.test(name)), []);
    for (const name of all.filter(item => /\.(?:mjs|js|cjs)$/.test(item))) {
      assert.ok(!PG_IMPORTS.some(pattern => pattern.test(readFileSync(join(dest, name), 'utf8'))), name + ' imports pg');
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
