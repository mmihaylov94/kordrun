// Shared helpers for the configuration loader tests (tests/config-*.test.mjs).
// This module deliberately imports nothing from tools/workflow so that a missing or broken loader
// module fails the test files that need it and not this helper.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, lstatSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../', import.meta.url));
export const PROJECT_FILE = 'kordrun.config.json';
export const SHARED_ALGORITHM = 'sha256-utf8-lf-v1';
export const PACKAGE_VERSION = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version;
export const SHARED_LABEL = 'shared:' + PACKAGE_VERSION;

/** Temporary directory under os.tmpdir() with a guarded cleanup (same guard as tests/plugin.test.mjs). */
export function tempDir(owner, prefix = 'kordrun-config-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  owner.after(() => {
    const part = relative(resolve(tmpdir()), resolve(dir));
    assert.ok(part.startsWith(prefix) && !part.includes(sep) && !part.includes('..'), 'refusing to remove ' + dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return dir;
}

export function put(root, rel, content = 'fixture\n') {
  const target = join(root, ...rel.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

export const clone = value => structuredClone(value);
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
/** The documented sha256-utf8-lf-v1 algorithm, independently re-implemented (BOM kept, CRLF to LF). */
export const lfHash = bytes => sha256(Buffer.from(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));

/** The minimal valid project configuration (VALIDATION_CASES V-03). */
export function minimal() {
  return {
    schema_version: 1,
    project: { id: 'demo', name: 'Demo' },
    repository: { host: 'github', slug: 'owner/demo', default_branch: 'main' },
    tasks: { root: 'docs/tasks' }
  };
}

export function example(name) {
  const file = name === 'dayflow' ? 'dayflow.example.json' : 'hypothetical-notes-cli.example.json';
  return JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/examples', file), 'utf8'));
}

/** Create the files and directories an example references so the loader's filesystem rules pass. */
export function materialize(root, config) {
  for (const item of config.docs ?? []) put(root, item.path);
  for (const item of config.manual_acceptance ?? []) if (item.procedure) put(root, item.procedure);
  const dirs = new Set();
  for (const command of Object.values(config.commands ?? {})) {
    if (command && typeof command === 'object') {
      if (command.cwd) dirs.add(command.cwd);
      for (const variant of Object.values(command.platforms ?? {})) if (variant?.cwd) dirs.add(variant.cwd);
    }
  }
  if (config.tasks?.scratch_dir) dirs.add(config.tasks.scratch_dir);
  for (const dir of dirs) if (dir !== '.') mkdirSync(join(root, ...dir.split('/')), { recursive: true });
}

/** Names as `git check-ref-format refs/heads/<name>` would judge them (the subset the fake needs). */
export function refNameValid(name) {
  if (!name || name === '@' || name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.includes('//') ||
      name.includes('..') || name.includes('@{') || /[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

export const ALLOWED_GIT = [
  /^rev-parse --show-toplevel$/,
  /^check-ref-format refs\/heads\/\S+$/,
  /^check-ignore --quiet --no-index -- \S.*\/kordrun-probe$/,
  /^symbolic-ref --quiet refs\/remotes\/[A-Za-z0-9][A-Za-z0-9._-]*\/HEAD$/
];

/**
 * Recording fake git adapter: (args, { cwd }) => { status, stdout, stderr }.
 * options: toplevel, ignored (scratch directories), remoteHeads ({ remote: branch }), refValid,
 * throws (error thrown on every call), revParse (result override), checkIgnoreStatus,
 * checkRefStatus, symbolicRefStatus.
 */
export function fakeGit(options = {}) {
  const calls = [];
  const ignored = new Set(options.ignored ?? []);
  const remoteHeads = { origin: 'main', ...(options.remoteHeads ?? {}) };
  const refValid = options.refValid ?? refNameValid;
  const adapter = (args, callOptions = {}) => {
    calls.push({ args: [...args], cwd: callOptions.cwd });
    if (options.throws) throw options.throws;
    const key = args.join(' ');
    if (key === 'rev-parse --show-toplevel') {
      if (options.revParse) return { stderr: '', stdout: '', ...options.revParse };
      return { status: 0, stdout: (options.toplevel ?? callOptions.cwd).replace(/\\/g, '/') + '\n', stderr: '' };
    }
    if (args[0] === 'check-ref-format' && args.length === 2 && args[1].startsWith('refs/heads/')) {
      if (options.checkRefStatus !== undefined) return { status: options.checkRefStatus, stdout: '', stderr: '' };
      return { status: refValid(args[1].slice('refs/heads/'.length)) ? 0 : 1, stdout: '', stderr: '' };
    }
    if (args[0] === 'check-ignore' && args.slice(1, 4).join(' ') === '--quiet --no-index --' && args.length === 5 && args[4].endsWith('/kordrun-probe')) {
      if (options.checkIgnoreStatus !== undefined) return { status: options.checkIgnoreStatus, stdout: '', stderr: '' };
      return { status: ignored.has(args[4].slice(0, -'/kordrun-probe'.length)) ? 0 : 1, stdout: '', stderr: '' };
    }
    const symbolic = /^symbolic-ref --quiet refs\/remotes\/([^/]+)\/HEAD$/.exec(key);
    if (symbolic) {
      if (options.symbolicRefStatus !== undefined) return { status: options.symbolicRefStatus, stdout: '', stderr: '' };
      const head = remoteHeads[symbolic[1]];
      return head === undefined ? { status: 1, stdout: '', stderr: '' } : { status: 0, stdout: `refs/remotes/${symbolic[1]}/${head}\n`, stderr: '' };
    }
    throw new Error('fake git: unexpected call: git ' + key);
  };
  adapter.calls = calls;
  adapter.ignored = ignored;
  adapter.remoteHeads = remoteHeads;
  adapter.keys = () => calls.map(call => call.args.join(' '));
  return adapter;
}

export function assertGitAllowlisted(git) {
  for (const key of git.keys()) assert.ok(ALLOWED_GIT.some(pattern => pattern.test(key)), 'non-allowlisted git call: ' + key);
}

/** Environment for real git in tests: no user or system configuration, no optional locks. */
export function isolatedGitEnv(dir) {
  const empty = join(dir, 'empty.gitconfig');
  writeFileSync(empty, '');
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: empty,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
  };
}

export function runGit(cwd, args, env) {
  const result = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr || result.error?.message}`);
  return result.stdout;
}

/** A real repository with an initial commit, using only isolated git configuration. */
export function initRepository(root, env) {
  mkdirSync(root, { recursive: true });
  runGit(root, ['init', '-q', '--initial-branch=main'], env);
  put(root, '.gitignore', '/.dayflow/\n/.workflow/scratch/\n');
  runGit(root, ['add', '-A'], env);
  runGit(root, ['commit', '-q', '-m', 'Initial'], env);
}

let taskCounter = 0;
/**
 * A task directory with the record files the loader reads. Returns { id, path, record, file(name) }.
 * `fields` overrides task.json members; a `null` member is omitted.
 */
export function makeTask(root, { id, tasksRoot = 'docs/tasks', workflow = 'feature', branch, branchMode = 'new', baseRef, fields = {} } = {}) {
  taskCounter += 1;
  const taskId = id ?? `2026-12-05-case-${String(taskCounter).padStart(4, '0')}`;
  const path = `${tasksRoot}/${taskId}`;
  const record = {
    id: taskId,
    created_at: '2026-12-05T10:00:00.000Z',
    workflow,
    branch: branch ?? (workflow === 'bug' ? 'bug/' : 'feat/') + taskId,
    branch_mode: branchMode,
    base_ref: baseRef ?? (branchMode === 'new' ? 'origin/main' : 'refs/heads/' + (branch ?? 'feat/' + taskId)),
    delivery: 'pull-request',
    ...fields
  };
  for (const [key, value] of Object.entries(record)) if (value === null) delete record[key];
  put(root, `${path}/task.json`, json(record));
  put(root, `${path}/status.md`, '# Status\n');
  put(root, `${path}/agents/execution.md`, '# Execution\n');
  put(root, `${path}/records/001-checkpoint.json`, '{}\n');
  put(root, `${path}/prompts/001.md`, 'Use one implementer.\n');
  put(root, `${path}/clarifications.md`, 'Answer: yes.\n');
  return { id: taskId, path, record, file: name => `${path}/${name}` };
}

export const entry = (pointer, value, source, evidence) => ({ pointer, value, source, evidence });
export const user = (task, pointer, value, evidenceName = 'prompts/001.md') => entry(pointer, value, 'user-instruction', task.file(evidenceName));
export const launch = (task, pointer, value) => entry(pointer, value, 'launch-argument', task.file('task.json'));

const normalizePointer = pointer => (pointer === '/' ? '' : pointer);

/** Diagnostics filtered by code, pointer (one or several), source, layer and detail. */
export function findDiagnostics(list, { code, pointer, source, layer, detail } = {}) {
  const codes = code === undefined ? undefined : [].concat(code);
  const pointers = pointer === undefined ? undefined : [].concat(pointer).map(normalizePointer);
  return list.filter(d => (!codes || codes.includes(d.code)) && (!pointers || pointers.includes(normalizePointer(d.pointer))) &&
    (source === undefined || d.source === source) && (layer === undefined || d.layer === layer) &&
    (detail === undefined || [].concat(detail).includes(d.detail)));
}

/** Assert that an invalid result carries a matching diagnostic; returns the first match. */
export function expectDiagnostic(result, spec) {
  assert.equal(result.ok, false, 'expected failure for ' + JSON.stringify(spec));
  assert.equal(result.config, null);
  assert.equal(result.resolution, null);
  const found = findDiagnostics(result.diagnostics, spec);
  assert.ok(found.length > 0, `no diagnostic matching ${JSON.stringify(spec)} in:\n${result.diagnostics.map(d => `${d.code} ${d.pointer} ${d.message}`).join('\n')}`);
  const d = found[0];
  for (const text of [].concat(spec.contains ?? [])) {
    assert.ok(text instanceof RegExp ? text.test(d.message) : d.message.includes(text), `message lacks ${text}: ${d.message}`);
  }
  for (const text of [].concat(spec.excludes ?? [])) assert.ok(!d.message.includes(text), `message must not contain ${JSON.stringify(text)}: ${d.message}`);
  return d;
}

/** Structural invariants every returned diagnostic must satisfy (AC-12). */
export function assertDiagnosticShape(d, format) {
  assert.ok(['error', 'warning'].includes(d.severity), d.severity);
  for (const key of ['code', 'layer', 'source', 'pointer', 'problem', 'expected', 'fix', 'message']) assert.equal(typeof d[key], 'string', key + ' of ' + d.code);
  assert.ok(d.detail === null || typeof d.detail === 'string');
  assert.ok(Array.isArray(d.related));
  for (const related of d.related) for (const key of ['layer', 'source', 'pointer']) assert.equal(typeof related[key], 'string');
  assert.equal(d.message, format(d));
  assert.ok(!/[\x00-\x1f\x7f]/.test(d.message) && !d.message.includes(String.fromCharCode(0x2028)) && !d.message.includes(String.fromCharCode(0x2029)),
    'message must be a single clean line: ' + JSON.stringify(d.message));
}

export function isPlain(value) {
  const proto = Object.getPrototypeOf(value);
  return Array.isArray(value) ? proto === Array.prototype : proto === Object.prototype;
}

export function walk(value, visit, path = '') {
  visit(value, path);
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, visit, path + '/' + key);
}

export function assertPlainDeep(value, label = 'value') {
  walk(value, (node, path) => { if (node && typeof node === 'object') assert.ok(isPlain(node), `${label}${path} is not a plain object or array`); });
}

export function assertFrozenDeep(value, label = 'value') {
  walk(value, (node, path) => { if (node && typeof node === 'object') assert.ok(Object.isFrozen(node), `${label}${path} is not frozen`); });
}

/** Seven role profiles from plugin/agents/*.md frontmatter, the only profile oracle (F-16). */
export function pluginProfiles() {
  const dir = join(REPO, 'plugin/agents');
  const profiles = {};
  for (const name of readdirSync(dir).filter(file => file.endsWith('.md')).sort()) {
    const text = readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n');
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(front, name + ' has frontmatter');
    const fields = Object.fromEntries(front[1].split('\n').map(line => /^([A-Za-z]+):\s*(.*)$/.exec(line)).filter(Boolean).map(match => [match[1], match[2]]));
    profiles[fields.name] = { model: fields.model, effort: fields.effort, max_turns: Number(fields.maxTurns) };
  }
  return profiles;
}

/** Snapshot of every file below `root` outside .git (relative path to content hash). */
export function treeSnapshot(root) {
  const out = {};
  const visit = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      if (prefix === '' && name === '.git') continue;
      const full = join(dir, name);
      const stat = lstatSync(full);
      if (stat.isDirectory()) visit(full, prefix + name + '/');
      else out[prefix + name] = stat.isSymbolicLink() ? 'link' : sha256(readFileSync(full));
    }
  };
  visit(root, '');
  return out;
}

/** Credential-shaped samples, built from parts at run time; no literal secrets in the repository. */
export const credentialSamples = () => ({
  'github-classic': ['gh', 'p_', 'aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1fG3hJ5'].join(''),
  'github-fine-grained': ['github', '_pat_', 'A1b2C3d4E5', 'F6g7H8i9J0', 'k1L2m3N4o5'].join(''),
  'cloud-access-key': ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join(''),
  bearer: ['Bear', 'er ', 'abcdefghij', 'klmnopqrst', 'uvwx'].join(''),
  'url-userinfo': ['https', '://', 'deploy:', 's3cr3tPass', '@example.invalid/x'].join(''),
  'token-flag': ['--tok', 'en=', 'abc123def456ghi789'].join(''),
  'private-key': ['-----BEGIN ', 'RSA PRIV', 'ATE KEY-----'].join(''),
  jwt: ['ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk'].join('')
});

/** Create a symlink or junction. Returns { ok: false, reason } only when the platform refuses with EPERM. */
export function tryLink(target, path, type) {
  try {
    symlinkSync(target, path, type);
    return { ok: true };
  } catch (error) {
    if (error.code === 'EPERM') return { ok: false, reason: 'symbolic links need privileges on this machine (EPERM)' };
    throw error;
  }
}
