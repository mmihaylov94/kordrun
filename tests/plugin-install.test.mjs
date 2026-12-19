// Plugin artifact and installer tests (step 6, AC-01 to AC-10), written against the settled interface in
// docs/tasks/2026-12-07-step6-claude-plugin-packaging/agents/003-planner-resume-result.md section 3.
// Everything runs in isolated temporary folders: no real Claude, services, credentials or registry. Machine
// variables are removed here and every child process gets an explicit minimal environment.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, cpSync, copyFileSync, symlinkSync, readlinkSync, lstatSync, utimesSync, realpathSync, chmodSync, statSync, renameSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, relative, sep, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPlugin, verifyPlugin, installPlugin, canonicalDigest } from '../scripts/plugin-package.mjs';
import { readEvents } from '../tools/workflow/agent-audit.mjs';

const source = resolve(fileURLToPath(new URL('../', import.meta.url)));
const script = join(source, 'scripts', 'plugin-package.mjs');
delete process.env.CLAUDE_CONFIG_DIR;
for (const name of Object.keys(process.env)) if (/^(?:KORDRUN|DAYFLOW)_/i.test(name)) delete process.env[name];

// ---------------------------------------------------------------------------------------------------------
// Expected contents (AC-01): a closed list, deliberately not derived from the code under test.

const PLUGIN_FILES = ['.claude-plugin/plugin.json', 'README.md',
  ...['bug-investigator', 'code-reviewer', 'docs-updater', 'implementer', 'plan-critic', 'planner', 'test-writer'].map(name => `agents/${name}.md`),
  ...['AUDIT', 'CODEX', 'FOLLOW_UP', 'OUTCOMES', 'WORKFLOW'].map(name => `docs/${name}.md`), 'hooks/hooks.json',
  ...['bug', 'ci', 'commit', 'follow-up', 'task', 'test'].map(name => `skills/${name}/SKILL.md`)];
const RUNTIME_FILES = ['start-task', 'task-record', 'fingerprint', 'agent-audit', 'audit-report', 'audit-store', 'plugin-runtime', 'config-loader', 'config-schema',
  'config-json', 'project-context', 'command-render', 'verification', 'delivery', 'ci-readiness', 'dispatch-profile', 'machine-local', 'ci-inventory',
  'verification-route', 'device-scope', 'progress', 'process-runner', 'verify-run', 'ci-wait', 'frontmatter', 'routing', 'audit-central-config', 'audit-hash', 'audit-sync', 'task-files',
  'verify-coordination', 'output-diagnostics', 'owner-lock', 'codex-source', 'codex-usage'].map(name => `tools/workflow/${name}.mjs`);
const ASSET_FILES = ['tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json', 'docs/workflow-config/project-config.v2.schema.json', 'docs/workflow-config/project-config.v3.schema.json'];
const codePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const EXPECTED_FILES = [...PLUGIN_FILES, ...RUNTIME_FILES, ...ASSET_FILES, 'package.json'].sort(codePoint);
const RECORD = 'kordrun-install.json';
// file_count counts every file of the artifact folder: the files map plus the install record.
const FILE_COUNT = EXPECTED_FILES.length + 1;
const REASONS = ['usage', 'config-home-relative', 'unlisted-source', 'not-managed', 'metadata-invalid', 'missing-files', 'unowned-files', 'content-changed',
  'identity-mismatch', 'different-version', 'link-target', 'artifact-invalid', 'install-collision'];

// ---------------------------------------------------------------------------------------------------------
// Helpers.

const sha = data => createHash('sha256').update(data).digest('hex');
const TEMP_PREFIX = 'kordrun-plugin-install-';
function guardedRemove(dir) {
  const part = relative(resolve(tmpdir()), resolve(dir));
  assert.ok(part.startsWith(TEMP_PREFIX) && !part.includes(sep) && !part.includes('..'), 'refusing to remove ' + part);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  t.after(() => guardedRemove(dir));
  return dir;
}
// One read-only artifact of the checkout, shared by tests that only copy or install it.
let shared = null;
function sharedArtifact() {
  if (!shared) {
    const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
    shared = { dir, ...buildPlugin({ output: join(dir, 'artifact') }) };
  }
  return shared;
}
after(() => { if (shared) guardedRemove(shared.dir); });

function cleanEnv(dir, extra = {}) {
  const home = join(dir, 'home'), temp = join(dir, 'tmp');
  mkdirSync(home, { recursive: true });
  mkdirSync(temp, { recursive: true });
  const env = { HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp };
  for (const name of ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT']) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, ...extra };
}
function gitEnv(dir, extra = {}) {
  const config = join(dir, 'empty.gitconfig');
  if (!existsSync(config)) writeFileSync(config, '');
  return cleanEnv(dir, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid', ...extra });
}
function run(args, { cwd, env, entry = script }) {
  const result = spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(result.error, undefined, String(result.error));
  return result;
}
function succeeded(result) {
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, 'one JSON line on stdout: ' + result.stdout);
  return JSON.parse(lines[0]);
}
function refused(result, reason) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stdout, '', 'a refusal prints nothing on stdout');
  const line = result.stderr.replace(/\r?\n$/, '');
  assert.equal(line.includes('\n'), false, 'one line on stderr: ' + result.stderr);
  const match = /^kordrun-plugin: ([a-z-]+): (.+)$/.exec(line);
  assert.ok(match, 'typed stderr line: ' + result.stderr);
  assert.ok(REASONS.includes(match[1]), 'known reason ' + match[1]);
  if (reason) assert.deepEqual([].concat(reason).includes(match[1]), true, `reason ${match[1]} is not ${reason}: ${line}`);
  return { reason: match[1], sentence: match[2], line };
}
function refusal(action, reasons) {
  let error;
  try { action(); } catch (caught) { error = caught; }
  assert.ok(error, 'expected a refusal');
  assert.ok(REASONS.includes(error.reason), `typed reason expected, got ${error.reason}: ${error.message}`);
  assert.ok([].concat(reasons).includes(error.reason), `expected ${reasons}, got ${error.reason}: ${error.message}`);
  return error;
}
function listTree(root) {
  const out = [];
  const visit = prefix => {
    for (const name of readdirSync(join(root, prefix)).sort()) {
      const rel = prefix ? prefix + '/' + name : name, full = join(root, rel), stat = lstatSync(full);
      if (stat.isSymbolicLink()) out.push({ rel, kind: 'link', full });
      else if (stat.isDirectory()) { out.push({ rel, kind: 'dir', full }); visit(rel); }
      else out.push({ rel, kind: 'file', full });
    }
  };
  visit('');
  return out;
}
const fileNames = root => listTree(root).filter(entry => entry.kind === 'file').map(entry => entry.rel);
function snapshot(root, { times = false } = {}) {
  if (!existsSync(root) && !isLink(root)) return ['<absent>'];
  const lines = times ? ['. dir ' + lstatSync(root).mtimeMs] : [];
  for (const entry of listTree(root)) {
    const body = entry.kind === 'file' ? sha(readFileSync(entry.full)) : entry.kind === 'link' ? 'link:' + readlinkSync(entry.full) : '';
    lines.push([entry.rel, entry.kind, body, times ? lstatSync(entry.full).mtimeMs : ''].join(' '));
  }
  return lines;
}
function isLink(path) { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } }
function age(root) {
  const old = new Date('2001-02-03T04:05:06Z');
  for (const entry of listTree(root).reverse()) if (entry.kind !== 'link') utimesSync(entry.full, old, old);
  utimesSync(root, old, old);
}
function makeLink(path, target, type) {
  try { symlinkSync(target, path, type ?? (process.platform === 'win32' ? 'junction' : 'dir')); return true; }
  catch (error) { if (['EPERM', 'EACCES', 'ENOSYS', 'UNKNOWN'].includes(error.code)) return false; throw error; }
}
function pathVariants(...paths) {
  const set = new Set();
  for (const path of [...paths, tmpdir(), homedir(), source]) {
    let real = path;
    try { real = realpathSync(path); } catch { /* not created */ }
    for (const value of [path, real]) {
      if (typeof value !== 'string' || value.length < 4) continue;
      const bare = value.replace(/[\\/]+$/, '');
      set.add(bare); set.add(bare.replaceAll('\\', '/')); set.add(bare.replaceAll('/', '\\'));
    }
  }
  return [...set];
}
function assertNoAbsolutePath(message, ...paths) {
  for (const path of pathVariants(...paths)) assert.ok(!message.includes(path), 'message leaks an absolute path: ' + message);
  assert.doesNotMatch(message, /[A-Za-z]:[\\/]/, message);
  assert.doesNotMatch(message, /(?:^|[\s"'(=])\/[A-Za-z0-9_.~-]+/, message);
  assert.doesNotMatch(message, /\bat .*\(.*:\d+:\d+\)/, 'no stack trace');
}
const readText = (...parts) => readFileSync(join(...parts), 'utf8');
const readJson = (...parts) => JSON.parse(readText(...parts));
function patchRecord(dir, change) {
  const meta = readJson(dir, RECORD);
  change(meta);
  writeFileSync(join(dir, RECORD), JSON.stringify(meta, null, 2) + '\n');
}
function editFile(dir, name, change, { rehash = false } = {}) {
  const file = join(dir, name);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
  if (rehash) patchRecord(dir, meta => { meta.files[name] = sha(readFileSync(file)); });
}
function copyTree(from, to) { cpSync(from, to, { recursive: true }); return to; }

// A source checkout copy holding exactly the build inputs; optionally with CRLF line ends and a BOM on every text file.
function sourceCopy(dir, name = 'source', { eol = '\n', bom = false, withScript = true } = {}) {
  const copy = join(dir, name);
  const put = (rel, bytes) => {
    mkdirSync(join(copy, posix.dirname(rel)), { recursive: true });
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n/g, eol);
    writeFileSync(join(copy, rel), (bom ? '\uFEFF' : '') + text);
  };
  for (const rel of fileNames(join(source, 'plugin'))) put('plugin/' + rel, readFileSync(join(source, 'plugin', rel)));
  for (const rel of [...RUNTIME_FILES, ...ASSET_FILES, 'package.json']) put(rel, readFileSync(join(source, rel)));
  if (withScript) {
    mkdirSync(join(copy, 'scripts'), { recursive: true });
    copyFileSync(script, join(copy, 'scripts', 'plugin-package.mjs'));
  }
  return copy;
}
function git(dir, root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: gitEnv(dir) });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function repository(dir, name = 'project', base = 'trunk') {
  const remote = join(dir, name + '-remote'), root = join(dir, name);
  mkdirSync(remote);
  git(dir, remote, 'init', '--bare', '--initial-branch=' + base);
  git(dir, dir, 'clone', remote, root);
  writeFileSync(join(root, 'README.md'), '# Independent project\n');
  git(dir, root, 'add', 'README.md'); git(dir, root, 'commit', '-m', 'Initial'); git(dir, root, 'push', '-u', 'origin', base);
  git(dir, root, 'remote', 'set-head', 'origin', '--auto');
  return root;
}
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Independent recomputation of the canonical digest (section 3), used as an oracle.
function referenceDigest(map) {
  const names = [...map.keys()].sort(codePoint);
  return sha(names.map(name => name + '\0' + map.get(name) + '\0').join(''));
}
function recomputeIdentity(artifactDir) {
  const meta = readJson(artifactDir, RECORD);
  const texts = new Map(fileNames(artifactDir).filter(name => name !== RECORD).map(name => [name, readText(artifactDir, name)]));
  const manifest = JSON.parse(texts.get('.claude-plugin/plugin.json'));
  assert.ok(manifest.version.endsWith('.' + meta.source_hash.slice(0, 12)), 'manifest version ends in the digest prefix');
  manifest.version = manifest.version.slice(0, -13);
  texts.set('.claude-plugin/plugin.json', JSON.stringify(manifest, null, 2) + '\n');
  return referenceDigest(texts);
}

// ---------------------------------------------------------------------------------------------------------
// AC-03 reference scanner (kept in this file so the scan itself is tested below).

const LITERAL = /^(['"])([^'"`$\x5c\s]*)\1$/;
const literalOf = expression => { const match = expression.trim().match(LITERAL); return match ? match[2] : null; };
function scanModule(text) {
  const specifiers = [], dynamicLiterals = [], dynamicExpressions = [], urls = [], urlExpressions = [], unclassified = [];
  for (const m of text.matchAll(/(?:^|[;\n])[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*(['"])([^'"\n]+)\1/g)) specifiers.push(m[2]);
  for (const m of text.matchAll(/(?:^|[;\n])[ \t]*import\s*(['"])([^'"\n]+)\1/g)) specifiers.push(m[2]);
  for (const m of text.matchAll(/\bimport\s*\(\s*([^)]*?)\s*\)/g)) {
    if (!m[1]) continue;
    const value = literalOf(m[1]);
    if (value === null) dynamicExpressions.push(m[1]); else dynamicLiterals.push(value);
  }
  let classified = 0;
  for (const m of text.matchAll(/new\s+URL\(\s*([^,()]+?)\s*,\s*import\.meta\.url\s*\)/g)) {
    classified += 1;
    const value = literalOf(m[1]);
    if (value === null) urlExpressions.push(m[1].trim()); else urls.push(value);
  }
  for (const m of text.matchAll(/dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)\s*,\s*(['"])([^'"]+)\1/g)) { classified += 1; urls.push(m[2]); }
  classified += [...text.matchAll(/import\.meta\.url\s*===\s*pathToFileURL\(/g)].length;
  const total = [...text.matchAll(/import\.meta\.url/g)].length;
  if (total !== classified) unclassified.push(`import.meta.url is used ${total} times but ${classified} are recognized forms`);
  if (/\brequire\s*\(|createRequire/.test(text)) unclassified.push('require or createRequire');
  if (/\bimport\s*\(\s*`/.test(text) || /(?:^|[;\n])[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s*`/.test(text)) unclassified.push('template-literal specifier');
  return { specifiers, dynamicLiterals, dynamicExpressions, urls, urlExpressions, unclassified };
}
function checkModule(file, text, shipped, justified = []) {
  const problems = [], found = scanModule(text), dirs = new Set(['.']);
  for (const name of shipped) for (let d = posix.dirname(name); d !== '.'; d = posix.dirname(d)) dirs.add(d);
  const resolveTo = spec => posix.normalize(posix.join(posix.dirname(file), spec));
  for (const spec of [...found.specifiers, ...found.dynamicLiterals]) {
    if (spec.startsWith('node:')) continue;
    if (!/^\.\.?\//.test(spec)) { problems.push(`${file}: non-builtin, non-relative specifier ${spec}`); continue; }
    const target = resolveTo(spec);
    if (target.startsWith('..') || !shipped.has(target)) problems.push(`${file}: ${spec} does not resolve to a shipped file`);
  }
  for (const spec of found.urls) {
    const target = resolveTo(spec);
    if (target.startsWith('..') || !(shipped.has(target) || dirs.has(target))) problems.push(`${file}: URL ${spec} does not resolve inside the artifact`);
  }
  for (const expression of [...found.dynamicExpressions, ...found.urlExpressions]) {
    if (!justified.some(item => item.file === file && item.expression === expression)) problems.push(`${file}: unjustified dynamic reference ${expression}`);
  }
  for (const item of found.unclassified) problems.push(`${file}: ${item}`);
  return { problems, found };
}

// ---------------------------------------------------------------------------------------------------------
// AC-01 and AC-02: exact contents, exclusions, content scan.

test('AC-01 artifact holds exactly the closed file set with canonical metadata and manifest', () => {
  const art = sharedArtifact(), dir = art.destination;
  // Plan 005 added three runtime modules (verification-route, device-scope, progress) and the version 2 schema asset: 41 + 4; the lightweight-default task added three more (process-runner, verify-run, ci-wait): 48; the project skills and agents task added two (frontmatter, routing): 50; the central audit task added four modules (audit-central-config, audit-hash, audit-sync, task-files) and the version 3 schema asset: 55; the verification coordination task (issue #22) added one module (verify-coordination): 56; its repair round 4 added the verify run output digest (output-diagnostics): 57; the sync resilience task (bug 2026-12-16) added one module (owner-lock): 58.
  // The Codex adapter added docs/CODEX.md, followed by two opt-in usage modules.
  assert.equal(EXPECTED_FILES.length, 61, 'the closed list has 6 skills, 7 agents, hooks, 5 docs, README, manifest, 35 modules, 4 assets and package.json');
  assert.deepEqual(fileNames(join(source, 'plugin')).sort(codePoint), PLUGIN_FILES.slice().sort(codePoint), 'the source plugin/ tree matches the closed list');
  assert.deepEqual(fileNames(dir).sort(codePoint), [...EXPECTED_FILES, RECORD].sort(codePoint));
  assert.equal(listTree(dir).some(entry => entry.kind === 'link'), false);
  const meta = readJson(dir, RECORD);
  assert.deepEqual(Object.keys(meta).sort(), ['files', 'owner', 'schema_version', 'source_hash', 'version']);
  assert.equal(meta.owner, 'kordrun');
  assert.equal(meta.schema_version, 2);
  assert.match(meta.source_hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(meta.files).sort(codePoint), EXPECTED_FILES);
  for (const name of EXPECTED_FILES) {
    const bytes = readFileSync(join(dir, name));
    assert.equal(meta.files[name], sha(bytes), name);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    assert.equal(text.startsWith('\uFEFF'), false, name + ' has no BOM');
    assert.equal(text.includes('\r'), false, name + ' is LF only');
  }
  const base = readJson(source, 'plugin', '.claude-plugin', 'plugin.json');
  const manifest = readJson(dir, '.claude-plugin', 'plugin.json');
  assert.equal(manifest.version, base.version + '.' + meta.source_hash.slice(0, 12));
  assert.deepEqual({ ...manifest, version: base.version }, base);
  assert.equal(readText(dir, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  assert.equal(meta.version, manifest.version);
  assert.equal(readText(dir, 'package.json'), JSON.stringify({ name: 'kordrun', version: readJson(source, 'package.json').version, private: true }, null, 2) + '\n');
  assert.deepEqual(art.source_hash, meta.source_hash);
  assert.equal(art.digest, art.source_hash, 'digest stays for compatibility');
  assert.equal(art.version, meta.version);
  assert.equal(art.file_count, FILE_COUNT);
  assert.equal(basenameOf(art.destination), art.source_hash, 'content-addressed folder name');
});
function basenameOf(path) { return path.split(/[\\/]/).filter(Boolean).pop(); }

test('AC-02 shipped content has no dot segments (except .claude-plugin), denylisted names, state files, secrets or absolute user paths', () => {
  const dir = sharedArtifact().destination;
  const denied = /^(?:settings(?:\.local)?\.json|\.env.*|.*credential.*|.*secret.*|.*\.key|.*\.pem)$/i;
  for (const name of fileNames(dir)) {
    const segments = name.split('/');
    for (const segment of segments) assert.ok(!segment.startsWith('.') || segment === '.claude-plugin', 'dot segment in ' + name);
    assert.doesNotMatch(segments.at(-1), denied, name);
    assert.match(name, /\.(?:md|json|mjs)$/, name);
    assert.doesNotMatch(name, /(?:^|\/)(?:docs\/tasks|\.kordrun|\.dayflow|\.git|node_modules|dist)(?:\/|$)|\.tgz$|(?:^|\/)kordrun\.config\.json$/, name);
  }
  const secrets = [/sk-ant-[A-Za-z0-9_-]{8,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/];
  const userPaths = [/[A-Za-z]:[\\/]+Users[\\/]/i, /(?:^|[^\w.])\/Users\/[^/\s]+\//, /(?:^|[^\w.])\/home\/[a-z_][a-z0-9_-]*\//i];
  const literal = pathVariants().filter(path => path.length > 8);
  for (const name of fileNames(dir)) {
    const text = readText(dir, name);
    for (const pattern of secrets) assert.doesNotMatch(text, pattern, `${name} matches a secret pattern ${pattern}`);
    for (const pattern of userPaths) assert.doesNotMatch(text, pattern, `${name} contains an absolute user path ${pattern}`);
    for (const path of literal) assert.ok(!text.includes(path), `${name} contains the build host path`);
  }
});

test('AC-02 build refuses unlisted, dot-segment and denylisted sources before writing anything', t => {
  const dir = fixture(t), copy = sourceCopy(dir, 'source', { withScript: false }), output = join(dir, 'out');
  const unlisted = ['skills/.hidden.md', '.private/note.md', 'docs/.env.md', 'skills/task/.local.json', 'docs/credentials.json', 'docs/settings.json', 'docs/settings.local.json',
    'docs/Settings.Local.json', 'docs/my-credentials.md', 'agents/client-secret.md', 'docs/server.key', 'docs/identity.pem', 'docs/notes.txt', 'docs/archive.tgz', 'kordrun.config.json',
    'hooks/run.sh', 'skills/task/run.mjs',
    'docs/token.json', 'docs/auth-token.md', 'docs/Access-Token.md', 'docs/config.local.json', 'skills/task/my.local.json', 'docs/telemetry.json', 'agents/Telemetry-notes.md'];
  for (const name of unlisted) {
    const file = join(copy, 'plugin', ...name.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{}\n');
    try {
      const error = refusal(() => buildPlugin({ root: copy, output }), 'unlisted-source');
      assert.ok(error.message.includes(posix.basename(name)), `names the offending file ${name}: ${error.message}`);
      assertNoAbsolutePath(error.message, dir);
      assert.deepEqual(existsSync(output) ? readdirSync(output) : [], [], 'nothing written for ' + name);
    } finally {
      rmSync(file, { force: true });
      if (name.startsWith('.private/')) rmSync(join(copy, 'plugin', '.private'), { recursive: true, force: true });
    }
  }
  // The same source without the extra file still builds.
  assert.equal(buildPlugin({ root: copy, output }).file_count, FILE_COUNT);
});

test('AC-02 build refuses symlinked and non-UTF-8 sources with context-specific messages', t => {
  const dir = fixture(t), copy = sourceCopy(dir, 'source', { withScript: false }), output = join(dir, 'out');
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'x.md'), 'outside\n');
  if (makeLink(join(copy, 'plugin', 'docs', 'linked'), outside)) {
    const error = refusal(() => buildPlugin({ root: copy, output }), 'unlisted-source');
    assert.match(error.message, /link/i);
    assertNoAbsolutePath(error.message, dir);
    rmSync(join(copy, 'plugin', 'docs', 'linked'), { recursive: true, force: true });
  }
  writeFileSync(join(copy, 'plugin', 'docs', 'AUDIT.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
  const invalidText = refusal(() => buildPlugin({ root: copy, output }), 'artifact-invalid');
  assertNoAbsolutePath(invalidText.message, dir, copy);
  assert.deepEqual(existsSync(output) ? readdirSync(output) : [], []);
  // m1: a NUL in a source file would make the digest encoding ambiguous.
  writeFileSync(join(copy, 'plugin', 'docs', 'AUDIT.md'), '# Audit\n\0 hidden\n');
  const nulSource = refusal(() => buildPlugin({ root: copy, output }), 'artifact-invalid');
  assertNoAbsolutePath(nulSource.message, dir, copy);
  assert.deepEqual(existsSync(output) ? readdirSync(output) : [], []);
  writeFileSync(join(copy, 'plugin', 'docs', 'AUDIT.md'), '# Audit\n');
  writeFileSync(join(copy, 'tools', 'workflow', 'delivery.mjs'), 'export const x = 1;\0\n');
  assertNoAbsolutePath(refusal(() => buildPlugin({ root: copy, output }), 'artifact-invalid').message, dir, copy);
  assert.deepEqual(existsSync(output) ? readdirSync(output) : [], []);
});

test('AC-10 a leftover staging folder in the output folder is ignored and never deleted by build', t => {
  const dir = fixture(t), output = join(dir, 'dist-like'), leftover = join(output, '.staging-' + randomUUID());
  mkdirSync(leftover, { recursive: true });
  writeFileSync(join(leftover, 'half.md'), 'half written');
  const before = snapshot(leftover);
  const first = buildPlugin({ output });
  assert.equal(first.source_hash, sharedArtifact().source_hash);
  assert.deepEqual(snapshot(leftover), before);
  assert.deepEqual(readdirSync(output).sort(), [basenameOf(leftover), first.source_hash].sort());
  const again = buildPlugin({ output });
  assert.deepEqual(again, first);
  assert.deepEqual(snapshot(leftover), before);
});

// ---------------------------------------------------------------------------------------------------------
// AC-03: self-contained artifact.

test('AC-03 scanner recognizes static, multi-line, dynamic and URL reference forms and flags escapes', () => {
  const shipped = new Set(['tools/workflow/a.mjs', 'tools/workflow/b.mjs', 'tools/workflow/data.json', 'docs/schema.json', 'package.json']);
  const good = [
    "import { x } from 'node:fs';",
    "import {\n  one,\n  two as three,\n} from './b.mjs';",
    "export * from './b.mjs';",
    "export { y } from './b.mjs';",
    "import './b.mjs';",
    "const m = await import('./b.mjs');",
    "const n = (await import(\n  './b.mjs'\n)).default;",
    "const d = readFileSync(new URL('./data.json', import.meta.url));",
    "const s = new URL(\n '../../docs/schema.json',\n import.meta.url\n);",
    "const root = fileURLToPath(new URL('../..', import.meta.url));",
    "const here = resolve(dirname(fileURLToPath(import.meta.url)), '../..');",
    "if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();"
  ].join('\n');
  const { problems, found } = checkModule('tools/workflow/a.mjs', good, shipped);
  assert.deepEqual(problems, []);
  assert.equal(found.specifiers.length, 5);
  assert.deepEqual(found.dynamicLiterals, ['./b.mjs', './b.mjs']);
  assert.deepEqual(found.urls.sort(), ['../..', '../..', '../../docs/schema.json', './data.json']);
  const bad = {
    "import left from 'left-pad';": /non-builtin/,
    "import fs from 'fs';": /non-builtin/,
    "import { q } from './missing.mjs';": /does not resolve/,
    "import { q } from '../../../outside.mjs';": /does not resolve/,
    "const m = await import('./missing.mjs');": /does not resolve/,
    "const m = await import(name);": /unjustified dynamic/,
    "const u = new URL(name, import.meta.url);": /unjustified dynamic/,
    "const u = new URL('./gone.json', import.meta.url);": /does not resolve inside/,
    "const u = new URL('../../../..', import.meta.url);": /does not resolve inside/,
    "const l = require('node:fs');": /require/,
    "const m = await import(`./${name}.mjs`);": /unjustified|template/,
    "const p = import.meta.url.slice(8);": /import\.meta\.url is used/
  };
  for (const [text, expected] of Object.entries(bad)) {
    const outcome = checkModule('tools/workflow/a.mjs', text, shipped);
    assert.ok(outcome.problems.some(problem => expected.test(problem)), `${text} -> ${JSON.stringify(outcome.problems)}`);
  }
  assert.deepEqual(checkModule('tools/workflow/a.mjs', 'new URL(name, import.meta.url)', shipped, [{ file: 'tools/workflow/a.mjs', expression: 'name' }]).problems, []);
  assert.deepEqual(checkModule('tools/workflow/a.mjs', '// import from `x` and a `from` note\nconst a = 1;', shipped).problems, [], 'comments are not references');
});

test('AC-03 every import and asset reference in a shipped .mjs resolves to a node: builtin or a shipped file', () => {
  const dir = sharedArtifact().destination, shipped = new Set(fileNames(dir));
  const justified = [{ file: 'tools/workflow/config-loader.mjs', expression: 'relative' }];
  const modules = [...shipped].filter(name => name.endsWith('.mjs'));
  assert.equal(modules.length, RUNTIME_FILES.length);
  const all = { dynamicLiterals: [], urls: [], urlExpressions: [] };
  for (const file of modules) {
    const { problems, found } = checkModule(file, readText(dir, file), shipped, justified);
    assert.deepEqual(problems, []);
    all.dynamicLiterals.push(...found.dynamicLiterals.map(spec => file + ' ' + spec));
    all.urls.push(...found.urls.map(spec => file + ' ' + spec));
    all.urlExpressions.push(...found.urlExpressions.map(expression => file + ' ' + expression));
  }
  // The scan is not vacuous: known dynamic imports and URL forms were seen.
  assert.ok(all.dynamicLiterals.includes('tools/workflow/plugin-runtime.mjs ./verification.mjs'), 'multi-form dynamic imports are scanned');
  assert.ok(all.dynamicLiterals.includes('tools/workflow/start-task.mjs ./machine-local.mjs'));
  assert.ok(all.urls.includes('tools/workflow/plugin-runtime.mjs ../..'));
  assert.deepEqual(all.urlExpressions, ['tools/workflow/config-loader.mjs relative'], 'the only non-literal asset URL is the loader helper');
  // That helper is justified only because every call passes a literal that resolves to a shipped file.
  const loader = readText(dir, 'tools/workflow/config-loader.mjs');
  const calls = [...loader.matchAll(/\breadAssetJson\(\s*(['"])([^'"]+)\1\s*\)/g)].map(match => match[2]);
  assert.equal([...loader.matchAll(/\breadAssetJson\(/g)].length, calls.length + 1, 'one declaration plus literal calls only');
  assert.ok(calls.length >= 3);
  for (const spec of calls) assert.ok(shipped.has(posix.normalize(posix.join('tools/workflow', spec))), spec + ' is shipped');
});

test('AC-03 artifact built from a temporary source copy runs in another repository after the copy and artifact folder are deleted', t => {
  const dir = fixture(t), copy = sourceCopy(dir, 'source', { withScript: false });
  const built = buildPlugin({ root: copy, output: join(dir, 'built') });
  const configHome = join(dir, 'Claude home');
  const installed = installPlugin(built.destination, configHome, { configHomeSource: 'flag' });
  rmSync(copy, { recursive: true, force: true });
  rmSync(join(dir, 'built'), { recursive: true, force: true });
  assert.equal(existsSync(copy) || existsSync(join(dir, 'built')), false);
  const runtime = join(installed.target, 'tools/workflow/plugin-runtime.mjs');
  const root = repository(dir, 'consumer');
  const env = gitEnv(dir, { DAYFLOW_REQUIRE_OVERRIDES: '1' });
  const cli = (...args) => spawnSync(process.execPath, [runtime, ...args], { cwd: root, encoding: 'utf8', timeout: 30000, env });
  let result = cli('prepare');
  assert.equal(result.status, 0, result.stderr);
  mkdirSync(join(root, '.kordrun'), { recursive: true });
  writeFileSync(join(root, '.kordrun/prompt.md'), 'Build a small feature.');
  result = cli('start', 'deleted-source', '--prompt-file', '.kordrun/prompt.md');
  assert.equal(result.status, 0, result.stderr);
  const started = JSON.parse(result.stdout), task = JSON.parse(readFileSync(join(root, started.taskPath, 'task.json'), 'utf8'));
  assert.equal(task.runtime_artifact.source_hash, built.source_hash);
  assert.equal(task.runtime_artifact.version, built.version);
  result = cli('bind', started.taskPath, '--session', 'copy-session');
  assert.equal(result.status, 0, result.stderr);
  const hook = spawnSync(process.execPath, [runtime, 'hook'], { cwd: root, encoding: 'utf8', env, input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: root,
    session_id: 'copy-session', agent_id: 'copy-worker', agent_type: 'kordrun:planner' }) });
  assert.equal(hook.status, 0, hook.stderr);
  assert.equal(readEvents(root)[0].configured_model, 'opus', 'agent profiles come from the installed copy');
  writeFileSync(join(root, '.kordrun/event.json'), JSON.stringify({ type: 'checkpoint', stage: 'copy', next_action: 'Review', open_items: [] }));
  result = cli('record', started.taskPath, '--input', '.kordrun/event.json', '--adopt-legacy');
  assert.equal(result.status, 0, result.stderr);
  result = cli('resume', started.taskPath, '--workflow', 'feature');
  assert.equal(result.status, 0, result.stderr);
  result = cli('report', started.taskPath);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(root, started.taskPath, 'metrics/agents.json')));
  assert.equal(existsSync(copy), false, 'the deleted source copy was not recreated');
  assert.equal(verifyPlugin(installed.target).source_hash, built.source_hash, 'running the runtime left the installed bytes unchanged');
});

// ---------------------------------------------------------------------------------------------------------
// AC-04: determinism.

test('AC-04 repeated builds, CRLF and BOM sources and reformatted plugin.json give one digest and identical bytes', t => {
  const dir = fixture(t), art = sharedArtifact();
  const first = buildPlugin({ output: join(dir, 'one') });
  const repeat = buildPlugin({ output: join(dir, 'one') });
  assert.deepEqual(repeat, first);
  assert.equal(buildPlugin({ output: join(dir, 'two') }).source_hash, first.source_hash);
  assert.equal(first.source_hash, art.source_hash);
  assert.equal(first.digest, first.source_hash);
  assert.equal(first.source_hash, recomputeIdentity(first.destination), 'independent recomputation of the canonical digest');
  assert.match(first.version, /^.+\.[0-9a-f]{12}$/);
  assert.ok(first.version.endsWith('.' + first.source_hash.slice(0, 12)));
  const expected = snapshot(art.destination);
  for (const [name, options] of [['crlf', { eol: '\r\n' }], ['bom', { bom: true }], ['both', { eol: '\r\n', bom: true }]]) {
    const copy = sourceCopy(dir, name, { ...options, withScript: false });
    assert.match(readFileSync(join(copy, 'package.json'), 'utf8'), options.eol ? /\r\n/ : /^(?:\uFEFF)?\{/);
    const built = buildPlugin({ root: copy, output: join(dir, 'out-' + name) });
    assert.equal(built.source_hash, art.source_hash, name);
    assert.deepEqual(snapshot(built.destination), expected, name + ' artifact bytes equal the LF build');
  }
  const compact = sourceCopy(dir, 'compact', { withScript: false });
  editFile(join(compact, 'plugin'), '.claude-plugin/plugin.json', text => JSON.stringify(JSON.parse(text)));
  assert.equal(buildPlugin({ root: compact, output: join(dir, 'out-compact') }).source_hash, art.source_hash, 'plugin.json is canonically serialized');
  const changed = sourceCopy(dir, 'changed', { withScript: false });
  editFile(join(changed, 'plugin'), 'docs/AUDIT.md', text => text + '\nOne more sentence.\n');
  assert.notEqual(buildPlugin({ root: changed, output: join(dir, 'out-changed') }).source_hash, art.source_hash);
});

test('AC-04 canonicalDigest sorts by code point, ignores insertion order and follows the settled formula', () => {
  const entries = [['b.md', 'two\n'], ['a.md', 'one\n'], ['B.md', 'upper\n'], ['_x.json', '{}\n'], ['-y.md', 'dash\n'], ['skills/z/SKILL.md', 'z\n'], ['skills.md', 's\n'], ['skills-a/x', 'q']];
  assert.deepEqual([...entries.map(entry => entry[0])].sort(codePoint), ['-y.md', 'B.md', '_x.json', 'a.md', 'b.md', 'skills-a/x', 'skills.md', 'skills/z/SKILL.md']);
  const forward = canonicalDigest(new Map(entries)), reversed = canonicalDigest(new Map([...entries].reverse()));
  assert.match(forward, /^[0-9a-f]{64}$/);
  assert.equal(forward, reversed);
  assert.equal(forward, referenceDigest(new Map(entries)));
  assert.equal(forward, sha(['-y.md\0dash\n\0', 'B.md\0upper\n\0', '_x.json\0{}\n\0', 'a.md\0one\n\0', 'b.md\0two\n\0', 'skills-a/x\0q\0', 'skills.md\0s\n\0', 'skills/z/SKILL.md\0z\n\0'].join('')));
  assert.notEqual(canonicalDigest(new Map([...entries, ['c.md', 'x']])), forward);
  assert.notEqual(canonicalDigest(new Map(entries.map(([name, text]) => [name, name === 'a.md' ? text + ' ' : text]))), forward);
  assert.notEqual(canonicalDigest(new Map(entries.map(([name, text]) => [name === 'a.md' ? 'a2.md' : name, text]))), forward);
});

// ---------------------------------------------------------------------------------------------------------
// AC-05: verify.

test('AC-05 verify prints version, source_hash, file_count and install_record_sha256 and the API returns them with the metadata', t => {
  const dir = fixture(t), art = sharedArtifact();
  const out = succeeded(run(['verify', art.destination], { cwd: dir, env: cleanEnv(dir) }));
  assert.deepEqual(Object.keys(out).sort(), ['file_count', 'install_record_sha256', 'source_hash', 'version']);
  assert.deepEqual(out, { version: art.version, source_hash: art.source_hash, file_count: FILE_COUNT, install_record_sha256: sha(readFileSync(join(art.destination, RECORD))) });
  const meta = verifyPlugin(art.destination);
  assert.equal(meta.owner, 'kordrun');
  assert.equal(meta.schema_version, 2);
  assert.equal(meta.source_hash, art.source_hash);
  assert.equal(meta.version, art.version);
  assert.equal(meta.file_count, out.file_count);
  assert.equal(meta.install_record_sha256, out.install_record_sha256);
  assert.deepEqual(Object.keys(meta.files).sort(codePoint), EXPECTED_FILES);
});

const VERIFY_CASES = [
  ['edited file', 'content-changed', copy => editFile(copy, 'skills/task/SKILL.md', text => text + '\nChanged.\n')],
  ['missing file', 'missing-files', copy => rmSync(join(copy, 'agents/planner.md'))],
  ['unowned file', 'unowned-files', copy => writeFileSync(join(copy, 'docs/extra.md'), 'extra\n')],
  ['unowned dot file', 'unowned-files', copy => writeFileSync(join(copy, '.hidden'), 'x')],
  ['record absent', 'not-managed', copy => rmSync(join(copy, RECORD))],
  ['corrupt record', 'metadata-invalid', copy => writeFileSync(join(copy, RECORD), '{"owner": "kordrun", ')],
  ['record is not an object', 'metadata-invalid', copy => writeFileSync(join(copy, RECORD), '[1,2]\n')],
  ['M1 forgery: edited file with its hash patched into meta.files', 'identity-mismatch',
    copy => editFile(copy, 'skills/task/SKILL.md', text => text + '\nInjected instruction.\n', { rehash: true })],
  ['manifest version differs from meta.version', 'identity-mismatch', copy => {
    editFile(copy, '.claude-plugin/plugin.json', text => text.replace(/"version": "[^"]+"/, '"version": "9.9.9"'), { rehash: true });
  }],
  ['version suffix differs from the digest prefix', 'identity-mismatch', copy => {
    const forged = readJson(copy, '.claude-plugin/plugin.json').version.replace(/\.[0-9a-f]{12}$/, '.' + 'f'.repeat(12));
    editFile(copy, '.claude-plugin/plugin.json', text => text.replace(/"version": "[^"]+"/, `"version": "${forged}"`), { rehash: true });
    patchRecord(copy, meta => { meta.version = forged; });
  }],
  ['listed but off-allowlist doc credentials', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'docs/credentials.json'), '{}\n');
    patchRecord(copy, meta => { meta.files['docs/credentials.json'] = sha('{}\n'); });
  }],
  ['listed dot-segment file', 'artifact-invalid', copy => {
    mkdirSync(join(copy, 'skills/.x'));
    writeFileSync(join(copy, 'skills/.x/note.md'), 'x\n');
    patchRecord(copy, meta => { meta.files['skills/.x/note.md'] = sha('x\n'); });
  }],
  ['listed extra runtime module', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'tools/workflow/extra.mjs'), 'export const x = 1;\n');
    patchRecord(copy, meta => { meta.files['tools/workflow/extra.mjs'] = sha('export const x = 1;\n'); });
  }],
  ['listed settings.local.json', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'docs/settings.local.json'), '{}\n');
    patchRecord(copy, meta => { meta.files['docs/settings.local.json'] = sha('{}\n'); });
  }],
  ['stored CRLF with a patched hash', 'identity-mismatch', copy => editFile(copy, 'docs/AUDIT.md', text => text.replace(/\n/g, '\r\n'), { rehash: true })],
  ['stored NUL with patched hashes (m1)', 'identity-mismatch', copy => editFile(copy, 'docs/AUDIT.md', text => text + '\0\n', { rehash: true })],
  ['listed docs/token.json (m5)', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'docs/token.json'), '{}\n');
    patchRecord(copy, meta => { meta.files['docs/token.json'] = sha('{}\n'); });
  }],
  ['listed docs/config.local.json (m5)', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'docs/config.local.json'), '{}\n');
    patchRecord(copy, meta => { meta.files['docs/config.local.json'] = sha('{}\n'); });
  }],
  ['listed docs/telemetry.json (m5)', 'artifact-invalid', copy => {
    writeFileSync(join(copy, 'docs/telemetry.json'), '{}\n');
    patchRecord(copy, meta => { meta.files['docs/telemetry.json'] = sha('{}\n'); });
  }],
  ['stored BOM with a patched hash', 'identity-mismatch', copy => editFile(copy, 'docs/AUDIT.md', text => '\uFEFF' + text, { rehash: true })]
];
for (const [label, reasons, arrange] of VERIFY_CASES) {
  test('AC-05 verify refuses: ' + label, t => {
    const dir = fixture(t), copy = copyTree(sharedArtifact().destination, join(dir, 'candidate'));
    arrange(copy);
    const before = snapshot(copy);
    const error = refusal(() => verifyPlugin(copy), reasons);
    assertNoAbsolutePath(error.message, dir, copy);
    assert.deepEqual(snapshot(copy), before, 'verify never modifies the folder');
    const cli = refused(run(['verify', copy], { cwd: dir, env: cleanEnv(dir) }), reasons);
    assert.equal(cli.reason, error.reason);
    assertNoAbsolutePath(cli.line, dir, copy);
  });
}

test('AC-05 verify refuses a linked folder, linked members and paths that are not artifacts without raw errors or absolute paths', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir);
  const link = join(dir, 'link');
  if (makeLink(link, copyTree(art.destination, join(dir, 'real')))) {
    const error = refusal(() => verifyPlugin(link), 'artifact-invalid');
    assertNoAbsolutePath(error.message, dir);
  }
  const member = copyTree(art.destination, join(dir, 'member'));
  rmSync(join(member, 'docs/AUDIT.md'));
  if (makeLink(join(member, 'docs/AUDIT.md'), join(art.destination, 'docs/AUDIT.md'), 'file')) {
    const error = refusal(() => verifyPlugin(member), 'unowned-files');
    assertNoAbsolutePath(error.message, dir);
  }
  const empty = join(dir, 'empty');
  mkdirSync(empty);
  const emptyRefusal = refused(run(['verify', empty], { cwd: dir, env }), 'not-managed');
  assertNoAbsolutePath(emptyRefusal.line, dir);
  const missing = refused(run(['verify', join(dir, 'does-not-exist')], { cwd: dir, env }));
  assertNoAbsolutePath(missing.line, dir);
  assert.doesNotMatch(missing.line, /ENOENT|SyntaxError|TypeError/);
  refused(run(['verify'], { cwd: dir, env }), 'usage');
  refused(run(['unknown-verb'], { cwd: dir, env }), 'usage');
  refused(run([], { cwd: dir, env }), 'usage');
});

// ---------------------------------------------------------------------------------------------------------
// AC-06, AC-07: install --artifact and config home choice.

test('AC-06 install --artifact installs a relocated artifact from a copy of the script alone, without a checkout or a rebuild', t => {
  const dir = fixture(t), art = sharedArtifact(), solo = join(dir, 'solo');
  mkdirSync(solo);
  copyFileSync(script, join(solo, 'plugin-package.mjs'));
  const relocated = copyTree(art.destination, join(dir, 'moved', 'candidate-name'));
  const env = cleanEnv(dir), entry = join(solo, 'plugin-package.mjs'), home = join(dir, 'Claude home');
  assert.deepEqual(succeeded(run(['verify', relocated], { cwd: solo, env, entry })), { version: art.version, source_hash: art.source_hash, file_count: FILE_COUNT,
    install_record_sha256: sha(readFileSync(join(relocated, RECORD))) });
  const first = succeeded(run(['install', '--artifact', relocated, '--config-home', home], { cwd: solo, env, entry }));
  assert.deepEqual(Object.keys(first).sort(), ['config_home_source', 'leftover_staging', 'source_hash', 'target', 'unchanged', 'version']);
  assert.equal(first.version, art.version);
  assert.equal(first.source_hash, art.source_hash);
  assert.equal(first.unchanged, false);
  assert.equal(first.config_home_source, 'flag');
  assert.deepEqual(first.leftover_staging, []);
  assert.equal(realpathSync(first.target), realpathSync(join(home, 'skills', 'kordrun')));
  assert.equal(verifyPlugin(join(home, 'skills', 'kordrun')).source_hash, art.source_hash);
  assert.deepEqual(snapshot(join(home, 'skills', 'kordrun')), snapshot(art.destination));
  const second = succeeded(run(['install', '--artifact', relocated, '--config-home', home], { cwd: solo, env, entry }));
  assert.equal(second.unchanged, true);
  assert.deepEqual(readdirSync(solo), ['plugin-package.mjs'], 'no build or dist folder was created next to the script');
  assert.equal(existsSync(join(solo, 'plugin')), false);
});

test('AC-06 install verifies the candidate first and refuses a tampered artifact without touching the configuration folder', t => {
  const dir = fixture(t), copy = copyTree(sharedArtifact().destination, join(dir, 'candidate')), home = join(dir, 'Claude home');
  editFile(copy, 'skills/task/SKILL.md', text => text + '\nChanged.\n');
  const error = refusal(() => installPlugin(copy, home, { configHomeSource: 'flag' }), 'content-changed');
  assertNoAbsolutePath(error.message, dir, home);
  assert.equal(existsSync(home), false, 'nothing was created');
  refused(run(['install', '--artifact', copy, '--config-home', home], { cwd: dir, env: cleanEnv(dir) }), 'content-changed');
  assert.equal(existsSync(home), false);
  const forged = copyTree(sharedArtifact().destination, join(dir, 'forged'));
  editFile(forged, 'skills/task/SKILL.md', text => text + '\nInjected.\n', { rehash: true });
  refused(run(['install', '--artifact', forged, '--config-home', home], { cwd: dir, env: cleanEnv(dir) }), 'identity-mismatch');
  assert.equal(existsSync(home), false);
});

test('AC-06 install without --artifact builds from the checkout of the running script first', t => {
  const dir = fixture(t), copy = sourceCopy(dir, 'checkout'), env = cleanEnv(dir), home = join(dir, 'Claude home');
  const entry = join(copy, 'scripts', 'plugin-package.mjs');
  const built = succeeded(run(['build'], { cwd: dir, env, entry }));
  assert.deepEqual(Object.keys(built).sort(), ['destination', 'digest', 'file_count', 'source_hash', 'version']);
  assert.equal(built.source_hash, sharedArtifact().source_hash);
  assert.equal(built.digest, built.source_hash);
  assert.equal(built.file_count, FILE_COUNT);
  assert.equal(realpathSync(built.destination), realpathSync(join(copy, 'dist', 'claude-plugin', built.source_hash)));
  assert.equal(verifyPlugin(built.destination).source_hash, built.source_hash);
  const installed = succeeded(run(['install', '--config-home', home], { cwd: dir, env, entry }));
  assert.equal(installed.source_hash, built.source_hash);
  assert.equal(installed.unchanged, false);
  assert.equal(installed.config_home_source, 'flag');
  assert.equal(succeeded(run(['install', '--config-home', home], { cwd: dir, env, entry })).unchanged, true);
});

test('AC-07 config home precedence is flag, then CLAUDE_CONFIG_DIR, then the default under a redirected home', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir), fakeHome = env.HOME;
  const flagHome = join(dir, 'flag home'), envHome = join(dir, 'env home');
  const install = (extraArgs, extraEnv = {}) => succeeded(run(['install', '--artifact', art.destination, ...extraArgs], { cwd: dir, env: { ...env, ...extraEnv } }));
  const both = install(['--config-home', flagHome], { CLAUDE_CONFIG_DIR: envHome });
  assert.equal(both.config_home_source, 'flag');
  assert.equal(realpathSync(both.target), realpathSync(join(flagHome, 'skills', 'kordrun')));
  assert.equal(existsSync(envHome), false, 'the lower-precedence home is not created');
  assert.equal(existsSync(join(fakeHome, '.claude')), false);
  const fromEnv = install([], { CLAUDE_CONFIG_DIR: envHome });
  assert.equal(fromEnv.config_home_source, 'CLAUDE_CONFIG_DIR');
  assert.equal(realpathSync(fromEnv.target), realpathSync(join(envHome, 'skills', 'kordrun')));
  assert.equal(existsSync(join(fakeHome, '.claude')), false);
  const byDefault = install([]);
  assert.equal(byDefault.config_home_source, 'default');
  assert.equal(realpathSync(byDefault.target), realpathSync(join(fakeHome, '.claude', 'skills', 'kordrun')));
  for (const home of [flagHome, envHome, join(fakeHome, '.claude')]) assert.equal(verifyPlugin(join(home, 'skills', 'kordrun')).source_hash, art.source_hash);
  const api = installPlugin(art.destination, join(dir, 'api home'), { configHomeSource: 'CLAUDE_CONFIG_DIR' });
  assert.equal(api.config_home_source, 'CLAUDE_CONFIG_DIR');
  assert.equal(api.source_hash, art.source_hash);
  assert.deepEqual(api.leftover_staging, []);
});

test('AC-07 a relative or empty config home is refused before anything is written', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir);
  const cases = [
    ['relative flag', ['--config-home', 'relative-home'], {}],
    ['relative flag with =', ['--config-home=relative-home'], {}],
    ['dot-relative flag', ['--config-home', './relative-home'], {}],
    ['empty flag', ['--config-home', ''], {}],
    ['empty flag with =', ['--config-home='], {}],
    ['relative environment', [], { CLAUDE_CONFIG_DIR: 'relative-env' }],
    ['empty environment', [], { CLAUDE_CONFIG_DIR: '' }]
  ];
  for (const [label, args, extra] of cases) {
    const result = refused(run(['install', '--artifact', art.destination, ...args], { cwd: dir, env: { ...env, ...extra } }), 'config-home-relative');
    assertNoAbsolutePath(result.line, dir);
    assert.ok(!existsSync(join(dir, 'relative-home')) && !existsSync(join(dir, 'relative-env')) && !existsSync(join(env.HOME, '.claude')), 'nothing created for ' + label);
  }
  const flagWins = refused(run(['install', '--artifact', art.destination, '--config-home', 'relative-home'], { cwd: dir, env: { ...env, CLAUDE_CONFIG_DIR: join(dir, 'valid') } }), 'config-home-relative');
  assert.ok(flagWins.sentence.length > 0);
  assert.equal(existsSync(join(dir, 'valid')), false, 'a bad flag is never replaced by the environment');
});

test('AC-07 install targets <home>/skills/kordrun and leaves unrelated configuration untouched', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home');
  mkdirSync(join(home, 'skills', 'other'), { recursive: true });
  mkdirSync(join(home, 'plugins'));
  writeFileSync(join(home, 'settings.json'), '{"foreign":true}\n');
  writeFileSync(join(home, 'plugins', 'keep.json'), '{}\n');
  writeFileSync(join(home, 'skills', 'other', 'SKILL.md'), '# other\n');
  writeFileSync(join(home, 'skills', 'kordrun-notes.md'), 'sibling, not the target\n');
  const isTarget = line => /^skills\/kordrun(?:\s|\/)/.test(line);
  const before = snapshot(home).filter(line => !isTarget(line));
  const result = installPlugin(art.destination, home, { configHomeSource: 'flag' });
  assert.equal(realpathSync(result.target), realpathSync(join(home, 'skills', 'kordrun')));
  assert.equal(result.unchanged, false);
  const after = snapshot(home);
  assert.deepEqual(after.filter(line => !isTarget(line)), before);
  assert.deepEqual(snapshot(join(home, 'skills', 'kordrun')), snapshot(art.destination));
  assert.deepEqual(readdirSync(home).filter(name => name.startsWith('.kordrun-install-')), [], 'no staging folder remains');
});

// ---------------------------------------------------------------------------------------------------------
// AC-08: idempotence and forged installs.

test('AC-08 repeating an identical install returns unchanged and writes nothing (tree hash and mtimes)', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), env = cleanEnv(dir);
  mkdirSync(home);
  writeFileSync(join(home, 'settings.json'), '{"foreign":true}\n');
  const first = installPlugin(art.destination, home, { configHomeSource: 'flag' });
  assert.equal(first.unchanged, false);
  age(home);
  const before = snapshot(home, { times: true });
  const second = succeeded(run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env }));
  assert.equal(second.unchanged, true);
  assert.equal(second.version, art.version);
  assert.equal(second.source_hash, art.source_hash);
  assert.deepEqual(snapshot(home, { times: true }), before, 'no file, folder or timestamp changed');
  const third = installPlugin(art.destination, home, { configHomeSource: 'flag' });
  assert.equal(third.unchanged, true);
  assert.deepEqual(snapshot(home, { times: true }), before);
});

test('AC-08 an installed copy edited together with kordrun-install.json is refused with identity-mismatch and left untouched', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home');
  installPlugin(art.destination, home, { configHomeSource: 'flag' });
  const target = join(home, 'skills', 'kordrun');
  editFile(target, 'skills/task/SKILL.md', text => text + '\nForged line.\n', { rehash: true });
  refusal(() => verifyPlugin(target), 'identity-mismatch');
  const before = snapshot(home);
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'identity-mismatch');
  assert.match(error.message, /skills\/kordrun/);
  assert.deepEqual(snapshot(home), before);
  const cli = refused(run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env: cleanEnv(dir) }), 'identity-mismatch');
  const known = new RegExp('installed ' + escapeRegExp(art.version) + '[\\s\\S]*candidate ' + escapeRegExp(art.version), 'i');
  assert.match(error.message, known, 'versions are echoed when known (m3)');
  assert.match(cli.line, known);
  assertNoAbsolutePath(cli.line, dir, home);
  assert.deepEqual(snapshot(home), before);
});

// ---------------------------------------------------------------------------------------------------------
// AC-09: install refusals leave an existing folder byte-identical and name the case.

function legacyInstall(target, { version = '0.2.0-dev.0.2c26b796b737', hash = '2c26b796b737'.padEnd(64, '0') } = {}) {
  const files = { '.claude-plugin/plugin.json': JSON.stringify({ name: 'kordrun', version }, null, 2) + '\n', 'skills/task/SKILL.md': '# Legacy task\n' };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(target, posix.dirname(name)), { recursive: true });
    writeFileSync(join(target, name), text);
  }
  writeFileSync(join(target, RECORD), JSON.stringify({ owner: 'kordrun', schema_version: 1, source_hash: hash, version, files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])) }, null, 2) + '\n');
}
function otherVersion(dir) {
  const copy = sourceCopy(dir, 'other-source', { withScript: false });
  editFile(join(copy, 'plugin'), 'docs/AUDIT.md', text => text + '\nA different plugin version.\n');
  return buildPlugin({ root: copy, output: join(dir, 'other-artifact') });
}
// Refusals where the installed record is valid and matches the candidate hash, so both versions are known (m3).
const VERSIONED = new Set(['edited content', 'extra file', 'missing file']);
const INSTALL_CASES = [
  ['edited content', 'content-changed', ({ target }) => editFile(target, 'skills/task/SKILL.md', text => text + '\nEdited.\n')],
  ['extra file', 'unowned-files', ({ target }) => writeFileSync(join(target, 'docs/extra.md'), 'extra\n')],
  ['missing file', 'missing-files', ({ target }) => rmSync(join(target, 'agents/planner.md'))],
  ['foreign folder without metadata', 'not-managed', ({ target }) => {
    rmSync(target, { recursive: true });
    mkdirSync(target);
    writeFileSync(join(target, 'keep.md'), 'keep\n');
  }],
  ['corrupt metadata', 'metadata-invalid', ({ target }) => writeFileSync(join(target, RECORD), '{"owner":')],
  ['different version', 'different-version', ({ target, dir }) => {
    rmSync(target, { recursive: true });
    const other = otherVersion(dir);
    copyTree(other.destination, target);
    return { installedVersion: other.version };
  }],
  ['legacy schema 1 install', 'different-version', ({ target }) => {
    rmSync(target, { recursive: true });
    legacyInstall(target);
    return { installedVersion: '0.2.0-dev.0.2c26b796b737' };
  }],
  ['live link at the target', 'link-target', ({ target, dir, linkable }) => {
    rmSync(target, { recursive: true });
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.md'), 'outside\n');
    if (!makeLink(target, outside)) linkable.supported = false;
  }],
  ['dangling link at the target', 'link-target', ({ target, dir, linkable }) => {
    rmSync(target, { recursive: true });
    const outside = join(dir, 'gone');
    mkdirSync(outside);
    if (!makeLink(target, outside)) { linkable.supported = false; return; }
    rmSync(outside, { recursive: true });
  }]
];
for (const [label, reason, arrange] of INSTALL_CASES) {
  test('AC-09 install refuses: ' + label, t => {
    const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
    mkdirSync(home);
    writeFileSync(join(home, 'settings.json'), '{"foreign":true}\n');
    installPlugin(art.destination, home, { configHomeSource: 'flag' });
    const linkable = { supported: true };
    const info = arrange({ dir, home, target, linkable }) ?? {};
    if (!linkable.supported) { t.skip('this platform cannot create the link or junction without elevated rights'); return; }
    const before = snapshot(home);
    const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), reason);
    assert.match(error.message, /skills\/kordrun/, 'names the target relative to the configuration folder');
    assert.match(error.message, /USER_WORKFLOWS\.md/, 'points to the documented recovery');
    assertNoAbsolutePath(error.message, dir, home, art.dir);
    assert.deepEqual(snapshot(home), before, 'the existing folder and the rest of the home are byte-identical');
    assert.deepEqual(readdirSync(home).filter(name => name.startsWith('.kordrun-install-')), [], 'no staging folder is left behind');
    const cli = refused(run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env: cleanEnv(dir) }), reason);
    assert.equal(cli.reason, error.reason);
    assertNoAbsolutePath(cli.line, dir, home, art.dir);
    assert.deepEqual(snapshot(home), before);
    if (VERSIONED.has(label)) {
      const known = new RegExp('installed ' + escapeRegExp(art.version) + '[\\s\\S]*candidate ' + escapeRegExp(art.version), 'i');
      assert.match(error.message, known, 'the installed and candidate versions are known and echoed');
      assert.match(cli.line, known);
    }
    if (reason === 'different-version') {
      assert.ok(info.installedVersion, 'the case records the installed version');
      assert.notEqual(info.installedVersion, art.version);
      const expected = `installed ${escapeRegExp(info.installedVersion)}, candidate ${escapeRegExp(art.version)}; nothing changed`;
      assert.match(error.message, new RegExp(expected));
      assert.match(cli.line, new RegExp(expected));
    }
  });
}

test('AC-09 a legacy schema 1 install is never reported unchanged even when its source_hash equals the candidate', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  legacyInstall(target, { version: art.version, hash: art.source_hash });
  const before = snapshot(home);
  refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'different-version');
  assert.deepEqual(snapshot(home), before);
});

test('AC-09 echoed versions and names are sanitized and long lists are truncated', t => {
  const dir = fixture(t), art = sharedArtifact();
  // Hostile version text in a legacy installed record: refused, never echoed raw.
  const home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  const hostile = 'C:\\Users\\victim\\secret token';
  legacyInstall(target, { version: hostile });
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'different-version');
  assert.ok(error.message.includes('<invalid>'), error.message);
  assert.ok(error.message.includes(art.version), 'a valid candidate version is echoed');
  assert.doesNotMatch(error.message, /victim|secret token/);
  assertNoAbsolutePath(error.message, dir, home);
  // More than five unowned names are cut to five followed by "(+N more)"; unsafe names are not echoed.
  const many = copyTree(art.destination, join(dir, 'many'));
  for (let index = 1; index <= 7; index += 1) writeFileSync(join(many, `docs/extra-${index}.md`), 'x\n');
  const truncated = refusal(() => verifyPlugin(many), 'unowned-files');
  assert.equal((truncated.message.match(/extra-\d\.md/g) ?? []).length, 5, truncated.message);
  assert.match(truncated.message, /\(\+2 more\)/);
  const unsafe = copyTree(art.destination, join(dir, 'unsafe'));
  writeFileSync(join(unsafe, 'evil name; rm.md'), 'x\n');
  const unsafeRefusal = refusal(() => verifyPlugin(unsafe), 'unowned-files');
  assert.doesNotMatch(unsafeRefusal.message, /evil name|rm\.md/);
  const longName = copyTree(art.destination, join(dir, 'long'));
  writeFileSync(join(longName, 'docs', 'a'.repeat(210) + '.md'), 'x\n');
  assert.doesNotMatch(refusal(() => verifyPlugin(longName), 'unowned-files').message, /a{201}/);
  // The same hygiene applies to the version echoed from an artifact's own record.
  const badVersion = copyTree(art.destination, join(dir, 'bad-version'));
  patchRecord(badVersion, meta => { meta.version = 'x y\u001b[31m'; });
  const badRefusal = refusal(() => verifyPlugin(badVersion), 'identity-mismatch');
  assert.doesNotMatch(badRefusal.message, /\u001b|x y/);
});

// ---------------------------------------------------------------------------------------------------------
// AC-10: interrupted installs.

test('AC-10 leftover .kordrun-install-* folders are reported by name and never deleted or blocking', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir), home = join(dir, 'Claude home');
  mkdirSync(home);
  const leftover = '.kordrun-install-' + randomUUID(), decoy = '.kordrun-install-not-a-uuid', plain = 'unrelated-folder';
  for (const name of [leftover, decoy, plain]) { mkdirSync(join(home, name)); writeFileSync(join(home, name, 'half.md'), 'half written\n'); }
  const before = [leftover, decoy, plain].map(name => snapshot(join(home, name)));
  const result = run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env });
  const out = succeeded(result);
  assert.equal(out.unchanged, false);
  assert.deepEqual(out.leftover_staging, [leftover]);
  assert.equal(result.stderr.replace(/\r\n/g, '\n'), `kordrun-plugin: warning: leftover staging folders in the Claude configuration directory: ${leftover}; remove them manually once no install is running.\n`);
  assertNoAbsolutePath(result.stderr, dir, home);
  assert.deepEqual([leftover, decoy, plain].map(name => snapshot(join(home, name))), before, 'leftovers are byte-identical afterwards');
  assert.equal(verifyPlugin(join(home, 'skills', 'kordrun')).source_hash, art.source_hash);
  const repeat = run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env });
  const again = succeeded(repeat);
  assert.equal(again.unchanged, true);
  assert.deepEqual(again.leftover_staging, [leftover]);
  assert.match(repeat.stderr, /warning: leftover staging folders/);
  const api = installPlugin(art.destination, home, { configHomeSource: 'flag' });
  assert.deepEqual(api.leftover_staging, [leftover]);
  assert.deepEqual([leftover, decoy, plain].map(name => snapshot(join(home, name))), before);
  const clean = fixture(t);
  const quiet = run(['install', '--artifact', art.destination, '--config-home', join(clean, 'home')], { cwd: clean, env: cleanEnv(clean) });
  assert.deepEqual(succeeded(quiet).leftover_staging, []);
  assert.equal(quiet.stderr, '', 'no warning without leftovers');
});

test('AC-10 a leftover staging folder does not hide a refusal of an existing different install', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home');
  legacyInstall(join(home, 'skills', 'kordrun'));
  const leftover = '.kordrun-install-' + randomUUID();
  mkdirSync(join(home, leftover));
  const before = snapshot(home);
  refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'different-version');
  assert.deepEqual(snapshot(home), before);
});

// ---------------------------------------------------------------------------------------------------------
// Repair round 1: linked ancestors (M-1), hostile metadata names (m4), the unexpected form (m6).

const NO_LINK = 'this platform cannot create the link or junction without elevated rights';

test('M-1 a linked Claude directory installs into the link destination, repeats as unchanged and keeps the link', t => {
  const dir = fixture(t), art = sharedArtifact(), real = join(dir, 'dotfiles'), link = join(dir, 'Claude home');
  mkdirSync(real);
  writeFileSync(join(real, 'settings.json'), '{"foreign":true}\n');
  if (!makeLink(link, real)) { t.skip(NO_LINK); return; }
  const first = installPlugin(art.destination, link, { configHomeSource: 'flag' });
  assert.equal(first.unchanged, false);
  assert.equal(realpathSync(first.target), realpathSync(join(real, 'skills', 'kordrun')));
  assert.equal(verifyPlugin(join(real, 'skills', 'kordrun')).source_hash, art.source_hash);
  assert.equal(isLink(link), true, 'the link itself is left in place');
  assert.equal(readText(real, 'settings.json'), '{"foreign":true}\n');
  const before = snapshot(real);
  const repeat = succeeded(run(['install', '--artifact', art.destination, '--config-home', link], { cwd: dir, env: cleanEnv(dir) }));
  assert.equal(repeat.unchanged, true);
  assert.deepEqual(snapshot(real), before);
  assert.deepEqual(readdirSync(real).filter(name => name.startsWith('.kordrun-install-')), []);
});

test('M-1 a linked default ~/.claude installs through the default home in a child process', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir), real = join(dir, 'dotfiles-claude');
  mkdirSync(real);
  if (!makeLink(join(env.HOME, '.claude'), real)) { t.skip(NO_LINK); return; }
  const out = succeeded(run(['install', '--artifact', art.destination], { cwd: dir, env }));
  assert.equal(out.config_home_source, 'default');
  assert.equal(out.unchanged, false);
  assert.equal(realpathSync(out.target), realpathSync(join(real, 'skills', 'kordrun')));
  assert.equal(verifyPlugin(join(real, 'skills', 'kordrun')).source_hash, art.source_hash);
});

test('M-1 a linked skills folder installs into its destination and leaves its other content alone', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), shared = join(dir, 'shared-skills');
  mkdirSync(home);
  mkdirSync(join(shared, 'other'), { recursive: true });
  writeFileSync(join(shared, 'other', 'SKILL.md'), '# other\n');
  if (!makeLink(join(home, 'skills'), shared)) { t.skip(NO_LINK); return; }
  const first = installPlugin(art.destination, home, { configHomeSource: 'flag' });
  assert.equal(first.unchanged, false);
  assert.equal(realpathSync(first.target), realpathSync(join(shared, 'kordrun')));
  assert.equal(verifyPlugin(join(shared, 'kordrun')).source_hash, art.source_hash);
  assert.equal(readText(shared, 'other', 'SKILL.md'), '# other\n');
  assert.equal(isLink(join(home, 'skills')), true);
  const before = snapshot(shared);
  assert.equal(installPlugin(art.destination, home, { configHomeSource: 'flag' }).unchanged, true);
  assert.deepEqual(snapshot(shared), before);
});

test('M-1 a linked target is still refused even when it points at a valid managed install, which stays untouched', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), elsewhere = join(dir, 'elsewhere');
  installPlugin(art.destination, elsewhere, { configHomeSource: 'flag' });
  mkdirSync(join(home, 'skills'), { recursive: true });
  if (!makeLink(join(home, 'skills', 'kordrun'), join(elsewhere, 'skills', 'kordrun'))) { t.skip(NO_LINK); return; }
  const before = [snapshot(home), snapshot(elsewhere)];
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'link-target');
  assert.match(error.message, /skills\/kordrun/);
  assert.match(error.message, /USER_WORKFLOWS\.md/);
  assertNoAbsolutePath(error.message, dir, home, elsewhere);
  assert.deepEqual([snapshot(home), snapshot(elsewhere)], before);
});

test('M-1 a non-directory ancestor is refused naming a relative folder, with the recovery pointer and no absolute path', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir);
  // skills is a file.
  const homeA = join(dir, 'home-a');
  mkdirSync(homeA);
  writeFileSync(join(homeA, 'skills'), 'not a folder\n');
  const beforeA = snapshot(homeA);
  const skillsError = refusal(() => installPlugin(art.destination, homeA, { configHomeSource: 'flag' }), 'not-managed');
  assert.match(skillsError.message, /\bskills\b/);
  assert.match(skillsError.message, /USER_WORKFLOWS\.md/);
  assertNoAbsolutePath(skillsError.message, dir, homeA);
  assert.deepEqual(snapshot(homeA), beforeA);
  const cliSkills = refused(run(['install', '--artifact', art.destination, '--config-home', homeA], { cwd: dir, env }), 'not-managed');
  assertNoAbsolutePath(cliSkills.line, dir, homeA);
  // The Claude directory itself is a file.
  const homeB = join(dir, 'home-b');
  writeFileSync(homeB, 'not a folder\n');
  const homeError = refusal(() => installPlugin(art.destination, homeB, { configHomeSource: 'flag' }), 'not-managed');
  assert.match(homeError.message, /Claude configuration directory/i);
  assert.match(homeError.message, /USER_WORKFLOWS\.md/);
  assertNoAbsolutePath(homeError.message, dir, homeB);
  assert.equal(readText(homeB), 'not a folder\n');
  // A file above the Claude directory.
  const blocker = join(dir, 'blocker');
  writeFileSync(blocker, 'file\n');
  const nested = refusal(() => installPlugin(art.destination, join(blocker, 'sub', 'home'), { configHomeSource: 'flag' }), 'not-managed');
  assertNoAbsolutePath(nested.message, dir, blocker);
  assert.equal(readText(blocker), 'file\n');
  assert.equal(existsSync(join(dir, 'blocker', 'sub')), false);
});

test('M-1 build output may sit below a linked folder and a non-directory output folder is refused without an absolute path', t => {
  const dir = fixture(t), real = join(dir, 'real-dist'), link = join(dir, 'linked-dist');
  mkdirSync(real);
  if (makeLink(link, real)) {
    const built = buildPlugin({ output: join(link, 'claude-plugin') });
    assert.equal(built.source_hash, sharedArtifact().source_hash);
    assert.equal(verifyPlugin(join(real, 'claude-plugin', built.source_hash)).source_hash, built.source_hash);
    assert.equal(isLink(link), true);
  }
  const blocker = join(dir, 'blocker');
  writeFileSync(blocker, 'file\n');
  for (const output of [blocker, join(blocker, 'claude-plugin')]) {
    const error = refusal(() => buildPlugin({ output }), 'artifact-invalid');
    assertNoAbsolutePath(error.message, dir, blocker);
  }
  assert.equal(readText(blocker), 'file\n');
});

test('m4 metadata names that are absolute, drive-prefixed or contain .. are never echoed', t => {
  const dir = fixture(t), art = sharedArtifact();
  const hostile = ['/etc/passwd.md', 'C:/Windows/system.md', 'C:\\Windows\\system.md', '../escape.md', 'docs/../../escape.md', 'docs/..'];
  for (const [index, name] of hostile.entries()) {
    const copy = copyTree(art.destination, join(dir, 'hostile-' + index));
    patchRecord(copy, meta => { meta.files[name] = sha('x'); });
    const error = refusal(() => verifyPlugin(copy), 'missing-files');
    assert.ok(error.message.includes('<invalid>'), name + ' is replaced by <invalid>: ' + error.message);
    for (const part of ['passwd', 'Windows', 'escape', '/etc', 'C:']) assert.ok(!error.message.includes(part), `${name} leaks ${part}: ${error.message}`);
    assert.doesNotMatch(error.message, /\.\.[\\/]|[\\/]\.\./);
    assertNoAbsolutePath(error.message, dir, copy);
    const cli = refused(run(['verify', copy], { cwd: dir, env: cleanEnv(dir) }), 'missing-files');
    assert.ok(cli.line.includes('<invalid>'));
    assertNoAbsolutePath(cli.line, dir, copy);
  }
  const control = copyTree(art.destination, join(dir, 'control'));
  patchRecord(control, meta => { meta.files['docs/ghost.md'] = sha('x'); });
  assert.ok(refusal(() => verifyPlugin(control), 'missing-files').message.includes('docs/ghost.md'), 'a safe relative name is echoed');
});

test('m6 an unreadable file gives the unexpected form with only a code and an operation (Linux, not root)', t => {
  if (process.platform === 'win32') { t.skip('permission bits do not block reads on Windows'); return; }
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root can read files regardless of permission bits'); return; }
  const dir = fixture(t), copy = copyTree(sharedArtifact().destination, join(dir, 'candidate')), file = join(copy, 'docs', 'AUDIT.md');
  chmodSync(file, 0o000);
  t.after(() => { try { chmodSync(file, 0o644); } catch { /* removed */ } });
  try { readFileSync(file); t.skip('this file system ignores permission bits'); return; } catch (error) { assert.equal(error.code, 'EACCES'); }
  const result = run(['verify', copy], { cwd: dir, env: cleanEnv(dir) });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^kordrun-plugin: unexpected: EACCES open; [^\n]+\n$/);
  assertNoAbsolutePath(result.stderr, dir, copy);
  assert.doesNotMatch(result.stderr, /AUDIT|candidate/);
});

// Atomicity is not tested: the OS rename is the guarantee and cannot be interrupted deterministically here.

test('m6 the staged copy is verified again: an artifact file edited after the first check is never installed', t => {
  const dir = fixture(t), copy = copyTree(sharedArtifact().destination, join(dir, 'candidate')), home = join(dir, 'Claude home');
  mkdirSync(home);
  writeFileSync(join(home, 'settings.json'), '{"foreign":true}\n');
  const before = snapshot(copy);
  let calls = 0;
  const error = refusal(() => installPlugin(copy, home, { configHomeSource: 'flag', beforeCopy({ artifact }) {
    calls += 1;
    assert.equal(realpathSync(artifact), realpathSync(copy), 'the hook receives the artifact folder');
    editFile(artifact, 'agents/planner.md', text => text + '\nChanged after verification.\n');
  } }), 'content-changed');
  assert.equal(calls, 1);
  assert.match(error.message, /agents\/planner\.md/);
  const leftover = readdirSync(home).filter(name => name.startsWith('.kordrun-install-'));
  assert.equal(leftover.length, 1, 'the staging folder is left in place for inspection');
  assert.match(leftover[0], /^\.kordrun-install-[0-9a-f-]{36}$/);
  assert.ok(error.message.includes(leftover[0]), 'the message names the leftover staging folder: ' + error.message);
  assertNoAbsolutePath(error.message, dir, home, copy);
  assert.equal(existsSync(join(home, 'skills', 'kordrun')), false, 'the target stays absent');
  assert.equal(readText(home, 'settings.json'), '{"foreign":true}\n');
  assert.notDeepEqual(snapshot(copy), before, 'the hook really edited the artifact');
  // The leftover is reported, not deleted, by the next install of an intact artifact.
  const retry = installPlugin(sharedArtifact().destination, home, { configHomeSource: 'flag' });
  assert.deepEqual(retry.leftover_staging, leftover);
  assert.equal(retry.unchanged, false);
  assert.equal(verifyPlugin(join(home, 'skills', 'kordrun')).source_hash, sharedArtifact().source_hash);
});

test('m6 the staged copy is verified again: a swapped artifact is refused as identity-mismatch and nothing is installed', t => {
  const dir = fixture(t), art = sharedArtifact(), copy = copyTree(art.destination, join(dir, 'candidate')), home = join(dir, 'Claude home');
  const other = otherVersion(dir);
  const error = refusal(() => installPlugin(copy, home, { configHomeSource: 'flag', beforeCopy({ artifact }) {
    rmSync(artifact, { recursive: true });
    copyTree(other.destination, artifact);
  } }), 'identity-mismatch');
  assert.match(error.message, /changed while it was copied/);
  assertNoAbsolutePath(error.message, dir, home, copy);
  assert.equal(existsSync(join(home, 'skills', 'kordrun')), false);
  assert.equal(readdirSync(home).filter(name => name.startsWith('.kordrun-install-')).length, 1);
});

test('m6 beforeCopy is a test seam only: a non-function is refused as usage and the CLI never passes one', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home');
  refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', beforeCopy: 'not a function' }), 'usage');
  assert.equal(existsSync(home), false);
  assert.equal(installPlugin(art.destination, home, { configHomeSource: 'flag', beforeCopy() {} }).unchanged, false);
});

// ---------------------------------------------------------------------------------------------------------
// Repair round 2: a link to a missing folder (N-1) and the hint for denylisted sources (m5).

function danglingLink(path, dir, name) {
  const gone = join(dir, name);
  mkdirSync(gone);
  if (!makeLink(path, gone)) return false;
  rmSync(gone, { recursive: true });
  assert.equal(existsSync(path), false, 'the link now points at a missing folder');
  assert.equal(isLink(path), true);
  return true;
}

test('N-1 a Claude directory that is a link to a missing folder is refused as not-managed, with no absolute path and nothing written', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir), home = join(dir, 'Claude home');
  if (!danglingLink(home, dir, 'gone-home')) { t.skip(NO_LINK); return; }
  const before = snapshot(dir);
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'not-managed');
  assert.match(error.message, /Claude configuration directory/i);
  assert.match(error.message, /USER_WORKFLOWS\.md/);
  assert.doesNotMatch(error.message, /unexpected|ENOENT/i);
  assertNoAbsolutePath(error.message, dir, home);
  const cli = refused(run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env }), 'not-managed');
  assertNoAbsolutePath(cli.line, dir, home);
  assert.equal(isLink(home), true, 'the link is left as it was');
  assert.equal(existsSync(join(dir, 'gone-home')), false, 'the missing destination was not created');
  assert.deepEqual(snapshot(dir).filter(line => !/^(?:home|tmp)(?:\s|\/)/.test(line)), before.filter(line => !/^(?:home|tmp)(?:\s|\/)/.test(line)));
});

test('N-1 a skills folder that is a link to a missing folder is refused as not-managed, with no absolute path and nothing written', t => {
  const dir = fixture(t), art = sharedArtifact(), env = cleanEnv(dir), home = join(dir, 'Claude home');
  mkdirSync(home);
  writeFileSync(join(home, 'settings.json'), '{"foreign":true}\n');
  if (!danglingLink(join(home, 'skills'), dir, 'gone-skills')) { t.skip(NO_LINK); return; }
  const before = snapshot(home);
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag' }), 'not-managed');
  assert.match(error.message, /\bskills\b/);
  assert.match(error.message, /USER_WORKFLOWS\.md/);
  assert.doesNotMatch(error.message, /unexpected|ENOENT/i);
  assertNoAbsolutePath(error.message, dir, home);
  const cli = refused(run(['install', '--artifact', art.destination, '--config-home', home], { cwd: dir, env }), 'not-managed');
  assertNoAbsolutePath(cli.line, dir, home);
  assert.deepEqual(snapshot(home), before, 'the home is byte-identical and no staging folder exists');
  assert.equal(existsSync(join(dir, 'gone-skills')), false, 'the missing destination was not created');
});

test('N-1 a build output folder that is a link to a missing folder is refused as artifact-invalid with no absolute path', t => {
  const dir = fixture(t), output = join(dir, 'claude-plugin-out');
  if (!danglingLink(output, dir, 'gone-output')) { t.skip(NO_LINK); return; }
  const error = refusal(() => buildPlugin({ output }), 'artifact-invalid');
  assert.doesNotMatch(error.message, /unexpected|ENOENT/i);
  assertNoAbsolutePath(error.message, dir, output);
  assert.equal(isLink(output), true);
  assert.equal(existsSync(join(dir, 'gone-output')), false, 'the missing destination was not created');
});

test('m5 a denylisted build source is named and refused by design, without a hint to extend the allowlist', t => {
  const dir = fixture(t), copy = sourceCopy(dir, 'source', { withScript: false }), output = join(dir, 'out');
  const denied = ['docs/credentials.json', 'docs/settings.local.json', 'docs/token.json', 'docs/telemetry.json', 'docs/config.local.json', 'agents/client-secret.md', 'docs/my-credentials.md'];
  for (const name of denied) {
    const file = join(copy, 'plugin', ...name.split('/'));
    writeFileSync(file, '{}\n');
    try {
      const error = refusal(() => buildPlugin({ root: copy, output }), 'unlisted-source');
      assert.ok(error.message.includes(posix.basename(name)), `names ${name}: ${error.message}`);
      assert.doesNotMatch(error.message, /extend the allowlist/i, `${name} must not suggest extending the allowlist: ${error.message}`);
      assert.match(error.message, /refused by design/i, `${name} says it is refused by design: ${error.message}`);
      assertNoAbsolutePath(error.message, dir, copy);
    } finally { rmSync(file, { force: true }); }
  }
  assert.deepEqual(existsSync(output) ? readdirSync(output) : [], []);
});

test('N-2 a skills folder on another device is refused as not-managed before staging, while an identical existing install stays unchanged', t => {
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home');
  const split = (path, role) => (role === 'skills' ? 2 : 1);
  const calls = [];
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', deviceOf: (path, role) => { calls.push([role, path]); return split(path, role); } }), 'not-managed');
  assert.deepEqual(calls.map(call => call[0]).sort(), ['config-home', 'skills']);
  assert.equal(realpathSync(calls.find(call => call[0] === 'config-home')[1]), realpathSync(home));
  assert.equal(realpathSync(calls.find(call => call[0] === 'skills')[1]), realpathSync(join(home, 'skills')));
  assert.match(error.message, /different drive or file system/);
  assert.match(error.message, /skills/);
  assert.ok(error.message.includes('USER_WORKFLOWS.md'));
  assertNoAbsolutePath(error.message, dir, home);
  assert.deepEqual(readdirSync(home).filter(name => name.startsWith('.kordrun-install-')), [], 'no staging folder is created');
  assert.deepEqual(readdirSync(join(home, 'skills')), [], 'nothing is installed');
  const cliLike = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', deviceOf: split }), 'not-managed');
  assert.equal(cliLike.reason, error.reason);
  assert.deepEqual(readdirSync(home).sort(), ['skills']);
  // A non-function seam is refused before anything is written.
  const usageHome = join(dir, 'usage home');
  refusal(() => installPlugin(art.destination, usageHome, { configHomeSource: 'flag', deviceOf: null }), 'usage');
  assert.equal(existsSync(usageHome), false);
  // The same device on both sides installs, and an identical install then stays unchanged even if the devices look different.
  const same = installPlugin(art.destination, home, { configHomeSource: 'flag', deviceOf: () => 7 });
  assert.equal(same.unchanged, false);
  assert.equal(verifyPlugin(join(home, 'skills', 'kordrun')).source_hash, art.source_hash);
  age(home);
  const before = snapshot(home, { times: true });
  const again = installPlugin(art.destination, home, { configHomeSource: 'flag', deviceOf: split });
  assert.equal(again.unchanged, true, 'nothing would be renamed, so nothing is refused');
  assert.deepEqual(snapshot(home, { times: true }), before);
});

// ---------------------------------------------------------------------------------------------------------
// R-1 (follow-up F001): a directory that appears at skills/kordrun while the install is staged is never replaced.
// POSIX rename replaces an empty destination directory, so the install must claim the destination atomically.

function createRacer(path) {
  mkdirSync(path);
  chmodSync(path, 0o700);
  const stat = statSync(path, { bigint: true });
  return { dev: stat.dev, ino: stat.ino, mode: Number(stat.mode) & 0o777 };
}
function assertRacerIntact(racer, path, label) {
  const stat = statSync(path, { bigint: true });
  assert.equal(stat.dev, racer.dev, label + ': same device');
  assert.equal(stat.ino, racer.ino, label + ': the racer directory was not replaced (same inode)');
  assert.deepEqual(readdirSync(path), [], label + ': the racer directory is still empty');
}
function assertCollision(error, dir, home, racer, label) {
  assert.ok(error.message.includes('skills/kordrun'), label + ': names the target');
  assert.ok(error.message.includes('USER_WORKFLOWS.md'), label + ': points to the recovery');
  assertNoAbsolutePath(error.message, dir, home);
  const skills = join(home, 'skills');
  assert.deepEqual(readdirSync(skills), ['kordrun'], label + ': nothing else was created in skills');
  assertRacerIntact(racer, join(skills, 'kordrun'), label);
  if (process.platform !== 'win32') assert.equal(Number(statSync(join(skills, 'kordrun')).mode) & 0o777, 0o700, label + ': the mode is unchanged');
  const staging = readdirSync(home).filter(name => name.startsWith('.kordrun-install-'));
  assert.equal(staging.length, 1, label + ': the verified staging folder is left in place');
  assert.ok(error.message.includes(staging[0]), label + ': the message names the staging folder: ' + error.message);
}

test('R1-a (Linux) a directory created during staging through beforeCopy is refused as install-collision and kept intact', t => {
  if (process.platform === 'win32') { t.skip('POSIX rename semantics: the Windows case is R1-c'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let racer = null;
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', beforeCopy() { racer = createRacer(target); } }), 'install-collision');
  assert.ok(racer, 'the racer was created');
  assert.equal(racer.mode, 0o700);
  assertCollision(error, dir, home, racer, 'R1-a');
});

test('R1-b (Linux) a directory created inside the final publication call is refused as install-collision and kept intact', t => {
  if (process.platform === 'win32') { t.skip('POSIX rename semantics: the Windows case is R1-c'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = resolve(join(home, 'skills', 'kordrun'));
  let racer = null;
  const seen = [];
  const race = (op, path) => {
    seen.push(op);
    if (racer === null && resolve(String(path)) === target) racer = createRacer(target);
  };
  const publishOps = {
    mkdirSync(path, ...rest) { race('mkdirSync', path); return mkdirSync(path, ...rest); },
    renameSync(from, to) { race('renameSync', to); return renameSync(from, to); }
  };
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }), 'install-collision');
  assert.ok(racer, 'the racer was created inside a publication call, so the seam is wired (calls: ' + seen.join(',') + ')');
  assert.equal(racer.mode, 0o700);
  assertCollision(error, dir, home, racer, 'R1-b');
});

test('R1-c (win32) a directory created during staging through beforeCopy is refused as install-collision and kept intact', t => {
  if (process.platform !== 'win32') { t.skip('Windows rename semantics only; R1-a and R1-b cover POSIX'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let racer = null;
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', beforeCopy() { racer = createRacer(target); } }), 'install-collision');
  assert.ok(racer, 'the racer was created');
  assertCollision(error, dir, home, racer, 'R1-c');
});

test('R1 a malformed publishOps is refused as usage before anything is written', t => {
  const dir = fixture(t), art = sharedArtifact();
  const bad = [['a string', 'not an object'], ['a number', 42], ['a non-function mkdirSync', { mkdirSync: 'no' }], ['a non-function renameSync', { renameSync: 1 }],
    ['a null member', { renameSync: null }], ['null (N-6)', null]];
  for (const [label, publishOps] of bad) {
    const home = join(dir, 'home ' + label.replaceAll(' ', '-'));
    const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }), 'usage');
    assert.match(error.message, /publishOps/, label);
    assert.equal(existsSync(home), false, label + ': nothing was written');
  }
});

// ---------------------------------------------------------------------------------------------------------
// R-1 repair round 1 (review I-1): the checks after the POSIX claim in publish(), reached through publishOps.

function onlyStaging(home, label) {
  const names = readdirSync(home).filter(name => name.startsWith('.kordrun-install-'));
  assert.equal(names.length, 1, label + ': exactly one staging folder is kept');
  return names[0];
}
function assertStagingKept(home, art, label) {
  const name = onlyStaging(home, label);
  assert.equal(verifyPlugin(join(home, name)).source_hash, art.source_hash, label + ': the kept staging folder is the verified candidate');
  return name;
}
function claimIdentity(path) {
  const stat = statSync(path, { bigint: true });
  return { dev: stat.dev, ino: stat.ino };
}
const failingFs = (code, message) => Object.assign(new Error(message), { code });

test('R1-d (Linux) content written into the installer own claim after mkdir is refused as install-collision and kept', t => {
  if (process.platform === 'win32') { t.skip('POSIX claim logic only; Windows has the single rename'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let claim = null;
  const publishOps = {
    mkdirSync(path, ...rest) {
      const made = mkdirSync(path, ...rest);
      if (claim === null && resolve(String(path)) === resolve(target)) {
        writeFileSync(join(path, 'intruder.txt'), 'written by another process\n');
        claim = claimIdentity(path);
      }
      return made;
    }
  };
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }), 'install-collision');
  assert.ok(claim, 'the seam was wired: the claim was created and written into');
  assert.ok(error.message.includes('skills/kordrun'));
  assert.ok(error.message.includes('USER_WORKFLOWS.md'));
  assertNoAbsolutePath(error.message, dir, home);
  assert.deepEqual(claimIdentity(target), claim, 'skills/kordrun is still the same folder');
  assert.deepEqual(readdirSync(target), ['intruder.txt']);
  assert.equal(readText(target, 'intruder.txt'), 'written by another process\n');
  assert.deepEqual(readdirSync(join(home, 'skills')), ['kordrun'], 'nothing else was created in skills');
  const staging = assertStagingKept(home, art, 'R1-d');
  assert.ok(error.message.includes(staging), 'the message names the staging folder: ' + error.message);
});

test('R1-e (Linux) content written into the claim just before the move leaves the claim in place as install-collision', t => {
  if (process.platform === 'win32') { t.skip('POSIX claim logic only; Windows has the single rename'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let claim = null;
  const publishOps = {
    renameSync(from, to) {
      if (claim === null && resolve(String(to)) === resolve(target)) {
        writeFileSync(join(to, 'intruder.txt'), 'written just before the move\n');
        claim = claimIdentity(to);
      }
      return renameSync(from, to);
    }
  };
  const error = refusal(() => installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }), 'install-collision');
  assert.ok(claim, 'the seam was wired: the destination was written into before the move');
  assert.ok(error.message.includes('skills/kordrun'));
  assert.ok(error.message.includes('USER_WORKFLOWS.md'));
  assertNoAbsolutePath(error.message, dir, home);
  assert.deepEqual(claimIdentity(target), claim, 'the claim was not removed or replaced');
  assert.deepEqual(readdirSync(target), ['intruder.txt'], 'the claim holds only the written file');
  assert.equal(readText(target, 'intruder.txt'), 'written just before the move\n');
  assert.deepEqual(readdirSync(join(home, 'skills')), ['kordrun']);
  const staging = assertStagingKept(home, art, 'R1-e');
  assert.ok(error.message.includes(staging), 'the message names the staging folder: ' + error.message);
});

test('R1-f (Linux) a failing move other than a collision removes only the installer own empty claim and rethrows untyped', t => {
  if (process.platform === 'win32') { t.skip('POSIX claim logic only; Windows has the single rename'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let attempted = false;
  const publishOps = {
    renameSync(from, to) {
      if (resolve(String(to)) === resolve(target)) {
        attempted = true;
        assert.deepEqual(readdirSync(to), [], 'the claim existed and was empty when the move failed');
        throw failingFs('EXDEV', 'EXDEV: simulated cross-device rename');
      }
      return renameSync(from, to);
    }
  };
  let error;
  try { installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }); } catch (caught) { error = caught; }
  assert.ok(error, 'the failure propagates');
  assert.ok(attempted, 'the seam was wired');
  assert.equal(error.code, 'EXDEV');
  assert.equal(error.reason, undefined, 'it is not a typed refusal');
  assert.notEqual(error.reason, 'install-collision');
  assert.equal(existsSync(target) || isLink(target), false, 'the installer removed its own empty claim');
  assert.deepEqual(readdirSync(join(home, 'skills')), [], 'nothing else is in skills');
  assertStagingKept(home, art, 'R1-f');
});

test('R1-g (Linux) a claim mkdir that fails with EACCES is rethrown untyped with nothing at the target', t => {
  if (process.platform === 'win32') { t.skip('POSIX claim logic only; Windows has the single rename'); return; }
  const dir = fixture(t), art = sharedArtifact(), home = join(dir, 'Claude home'), target = join(home, 'skills', 'kordrun');
  let attempted = false;
  const publishOps = {
    mkdirSync(path, ...rest) {
      if (resolve(String(path)) === resolve(target)) {
        attempted = true;
        throw failingFs('EACCES', 'EACCES: simulated permission denied');
      }
      return mkdirSync(path, ...rest);
    }
  };
  let error;
  try { installPlugin(art.destination, home, { configHomeSource: 'flag', publishOps }); } catch (caught) { error = caught; }
  assert.ok(error, 'the failure propagates');
  assert.ok(attempted, 'the seam was wired');
  assert.equal(error.code, 'EACCES');
  assert.equal(error.reason, undefined, 'it is not a typed refusal');
  assert.equal(existsSync(target) || isLink(target), false, 'nothing exists at the target');
  assert.deepEqual(readdirSync(join(home, 'skills')), []);
  assertStagingKept(home, art, 'R1-g');
});
