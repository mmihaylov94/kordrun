// Behavioural tests for tools/workflow/config-loader.mjs against the settled interface
// (plan revision 3, section 4). Table-driven cases use a recording fake git; real git is used only by the
// AC-15 integration cases at the end, through the isolated adapter.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync, mkdirSync, copyFileSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  loadConfig, resolveCommandArgv, formatDiagnostic, sourceHash, defaultMachineLocal, platformFromNode, createGitAdapter,
  PROJECT_CONFIG_FILE, SUPPORTED_SCHEMA_VERSIONS, SUPPORTED_PLATFORMS
} from '../tools/workflow/config-loader.mjs';
import { defaultDataDir } from '../tools/workflow/audit-store.mjs';
import {
  REPO, SHARED_LABEL, SHARED_ALGORITHM, tempDir, put, clone, json, sha256, lfHash, minimal, example, materialize,
  fakeGit, assertGitAllowlisted, isolatedGitEnv, initRepository, runGit, makeTask, entry, user, launch, findDiagnostics,
  expectDiagnostic, assertDiagnosticShape, assertPlainDeep, assertFrozenDeep, pluginProfiles, treeSnapshot, credentialSamples, tryLink
} from './config-fixtures.mjs';

const suite = { after };
const ROOT = tempDir(suite, 'kordrun-config-loader-');
const DAYFLOW = example('dayflow');
const NOTES = example('hypothetical');
materialize(ROOT, DAYFLOW);
materialize(ROOT, NOTES);
const SCRATCH = ['.dayflow', '.workflow/scratch'];
const LABEL = PROJECT_CONFIG_FILE;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Write the project file and load it with a fake git. Every result is checked against the structural invariants. */
function run(config, { platform = 'linux', git, root = ROOT, task, machineLocal, check = true } = {}) {
  const bytes = typeof config === 'string' || Buffer.isBuffer(config) ? config : json(config);
  writeFileSync(join(root, PROJECT_CONFIG_FILE), bytes);
  const options = { repositoryRoot: root, platform, git: git ?? fakeGit({ ignored: SCRATCH }) };
  if (task) options.task = task;
  if (machineLocal) options.machineLocal = machineLocal;
  const result = loadConfig(options);
  if (check) assertResult(result);
  return result;
}

function assertResult(result) {
  assert.equal(typeof result.ok, 'boolean');
  assertPlainDeep(result, 'result');
  assert.ok(Array.isArray(result.diagnostics) && Array.isArray(result.warnings));
  for (const d of [...result.diagnostics, ...result.warnings]) assertDiagnosticShape(d, formatDiagnostic);
  for (const d of result.diagnostics) assert.equal(d.severity, 'error');
  for (const d of result.warnings) assert.equal(d.severity, 'warning');
  if (result.ok) {
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.config && result.resolution);
    assertFrozenDeep(result, 'result');
  } else {
    assert.equal(result.config, null);
    assert.equal(result.resolution, null);
    assert.ok(result.diagnostics.length > 0);
  }
}

function good(config, options) {
  const result = run(config, options);
  assert.equal(result.ok, true, result.diagnostics.map(d => d.message).join('\n'));
  return result;
}

function bad(config, spec, options) {
  return expectDiagnostic(run(config, options), spec);
}

/** Clone a base configuration (the Dayflow example by default) and apply a mutation. */
function mut(mutator, base = DAYFLOW) {
  const copy = clone(base);
  mutator(copy);
  return copy;
}

const withCommands = commands => ({ ...minimal(), commands });
const messages = result => result.diagnostics.map(d => d.message);
const taskOptions = (task, overrides = []) => ({ path: task.path, overrides });

function throwsCode(fn, code, type = Error) {
  assert.throws(fn, error => {
    assert.ok(error instanceof type, `expected ${type.name}, got ${error?.constructor?.name}: ${error?.message}`);
    assert.equal(error.code, code, error.message);
    return true;
  });
}

/** Run `fn` with temporary process-wide settings and restore them. */
function withProcessEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return fn(); } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

// ---------------------------------------------------------------------------------------------------------
// AC-1 API boundary
// ---------------------------------------------------------------------------------------------------------

test('AC-1 exports the settled constants and helpers', () => {
  assert.equal(PROJECT_CONFIG_FILE, 'kordrun.config.json');
  assert.deepEqual([...SUPPORTED_SCHEMA_VERSIONS], [1, 2, 3]);
  assert.deepEqual([...SUPPORTED_PLATFORMS], ['windows', 'linux']);
  assert.ok(Object.isFrozen(SUPPORTED_SCHEMA_VERSIONS) && Object.isFrozen(SUPPORTED_PLATFORMS));
  assert.equal(platformFromNode('win32'), 'windows');
  assert.equal(platformFromNode('linux'), 'linux');
  for (const other of ['darwin', 'freebsd', 'aix', 'windows']) assert.equal(platformFromNode(other), other);
  for (const fn of [loadConfig, resolveCommandArgv, formatDiagnostic, sourceHash, defaultMachineLocal, platformFromNode, createGitAdapter]) assert.equal(typeof fn, 'function');
});

test('AC-1 formatDiagnostic renders <source>:<pointer>: <problem>; expected <x>; fix <y>', () => {
  const base = { severity: 'error', code: 'schema.type', detail: null, layer: 'project', source: LABEL, pointer: '/a/b', problem: 'p', expected: 'e', fix: 'f', related: [] };
  assert.equal(formatDiagnostic({ ...base, message: '' }), 'kordrun.config.json:/a/b: p; expected e; fix f');
  assert.equal(formatDiagnostic({ ...base, pointer: '' }), 'kordrun.config.json:/: p; expected e; fix f', 'the document root renders as /');
});

test('D-k control characters in pointer segments are escaped as \\uXXXX in the rendered message', () => {
  const base = { severity: 'error', code: 'schema.unknown-key', detail: null, layer: 'project', source: LABEL, problem: 'p', expected: 'e', fix: 'f', related: [] };
  const hostile = '/x' + String.fromCharCode(10) + 'kordrun.config.json:/a: fake';
  const text = formatDiagnostic({ ...base, pointer: hostile, message: '' });
  assert.ok(!text.includes('\n'));
  assert.match(text, /\\u000[aA]/);
  for (const code of [0, 1, 0x1f, 0x7f, 0x2028, 0x2029]) {
    const rendered = formatDiagnostic({ ...base, pointer: '/k' + String.fromCharCode(code) + 'z', message: '' });
    assert.ok(!rendered.includes(String.fromCharCode(code)), 'U+' + code.toString(16));
    assert.match(rendered, new RegExp('\\\\u' + code.toString(16).padStart(4, '0'), 'i'));
  }
});

test('AC-1 bad option shapes throw a TypeError with ERR_KORDRUN_ARGUMENT', () => {
  const ok = () => ({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit() });
  const cases = [
    ['no options', undefined],
    ['null options', null],
    ['missing platform', { ...ok(), platform: undefined }],
    ['non-string platform', { ...ok(), platform: 42 }],
    ['non-string repositoryRoot', { ...ok(), repositoryRoot: 42 }],
    ['missing repositoryRoot', { platform: 'linux', git: fakeGit() }],
    ['non-function git', { ...ok(), git: 'git' }],
    ['non-object machineLocal', { ...ok(), machineLocal: 'x' }],
    ['non-object flags', { ...ok(), machineLocal: { flags: 'x' } }],
    ['non-object env', { ...ok(), machineLocal: { env: 5 } }],
    ['non-object file', { ...ok(), machineLocal: { file: 'x' } }],
    ['non-object defaults', { ...ok(), machineLocal: { defaults: 'x' } }],
    ['unknown flag name', { ...ok(), machineLocal: { flags: { '--bogus': '/x' } } }],
    ['unknown defaults pointer', { ...ok(), machineLocal: { defaults: { '/machine/other': '/x' } } }],
    ['defaults key outside /machine', { ...ok(), machineLocal: { defaults: { '/ci/required_checks': '/x' } } }],
    ['task without a path', { ...ok(), task: { overrides: [] } }],
    ['task path not a string', { ...ok(), task: { path: 7, overrides: [] } }],
    ['task overrides not an array', { ...ok(), task: { path: 'docs/tasks/2026-12-05-x', overrides: {} } }]
  ];
  for (const [name, options] of cases) {
    assert.throws(() => loadConfig(options), error => {
      assert.ok(error instanceof TypeError, name + ': ' + error?.constructor?.name);
      assert.equal(error.code, 'ERR_KORDRUN_ARGUMENT', name);
      return true;
    }, name);
  }
});

test('AC-1 a relative repository root throws ERR_KORDRUN_ROOT_NOT_ABSOLUTE and never touches git', () => {
  const git = fakeGit();
  for (const repositoryRoot of ['relative/dir', '.', '..', '']) {
    assert.throws(() => loadConfig({ repositoryRoot, platform: 'linux', git }), error => {
      assert.ok(error instanceof TypeError, repositoryRoot);
      assert.ok(['ERR_KORDRUN_ROOT_NOT_ABSOLUTE', 'ERR_KORDRUN_ARGUMENT'].includes(error.code), repositoryRoot + ' ' + error.code);
      if (repositoryRoot) assert.equal(error.code, 'ERR_KORDRUN_ROOT_NOT_ABSOLUTE');
      return true;
    });
  }
  assert.deepEqual(git.calls, []);
});

test('AC-1 / F-11 git failure modes throw distinct coded errors', () => {
  const options = git => ({ repositoryRoot: ROOT, platform: 'linux', git });
  put(ROOT, PROJECT_CONFIG_FILE, json(minimal()));
  throwsCode(() => loadConfig(options(fakeGit({ throws: Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT', errno: -4058, syscall: 'spawn git' }) }))), 'ERR_KORDRUN_GIT_UNAVAILABLE');
  throwsCode(() => loadConfig(options(fakeGit({ revParse: { status: 128, stderr: "fatal: detected dubious ownership in repository at 'X'\nTo add an exception for this directory, call:\n\n\tgit config --global --add safe.directory X\n" } }))), 'ERR_KORDRUN_GIT_UNSAFE_REPOSITORY');
  throwsCode(() => loadConfig(options(fakeGit({ revParse: { status: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git\n' } }))), 'ERR_KORDRUN_NOT_REPOSITORY');
  const other = tempDir(suite, 'kordrun-config-other-');
  throwsCode(() => loadConfig(options(fakeGit({ toplevel: other }))), 'ERR_KORDRUN_ROOT_NOT_TOPLEVEL');
  mkdirSync(join(ROOT, 'subdir-of-repo'), { recursive: true });
  throwsCode(() => loadConfig({ repositoryRoot: join(ROOT, 'subdir-of-repo'), platform: 'linux', git: fakeGit({ toplevel: ROOT }) }), 'ERR_KORDRUN_ROOT_NOT_TOPLEVEL');
  const codes = new Set(['ERR_KORDRUN_GIT_UNAVAILABLE', 'ERR_KORDRUN_GIT_UNSAFE_REPOSITORY', 'ERR_KORDRUN_NOT_REPOSITORY', 'ERR_KORDRUN_ROOT_NOT_TOPLEVEL']);
  assert.equal(codes.size, 4);
});

test('AC-1 a real adapter whose PATH has no git throws ERR_KORDRUN_GIT_UNAVAILABLE', t => {
  const empty = tempDir(t, 'kordrun-config-nopath-');
  const env = { PATH: empty };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const adapter = createGitAdapter({ env });
  put(ROOT, PROJECT_CONFIG_FILE, json(minimal()));
  throwsCode(() => loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: adapter }), 'ERR_KORDRUN_GIT_UNAVAILABLE');
});

test('D-e a root reached through a link is accepted when its real path is the git toplevel', t => {
  const alias = join(tempDir(t, 'kordrun-config-alias-'), 'alias');
  const linked = tryLink(ROOT, alias, process.platform === 'win32' ? 'junction' : 'dir');
  if (!linked.ok) return t.skip(linked.reason);
  writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), json(minimal()));
  const result = loadConfig({ repositoryRoot: alias, platform: 'linux', git: fakeGit({ toplevel: ROOT }) });
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
});

test('D-e the toplevel comparison is case-insensitive on Windows only', { skip: process.platform !== 'win32' && 'case-insensitive path comparison is a Windows behaviour' }, () => {
  writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), json(minimal()));
  const result = loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit({ toplevel: ROOT.toUpperCase().replace(/\\/g, '/') }) });
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
});

test('AC-1 outputs are plain objects and deep-frozen on success; invalid input yields no configuration', () => {
  const ok = run(minimal());
  assert.equal(ok.ok, true);
  assert.ok(Object.isFrozen(ok.config) && Object.isFrozen(ok.resolution));
  assert.throws(() => { ok.config.project.id = 'changed'; }, TypeError);
  assert.equal(ok.config.project.id, 'demo');
  const failed = run(mut(c => { c.project.id = 7; }, minimal()));
  assert.equal(failed.ok, false);
  assert.equal(failed.config, null);
  assert.equal(failed.resolution, null);
});

test('AC-1 the loader accepts deeply frozen caller inputs (it never mutates them)', () => {
  const task = makeTask(ROOT);
  const overrides = [user(task, '/concurrency/max_implementers', 1)];
  const deepFreeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };
  const options = deepFreeze({ repositoryRoot: ROOT, platform: 'linux', machineLocal: { flags: { '--data-dir': '/flag/audit' }, env: { DAYFLOW_AUDIT_HOME: '/env/audit' }, file: { entries: [{ pointer: '/machine/claude_executable', value: '/usr/bin/claude' }] }, defaults: { '/machine/audit_data_dir': '/default/audit' } }, task: taskOptions(task, overrides) });
  writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), json(minimal()));
  const result = loadConfig({ ...options, git: fakeGit() });
  assert.equal(result.ok, true, result.diagnostics.map(d => d.message).join('\n'));
});

test('AC-1 process.env, platform and the working directory never decide configuration values', () => {
  const canary = process.platform === 'win32' ? 'C:\\canary-process-env\\audit' : '/canary-process-env/audit';
  withProcessEnv({ DAYFLOW_AUDIT_HOME: canary, DAYFLOW_COLLECTOR_HOME: canary, KORDRUN_AUDIT_HOME: canary, KORDRUN_COLLECTOR_HOME: canary, KORDRUN_CLAUDE_EXECUTABLE: canary, DAYFLOW_CLAUDE_BIN: canary, CLAUDE_CODE_EFFORT_LEVEL: 'max' }, () => {
    const result = good(minimal(), { platform: process.platform === 'win32' ? 'linux' : 'windows' });
    assert.equal(result.config.machine.audit_data_dir, null);
    assert.equal(result.config.machine.collector_install_dir, null);
    assert.equal(result.config.machine.claude_executable, null);
    assert.ok(!JSON.stringify(result).includes('canary-process-env'));
    const injected = good(minimal(), { machineLocal: { env: { DAYFLOW_AUDIT_HOME: '/explicit/audit' } } });
    assert.equal(injected.config.machine.audit_data_dir, '/explicit/audit');
  });
});

// A copy of the three modules, the defaults and the schema in a temporary package layout, so shipped data can be
// corrupted without touching the repository (AC-1 ERR_KORDRUN_DEFAULTS_INVALID, AC-4 keyword allowlist).
function packageCopy(owner, { defaults, schema, version = '9.9.9-copy' } = {}) {
  const dir = tempDir(owner, 'kordrun-config-pkg-');
  const copy = (from, to) => { mkdirSync(dirname(join(dir, to)), { recursive: true }); copyFileSync(join(REPO, from), join(dir, to)); };
  for (const name of ['config-json.mjs', 'config-schema.mjs', 'config-loader.mjs', 'config-defaults.v1.json']) copy('tools/workflow/' + name, 'tools/workflow/' + name);
  copy('docs/workflow-config/project-config.v1.schema.json', 'docs/workflow-config/project-config.v1.schema.json');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'kordrun', version, type: 'module', private: true }));
  if (defaults !== undefined) writeFileSync(join(dir, 'tools/workflow/config-defaults.v1.json'), defaults(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'), 'utf8')));
  if (schema !== undefined) writeFileSync(join(dir, 'docs/workflow-config/project-config.v1.schema.json'), schema(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'), 'utf8')));
  return pathToFileURL(join(dir, 'tools/workflow/config-loader.mjs')).href;
}

async function useCopy(url) {
  put(ROOT, PROJECT_CONFIG_FILE, json(minimal()));
  const module = await import(url);
  return module.loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit() });
}

test('AC-1 the package copy used for corruption tests works unmodified and reads its own package.json', async t => {
  const result = await useCopy(packageCopy(t));
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
  assert.equal(result.resolution.shared_defaults.label, 'shared:9.9.9-copy');
});

test('AC-1 / AC-4 invalid shipped defaults or schema throw ERR_KORDRUN_DEFAULTS_INVALID', async t => {
  const schemaWith = edit => text => JSON.stringify(edit(JSON.parse(text)), null, 2);
  const cases = {
    'defaults file is not JSON': { defaults: () => '{' },
    'defaults file is empty': { defaults: () => '' },
    'schema file is not JSON': { schema: () => '{' },
    'schema uses an unsupported keyword (format)': { schema: schemaWith(s => { s.properties.project.properties.name.format = 'email'; return s; }) },
    'schema uses an unsupported keyword (if)': { schema: schemaWith(s => { s.if = { type: 'object' }; return s; }) },
    'schema uses an unsupported keyword (oneOf)': { schema: schemaWith(s => { s.properties.repository.properties.slug = { oneOf: [{ type: 'string' }] }; return s; }) },
    'schema uses a remote $ref': { schema: schemaWith(s => { s.properties.project.properties.name = { $ref: 'https://example.invalid/x.json' }; return s; }) },
    'schema has a dangling local $ref': { schema: schemaWith(s => { s.properties.project.properties.name = { $ref: '#/$defs/missing' }; return s; }) }
  };
  for (const [name, mutation] of Object.entries(cases)) {
    let error;
    try { await useCopy(packageCopy(t, mutation)); } catch (caught) { error = caught; }
    assert.ok(error, name + ': must throw');
    assert.equal(error.code, 'ERR_KORDRUN_DEFAULTS_INVALID', `${name}: ${error.code} ${error.message}`);
  }
});

// ---------------------------------------------------------------------------------------------------------
// AC-2 Reading, decoding and parsing the project file
// ---------------------------------------------------------------------------------------------------------

function freshRoot(t) { return tempDir(t, 'kordrun-config-file-'); }
const padded = (size, config = minimal()) => {
  const body = Buffer.from(json(config));
  return Buffer.concat([body, Buffer.alloc(size - body.length, 0x20)]);
};

test('D-05 a missing project file is the only diagnostic, with the documented fix', t => {
  const root = freshRoot(t);
  const result = loadConfig({ repositoryRoot: root, platform: 'linux', git: fakeGit() });
  assertResult(result);
  assert.equal(result.diagnostics.length, 1);
  const d = expectDiagnostic(result, { code: 'file.missing', source: LABEL, contains: ['kordrun.config.json', 'fix create kordrun.config.json at the repository root'] });
  assert.equal(d.layer, 'project');
  assert.ok(!d.message.includes(root), 'no absolute path in diagnostics');
});

test('D-l a directory, a link or an oversized file is the sole file.invalid diagnostic with a detail', t => {
  const directory = freshRoot(t);
  mkdirSync(join(directory, PROJECT_CONFIG_FILE));
  const asDirectory = loadConfig({ repositoryRoot: directory, platform: 'linux', git: fakeGit() });
  assertResult(asDirectory);
  assert.equal(asDirectory.diagnostics.length, 1);
  expectDiagnostic(asDirectory, { code: 'file.invalid', detail: 'not-regular', source: LABEL });

  const big = freshRoot(t);
  const huge = run(padded(1024 * 1024 + 1), { root: big });
  assert.equal(huge.diagnostics.length, 1);
  expectDiagnostic(huge, { code: 'file.invalid', detail: 'too-large', source: LABEL });

  const link = freshRoot(t);
  put(link, 'real.json', json(minimal()));
  const linked = tryLink(join(link, 'real.json'), join(link, PROJECT_CONFIG_FILE), 'file');
  if (linked.ok) {
    const viaLink = loadConfig({ repositoryRoot: link, platform: 'linux', git: fakeGit() });
    assertResult(viaLink);
    expectDiagnostic(viaLink, { code: 'file.invalid', detail: 'not-regular', source: LABEL });
  } else t.diagnostic('file symlink case skipped: ' + linked.reason);
});

test('D-l a file of exactly 1 MiB still loads', t => {
  const result = good(padded(1024 * 1024), { root: freshRoot(t) });
  assert.equal(result.config.project.id, 'demo');
});

test('D-03 a leading BOM and CRLF line endings load; the source hash keeps the BOM and ignores CRLF', t => {
  const root = freshRoot(t);
  const lf = Buffer.from(json(minimal()));
  const crlf = Buffer.from(json(minimal()).replace(/\n/g, '\r\n'));
  const bom = Buffer.concat([BOM, crlf]);
  const hashes = {};
  for (const [name, bytes] of Object.entries({ lf, crlf, bom })) {
    const result = good(bytes, { root });
    hashes[name] = result.resolution.sources.find(source => source.layer === 'project').sha256;
  }
  assert.equal(hashes.lf, hashes.crlf, 'CRLF and LF hash identically');
  assert.notEqual(hashes.bom, hashes.lf, 'the BOM is part of the hash');
  assert.equal(hashes.lf, lfHash(lf));
  assert.equal(hashes.bom, lfHash(bom));
  assert.equal(hashes.bom, sourceHash(bom));
});

test('D-02 invalid UTF-8 reports parse diagnostics only', t => {
  const bytes = Buffer.concat([Buffer.from('{"schema_version":1,"project":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]);
  const result = run(bytes, { root: freshRoot(t) });
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.every(d => d.code.startsWith('parse.')));
  expectDiagnostic(result, { code: 'parse.utf8', source: LABEL });
});

const PARSE_CASES = [
  ['trailing comma', '{"schema_version":1,}', 'parse.syntax'],
  ['line comment', '{"schema_version":1} // c', 'parse.syntax', '$comment'],
  ['block comment', '{/* c */"schema_version":1}', 'parse.syntax', '$comment'],
  ['empty file', '', 'parse.syntax'],
  ['whitespace-only file', ' \n\t\r\n', 'parse.syntax'],
  ['NaN', '{"schema_version":NaN}', 'parse.syntax'],
  ['single quotes', "{'schema_version':1}", 'parse.syntax'],
  ['unterminated object', '{"schema_version":1', 'parse.syntax'],
  ['second BOM', Buffer.concat([BOM, BOM, Buffer.from('{}')]), 'parse.syntax']
];
for (const [name, text, code, fix] of PARSE_CASES) {
  test(`D-02 ${name} gives parse diagnostics only, with line and column`, t => {
    const result = run(text, { root: freshRoot(t), machineLocal: { env: { DAYFLOW_AUDIT_HOME: 'relative-audit' } } });
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.every(d => d.code.startsWith('parse.')), 'later phases must not run: ' + messages(result).join(' | '));
    const d = expectDiagnostic(result, { code, source: LABEL });
    assert.match(d.message, /line \d+, column \d+/);
    if (fix) assert.ok(d.message.includes(fix), d.message);
  });
}

for (const [name, text] of [['array', '[]'], ['null', 'null'], ['string', '"x"'], ['number', '5'], ['boolean', 'true']]) {
  test(`D-02 a root ${name} gives parse.root-type at /`, t => {
    const result = run(text, { root: freshRoot(t) });
    assert.equal(result.diagnostics.length, 1);
    const d = expectDiagnostic(result, { code: 'parse.root-type', source: LABEL });
    assert.ok(d.message.startsWith('kordrun.config.json:/: '), d.message);
  });
}

test('D-04 duplicate keys at any depth, including two command IDs, give parse diagnostics only', t => {
  const root = freshRoot(t);
  const cases = [
    ['root', '{"schema_version":1,"schema_version":1,"project":{"id":"a","name":"A"},"repository":{"host":"github","slug":"o/a","default_branch":"main"},"tasks":{"root":"docs/tasks"}}', '/schema_version', 'schema_version'],
    ['nested', '{"schema_version":1,"project":{"id":"a","id":"b","name":"A"}}', '/project/id', 'id'],
    ['command ids', '{"schema_version":1,"commands":{"build":{"argv":["a"]},"build":{"argv":["b"]}}}', '/commands/build', 'build'],
    ['array element', '{"schema_version":1,"docs":[{"path":"a","path":"b","when":"always"}]}', '/docs/0/path', 'path']
  ];
  for (const [name, text, pointer, key] of cases) {
    const result = run(text, { root });
    assert.ok(result.diagnostics.every(d => d.code.startsWith('parse.')), name);
    const d = expectDiagnostic(result, { code: 'parse.duplicate-key', pointer, source: LABEL, contains: [key, pointer] });
    assert.equal(d.layer, 'project');
  }
});

test('AC-2 a missing project file for an unsupported platform still reports only the platform (D-j)', t => {
  const result = loadConfig({ repositoryRoot: freshRoot(t), platform: 'freebsd', git: fakeGit() });
  assertResult(result);
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, 'platform.unsupported');
});

test('D-t __proto__ is an unknown key in closed objects and cannot pollute prototypes', () => {
  const text = json(minimal()).replace('"schema_version": 1,', '"schema_version": 1,\n  "__proto__": {"polluted": true},');
  const result = run(text);
  expectDiagnostic(result, { code: 'schema.unknown-key', pointer: '/__proto__', source: LABEL, contains: "unknown key '__proto__'" });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('D-t prototype-named keys: constructor is a valid command ID, never an own-property accident', () => {
  const result = good(withCommands({ constructor: { argv: ['node', 'a'] } }));
  assert.ok(Object.hasOwn(result.config.commands, 'constructor'));
  assert.ok(Object.hasOwn(result.config.resolved_commands, 'constructor'));
  assert.deepEqual([...result.config.resolved_commands.constructor.argv], ['node', 'a']);
  assert.equal(Object.hasOwn(good(minimal()).config.resolved_commands, 'constructor'), false);
});

test('D-t a rule that names the command constructor without defining it is a reference error (own properties only)', () => {
  bad({ ...minimal(), verification: { rules: [{ id: 'r', applies_when: 'always', commands: ['constructor'] }] } },
    { code: 'cross.unknown-command', pointer: '/verification/rules/0/commands/0', source: LABEL });
  const task = makeTask(ROOT);
  const options = { task: taskOptions(task, [user(task, '/task/extra_verification', ['constructor'])]) };
  bad(minimal(), { code: 'cross.unknown-command', pointer: '/task/extra_verification/0' }, options);
  assert.equal(good(withCommands({ constructor: { argv: ['x'] } }), options).config.task.extra_verification[0], 'constructor');
});

test('D-t agents.profiles.constructor is an unknown key and commands.__proto__ fails the ID pattern', () => {
  bad({ ...minimal(), agents: { profiles: { constructor: { max_turns: 5 } } } }, { code: 'schema.unknown-key', pointer: '/agents/profiles/constructor', source: LABEL });
  const text = json(withCommands({})).replace('"commands": {}', '"commands": {"__proto__": {"argv": ["x"]}}');
  assert.ok(text.includes('__proto__'));
  bad(text, { code: 'schema.property-name', pointer: '/commands/__proto__', source: LABEL });
  assert.equal({}.argv, undefined);
});

// ---------------------------------------------------------------------------------------------------------
// AC-3 Version
// ---------------------------------------------------------------------------------------------------------

const NOISE = { project: { id: 'Bad Id', name: '' }, bogus: true };

test('R-01 a missing schema_version is the sole diagnostic', () => {
  const config = { ...minimal(), ...NOISE };
  delete config.schema_version;
  const result = run(config);
  assert.equal(result.diagnostics.length, 1);
  const d = expectDiagnostic(result, { code: 'version.missing', pointer: '/schema_version', source: LABEL, contains: ['fix add "schema_version": 1'] });
  assert.ok(d.message.startsWith('kordrun.config.json:/schema_version: '));
});

for (const [id, literal] of [['R-02a', '"1"'], ['R-02b', '1.5'], ['R-02c', 'null'], ['R-02d', 'true']]) {
  test(`${id} schema_version ${literal} is rejected as a non-integer without coercion`, () => {
    const text = JSON.stringify({ ...minimal(), ...NOISE }).replace('"schema_version":1', `"schema_version":${literal}`);
    const result = run(text);
    assert.equal(result.diagnostics.length, 1, messages(result).join(' | '));
    expectDiagnostic(result, { code: 'version.type', pointer: '/schema_version', source: LABEL, contains: ['expected integer', 'no coercion'] });
  });
}

for (const [id, literal] of [['R-03a', '4'], ['R-03b', '0'], ['R-03c', '-1']]) {
  test(`${id} schema_version ${literal} is unsupported; no migration is guessed`, () => {
    const text = JSON.stringify({ ...minimal(), ...NOISE }).replace('"schema_version":1', `"schema_version":${literal}`);
    const result = run(text);
    assert.equal(result.diagnostics.length, 1, 'R-04: other invalid fields are not validated');
    expectDiagnostic(result, { code: 'version.unsupported', pointer: '/schema_version', source: LABEL, contains: ['unsupported', 'supported: 1, 2, 3', 'no migration', 'fix use a workflow package that supports it'] });
  });
}

test('R-05 the JSON text 1.0 is the integer 1', () => {
  const result = good(json(minimal()).replace('"schema_version": 1', '"schema_version": 1.0'));
  assert.equal(result.config.schema_version, 1);
  assert.equal(result.resolution.schema_version, 1);
});

test('V-04 $comment in every object and a top-level $schema are accepted and ignored', () => {
  const annotate = value => {
    if (Array.isArray(value)) value.forEach(annotate);
    else if (value && typeof value === 'object') { for (const child of Object.values(value)) annotate(child); value.$comment = 'note'; }
  };
  const config = clone(DAYFLOW);
  annotate(config);
  config.$schema = 'https://json-schema.org/draft/2020-12/schema';
  const result = good(config);
  assert.equal(result.warnings.length, 0);
  assert.deepEqual(Object.keys(result.config.resolved_commands).sort(), Object.keys(DAYFLOW.commands).filter(key => key !== '$comment').sort());
});

// ---------------------------------------------------------------------------------------------------------
// AC-4 Schema-driven validation (table-driven, fake git)
// ---------------------------------------------------------------------------------------------------------

test('V-03 / V-11 the minimal configuration is valid and every shared default is applied', () => {
  const result = good(minimal());
  const { config } = result;
  assert.equal(config.platform, 'linux');
  assert.equal(config.schema_version, 1);
  assert.equal(config.project.id, 'demo');
  assert.equal(config.repository.remote, 'origin');
  assert.deepEqual([...config.repository.protected_branches], []);
  assert.equal(config.tasks.branch_prefixes.feature, 'feat/');
  assert.equal(config.tasks.branch_prefixes.bug, 'bug/');
  assert.equal(config.tasks.new_task.base, 'origin/main');
  assert.deepEqual({ ...config.concurrency }, { max_active_agents: 3, max_implementers: 2 });
  assert.equal(config.task.delivery_mode, 'pull-request');
  assert.deepEqual({ ...config.commands }, {});
  assert.deepEqual({ ...config.resolved_commands }, {});
  assert.deepEqual([...config.verification.rules], []);
  assert.deepEqual([...config.manual_acceptance], []);
  assert.deepEqual([...config.docs], []);
  assert.equal(config.ci, null);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(Object.keys(config.agents.profiles).sort(), ['bug-investigator', 'code-reviewer', 'docs-updater', 'implementer', 'plan-critic', 'planner', 'test-writer']);
});

test('V-10 stating the defaults explicitly changes nothing', () => {
  const explicit = { ...minimal(), repository: { ...minimal().repository, remote: 'origin', protected_branches: [] }, tasks: { root: 'docs/tasks', branch_prefixes: { feature: 'feat/', bug: 'bug/' } } };
  const a = good(minimal()).config;
  const b = good(explicit).config;
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

test('V-05 / V-06 a literal glob-looking argv element and a review-only rule are valid', () => {
  const config = { ...withCommands({ run: { argv: ['./gradlew', 'app.dayflow.task.* extra'] } }), verification: { rules: [{ id: 'review-only', applies_when: 'Prose only', commands: [] }] } };
  const result = good(config);
  assert.deepEqual([...result.config.resolved_commands.run.argv], ['./gradlew', 'app.dayflow.task.* extra']);
  assert.deepEqual([...result.config.verification.rules[0].commands], []);
});

const REQUIRED = ['schema.required', 'schema.any-of-required'];
const row = (id, name, mutator, spec, base) => ({ id, name, mutator, spec, base });

const SCHEMA_ROWS = [
  row('S-01a', 'missing project.id', c => { delete c.project.id; }, { code: REQUIRED, pointer: ['/project/id', '/project'], contains: 'required' }),
  row('S-01b', 'missing repository.default_branch', c => { delete c.repository.default_branch; }, { code: REQUIRED, pointer: ['/repository/default_branch', '/repository'], contains: 'required' }),
  row('S-01c', 'missing tasks.root', c => { delete c.tasks.root; }, { code: REQUIRED, pointer: ['/tasks/root', '/tasks'], contains: 'required' }),
  row('S-01d', 'missing repository', c => { delete c.repository; }, { code: REQUIRED, pointer: ['/repository', ''], contains: 'required' }),
  row('S-01e', 'missing project.name', c => { delete c.project.name; }, { code: REQUIRED, pointer: ['/project/name', '/project'], contains: 'required' }),
  row('S-01f', 'missing repository.host', c => { delete c.repository.host; }, { code: REQUIRED, pointer: ['/repository/host', '/repository'], contains: 'required' }),
  row('S-01g', 'missing repository.slug', c => { delete c.repository.slug; }, { code: REQUIRED, pointer: ['/repository/slug', '/repository'], contains: 'required' }),
  row('S-01h', 'missing manual_acceptance[0].requirement', c => { delete c.manual_acceptance[0].requirement; }, { code: REQUIRED, pointer: ['/manual_acceptance/0/requirement', '/manual_acceptance/0'], contains: 'required' }),
  row('S-01i', 'missing rule applies_when', c => { delete c.verification.rules[0].applies_when; }, { code: REQUIRED, pointer: ['/verification/rules/0/applies_when', '/verification/rules/0'], contains: 'required' }),
  row('S-01j', 'command with neither argv nor platforms', c => { c.commands['android-build'] = { description: 'x' }; }, { code: 'schema.any-of-required', pointer: '/commands/android-build', contains: ['at least one of', 'argv', 'platforms'] }),
  row('S-01k', 'platforms: {}', c => { c.commands['android-build'].platforms = {}; }, { code: 'schema.any-of-required', pointer: '/commands/android-build/platforms', contains: ['at least one of', 'windows', 'linux'] }),
  row('S-01l', 'platform variant {}', c => { c.commands['android-build'].platforms.windows = {}; }, { code: 'schema.any-of-required', pointer: '/commands/android-build/platforms/windows', contains: ['at least one of', 'argv', 'cwd'] }),
  row('S-01m', 'role profile {}', c => { c.agents.profiles.planner = {}; }, { code: 'schema.any-of-required', pointer: '/agents/profiles/planner', contains: ['at least one of', 'model', 'effort', 'max_turns'] }),
  row('S-01n', 'verification: {}', c => { c.verification = {}; }, { code: REQUIRED, pointer: ['/verification/rules', '/verification'], contains: 'required' }),
  row('S-01o', 'ci: {}', c => { c.ci = {}; }, { code: REQUIRED, pointer: ['/ci/required_checks', '/ci'], contains: 'required' }),

  row('S-02a', 'max_active_agents "3"', c => { c.concurrency.max_active_agents = '3'; }, { code: 'schema.type', pointer: '/concurrency/max_active_agents', contains: 'expected integer' }),
  row('S-02b', 'argv as a string', c => { c.commands['workflow-validate'].argv = 'node x'; }, { code: 'schema.type', pointer: '/commands/workflow-validate/argv', contains: 'expected array' }),
  row('S-02c', 'required_checks as a string', c => { c.ci.required_checks = 'x'; }, { code: 'schema.type', pointer: '/ci/required_checks', contains: 'expected array' }),
  row('S-02d', 'docs[0].when 5', c => { c.docs[0].when = 5; }, { code: 'schema.type', pointer: '/docs/0/when', contains: 'expected string' }),
  row('S-02e', 'extra_args "false"', c => { c.commands['android-host-tests'].extra_args = 'false'; }, { code: 'schema.type', pointer: '/commands/android-host-tests/extra_args', contains: 'expected boolean' }),
  row('S-02f', 'protected_branches null', c => { c.repository.protected_branches = null; }, { code: 'schema.type', pointer: '/repository/protected_branches', contains: 'null is invalid' }),
  row('S-02g', 'project.id 7', c => { c.project.id = 7; }, { code: 'schema.type', pointer: '/project/id', contains: 'expected string' }),
  row('S-02h', '$comment 5', c => { c.$comment = 5; }, { code: 'schema.type', pointer: '/$comment', contains: 'expected string' }),
  row('S-02i', 'max_turns "30"', c => { c.agents.profiles.planner.max_turns = '30'; }, { code: 'schema.type', pointer: '/agents/profiles/planner/max_turns', contains: 'expected integer' }),
  row('S-02j', 'argv element 5', c => { c.commands['workflow-validate'].argv[1] = 5; }, { code: 'schema.type', pointer: '/commands/workflow-validate/argv/1', contains: 'expected string' }),
  row('S-02k', 'command entry a string', c => { c.commands['android-build'] = 'x'; }, { code: 'schema.type', pointer: '/commands/android-build', contains: 'expected object' }),

  row('S-03a', 'top-level delivery (task-only)', c => { c.delivery = 'local-commit'; }, { code: 'schema.unknown-key', pointer: '/delivery', contains: ["unknown key 'delivery'", 'task-only user instruction (/task/delivery_mode)'] }),
  row('S-03b', 'repository.hostt', c => { c.repository.hostt = 'x'; }, { code: 'schema.unknown-key', pointer: '/repository/hostt', contains: "unknown key 'hostt'" }),
  row('S-03c', 'unknown role under agents.profiles', c => { c.agents.profiles.reviewer = { model: 'opus' }; }, { code: 'schema.unknown-key', pointer: '/agents/profiles/reviewer', contains: "unknown key 'reviewer'" }),
  row('S-03d', 'platforms.macos', c => { c.commands['android-build'].platforms.macos = { argv: ['x'] }; }, { code: 'schema.unknown-key', pointer: '/commands/android-build/platforms/macos', contains: "unknown key 'macos'" }),
  row('S-03e', '$comments', c => { c.$comments = 'x'; }, { code: 'schema.unknown-key', pointer: '/$comments', contains: "unknown key '$comments'" }),
  row('S-03f', 'manual_acceptance[0].blocks_ready', c => { c.manual_acceptance[0].blocks_ready = false; }, { code: 'schema.unknown-key', pointer: '/manual_acceptance/0/blocks_ready', contains: "unknown key 'blocks_ready'" }),
  row('S-03h', 'command key shell', c => { c.commands['android-build'].shell = 'bash'; }, { code: 'schema.unknown-key', pointer: '/commands/android-build/shell', contains: "unknown key 'shell'" }),

  row('S-04a', 'repository.host gitlab', c => { c.repository.host = 'gitlab'; }, { code: 'schema.enum', pointer: '/repository/host', contains: 'github' }),
  row('S-04b', 'effort extreme', c => { c.agents.profiles.planner.effort = 'extreme'; }, { code: 'schema.enum', pointer: '/agents/profiles/planner/effort', contains: 'low, medium, high, xhigh, max' }),

  row('S-05a', 'max_active_agents 4', c => { c.concurrency.max_active_agents = 4; }, { code: 'schema.maximum', pointer: '/concurrency/max_active_agents', contains: 'at most 3' }),
  row('S-05b', 'max_active_agents 0', c => { c.concurrency.max_active_agents = 0; }, { code: 'schema.minimum', pointer: '/concurrency/max_active_agents', contains: 'at least 1' }),
  row('S-05c', 'max_implementers 3', c => { c.concurrency.max_implementers = 3; }, { code: 'schema.maximum', pointer: '/concurrency/max_implementers', contains: 'at most 2' }),
  row('S-05d', 'max_implementers 0', c => { c.concurrency.max_implementers = 0; }, { code: 'schema.minimum', pointer: '/concurrency/max_implementers', contains: 'at least 1' }),
  row('S-05e', 'max_turns 0', c => { c.agents.profiles.planner.max_turns = 0; }, { code: 'schema.minimum', pointer: '/agents/profiles/planner/max_turns', contains: 'at least 1' }),
  row('S-05f', 'required_checks []', c => { c.ci.required_checks = []; }, { code: 'schema.min-items', pointer: '/ci/required_checks', contains: 'non-empty' }),
  row('S-05g', 'duplicate check name', c => { c.ci.required_checks = ['A', 'A']; }, { code: 'schema.unique-items', pointer: ['/ci/required_checks', '/ci/required_checks/1'], contains: 'unique' }),
  row('S-05i', 'argv []', c => { c.commands['workflow-validate'].argv = []; }, { code: 'schema.min-items', pointer: '/commands/workflow-validate/argv', contains: 'non-empty' }),
  row('S-05j', 'project.name ""', c => { c.project.name = ''; }, { code: 'schema.min-length', pointer: '/project/name', contains: 'non-empty' }),
  row('S-05k', 'required_checks element ""', c => { c.ci.required_checks = ['']; }, { code: ['schema.pattern', 'schema.min-length'], pointer: '/ci/required_checks/0' }),

  ...['Gradle', '$gradle', '1abc', 'a--b', 'a-'].map((key, index) => row('S-06' + 'abcde'[index], `command id ${key}`, c => { c.commands[key] = { argv: ['node', 'x'] }; }, { code: 'schema.property-name', pointer: '/commands/' + key, contains: 'ID' })),
  row('S-06f', '$comment as a command with an object value', c => { c.commands.$comment = { argv: ['x'] }; }, { code: 'schema.type', pointer: '/commands/$comment', contains: 'expected string' }),
  row('S-06g', 'project.id Dayflow_App', c => { c.project.id = 'Dayflow_App'; }, { code: 'schema.pattern', pointer: '/project/id' }),
  row('S-06h', 'project.id -dayflow', c => { c.project.id = '-dayflow'; }, { code: 'schema.pattern', pointer: '/project/id' }),
  row('S-06i', 'rule id Bad', c => { c.verification.rules[0].id = 'Bad'; }, { code: 'schema.pattern', pointer: '/verification/rules/0/id', contains: 'ID' }),
  row('S-06j', 'manual id UI', c => { c.manual_acceptance[0].id = 'UI'; }, { code: 'schema.pattern', pointer: '/manual_acceptance/0/id', contains: 'ID' }),

  row('S-09a', 'slug without owner/name', c => { c.repository.slug = 'noslash'; }, { code: 'schema.pattern', pointer: '/repository/slug', contains: 'owner/name' }),
  row('S-09b', 'remote with a space', c => { c.repository.remote = 'a b'; }, { code: 'schema.pattern', pointer: '/repository/remote' }),
  row('S-09c', 'default_branch a..b', c => { c.repository.default_branch = 'a..b'; }, { code: 'schema.pattern', pointer: '/repository/default_branch', contains: 'branch name' }),
  row('S-09d', "prefix without '/'", c => { c.tasks.branch_prefixes.bug = 'bug'; }, { code: 'schema.pattern', pointer: '/tasks/branch_prefixes/bug', contains: "prefix ending in '/'" }),
  row('S-09e', 'check name with a leading space', c => { c.ci.required_checks[0] = ' Android checks'; }, { code: 'schema.pattern', pointer: '/ci/required_checks/0' }),
  row('S-09f', 'model with a space and punctuation', c => { c.agents.profiles.planner.model = 'bad model!'; }, { code: 'schema.pattern', pointer: '/agents/profiles/planner/model', contains: 'model name' }),
  row('S-09g', 'exclusive_group Gradle Group', c => { c.commands['android-build'].exclusive_group = 'Gradle Group'; }, { code: 'schema.pattern', pointer: '/commands/android-build/exclusive_group', contains: 'ID' }),
  row('S-09h', 'rule commands with a duplicate', c => { c.verification.rules[0].commands = ['android-host-tests', 'android-host-tests']; }, { code: 'schema.unique-items', pointer: ['/verification/rules/0/commands', '/verification/rules/0/commands/1'], contains: 'unique' }),

  row('K-04', 'a token key under repository (key name only, never a value)', c => { c.repository.token = 'canary-secret-value-123'; }, { code: 'schema.unknown-key', pointer: '/repository/token', contains: "unknown key 'token'", excludes: 'canary-secret-value-123' }),
  row('G-01a', 'top-level permissions', c => { c.permissions = { allow: ['Bash(*)'] }; }, { code: 'schema.unknown-key', pointer: '/permissions', contains: "unknown key 'permissions'" }),
  row('G-01b', 'command key allowed_tools', c => { c.commands['android-build'].allowed_tools = ['Bash']; }, { code: 'schema.unknown-key', pointer: '/commands/android-build/allowed_tools', contains: 'configuration grants no permission' }),
  row('G-02a', 'top-level merge', c => { c.merge = true; }, { code: 'schema.unknown-key', pointer: '/merge', contains: "unknown key 'merge'" }),
  row('G-02b', 'top-level skip_review', c => { c.skip_review = true; }, { code: 'schema.unknown-key', pointer: '/skip_review' }),
  row('G-02c', 'top-level critique false', c => { c.critique = false; }, { code: 'schema.unknown-key', pointer: '/critique' }),
  row('O-02a', 'project file sets a machine-local audit directory', c => { c.machine = { audit_data_dir: '/x' }; }, { code: 'schema.unknown-key', pointer: '/machine' }),
  row('O-02b', 'project file sets claude_executable at the top level', c => { c.claude_executable = '/x'; }, { code: 'schema.unknown-key', pointer: '/claude_executable' }),
  row('O-02c', 'project file sets audit_data_dir under tasks', c => { c.tasks.audit_data_dir = '/x'; }, { code: 'schema.unknown-key', pointer: '/tasks/audit_data_dir' }),

  ...[
    ['$schema', c => { c.$schema = null; }, '/$schema'],
    ['tasks', c => { c.tasks = null; }, '/tasks'],
    ['ci', c => { c.ci = null; }, '/ci'],
    ['docs', c => { c.docs = null; }, '/docs'],
    ['max_implementers', c => { c.concurrency.max_implementers = null; }, '/concurrency/max_implementers'],
    ['cwd', c => { c.commands['android-build'].cwd = null; }, '/commands/android-build/cwd'],
    ['exclusive_group', c => { c.commands['android-build'].exclusive_group = null; }, '/commands/android-build/exclusive_group'],
    ['profile model', c => { c.agents.profiles.planner.model = null; }, '/agents/profiles/planner/model']
  ].map(([name, mutator, pointer], index) => row('O-04-project-' + (index + 1), `null for ${name} is invalid (no deletion marker)`, mutator, { pointer, contains: 'null is invalid' }))
];

for (const { id, name, mutator, spec, base } of SCHEMA_ROWS) {
  test(`${id} ${name}`, () => {
    const d = bad(mut(mutator, base), { source: LABEL, ...spec });
    assert.equal(d.layer, 'project');
    assert.ok(d.message.startsWith(`${LABEL}:`), d.message);
  });
}

test('S-07 duplicate rule IDs and duplicate manual IDs are reported at the second occurrence naming both', () => {
  let d = bad(mut(c => { c.verification.rules[1].id = c.verification.rules[0].id; }), { code: 'id.duplicate', source: LABEL, pointer: ['/verification/rules/1/id', '/verification/rules/1'] });
  assert.ok(d.message.includes('/verification/rules/0') && d.message.includes('/verification/rules/1'), d.message);
  assert.ok(d.related.some(related => related.pointer.startsWith('/verification/rules/0')), JSON.stringify(d.related));
  d = bad(mut(c => { c.manual_acceptance.push({ ...c.manual_acceptance[0] }); }), { code: 'id.duplicate', source: LABEL, pointer: ['/manual_acceptance/1/id', '/manual_acceptance/1'] });
  assert.ok(d.message.includes('/manual_acceptance/0') && d.message.includes('/manual_acceptance/1'), d.message);
});

test('S-07 the same ID in different lists is not a duplicate', () => {
  good(mut(c => { c.manual_acceptance[0].id = c.verification.rules[0].id; }));
});

test('S-08 a scratch_dir that git does not ignore is an error; the probe is the documented allowlisted call', () => {
  const git = fakeGit({ ignored: [] });
  const d = bad(DAYFLOW, { code: 'scratch.not-ignored', pointer: '/tasks/scratch_dir', source: LABEL, contains: 'fix add it to .gitignore or use an ignored directory' }, { git });
  assert.equal(d.layer, 'project');
  assert.ok(git.keys().includes('check-ignore --quiet --no-index -- .dayflow/kordrun-probe'), git.keys().join('\n'));
  assertGitAllowlisted(git);
  const ignored = fakeGit({ ignored: ['.dayflow'] });
  good(DAYFLOW, { git: ignored });
  assert.ok(ignored.keys().includes('check-ignore --quiet --no-index -- .dayflow/kordrun-probe'));
  const none = fakeGit();
  good(minimal(), { git: none });
  assert.ok(none.keys().every(key => !key.startsWith('check-ignore')), 'no scratch_dir: nothing to probe');
});

test('D-f check-ignore or check-ref-format exiting with an unexpected status is git.unverifiable, never a pass', () => {
  bad(DAYFLOW, { code: 'git.unverifiable', source: LABEL }, { git: fakeGit({ ignored: SCRATCH, checkIgnoreStatus: 128 }) });
  bad(minimal(), { code: 'git.unverifiable' }, { git: fakeGit({ checkRefStatus: 129 }) });
});

const REF_ROWS = [
  ['default_branch a.lock', c => { c.repository.default_branch = 'a.lock'; }, '/repository/default_branch'],
  ['default_branch a//b', c => { c.repository.default_branch = 'a//b'; }, '/repository/default_branch'],
  ['default_branch with trailing slash', c => { c.repository.default_branch = 'a/'; }, '/repository/default_branch'],
  ['protected branch a.lock', c => { c.repository.protected_branches = ['ok', 'a.lock']; }, '/repository/protected_branches/1'],
  ['new_task.base a//b', c => { c.tasks.new_task.base = 'a//b'; }, '/tasks/new_task/base'],
  ['feature prefix whose first component ends in .lock', c => { c.tasks.branch_prefixes.feature = 'x.lock/'; }, '/tasks/branch_prefixes/feature']
];
REF_ROWS.forEach(([name, mutator, pointer], index) => test(`S-10${'abcdef'[index]} ${name} passes the schema but fails git check-ref-format`, () => {
  const git = fakeGit({ ignored: SCRATCH });
  bad(mut(mutator), { code: 'ref.format', pointer, source: LABEL, contains: 'git check-ref-format' }, { git });
  assert.ok(git.keys().some(key => key.startsWith('check-ref-format refs/heads/')));
  assertGitAllowlisted(git);
}));

test('S-10 valid branch names, prefixes and bases are accepted and checked in the refs/heads/<name> form', () => {
  const git = fakeGit({ ignored: SCRATCH });
  good(DAYFLOW, { git });
  const keys = git.keys();
  for (const name of ['main', 'origin/main', 'feat/x', 'bug/x']) assert.ok(keys.includes('check-ref-format refs/heads/' + name), name + '\n' + keys.join('\n'));
  assertGitAllowlisted(git);
});

test('S-11 a missing docs path or procedure is an error naming the pointer and the path', () => {
  let d = bad(mut(c => { c.docs[0].path = 'docs/none/missing.md'; }), { code: 'path.missing', pointer: '/docs/0/path', source: LABEL, contains: ['/docs/0/path', 'docs/none/missing.md'] });
  assert.equal(d.layer, 'project');
  d = bad(mut(c => { c.manual_acceptance[0].procedure = 'procedures/none.md'; }), { code: 'path.missing', pointer: '/manual_acceptance/0/procedure', source: LABEL, contains: ['/manual_acceptance/0/procedure', 'procedures/none.md'] });
});

test('S-11 a docs path or procedure that is a directory is path.not-file', () => {
  bad(mut(c => { c.docs[0].path = 'apps/mobile'; }), { code: 'path.not-file', pointer: '/docs/0/path', source: LABEL, contains: 'apps/mobile' });
  bad(mut(c => { c.manual_acceptance[0].procedure = 'apps'; }), { code: 'path.not-file', pointer: '/manual_acceptance/0/procedure', source: LABEL });
});

test('S-11 tasks.root and scratch_dir need not exist', () => {
  good(mut(c => { c.tasks.root = 'does/not/exist/yet'; c.tasks.scratch_dir = 'also/missing'; }, minimal()), { git: fakeGit({ ignored: ['also/missing'] }) });
});

// ---------------------------------------------------------------------------------------------------------
// AC-4 / AC-5 Path rules
// ---------------------------------------------------------------------------------------------------------

const ABSOLUTE = ['absolute or has a drive letter', 'fix use a repository-relative path'];
const rootRows = [
  ['P-01a', '/abs/path', ['absolute', 'drive-letter'], ABSOLUTE],
  ['P-01b', '//server/share', ['absolute', 'drive-letter'], ABSOLUTE],
  ['P-01c', 'C:\\x', ['absolute', 'drive-letter'], ABSOLUTE],
  ['P-01d', 'C:/x', ['absolute', 'drive-letter'], ABSOLUTE],
  ['P-01e', '\\\\server\\share', ['absolute', 'drive-letter'], ABSOLUTE],
  ['P-02a', 'docs\\tasks', 'backslash', ['backslash', 'fix use /']],
  ['P-03a', '..', 'dot-segment', [/path contains '\.\.?'/]],
  ['P-03b', 'a/../b', 'dot-segment', [/path contains '\.\.?'/]],
  ['P-03c', './../x', 'dot-segment', [/path contains '\.\.?'/]],
  ['P-03d', './apps/mobile', 'dot-segment', [/path contains '\.\.?'/]],
  ['P-03e', '.', 'dot-segment', [/path contains '\.\.?'/]],
  ['P-04a', '', 'empty', ['empty']],
  ['P-04b', 'a//b', 'empty-segment', ['empty']],
  ['P-05a', 'docs/', 'trailing-slash', ['trailing slash']],
  ['P-06a', 'a\u0001b', 'control-character', ['control character']],
  ['P-06b', 'a\nb', 'control-character', ['control character']],
  ['P-06c', 'a\u007fb', 'control-character', ['control character']]
];
for (const [id, value, detail, contains] of rootRows) {
  test(`${id} tasks.root ${JSON.stringify(value)} is a classified schema.pattern error`, () => {
    const d = bad(mut(c => { c.tasks.root = value; }, minimal()), { code: 'schema.pattern', pointer: '/tasks/root', source: LABEL, detail, contains: [...contains, 'expected a repository-relative POSIX path'] });
    if (value.length > 3 && !value.includes('\n')) assert.ok(!d.message.includes(value), 'the invalid value is described, not echoed: ' + d.message);
  });
}

test('P-07 each path-bearing field reports its own pointer', () => {
  bad(mut(c => { c.tasks.scratch_dir = 'C:\\canarydir'; }), { code: 'schema.pattern', pointer: '/tasks/scratch_dir', contains: ABSOLUTE });
  bad(mut(c => { c.commands['android-build'].cwd = '..'; }), { code: 'schema.pattern', pointer: '/commands/android-build/cwd', detail: 'dot-segment', contains: "path contains '..'" });
  bad(mut(c => { c.docs[0].path = '/etc/hosts'; }), { code: 'schema.pattern', pointer: '/docs/0/path', contains: ABSOLUTE });
  bad(mut(c => { c.manual_acceptance[0].procedure = '/etc/hosts'; }), { code: 'schema.pattern', pointer: '/manual_acceptance/0/procedure', contains: ABSOLUTE });
  bad(mut(c => { c.commands['android-build'].platforms.windows.cwd = '../x'; }), { code: 'schema.pattern', pointer: '/commands/android-build/platforms/windows/cwd', contains: "path contains '..'" });
});

test('P-09 cwd "." is the only permitted dot segment', () => {
  good(withCommands({ here: { argv: ['node', 'x'], cwd: '.' } }));
  bad(withCommands({ here: { argv: ['node', 'x'], cwd: './' } }), { code: 'schema.pattern', pointer: '/commands/here/cwd' });
});

const RULE_ROWS = [
  ['P-08a', 'docs:stream', 'colon', "path contains ':'"],
  ['P-08b', 'x/a:b', 'colon', "path contains ':'"],
  ['P-08c', 'dir.', 'trailing-dot-or-space', "path segment ends in '.' or a space"],
  ['P-08d', 'a/dir /b', 'trailing-dot-or-space', "path segment ends in '.' or a space"],
  ['P-08e', 'x/b ', 'trailing-dot-or-space', "path segment ends in '.' or a space"],
  ['P-08f', 'CON', 'reserved-name', 'path segment is a Windows reserved device name'],
  ['P-08g', 'nul.txt', 'reserved-name', 'path segment is a Windows reserved device name'],
  ['P-08h', 'x/com1', 'reserved-name', 'path segment is a Windows reserved device name'],
  ['P-08i', 'LPT9', 'reserved-name', 'path segment is a Windows reserved device name'],
  ['P-08j', 'Aux.log/y', 'reserved-name', 'path segment is a Windows reserved device name']
];
for (const platform of ['windows', 'linux']) {
  for (const [id, value, detail, problem] of RULE_ROWS) {
    test(`${id} ${JSON.stringify(value)} is rejected as path.rule on ${platform} (the schema accepts it)`, () => {
      bad(mut(c => { c.tasks.root = value; }, minimal()), { code: 'path.rule', pointer: '/tasks/root', source: LABEL, detail, contains: [problem, 'fix rename the path so it is valid on Windows and Linux'] }, { platform });
    });
  }
}

test('P-08 names that only look like reserved or special names are accepted', () => {
  for (const value of ['com0', 'console', 'nullx', 'conx.txt', 'lpt', 'a.b', '.hidden', '~/x']) good(mut(c => { c.tasks.root = value; }, minimal()));
});

test('P-08d a literal ~ directory is an ordinary repository path, never expanded', () => {
  put(ROOT, '~/x/notes.md');
  const result = good({ ...minimal(), docs: [{ path: '~/x/notes.md', when: 'always' }] });
  assert.equal(result.config.docs[0].path, '~/x/notes.md');
});

test('P-10 a junction or symlink leaving the repository is path.outside-repository', t => {
  const outside = tempDir(t, 'kordrun-config-outside-');
  put(outside, 'secret.md', 'outside\n');
  mkdirSync(join(outside, 'sub'), { recursive: true });
  const link = join(ROOT, 'escape-dir');
  const made = tryLink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  if (!made.ok) return t.skip(made.reason);
  const sample = { code: 'path.outside-repository', source: LABEL, contains: 'resolves outside the repository' };
  bad({ ...minimal(), docs: [{ path: 'escape-dir/secret.md', when: 'always' }] }, { ...sample, pointer: '/docs/0/path' });
  bad({ ...minimal(), tasks: { root: 'escape-dir/tasks-below-a-link' } }, { ...sample, pointer: '/tasks/root' });
  bad(withCommands({ run: { argv: ['node', 'x'], cwd: 'escape-dir/sub' } }), { ...sample, pointer: '/commands/run/cwd' });
  bad({ ...minimal(), manual_acceptance: [{ id: 'm', applies_when: 'x', requirement: 'y', procedure: 'escape-dir/secret.md' }] }, { ...sample, pointer: '/manual_acceptance/0/procedure' });
  bad({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: 'escape-dir/scratch' } }, { ...sample, pointer: '/tasks/scratch_dir' }, { git: fakeGit({ ignored: ['escape-dir/scratch'] }) });
});

test('P-10 a file symlink leaving the repository is path.outside-repository', t => {
  const outside = tempDir(t, 'kordrun-config-outside-');
  put(outside, 'secret.md', 'outside\n');
  const link = join(ROOT, 'escape-file.md');
  const made = tryLink(join(outside, 'secret.md'), link, 'file');
  if (!made.ok) return t.skip(made.reason);
  bad({ ...minimal(), docs: [{ path: 'escape-file.md', when: 'always' }] }, { code: 'path.outside-repository', pointer: '/docs/0/path', source: LABEL, contains: 'resolves outside the repository' });
});

test('P-10 a link that stays inside the repository is valid', t => {
  put(ROOT, 'real-docs/inside.md');
  const link = join(ROOT, 'inner-link');
  const made = tryLink(join(ROOT, 'real-docs'), link, process.platform === 'win32' ? 'junction' : 'dir');
  if (!made.ok) return t.skip(made.reason);
  good({ ...minimal(), docs: [{ path: 'inner-link/inside.md', when: 'always' }] });
});

test('P-10 paths that differ only by case are path.case-mismatch on every file system', () => {
  put(ROOT, 'CaseDir/CaseFile.md');
  const sample = { code: 'path.case-mismatch', source: LABEL, contains: 'differs only by case' };
  good({ ...minimal(), docs: [{ path: 'CaseDir/CaseFile.md', when: 'always' }] });
  bad({ ...minimal(), docs: [{ path: 'casedir/CaseFile.md', when: 'always' }] }, { ...sample, pointer: '/docs/0/path' });
  bad({ ...minimal(), docs: [{ path: 'CaseDir/casefile.md', when: 'always' }] }, { ...sample, pointer: '/docs/0/path' });
  bad(withCommands({ run: { argv: ['node', 'x'], cwd: 'casedir' } }), { ...sample, pointer: '/commands/run/cwd' });
});

test('C-17 a missing or non-directory resolved cwd is an error naming the command and the OS', () => {
  const missing = withCommands({ build: { argv: ['node', 'x'], cwd: 'no/such/dir' } });
  for (const platform of ['linux', 'windows']) {
    bad(missing, { code: 'path.missing', pointer: '/commands/build/cwd', source: LABEL, contains: ['build', platform, 'resolved cwd is not an existing directory'] }, { platform });
  }
  put(ROOT, 'a-file-not-a-dir');
  bad(withCommands({ build: { argv: ['node', 'x'], cwd: 'a-file-not-a-dir' } }), { code: 'path.not-directory', pointer: '/commands/build/cwd', source: LABEL, contains: ['build', 'resolved cwd is not an existing directory'] });
});

test('C-17 only the cwd resolved for the loaded OS must exist', () => {
  const config = withCommands({ build: { argv: ['node', 'x'], platforms: { windows: { cwd: 'only-on-windows-missing' }, linux: { argv: ['node', 'y'] } } } });
  good(config, { platform: 'linux' });
  bad(config, { code: 'path.missing', pointer: '/commands/build/platforms/windows/cwd', source: LABEL, contains: ['build', 'windows'] }, { platform: 'windows' });
});

// ---------------------------------------------------------------------------------------------------------
// AC-6 Platform and command forms
// ---------------------------------------------------------------------------------------------------------

const resolvedOf = (config, id, platform) => {
  const result = good(config, { platform });
  const { argv, cwd, exclusive_group, extra_args, description } = result.config.resolved_commands[id];
  return { argv: [...argv], cwd, exclusive_group, extra_args, description };
};

test('C-01 a variant argv replaces the base argv whole; cwd falls back variant, base, then "."', () => {
  const only = withCommands({ c: { argv: ['tool', 'a', 'b', 'c'] } });
  for (const platform of ['windows', 'linux']) assert.deepEqual(resolvedOf(only, 'c', platform), { argv: ['tool', 'a', 'b', 'c'], cwd: '.', exclusive_group: null, extra_args: false, description: null });

  const argvVariant = withCommands({ c: { argv: ['tool', 'a', 'b', 'c'], platforms: { windows: { argv: ['win.exe'] } } } });
  assert.deepEqual(resolvedOf(argvVariant, 'c', 'windows').argv, ['win.exe'], 'never merged into the base argv');
  assert.deepEqual(resolvedOf(argvVariant, 'c', 'linux').argv, ['tool', 'a', 'b', 'c']);

  const cwdVariant = withCommands({ c: { argv: ['tool', 'a'], platforms: { windows: { cwd: 'apps/mobile' } } } });
  assert.deepEqual(resolvedOf(cwdVariant, 'c', 'windows'), { argv: ['tool', 'a'], cwd: 'apps/mobile', exclusive_group: null, extra_args: false, description: null });
  assert.equal(resolvedOf(cwdVariant, 'c', 'linux').cwd, '.');

  const baseCwd = withCommands({ c: { argv: ['tool', 'a'], cwd: 'apps/mobile', platforms: { linux: { argv: ['native'] } } } });
  assert.deepEqual(resolvedOf(baseCwd, 'c', 'linux'), { argv: ['native'], cwd: 'apps/mobile', exclusive_group: null, extra_args: false, description: null });
  assert.equal(resolvedOf(baseCwd, 'c', 'windows').cwd, 'apps/mobile');
  assert.deepEqual(resolvedOf(baseCwd, 'c', 'windows').argv, ['tool', 'a']);

  const both = withCommands({ c: { argv: ['tool'], cwd: 'apps', platforms: { windows: { argv: ['w'], cwd: 'apps/mobile' } } } });
  mkdirSync(join(ROOT, 'apps'), { recursive: true });
  assert.deepEqual(resolvedOf(both, 'c', 'windows'), { argv: ['w'], cwd: 'apps/mobile', exclusive_group: null, extra_args: false, description: null });
});

test('C-01 description, exclusive_group and extra_args are carried into the resolved command', () => {
  const config = withCommands({ c: { argv: ['tool'], description: 'Runs the tool.', exclusive_group: 'gradle', extra_args: true } });
  assert.deepEqual(resolvedOf(config, 'c', 'linux'), { argv: ['tool'], cwd: '.', exclusive_group: 'gradle', extra_args: true, description: 'Runs the tool.' });
});

test('C-12 two commands in one exclusive_group are valid and keep the group', () => {
  const config = withCommands({ a: { argv: ['t', '1'], exclusive_group: 'gradle' }, b: { argv: ['t', '2'], exclusive_group: 'gradle' } });
  const result = good(config);
  assert.equal(result.config.resolved_commands.a.exclusive_group, 'gradle');
  assert.equal(result.config.resolved_commands.b.exclusive_group, 'gradle');
});

test('C-01a a cwd-only variant with no base argv is command.no-argv naming the command and the OS', () => {
  const config = withCommands({ lonely: { platforms: { windows: { cwd: 'apps/mobile' }, linux: { cwd: 'apps/mobile' } } } });
  for (const platform of ['windows', 'linux']) {
    bad(config, { code: 'command.no-argv', source: LABEL, contains: ['lonely', platform, 'resolved form has no argv'] }, { platform });
  }
});

test('C-02 a command with only a windows form is an error on linux and valid on windows', () => {
  const config = withCommands({ winonly: { platforms: { windows: { argv: ['win.exe'] } } } });
  bad(config, { code: 'command.no-argv', source: LABEL, contains: ['winonly', 'linux', 'resolved form has no argv'] }, { platform: 'linux' });
  assert.deepEqual(resolvedOf(config, 'winonly', 'windows').argv, ['win.exe']);
});

test('C-03 an unsupported OS is one diagnostic naming it; there is no fallback to the base form', () => {
  const config = withCommands({ c: { argv: ['tool'] } });
  for (const platform of ['macos', 'darwin', 'freebsd', 'Windows', 'LINUX', 'linux ', 'win32']) {
    const result = run(config, { platform });
    assert.equal(result.diagnostics.length, 1, platform);
    expectDiagnostic(result, { code: 'platform.unsupported', source: LABEL, contains: [platform, 'windows or linux'] });
  }
});

test('C-02 both examples have a resolved argv for windows and linux (V-02)', () => {
  for (const [name, config] of [['dayflow', DAYFLOW], ['hypothetical', NOTES]]) {
    for (const platform of ['windows', 'linux']) {
      const result = good(config, { platform });
      const ids = Object.keys(config.commands).filter(key => key !== '$comment');
      assert.deepEqual(Object.keys(result.config.resolved_commands).sort(), ids.sort(), name);
      for (const id of ids) assert.ok(result.config.resolved_commands[id].argv.length >= 1, `${name}/${id}/${platform}`);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------
// AC-7 Argument rules
// ---------------------------------------------------------------------------------------------------------

const withVariants = (windows, linux = ['linux-tool', 'x']) => withCommands({ c: { platforms: { windows: { argv: windows }, linux: { argv: linux } } } });

test('C-08 an empty argv element is rejected with its index and the PowerShell reason', () => {
  bad(withCommands({ c: { argv: ['tool', '', 'x'] } }), { code: 'schema.pattern', pointer: '/commands/c/argv/1', source: LABEL, contains: ['/commands/c/argv/1', 'Windows PowerShell 5.1 drops empty arguments'] });
});

for (const [id, name, char] of [['C-09a', 'CR', '\r'], ['C-09b', 'LF', '\n'], ['C-09c', 'tab', '\t'], ['C-09d', 'DEL', '\u007f'], ['C-09e', 'NUL', '\u0000']]) {
  test(`${id} an argv element containing ${name} is rejected as a control character with its index`, () => {
    const d = bad(withCommands({ c: { argv: ['tool', 'a' + char + 'b'] } }), { code: 'schema.pattern', pointer: '/commands/c/argv/1', source: LABEL, contains: ['control character', '/commands/c/argv/1'] });
    assert.ok(!d.message.includes(char));
  });
}

const BATCH = [['C-10a', '%'], ['C-10b', '!'], ['C-10c', '^'], ['C-10d', '&'], ['C-10e', '|'], ['C-10f', '<'], ['C-10g', '>']];
for (const [id, char] of BATCH) {
  test(`${id} a windows batch target with an element containing ${char} is arg.batch-metachar`, () => {
    const element = `canary${char}element`;
    const config = withVariants(['./gradlew.bat', element], ['./gradlew', element]);
    const d = bad(config, { code: 'arg.batch-metachar', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL, contains: ['cmd.exe re-parses it', 'fix remove it or use a non-batch target'] }, { platform: 'windows' });
    assert.ok(!d.message.includes(element), 'argv elements are free text and never echoed');
    // D-q: a windows variant is checked against the Windows rules whatever platform is being loaded.
    bad(config, { code: 'arg.batch-metachar', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL }, { platform: 'linux' });
    // The linux variant is never checked against the Windows rules.
    good(withVariants(['./gradlew.bat', 'ok'], ['./gradlew', element]), { platform: 'linux' });
    good(withVariants(['./gradlew.bat', 'ok'], ['./gradlew', element]), { platform: 'windows' });
  });
}

test('C-10h targets that may be batch files: .CMD and .Bat in any case, or no extension at all', () => {
  for (const target of ['tool.CMD', './y.Bat', 'npm', 'dir/run.cmd', 'RUN.BAT']) {
    bad(withVariants([target, 'a&b']), { code: 'arg.batch-metachar', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL }, { platform: 'windows' });
  }
});

test('C-10h Dayflow node and the hypothetical py are checked by the batch rule and their arguments pass', () => {
  for (const platform of ['windows', 'linux']) {
    good(DAYFLOW, { platform });
    good(NOTES, { platform });
  }
});

test('C-10i the batch rule does not apply to .exe or .com targets; * and spaces are never rejected', () => {
  for (const target of ['tool.exe', 'TOOL.EXE', 'C:/tools/x.com']) good(withVariants([target, 'a&b|c<d>e%f!g^h']), { platform: 'windows' });
  good(withVariants(['./gradlew.bat', 'a * b', '--tests', 'app.dayflow.task.* extra']), { platform: 'windows' });
  good(withVariants(['tool.exe', 'x'], ['./gradlew', 'a&b|c<d>e%f!g^h']), { platform: 'windows' });
});

test('C-10 a base form resolved on windows is checked; resolved on linux it is not', () => {
  const config = withCommands({ c: { argv: ['./gradlew', 'a&b'] } });
  bad(config, { code: 'arg.batch-metachar', pointer: '/commands/c/argv/1', source: LABEL }, { platform: 'windows' });
  good(config, { platform: 'linux' });
});

test('C-14 a windows variant element with a quote or a trailing backslash is rejected for every target', () => {
  for (const platform of ['windows', 'linux']) {
    for (const target of ['tool.exe', './gradlew.bat', 'node']) {
      bad(withVariants([target, 'say "hi"']), { code: 'arg.windows-quote', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL, contains: 'PowerShell 5.1 passes embedded quotes unescaped' }, { platform });
      bad(withVariants([target, 'C:\\dir\\']), { code: 'arg.windows-trailing-backslash', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL, contains: 'trailing backslash can escape the closing quote' }, { platform });
    }
  }
});

test('C-14 backslashes elsewhere in an element are fine; linux variants accept quotes and trailing backslashes', () => {
  good(withVariants(['tool.exe', 'C:\\dir\\file.txt', 'a\\b']), { platform: 'windows' });
  for (const platform of ['windows', 'linux']) good(withVariants(['tool.exe', 'ok'], ['tool', 'say "hi"', 'C:\\dir\\']), { platform });
});

test('C-14 a base form with a quote fails for windows and passes for linux', () => {
  const config = withCommands({ c: { argv: ['tool.exe', 'say "hi"'] } });
  bad(config, { code: 'arg.windows-quote', pointer: '/commands/c/argv/1', source: LABEL }, { platform: 'windows' });
  good(config, { platform: 'linux' });
});

test('C-07 / C-07b elements that are special in some shell load as literal arguments with no error and no warning', () => {
  const elements = ['app.dayflow.task.* extra', '$HOME', '$(x)', '`x`', '$env:X', ';', '&&', '-leading-dash', "x'; echo hi; '"];
  for (const platform of ['windows', 'linux']) {
    for (const element of elements) {
      const config = withCommands({ c: { argv: ['tool.exe', element] } });
      const result = good(config, { platform });
      assert.deepEqual([...result.config.resolved_commands.c.argv], ['tool.exe', element], `${platform} ${element}`);
      assert.deepEqual(result.warnings, [], `${platform} ${element}`);
    }
    const harmless = elements.filter(element => !/[&|<>^%!"]/.test(element));
    good(withCommands({ c: { argv: ['node', ...harmless] } }), { platform });
  }
});

// resolveCommandArgv ---------------------------------------------------------------------------------------

function selectionConfig(platform) {
  const config = withCommands({
    fixed: { argv: ['tool.exe', 'base'], cwd: 'apps/mobile' },
    open: { argv: ['tool.exe', 'base'], extra_args: true },
    batch: { platforms: { windows: { argv: ['./run.cmd', 'base'] }, linux: { argv: ['./run', 'base'] } }, extra_args: true }
  });
  return good(config, { platform }).config;
}

test('C-11 extra arguments are refused when extra_args is false', () => {
  const config = selectionConfig('linux');
  const result = resolveCommandArgv(config, 'fixed', ['--tests', 'x']);
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.length, 1);
  const [d] = result.diagnostics;
  assertDiagnosticShape(d, formatDiagnostic);
  assert.equal(d.code, 'arg.extra-not-allowed');
  assert.equal(d.source, LABEL);
  assert.equal(d.pointer, '/commands/fixed/extra_args');
  assert.ok(d.message.includes('extra arguments are not allowed for this command'), d.message);
  assert.deepEqual(resolveCommandArgv(config, 'fixed', []).ok, true);
  assert.deepEqual(resolveCommandArgv(config, 'fixed').ok, true);
});

test('C-11 appended arguments stay separate elements after the resolved argv, with a repository-relative cwd', () => {
  const config = selectionConfig('linux');
  const result = resolveCommandArgv(config, 'open', ['a b', '--tests', 'app.dayflow.task.*']);
  assert.equal(result.ok, true);
  assert.deepEqual(result.argv, ['tool.exe', 'base', 'a b', '--tests', 'app.dayflow.task.*']);
  assert.equal(result.cwd, '.');
  assert.deepEqual(resolveCommandArgv(config, 'fixed').argv, ['tool.exe', 'base']);
  assert.equal(resolveCommandArgv(config, 'fixed').cwd, 'apps/mobile');
  assertPlainDeep(result, 'selection');
  assert.ok(Array.isArray(result.argv));
  assert.notEqual(result.argv, config.resolved_commands.open.argv, 'a new array every call');
  assert.ok(Object.isFrozen(result.argv), 'results are deep-frozen on success');
  assert.throws(() => result.argv.push('mutation'), TypeError);
  assert.deepEqual([...config.resolved_commands.open.argv], ['tool.exe', 'base']);
  assert.deepEqual([...resolveCommandArgv(config, 'open', ['z']).argv], ['tool.exe', 'base', 'z']);
});

test('C-11 appended elements are checked by the same rules; windows adds quote, backslash and batch rules', () => {
  const sample = (platform, id, extra) => resolveCommandArgv(selectionConfig(platform), id, extra);
  for (const platform of ['windows', 'linux']) {
    for (const [extra, code] of [[[''], 'arg.empty'], [['a\nb'], 'arg.control-character'], [['ok', 'a\tb'], 'arg.control-character'], [['a\u0000b'], 'arg.control-character']]) {
      const result = sample(platform, 'open', extra);
      assert.equal(result.ok, false, `${platform} ${JSON.stringify(extra)}`);
      const d = result.diagnostics.find(item => item.code === code);
      assert.ok(d, `${platform} ${code}`);
      assert.equal(d.source, 'extra-args');
      assert.equal(d.pointer, '/' + extra.findIndex(item => item === '' || /[\u0000-\u001f]/.test(item)));
      assert.equal(d.layer, 'selection');
      assertDiagnosticShape(d, formatDiagnostic);
      assert.ok(d.message.startsWith('extra-args:/'), d.message);
    }
  }
  const quote = sample('windows', 'open', ['fine', 'say "x"']);
  assert.equal(quote.ok, false);
  assert.equal(quote.diagnostics[0].code, 'arg.windows-quote');
  assert.equal(quote.diagnostics[0].pointer, '/1');
  assert.equal(sample('windows', 'open', ['C:\\dir\\']).diagnostics[0].code, 'arg.windows-trailing-backslash');
  assert.equal(sample('windows', 'batch', ['%x']).diagnostics[0].code, 'arg.batch-metachar');
  assert.equal(sample('windows', 'batch', ['a b']).ok, true, 'spaces are never rejected');
  assert.equal(sample('windows', 'open', ['a&b']).ok, true, '.exe target: no batch rule');
  assert.equal(sample('linux', 'open', ['say "x"', 'C:\\dir\\']).ok, true, 'linux accepts quotes and backslashes');
  assert.equal(sample('linux', 'batch', ['%x', 'a&b']).ok, true);
});

test('C-11 one diagnostic per bad appended element, each at its own index', () => {
  const result = resolveCommandArgv(selectionConfig('windows'), 'open', ['"a"', 'fine', 'b\\', '']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(d => [d.code, d.pointer]), [['arg.windows-quote', '/0'], ['arg.windows-trailing-backslash', '/2'], ['arg.empty', '/3']]);
});

test('F-2 resolveCommandArgv throws a TypeError on API misuse', () => {
  const config = selectionConfig('linux');
  assert.throws(() => resolveCommandArgv(config, 'unknown-command'), TypeError);
  assert.throws(() => resolveCommandArgv(config, 'toString'), TypeError);
  assert.throws(() => resolveCommandArgv(config, 'open', 'a b'), TypeError);
  assert.throws(() => resolveCommandArgv(config, 'open', [1]), TypeError);
  assert.throws(() => resolveCommandArgv(config, 'open', [undefined]), TypeError);
  assert.throws(() => resolveCommandArgv({ resolved_commands: { open: { argv: ['x'], cwd: '.', extra_args: true } }, platform: 'linux' }, 'open'), TypeError);
  assert.throws(() => resolveCommandArgv(JSON.parse(JSON.stringify(config)), 'open'), TypeError);
  assert.throws(() => resolveCommandArgv(null, 'open'), TypeError);
});

// ---------------------------------------------------------------------------------------------------------
// AC-8 Shared defaults, merge and drift guards
// ---------------------------------------------------------------------------------------------------------

test('AC-8 effective profiles equal the plugin/agents frontmatter (the only profile oracle)', () => {
  const expected = pluginProfiles();
  assert.deepEqual(Object.keys(expected).sort(), ['bug-investigator', 'code-reviewer', 'docs-updater', 'implementer', 'plan-critic', 'planner', 'test-writer']);
  const { config, resolution } = good(minimal());
  assert.deepEqual(JSON.parse(JSON.stringify(config.agents.profiles)), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(config.profiles.configured)), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(config.profiles.effective)), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(resolution.configured_profiles)), expected);
});

test('AC-8 the shipped defaults file is versioned, covers all seven roles and holds only shared-layer fields', () => {
  const defaults = JSON.parse(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'), 'utf8'));
  const schema = JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'), 'utf8'));
  assert.equal(defaults.defaults_version, 1);
  assert.equal(defaults.schema_version, 1);
  assert.deepEqual(defaults.values.agents.profiles, pluginProfiles());
  assert.deepEqual(Object.keys(defaults.values).sort(), ['agents', 'concurrency', 'repository', 'tasks']);
  assert.deepEqual(Object.keys(defaults.values.repository).sort(), ['protected_branches', 'remote']);
  assert.deepEqual(Object.keys(defaults.values.tasks), ['branch_prefixes']);
  const caps = schema.properties.concurrency.properties;
  assert.deepEqual(defaults.limits.concurrency, { max_active_agents: caps.max_active_agents.maximum, max_implementers: caps.max_implementers.maximum });
  assert.deepEqual(defaults.values.concurrency, { max_active_agents: 3, max_implementers: 2 });
  assert.equal(defaults.task.delivery_mode, 'pull-request');
});

test('AC-8 limits equal the schema maxima and cap project values inclusively', () => {
  const schema = JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'), 'utf8'));
  const maxima = { max_active_agents: schema.properties.concurrency.properties.max_active_agents.maximum, max_implementers: schema.properties.concurrency.properties.max_implementers.maximum };
  const atCap = good({ ...minimal(), concurrency: maxima });
  assert.deepEqual({ ...atCap.config.concurrency }, maxima);
  bad({ ...minimal(), concurrency: { max_active_agents: maxima.max_active_agents + 1 } }, { code: 'schema.maximum', pointer: '/concurrency/max_active_agents' });
  bad({ ...minimal(), concurrency: { max_implementers: maxima.max_implementers + 1 } }, { code: 'schema.maximum', pointer: '/concurrency/max_implementers' });
});

test('AC-8 every schema default equals the resolved value for the minimal configuration (drift guard)', () => {
  const schema = JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'), 'utf8'));
  const found = {};
  const visit = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((child, index) => visit(child, `${path}/${index}`));
    if (Object.hasOwn(node, 'default')) found[path] = node.default;
    for (const [key, child] of Object.entries(node)) if (key !== 'default' && key !== 'enum' && key !== 'const') visit(child, `${path}/${key}`);
  };
  visit(schema, '');
  const resolved = good({ ...minimal(), commands: { c: { argv: ['tool'] } } }).config;
  const expectedLocations = {
    '/properties/repository/properties/remote': resolved.repository.remote,
    '/properties/repository/properties/protected_branches': resolved.repository.protected_branches,
    '/properties/tasks/properties/branch_prefixes/properties/feature': resolved.tasks.branch_prefixes.feature,
    '/properties/tasks/properties/branch_prefixes/properties/bug': resolved.tasks.branch_prefixes.bug,
    '/properties/commands': good(minimal()).config.commands,
    '/properties/manual_acceptance': resolved.manual_acceptance,
    '/properties/docs': resolved.docs,
    '/properties/concurrency/properties/max_active_agents': resolved.concurrency.max_active_agents,
    '/properties/concurrency/properties/max_implementers': resolved.concurrency.max_implementers,
    '/$defs/cwd': resolved.resolved_commands.c.cwd,
    '/$defs/command/properties/extra_args': resolved.resolved_commands.c.extra_args
  };
  assert.deepEqual(Object.keys(found).sort(), Object.keys(expectedLocations).sort(), 'a schema default was added or removed: extend this guard');
  for (const [path, value] of Object.entries(found)) assert.deepEqual(JSON.parse(JSON.stringify(expectedLocations[path])), value, path);
  assert.deepEqual({ ...good(minimal()).config.commands }, {}, 'commands default {}');
  assert.equal(good(minimal()).config.tasks.new_task.base, 'origin/main', 'tasks.new_task.base is derived as <remote>/<default_branch>');
});

test('O-03 merge semantics: scalars replace, objects merge per key, arrays replace whole, caps are inclusive', () => {
  const upstream = good({ ...minimal(), repository: { ...minimal().repository, remote: 'upstream' } }, { git: fakeGit({ remoteHeads: { upstream: 'main' } }) });
  assert.equal(upstream.config.repository.remote, 'upstream');
  assert.equal(upstream.config.tasks.new_task.base, 'upstream/main');
  const fix = good({ ...minimal(), tasks: { root: 'docs/tasks', branch_prefixes: { bug: 'fix/' } } });
  assert.equal(fix.config.tasks.branch_prefixes.bug, 'fix/');
  assert.equal(fix.config.tasks.branch_prefixes.feature, 'feat/');
  const release = good({ ...minimal(), repository: { ...minimal().repository, protected_branches: ['release'] } });
  assert.deepEqual([...release.config.repository.protected_branches], ['release']);
  const caps = good({ ...minimal(), concurrency: { max_active_agents: 3, max_implementers: 2 } });
  assert.deepEqual({ ...caps.config.concurrency }, { max_active_agents: 3, max_implementers: 2 });
  const profile = good({ ...minimal(), agents: { profiles: { 'test-writer': { max_turns: 40 } } } });
  assert.deepEqual({ ...profile.config.agents.profiles['test-writer'] }, { model: 'sonnet', effort: 'medium', max_turns: 40 });
  assert.deepEqual({ ...profile.config.profiles.configured['test-writer'] }, { model: 'sonnet', effort: 'medium', max_turns: 40 });
  assert.equal(profile.config.agents.profiles.planner.max_turns, pluginProfiles().planner.max_turns);
  const explicitBase = good({ ...minimal(), tasks: { root: 'docs/tasks', new_task: { base: 'origin/develop' } } });
  assert.equal(explicitBase.config.tasks.new_task.base, 'origin/develop');
});

test('AC-8 the shared label and the defaults hash appear in the resolution', () => {
  const { resolution } = good(minimal());
  assert.equal(resolution.shared_defaults.version, 1);
  assert.equal(resolution.shared_defaults.label, SHARED_LABEL);
  assert.equal(resolution.shared_defaults.algorithm, SHARED_ALGORITHM);
  assert.match(resolution.shared_defaults.sha256, /^[0-9a-f]{64}$/);
  assert.equal(resolution.shared_defaults.sha256, sourceHash(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'))));
  assert.equal(resolution.sources[0].layer, 'shared');
  assert.equal(resolution.sources[0].label, SHARED_LABEL);
  assert.equal(resolution.sources[0].sha256, resolution.shared_defaults.sha256);
});

test('AC-8 defaultMachineLocal equals audit-store defaultDataDir for windows and linux', () => {
  const cases = [
    ['windows', 'win32', 'C:\\Users\\dev', { LOCALAPPDATA: 'D:\\Data\\Local' }],
    ['windows', 'win32', 'C:\\Users\\dev', {}],
    ['windows', 'win32', 'C:\\Users\\dev', { LOCALAPPDATA: 'relative\\Local' }],
    ['windows', 'win32', 'C:\\Users\\dev', { LOCALAPPDATA: '' }],
    ['windows', 'win32', 'C:\\Users\\dev', { LOCALAPPDATA: '\\\\server\\share\\Local' }],
    ['linux', 'linux', '/home/dev', { XDG_DATA_HOME: '/srv/xdg' }],
    ['linux', 'linux', '/home/dev', {}],
    ['linux', 'linux', '/home/dev', { XDG_DATA_HOME: 'relative/xdg' }],
    ['linux', 'linux', '/home/dev', { XDG_DATA_HOME: '' }]
  ];
  for (const [platform, nodePlatform, home, env] of cases) {
    const actual = defaultMachineLocal({ platform, env, home });
    assert.deepEqual(Object.keys(actual), ['/machine/audit_data_dir']);
    assert.equal(actual['/machine/audit_data_dir'], defaultDataDir({ env, platform: nodePlatform, home }), `${platform} ${JSON.stringify(env)}`);
  }
});

test('AC-8 defaultMachineLocal requires platform, env and home and never falls back to the host', () => {
  for (const args of [undefined, {}, { platform: 'linux', env: {} }, { platform: 'linux', home: '/h' }, { env: {}, home: '/h' }]) {
    assert.throws(() => defaultMachineLocal(args), error => error instanceof TypeError, JSON.stringify(args));
  }
  assert.equal(defaultMachineLocal({ platform: 'linux', env: { HOME: '/ignored' }, home: '/explicit' })['/machine/audit_data_dir'], '/explicit/.local/share/dayflow/agent-audit');
});

// ---------------------------------------------------------------------------------------------------------
// AC-9 Machine-local layer
// ---------------------------------------------------------------------------------------------------------

const AUDIT = '/machine/audit_data_dir';
const COLLECTOR = '/machine/collector_install_dir';
const CLAUDE = '/machine/claude_executable';
const TIERS = {
  flag: { label: 'flag:--data-dir', make: value => ({ flags: { '--data-dir': value } }) },
  env: { label: 'env:KORDRUN_AUDIT_HOME', make: value => ({ env: { KORDRUN_AUDIT_HOME: value } }) },
  legacyEnv: { label: 'env:DAYFLOW_AUDIT_HOME', make: value => ({ env: { DAYFLOW_AUDIT_HOME: value } }) },
  file: { label: 'machine-local-file', make: value => ({ file: { entries: [{ pointer: AUDIT, value }] } }) },
  default: { label: 'default', make: value => ({ defaults: { [AUDIT]: value } }) }
};
const merge = (...parts) => Object.assign({}, ...parts);
const appliedFor = (result, pointer) => result.resolution.applied_overrides.filter(item => item.pointer === pointer);
const sourceLabels = result => result.resolution.sources.map(source => source.label);

test('M-01 precedence is flag, then KORDRUN_AUDIT_HOME or the legacy DAYFLOW_AUDIT_HOME, then the file, then the default', () => {
  const all = merge(TIERS.flag.make('/flag/audit'), TIERS.env.make('/env/audit'), TIERS.file.make('/file/audit'), TIERS.default.make('/default/audit'));
  const steps = [
    ['flag', all, '/flag/audit'],
    ['env', { env: all.env, file: all.file, defaults: all.defaults }, '/env/audit'],
    ['legacyEnv', { env: { DAYFLOW_AUDIT_HOME: '/legacy/audit' }, file: all.file, defaults: all.defaults }, '/legacy/audit'],
    ['file', { file: all.file, defaults: all.defaults }, '/file/audit'],
    ['default', { defaults: all.defaults }, '/default/audit']
  ];
  for (const [tier, machineLocal, expected] of steps) {
    const result = good(minimal(), { machineLocal });
    assert.equal(result.config.machine.audit_data_dir, expected, tier);
    assert.equal(result.config.machine.collector_install_dir, null);
    assert.equal(result.config.machine.claude_executable, null);
    const applied = appliedFor(result, AUDIT);
    if (tier === 'default') {
      assert.deepEqual(applied, [], 'F-10: default-tier values are never applied overrides');
      assert.deepEqual([...result.resolution.applied_overrides], []);
    } else {
      assert.deepEqual(applied, [{ layer: 'machine-local', pointer: AUDIT, value: '<redacted>', source: TIERS[tier].label, evidence: null }], tier);
    }
    const source = result.resolution.sources.find(item => item.label === TIERS[tier].label);
    assert.ok(source, `${tier}: ${sourceLabels(result)}`);
    assert.equal(source.layer, 'machine-local');
    assert.equal(source.sha256, null);
    assert.equal(result.resolution.effective.machine.audit_data_dir, '<redacted>');
    for (const value of ['/flag/audit', '/env/audit', '/legacy/audit', '/file/audit', '/default/audit']) assert.ok(!JSON.stringify(result.resolution).includes(value), tier + ' ' + value);
  }
  const none = good(minimal(), { machineLocal: {} });
  assert.deepEqual({ ...none.config.machine }, { audit_data_dir: null, collector_install_dir: null, claude_executable: null });
  assert.deepEqual([...none.resolution.applied_overrides], []);
});

test('M-01 both audit variables naming the same path use the KORDRUN_AUDIT_HOME label once', () => {
  for (const [platform, canonical, legacy] of [['linux', '/same/audit', '/same/audit/'], ['windows', 'C:\\Same\\Audit', 'c:\\same\\audit\\']]) {
    const result = good(minimal(), { platform, machineLocal: { env: { KORDRUN_AUDIT_HOME: canonical, DAYFLOW_AUDIT_HOME: legacy } } });
    assert.equal(result.config.machine.audit_data_dir, canonical, platform);
    assert.deepEqual(appliedFor(result, AUDIT), [{ layer: 'machine-local', pointer: AUDIT, value: '<redacted>', source: 'env:KORDRUN_AUDIT_HOME', evidence: null }], platform);
    assert.ok(sourceLabels(result).includes('env:KORDRUN_AUDIT_HOME'), platform);
    assert.ok(!sourceLabels(result).includes('env:DAYFLOW_AUDIT_HOME'), platform);
  }
});

test('M-01 different KORDRUN_* and DAYFLOW_* values are machine.env-conflict naming both variables and no value', () => {
  const golden = 'env:KORDRUN_AUDIT_HOME:/machine/audit_data_dir: KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME are both set to different paths; expected at most one of them, or both naming the same path; fix unset DAYFLOW_AUDIT_HOME or set both to the same path';
  const result = run(minimal(), { machineLocal: merge({ env: { KORDRUN_AUDIT_HOME: '/canaryval-k/audit', DAYFLOW_AUDIT_HOME: '/canaryval-d/audit' } }, TIERS.file.make('/valid/file/audit')) });
  const d = expectDiagnostic(result, { code: 'machine.env-conflict', pointer: AUDIT, source: 'env:KORDRUN_AUDIT_HOME', layer: 'machine-local' });
  assert.equal(d.message, golden);
  assert.equal(result.diagnostics.length, 1);
  assert.ok(!JSON.stringify(result).includes('canaryval'));
  for (const [canonical, legacy, pointer] of [['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME', COLLECTOR], ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN', CLAUDE]]) {
    const other = run(minimal(), { machineLocal: { env: { [canonical]: '/canaryval/a', [legacy]: '/canaryval/b' } } });
    expectDiagnostic(other, { code: 'machine.env-conflict', pointer, source: 'env:' + canonical, contains: [canonical, legacy], excludes: 'canaryval' });
  }
  const windows = run(minimal(), { platform: 'windows', machineLocal: { env: { KORDRUN_AUDIT_HOME: 'C:\\canaryval\\a', DAYFLOW_AUDIT_HOME: 'C:\\canaryval\\b' } } });
  expectDiagnostic(windows, { code: 'machine.env-conflict', pointer: AUDIT, excludes: 'canaryval' });
});

test('M-01 machine-local source labels keep one fixed order', () => {
  const result = good(minimal(), { machineLocal: {
    flags: { '--data-dir': '/flag/audit' },
    env: { DAYFLOW_COLLECTOR_HOME: '/env/collector', KORDRUN_CLAUDE_EXECUTABLE: '/env/claude' },
  } });
  assert.deepEqual(sourceLabels(result).filter(label => /^(?:flag|env):|^machine-local-file$|^default$/.test(label)), ['flag:--data-dir', 'env:DAYFLOW_COLLECTOR_HOME', 'env:KORDRUN_CLAUDE_EXECUTABLE']);
  const legacy = good(minimal(), { machineLocal: { env: { DAYFLOW_CLAUDE_BIN: '/env/claude' }, file: { entries: [{ pointer: AUDIT, value: '/file/audit' }] }, defaults: { [COLLECTOR]: '/default/collector' } } });
  assert.deepEqual(sourceLabels(legacy).filter(label => /^(?:flag|env):|^machine-local-file$|^default$/.test(label)), ['env:DAYFLOW_CLAUDE_BIN', 'machine-local-file', 'default']);
  assert.equal(legacy.config.machine.claude_executable, '/env/claude');
});

test('M-01 collector directory and Claude executable resolve through their own tiers', () => {
  const result = good(minimal(), { machineLocal: {
    flags: { '--install-dir': '/flag/collector' },
    env: { DAYFLOW_COLLECTOR_HOME: '/env/collector' },
    file: { entries: [{ pointer: CLAUDE, value: '/file/claude' }] },
    defaults: { [CLAUDE]: '/default/claude', [COLLECTOR]: '/default/collector' }
  } });
  assert.equal(result.config.machine.collector_install_dir, '/flag/collector');
  assert.equal(result.config.machine.claude_executable, '/file/claude');
  assert.deepEqual(appliedFor(result, COLLECTOR), [{ layer: 'machine-local', pointer: COLLECTOR, value: '<redacted>', source: 'flag:--install-dir', evidence: null }]);
  assert.deepEqual(appliedFor(result, CLAUDE), [{ layer: 'machine-local', pointer: CLAUDE, value: '<redacted>', source: 'machine-local-file', evidence: null }]);
  const env = good(minimal(), { machineLocal: { env: { DAYFLOW_COLLECTOR_HOME: '/env/collector' }, defaults: { [COLLECTOR]: '/default/collector' } } });
  assert.equal(env.config.machine.collector_install_dir, '/env/collector');
  assert.equal(appliedFor(env, COLLECTOR)[0].source, 'env:DAYFLOW_COLLECTOR_HOME');
  const fallback = good(minimal(), { machineLocal: { defaults: { [COLLECTOR]: '/default/collector' } } });
  assert.equal(fallback.config.machine.collector_install_dir, '/default/collector');
  assert.deepEqual(appliedFor(fallback, COLLECTOR), []);
  assert.ok(sourceLabels(fallback).includes('default'));
  const canonical = good(minimal(), { machineLocal: { env: { KORDRUN_COLLECTOR_HOME: '/env/kordrun-collector' } } });
  assert.equal(appliedFor(canonical, COLLECTOR)[0].source, 'env:KORDRUN_COLLECTOR_HOME');
  // Contract section 15 amendment: the Claude executable has an environment tier (KORDRUN_CLAUDE_EXECUTABLE,
  // legacy DAYFLOW_CLAUDE_BIN) above the machine-local file.
  for (const name of ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN']) {
    const claude = good(minimal(), { machineLocal: { env: { [name]: '/env/claude' }, file: { entries: [{ pointer: CLAUDE, value: '/file/claude' }] } } });
    assert.equal(claude.config.machine.claude_executable, '/env/claude', name);
    assert.deepEqual(appliedFor(claude, CLAUDE), [{ layer: 'machine-local', pointer: CLAUDE, value: '<redacted>', source: 'env:' + name, evidence: null }], name);
    expectDiagnostic(run(minimal(), { machineLocal: { env: { [name]: 'claude' } } }), { code: 'machine.not-absolute', pointer: CLAUDE, source: 'env:' + name });
  }
});

test('M-01 an empty environment variable counts as unset', () => {
  const result = good(minimal(), { machineLocal: { env: { DAYFLOW_AUDIT_HOME: '', KORDRUN_AUDIT_HOME: '' }, file: { entries: [{ pointer: AUDIT, value: '/file/audit' }] } } });
  assert.equal(result.config.machine.audit_data_dir, '/file/audit');
  assert.equal(appliedFor(result, AUDIT)[0].source, 'machine-local-file');
  const legacyOnly = good(minimal(), { machineLocal: { env: { KORDRUN_AUDIT_HOME: '', DAYFLOW_AUDIT_HOME: '/legacy/audit' } } });
  assert.equal(appliedFor(legacyOnly, AUDIT)[0].source, 'env:DAYFLOW_AUDIT_HOME', 'an empty canonical value does not conflict');
  const unset = good(minimal(), { machineLocal: { env: { DAYFLOW_AUDIT_HOME: undefined } } });
  assert.equal(unset.config.machine.audit_data_dir, null);
});

test('P-12 an absolute native path is valid on its platform (value shown only as <redacted>)', () => {
  for (const [platform, value] of [['linux', '/var/lib/kordrun/audit'], ['windows', 'C:\\ProgramData\\Kordrun\\audit'], ['windows', '\\\\server\\share\\audit']]) {
    const result = good(minimal(), { platform, machineLocal: TIERS.file.make(value) });
    assert.equal(result.config.machine.audit_data_dir, value);
    assert.equal(result.resolution.effective.machine.audit_data_dir, '<redacted>');
    assert.equal(appliedFor(result, AUDIT)[0].value, '<redacted>');
  }
});

const BAD_PATHS = {
  linux: ['relative/canaryval', '~/canaryval', '%LOCALAPPDATA%\\canaryval', 'C:\\canaryval', '.', './canaryval'],
  windows: ['relative\\canaryval', '~/canaryval', '%LOCALAPPDATA%\\canaryval', '/canaryval/rooted', '\\canaryval\\rooted', 'C:canaryval']
};
const validFor = (platform, name) => platform === 'windows' ? `C:\\valid\\${name}\\audit` : `/valid/${name}/audit`;
for (const platform of ['linux', 'windows']) {
  for (const [tier, { label, make }] of Object.entries(TIERS)) {
    test(`P-11 / M-02 a non-absolute ${tier} value is machine.not-absolute on ${platform}, never expanded, never echoed`, () => {
      for (const value of BAD_PATHS[platform]) {
        const machineLocal = label.startsWith('env:') ? merge(make(value), TIERS.file.make(validFor(platform, 'file')), TIERS.default.make(validFor(platform, 'default'))) : make(value);
        const result = run(minimal(), { platform, machineLocal });
        const d = expectDiagnostic(result, { code: 'machine.not-absolute', pointer: AUDIT, source: label, layer: 'machine-local', contains: ['not an absolute native path', 'not expanded', 'fix set an absolute path'] });
        assert.equal(result.diagnostics.length, 1, `${platform} ${tier} ${JSON.stringify(value)}`);
        assert.ok(!JSON.stringify(result).includes('canaryval'), 'machine-local values are never echoed');
        assert.ok(d.message.includes(platform), d.message);
      }
    });
  }
}

test('M-02 an invalid KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME is an error even when the file would supply a valid value', () => {
  for (const tier of ['env', 'legacyEnv']) {
    const result = run(minimal(), { machineLocal: merge(TIERS[tier].make('relative-audit'), TIERS.file.make('/valid/file/audit')) });
    expectDiagnostic(result, { code: 'machine.not-absolute', source: TIERS[tier].label, pointer: AUDIT });
  }
  const both = run(minimal(), { machineLocal: { env: { KORDRUN_AUDIT_HOME: 'relative-audit', DAYFLOW_AUDIT_HOME: '/valid/env/audit' } } });
  expectDiagnostic(both, { code: 'machine.not-absolute', source: 'env:KORDRUN_AUDIT_HOME', pointer: AUDIT });
  assert.equal(both.diagnostics.length, 1, 'an invalid canonical value is reported once and never falls back to the legacy one');
});

test('O-04 / D-g null and non-string values in any machine-local tier are errors, never ignored', () => {
  for (const [tier, { label, make }] of Object.entries(TIERS)) {
    for (const value of [null, 5, true, ['a'], { secret: 'canaryval' }]) {
      const result = run(minimal(), { machineLocal: make(value) });
      const d = expectDiagnostic(result, { code: ['machine.malformed', 'machine.not-absolute'], pointer: AUDIT, source: label, layer: 'machine-local' });
      assert.ok(!JSON.stringify(result).includes('canaryval'), tier);
      if (value === null) {
        assert.equal(d.code, 'machine.malformed');
        assert.ok(d.message.includes('null is invalid'), d.message);
      }
    }
  }
  expectDiagnostic(run(minimal(), { machineLocal: { file: { entries: [{ pointer: AUDIT }] } } }), { pointer: AUDIT, source: 'machine-local-file', layer: 'machine-local' });
});

test('D-g two file entries for the same pointer are machine.duplicate, never last-wins', () => {
  for (const second of ['/second/audit', '/first/audit']) {
    const result = run(minimal(), { machineLocal: { file: { entries: [{ pointer: AUDIT, value: '/first/audit' }, { pointer: AUDIT, value: second }] } } });
    expectDiagnostic(result, { code: 'machine.duplicate', pointer: AUDIT, source: 'machine-local-file', layer: 'machine-local' });
    assert.ok(!JSON.stringify(result).includes('/first/audit') && !JSON.stringify(result).includes('/second/audit'));
  }
});

test('D-g a file entry whose pointer is not a string or not valid RFC 6901 is machine.malformed', () => {
  for (const pointer of [5, null, undefined, 'machine/audit_data_dir', '/machine/a~2b', '/machine/a~']) {
    const result = run(minimal(), { machineLocal: { file: { entries: [{ pointer, value: '/x/canaryval' }] } } });
    expectDiagnostic(result, { code: 'machine.malformed', source: 'machine-local-file', layer: 'machine-local' });
    assert.ok(!JSON.stringify(result).includes('canaryval'));
  }
});

test('O-01 a machine-local entry for a project field is reported at that field with the golden text and no value', () => {
  const golden = 'machine-local-file:/ci/required_checks: not allowed in the machine-local layer; expected machine-local values only; fix move the setting to the project file through review';
  const result = run(DAYFLOW, { machineLocal: { file: { entries: [{ pointer: '/ci/required_checks', value: ['canaryval'] }] } } });
  const d = expectDiagnostic(result, { code: 'machine.layer-forbidden', pointer: '/ci/required_checks', source: 'machine-local-file', layer: 'machine-local' });
  assert.equal(d.message, golden);
  assert.ok(!JSON.stringify(result).includes('canaryval'));
  for (const pointer of ['/commands', '/concurrency/max_active_agents', '/agents/profiles/planner/model', '/verification/rules', '/manual_acceptance', '/docs', '/tasks/root', '/project/id']) {
    expectDiagnostic(run(DAYFLOW, { machineLocal: { file: { entries: [{ pointer, value: 'canaryval' }] } } }), { code: 'machine.layer-forbidden', pointer, source: 'machine-local-file', contains: 'not allowed in the machine-local layer', excludes: 'canaryval' });
  }
});

test('O-01 an unknown /machine/ pointer is machine.unknown-pointer', () => {
  expectDiagnostic(run(minimal(), { machineLocal: { file: { entries: [{ pointer: '/machine/other_dir', value: '/x/canaryval' }] } } }), { code: 'machine.unknown-pointer', pointer: '/machine/other_dir', source: 'machine-local-file', excludes: 'canaryval' });
});

test('M-03 a canary machine-local value appears in no diagnostic, warning or resolution', () => {
  const canary = '/canary-m03-4f9a/audit';
  for (const [tier, { make }] of Object.entries(TIERS)) {
    const result = good(minimal(), { machineLocal: make(canary) });
    assert.equal(result.config.machine.audit_data_dir, canary, 'the configuration itself carries the clear value');
    for (const part of [result.diagnostics, result.warnings, result.resolution]) assert.ok(!JSON.stringify(part).includes('canary-m03-4f9a'), tier);
  }
  const failed = run(DAYFLOW, { machineLocal: { file: { entries: [{ pointer: '/docs', value: canary }] } } });
  assert.ok(!JSON.stringify(failed).includes('canary-m03-4f9a'));
});

test('M-04 CLAUDE_CODE_* variables never change the configuration or the resolution', () => {
  const base = good(minimal());
  const withEnv = good(minimal(), { machineLocal: { env: { CLAUDE_CODE_EFFORT_LEVEL: 'max', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', CLAUDE_CODE_EXECUTABLE: '/haiku/claude' } } });
  assert.deepEqual(JSON.parse(JSON.stringify(withEnv.config)), JSON.parse(JSON.stringify(base.config)));
  assert.deepEqual(JSON.parse(JSON.stringify(withEnv.resolution)), JSON.parse(JSON.stringify(base.resolution)));
  assert.ok(!JSON.stringify(withEnv).includes('haiku'));
});

test('O-02 a project file cannot set machine-local values', () => {
  bad(mut(c => { c.machine = { audit_data_dir: '/x' }; }, minimal()), { code: 'schema.unknown-key', pointer: '/machine' });
});

// ---------------------------------------------------------------------------------------------------------
// AC-10 Task layer (task.json is the source of workflow, branch, branch_mode and base_ref)
// ---------------------------------------------------------------------------------------------------------

const newTask = options => makeTask(ROOT, options);
const evidenceLabel = (task, name = 'prompts/001.md') => `task:${task.file(name)}`;
const recordLabel = task => `task:${task.path}/task.json`;
// resolution.sources lists the repository path of each hashed file; diagnostics prefix it with `task:`.
const recordSource = task => `${task.path}/task.json`;
const evidenceSource = (task, name = 'prompts/001.md') => task.file(name);
const runTask = (task, overrides = [], config = minimal(), options = {}) => run(config, { task: taskOptions(task, overrides), ...options });

test('T-01 a task with no override entries: values come from task.json and applied_overrides is []', () => {
  const task = newTask();
  const result = runTask(task, [], DAYFLOW, { git: fakeGit({ ignored: SCRATCH }) });
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.deepEqual({ ...result.config.task, extra_verification: [...result.config.task.extra_verification] }, {
    workflow: 'feature', branch: task.record.branch, base: 'origin/main', branch_mode: 'new', delivery_mode: 'pull-request', extra_verification: []
  });
  assert.deepEqual([...result.resolution.applied_overrides], []);
  assert.deepEqual([...result.resolution.superseded_overrides], []);
  assert.equal(result.resolution.task_id, task.id);
  assert.equal(result.resolution.evidence_verification, 'presence-and-consistency');
  assert.equal(result.resolution.remote_head_default, 'main');
});

test('T-01 the task record is a hashed source, labelled task:<path>/task.json', () => {
  const task = newTask();
  const result = runTask(task, [user(task, '/concurrency/max_implementers', 1)]);
  assert.equal(result.ok, true, messages(result).join('\n'));
  const record = result.resolution.sources.find(source => source.label === recordSource(task));
  assert.ok(record, JSON.stringify(result.resolution.sources));
  assert.equal(record.layer, 'task');
  assert.equal(record.sha256, lfHash(readFileSync(join(ROOT, task.path, 'task.json'))));
  const evidence = result.resolution.sources.find(source => source.label === evidenceSource(task));
  assert.ok(evidence, 'evidence file is a source');
  assert.equal(evidence.sha256, lfHash(readFileSync(join(ROOT, task.path, 'prompts/001.md'))));
  const labels = result.resolution.sources.map(source => source.label);
  assert.deepEqual(labels.slice(0, 2), [SHARED_LABEL, LABEL], 'shared first, then project');
  assert.ok(labels.indexOf(recordSource(task)) > 1 && labels.indexOf(evidenceSource(task)) > labels.indexOf(recordSource(task)));
});

test('T-01 a distinct evidence file is listed once however many entries cite it', () => {
  const task = newTask();
  const result = runTask(task, [user(task, '/concurrency/max_implementers', 1), user(task, '/agents/profiles/planner/max_turns', 20)]);
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.equal(result.resolution.sources.filter(source => source.label === evidenceSource(task)).length, 1);
});

test('D-h with no task, workflow, branch and base are null, delivery_mode is pull-request and git is not asked for the remote HEAD', () => {
  const git = fakeGit({ ignored: SCRATCH });
  const result = good(DAYFLOW, { git });
  const { workflow, branch, base, delivery_mode: deliveryMode } = result.config.task;
  assert.deepEqual([workflow, branch, base, deliveryMode, [...result.config.task.extra_verification]], [null, null, null, 'pull-request', []]);
  assert.equal(result.resolution.task_id, null);
  assert.equal(result.resolution.remote_head_default, null);
  assert.ok(git.keys().every(key => !key.startsWith('symbolic-ref')), git.keys().join('\n'));
  assertGitAllowlisted(git);
  assert.deepEqual([...result.resolution.applied_overrides], []);
});

test('D-h task.json problems are task.record errors at task:<path>/task.json:/<field>', () => {
  const cases = [
    ['id differs from the directory name', { fields: { id: '2026-12-05-someone-else' } }, '/id'],
    ['unknown workflow', { fields: { workflow: 'chore' } }, '/workflow'],
    ['missing workflow', { fields: { workflow: null } }, '/workflow'],
    ['invalid branch', { fields: { branch: 'bad branch!' } }, '/branch'],
    ['missing branch', { fields: { branch: null } }, '/branch'],
    ['unknown branch_mode', { fields: { branch_mode: 'detached' } }, '/branch_mode'],
    ['missing branch_mode', { fields: { branch_mode: null } }, '/branch_mode'],
    ['missing base_ref', { fields: { base_ref: null } }, '/base_ref']
  ];
  for (const [name, options, pointer] of cases) {
    const task = newTask(options);
    const d = expectDiagnostic(runTask(task), { code: 'task.record', pointer, source: recordLabel(task), layer: 'task' });
    assert.ok(d.message.startsWith(`${recordLabel(task)}:${pointer}: `), name + ': ' + d.message);
  }
  const missing = newTask();
  rmSync(join(ROOT, missing.path, 'task.json'));
  expectDiagnostic(runTask(missing), { code: 'task.record', source: recordLabel(missing) });
});

test('L-04 a task path outside tasks.root is task.outside-root with the exact sentence; inside it is valid', () => {
  const outside = newTask({ tasksRoot: 'docs/other-root' });
  const d = expectDiagnostic(runTask(outside), { code: 'task.outside-root', contains: 'record is outside tasks.root; changing tasks.root with existing records is unsupported in v1' });
  assert.equal(d.layer, 'task');
  const inside = newTask();
  assert.equal(runTask(inside).ok, true);
  const moved = newTask({ tasksRoot: 'docs/tasks' });
  expectDiagnostic(runTask(moved, [], { ...minimal(), tasks: { root: 'docs/elsewhere' } }), { code: 'task.outside-root' });
});

test('T-02 a task may lower max_implementers; the entry is recorded with layer, source and evidence', () => {
  const task = newTask();
  const result = runTask(task, [user(task, '/concurrency/max_implementers', 1)]);
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.equal(result.config.concurrency.max_implementers, 1);
  assert.equal(result.config.concurrency.max_active_agents, 3);
  assert.deepEqual([...result.resolution.applied_overrides], [{ layer: 'task', pointer: '/concurrency/max_implementers', value: 1, source: 'user-instruction', evidence: task.file('prompts/001.md') }]);
  const launched = newTask();
  const viaLaunch = runTask(launched, [launch(launched, '/concurrency/max_implementers', 1)]);
  assert.equal(viaLaunch.ok, true, messages(viaLaunch).join('\n'));
  assert.deepEqual([...viaLaunch.resolution.applied_overrides], [{ layer: 'task', pointer: '/concurrency/max_implementers', value: 1, source: 'launch-argument', evidence: launched.file('task.json') }]);
});

test('T-03 five active agents against the shared cap 3 is the golden task.cap-exceeded message', () => {
  const task = newTask();
  const d = expectDiagnostic(runTask(task, [user(task, '/concurrency/max_active_agents', 5)]), { code: 'task.cap-exceeded', pointer: '/concurrency/max_active_agents', layer: 'task' });
  assert.equal(d.message, `${evidenceLabel(task)}:/concurrency/max_active_agents: 5 exceeds the resolved value 3 (shared cap 3); expected ≤ 3; fix lower the request, or change the shared defaults through review`);
  const launched = newTask();
  const viaLaunch = expectDiagnostic(runTask(launched, [launch(launched, '/concurrency/max_active_agents', 5)]), { code: 'task.cap-exceeded', pointer: '/concurrency/max_active_agents' });
  assert.ok(viaLaunch.message.startsWith('task:launch-argument:/concurrency/max_active_agents: '), viaLaunch.message);
});

test('T-04 project 2 and task 3 names both pointers, values and layers', () => {
  const task = newTask();
  const d = expectDiagnostic(runTask(task, [user(task, '/concurrency/max_active_agents', 3)], { ...minimal(), concurrency: { max_active_agents: 2 } }), { code: 'task.cap-exceeded', pointer: '/concurrency/max_active_agents' });
  assert.equal(d.message, `${evidenceLabel(task)}:/concurrency/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value`);
  assert.ok(d.related.some(related => related.source === LABEL && related.pointer === '/concurrency/max_active_agents'), JSON.stringify(d.related));
});

test('T-05 a task max_turns above the resolved value is an error; at or below it is accepted (D-r)', () => {
  const planner = pluginProfiles().planner.max_turns;
  const task = newTask();
  const pointer = '/agents/profiles/planner/max_turns';
  expectDiagnostic(runTask(task, [user(task, pointer, planner + 1)]), { code: 'task.cap-exceeded', pointer, source: evidenceLabel(task) });
  for (const value of [planner, planner - 5, 1]) {
    const accepted = runTask(task, [user(task, pointer, value)]);
    assert.equal(accepted.ok, true, messages(accepted).join('\n'));
    assert.equal(accepted.config.agents.profiles.planner.max_turns, value);
    assert.equal(accepted.config.profiles.configured.planner.max_turns, planner, 'configured stays the pre-override value');
  }
  const project = { ...minimal(), agents: { profiles: { planner: { max_turns: 40 } } } };
  expectDiagnostic(runTask(task, [user(task, pointer, 41)], project), { code: 'task.cap-exceeded', pointer });
  assert.equal(runTask(task, [user(task, pointer, 40)], project).ok, true);
  expectDiagnostic(runTask(task, [user(task, pointer, 0)]), { pointer });
});

const FORBIDDEN = [
  ['/verification/rules', []], ['/ci/required_checks', ['X']], ['/manual_acceptance', []], ['/docs', []], ['/commands', {}],
  ['/tasks/root', 'docs/x'], ['/tasks/scratch_dir', '.x'], ['/repository/default_branch', 'main'], ['/repository/protected_branches', []],
  ['/project/id', 'other'], ['/schema_version', 1], ['/repository/remote', 'origin'], ['/tasks/branch_prefixes/bug', 'fix/']
];
test('T-06 a task cannot set project fields; verification.rules points to /task/extra_verification', () => {
  for (const [pointer, value] of FORBIDDEN) {
    const task = newTask();
    const d = expectDiagnostic(runTask(task, [user(task, pointer, value)]), { code: 'task.forbidden-field', pointer, source: evidenceLabel(task), layer: 'task', contains: 'the task layer cannot set this field' });
    if (pointer === '/verification/rules') {
      assert.equal(d.message, `${evidenceLabel(task)}:/verification/rules: the task layer cannot set this field; expected no task value; fix use /task/extra_verification to add checks, or change the project file through review`);
    }
  }
  const task = newTask();
  expectDiagnostic(runTask(task, [launch(task, '/docs', [])]), { code: 'task.forbidden-field', pointer: '/docs', source: 'task:launch-argument' });
});

test('T-07 model and effort changes need an explicit user instruction and leave configured values alone', () => {
  const task = newTask();
  const model = '/agents/profiles/planner/model';
  const effort = '/agents/profiles/implementer/effort';
  expectDiagnostic(runTask(task, [launch(task, model, 'sonnet')]), { code: 'task.source', pointer: model, source: 'task:launch-argument', contains: 'needs an explicit user instruction' });
  expectDiagnostic(runTask(task, [launch(task, effort, 'max')]), { code: 'task.source', pointer: effort, contains: 'needs an explicit user instruction' });
  expectDiagnostic(runTask(task, [entry(model, 'sonnet', 'prompt', task.file('prompts/001.md'))]), { code: 'task.source', pointer: model });
  expectDiagnostic(runTask(task, [entry(model, 'sonnet', undefined, task.file('prompts/001.md'))]), { code: 'task.source', pointer: model });
  const result = runTask(task, [user(task, model, 'sonnet'), user(task, effort, 'max')]);
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.equal(result.config.agents.profiles.planner.model, 'sonnet');
  assert.equal(result.config.profiles.effective.planner.model, 'sonnet');
  assert.equal(result.config.profiles.effective.implementer.effort, 'max');
  assert.equal(result.config.profiles.configured.planner.model, pluginProfiles().planner.model);
  assert.equal(result.config.profiles.configured.implementer.effort, pluginProfiles().implementer.effort);
  assert.equal(result.resolution.configured_profiles.planner.model, pluginProfiles().planner.model);
  assert.deepEqual(result.resolution.applied_overrides.map(item => [item.pointer, item.value, item.source]), [[model, 'sonnet', 'user-instruction'], [effort, 'max', 'user-instruction']]);
  expectDiagnostic(runTask(task, [user(task, effort, 'extreme')]), { code: ['task.value', 'schema.enum'], pointer: effort });
  expectDiagnostic(runTask(task, [user(task, model, 'bad model!')]), { code: ['task.value', 'schema.pattern'], pointer: model });
});

test('T-08 delivery_mode: only local-commit, only from a user instruction; there is no merge option', () => {
  const task = newTask();
  const pointer = '/task/delivery_mode';
  const accepted = runTask(task, [user(task, pointer, 'local-commit')]);
  assert.equal(accepted.ok, true, messages(accepted).join('\n'));
  assert.equal(accepted.config.task.delivery_mode, 'local-commit');
  assert.deepEqual([...accepted.resolution.applied_overrides].map(item => [item.pointer, item.value]), [[pointer, 'local-commit']]);
  const phrase = 'only local-commit, only from a user instruction';
  expectDiagnostic(runTask(task, [user(task, pointer, 'pull-request')]), { code: ['task.source', 'task.value'], pointer, contains: phrase });
  expectDiagnostic(runTask(task, [user(task, pointer, 'merge')]), { code: ['task.source', 'task.value'], pointer, contains: [phrase, 'there is no merge option'] });
});

test('T-08 a launch-argument delivery_mode entry is refused with the must-contain phrase (task.source)', () => {
  const task = newTask();
  const pointer = '/task/delivery_mode';
  expectDiagnostic(runTask(task, [launch(task, pointer, 'local-commit')]), { code: ['task.source', 'task.value'], pointer, source: 'task:launch-argument', contains: 'only local-commit, only from a user instruction' });
});

test('T-09 extra_verification is an additive union of existing command ids', () => {
  const pointer = '/task/extra_verification';
  const task = newTask();
  const single = runTask(task, [user(task, pointer, ['workflow-tests'])], DAYFLOW);
  assert.equal(single.ok, true, messages(single).join('\n'));
  assert.deepEqual([...single.config.task.extra_verification], ['workflow-tests']);
  const ofRule = runTask(task, [launch(task, pointer, ['android-host-tests'])], DAYFLOW);
  assert.equal(ofRule.ok, true, 'D-o: either source is allowed; an id that a rule already runs is fine');
  const union = runTask(task, [user(task, pointer, ['android-build', 'android-build']), user(task, pointer, ['workflow-tests', 'android-build'])], DAYFLOW);
  assert.equal(union.ok, true, messages(union).join('\n'));
  assert.deepEqual([...union.config.task.extra_verification].sort(), ['android-build', 'workflow-tests']);
  const unknown = expectDiagnostic(runTask(task, [user(task, pointer, ['android-build', 'nope-not-here'])], DAYFLOW), { code: 'cross.unknown-command', pointer: pointer + '/1', source: evidenceLabel(task), contains: 'known ids' });
  assert.ok(unknown.message.includes('nope-not-here'));
  expectDiagnostic(runTask(task, [user(task, pointer, ['!workflow-tests'])], DAYFLOW), { code: ['schema.pattern', 'task.value'], pointer: pointer + '/0', contains: 'tasks cannot remove checks' });
  expectDiagnostic(runTask(task, [user(task, pointer, 'workflow-tests')], DAYFLOW), { pointer });
});

test('T-10 unknown task fields cannot raise a cap, remove a gate or enable merging', () => {
  for (const pointer of ['/task/merge', '/task/skip_critique', '/task/skip_review', '/task/max_agents', '/nonsense']) {
    const task = newTask();
    expectDiagnostic(runTask(task, [user(task, pointer, true)]), { code: 'task.unknown-field', pointer, source: evidenceLabel(task), layer: 'task', contains: ['cannot raise a cap, remove a gate or enable merging', 'reviewed change to shared defaults'] });
  }
});

test('T-11 evidence is always required for every source', () => {
  const task = newTask();
  const pointer = '/concurrency/max_implementers';
  for (const source of ['launch-argument', 'user-instruction']) {
    for (const evidence of [undefined, null, '']) {
      expectDiagnostic(runTask(task, [{ pointer, value: 1, source, evidence }]), { code: 'task.evidence', pointer, layer: 'task', contains: 'evidence is always required' });
    }
  }
});

test('T-11 / D-h launch-argument evidence is the task.json; user-instruction evidence is an existing contained record file', () => {
  const task = newTask();
  const pointer = '/concurrency/max_implementers';
  const bogus = [
    ['launch evidence is not task.json', entry(pointer, 1, 'launch-argument', task.file('prompts/001.md'))],
    ['launch evidence of another task', entry(pointer, 1, 'launch-argument', newTask().file('task.json'))],
    ['user evidence that does not exist', entry(pointer, 1, 'user-instruction', task.file('prompts/999.md'))],
    ['user evidence is task.json', entry(pointer, 1, 'user-instruction', task.file('task.json'))],
    ['user evidence is status.md', entry(pointer, 1, 'user-instruction', task.file('status.md'))],
    ['user evidence is agents/execution.md', entry(pointer, 1, 'user-instruction', task.file('agents/execution.md'))],
    ['user evidence is under records/', entry(pointer, 1, 'user-instruction', task.file('records/001-checkpoint.json'))],
    ['user evidence is outside the task directory', entry(pointer, 1, 'user-instruction', 'README.md')],
    ['user evidence is a directory', entry(pointer, 1, 'user-instruction', task.file('prompts'))],
    ['user evidence escapes the task directory', entry(pointer, 1, 'user-instruction', task.file('prompts/../../x.md'))],
    ['user evidence is absolute', entry(pointer, 1, 'user-instruction', join(ROOT, task.path, 'prompts/001.md'))]
  ];
  for (const [name, bad1] of bogus) {
    const result = runTask(task, [bad1]);
    assert.equal(result.ok, false, name);
    assert.ok(result.diagnostics.some(d => d.layer === 'task'), name + ': ' + messages(result).join(' | '));
    assert.ok(result.diagnostics.some(d => d.code === 'task.evidence') || name.includes('escapes') || name.includes('absolute'), name + ': ' + result.diagnostics.map(d => d.code));
    assert.ok(!JSON.stringify(result).includes(ROOT.replace(/[\\]/g, '/')) && !JSON.stringify(result).includes(JSON.stringify(ROOT).slice(1, -1)), 'no absolute path in diagnostics');
  }
  assert.equal(runTask(task, [user(task, pointer, 1, 'clarifications.md')]).ok, true);
});

test('L-01 branch, base and workflow are fixed: a later instruction fails with the exact text', () => {
  for (const [pointer, value] of [['/task/branch', 'feat/y'], ['/task/base', 'origin/develop'], ['/task/workflow', 'bug']]) {
    const task = newTask();
    const d = expectDiagnostic(runTask(task, [user(task, pointer, value)]), { code: 'task.fixed-field', pointer, source: evidenceLabel(task), layer: 'task' });
    assert.equal(d.message, `${evidenceLabel(task)}:${pointer}: branch/base/workflow are fixed for this task; start a new task; expected the value recorded at launch; fix start a new task`);
  }
  const task = newTask();
  const first = launch(task, '/task/branch', task.record.branch);
  expectDiagnostic(runTask(task, [first, user(task, '/task/branch', 'feat/y')]), { code: 'task.fixed-field', pointer: '/task/branch' });
  expectDiagnostic(runTask(task, [first, launch(task, '/task/branch', task.record.branch)]), { code: 'task.fixed-field', pointer: '/task/branch' });
});

test('D-h launch-argument entries for branch, base and workflow must equal the recorded values', () => {
  const task = newTask({ workflow: 'bug' });
  const ok = runTask(task, [launch(task, '/task/branch', task.record.branch), launch(task, '/task/workflow', 'bug'), launch(task, '/task/base', 'origin/main')]);
  assert.equal(ok.ok, true, messages(ok).join('\n'));
  assert.deepEqual(ok.resolution.applied_overrides.map(item => [item.pointer, item.value, item.source, item.evidence]), [
    ['/task/branch', task.record.branch, 'launch-argument', task.file('task.json')],
    ['/task/workflow', 'bug', 'launch-argument', task.file('task.json')],
    ['/task/base', 'origin/main', 'launch-argument', task.file('task.json')]
  ]);
  for (const [pointer, value] of [['/task/branch', 'bug/other'], ['/task/workflow', 'feature'], ['/task/base', 'origin/develop']]) {
    const d = expectDiagnostic(runTask(task, [launch(task, pointer, value)]), { code: 'task.evidence-mismatch', pointer, layer: 'task' });
    assert.ok(d.message.startsWith(`task:launch-argument:${pointer}: `), d.message);
  }
  assert.equal(runTask(task, [launch(task, '/task/branch', task.record.branch)]).resolution.applied_overrides.length, 1);
});

test('L-02 a later valid narrowing wins and the superseded value is recorded; a later raise is an error', () => {
  const task = newTask();
  const pointer = '/agents/profiles/planner/max_turns';
  const narrowed = runTask(task, [user(task, pointer, 25), user(task, pointer, 20)]);
  assert.equal(narrowed.ok, true, messages(narrowed).join('\n'));
  assert.equal(narrowed.config.agents.profiles.planner.max_turns, 20);
  assert.deepEqual(narrowed.resolution.applied_overrides.map(item => item.value), [20]);
  assert.deepEqual([...narrowed.resolution.superseded_overrides].map(item => [item.pointer, item.value, item.source, item.evidence]), [[pointer, 25, 'user-instruction', task.file('prompts/001.md')]]);
  expectDiagnostic(runTask(task, [user(task, pointer, 25), user(task, pointer, 31)]), { code: 'task.cap-exceeded', pointer });
  const models = runTask(task, [user(task, '/agents/profiles/planner/model', 'sonnet'), user(task, '/agents/profiles/planner/model', 'haiku')]);
  assert.equal(models.ok, true, messages(models).join('\n'));
  assert.equal(models.config.agents.profiles.planner.model, 'haiku');
  assert.deepEqual(models.resolution.superseded_overrides.map(item => item.value), ['sonnet']);
  assert.equal(models.config.profiles.configured.planner.model, pluginProfiles().planner.model);
});

test('O-04 a null task value is an error', () => {
  const task = newTask();
  for (const pointer of ['/concurrency/max_implementers', '/agents/profiles/planner/model', '/task/extra_verification', '/task/delivery_mode']) {
    const result = runTask(task, [user(task, pointer, null)]);
    const d = expectDiagnostic(result, { pointer, layer: 'task', contains: 'null is invalid' });
    assert.ok(['task.value', 'schema.type'].includes(d.code), d.code);
  }
});

test('AC-10 the same inputs give identical output (determinism with a task)', () => {
  const task = newTask();
  const a = runTask(task, [user(task, '/concurrency/max_implementers', 1)], DAYFLOW);
  const b = runTask(task, [user(task, '/concurrency/max_implementers', 1)], DAYFLOW);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

// ---------------------------------------------------------------------------------------------------------
// AC-11 Cross-field rules
// ---------------------------------------------------------------------------------------------------------

test('X-01 project max_active_agents 1 inherits the shared max_implementers 2 and fails (golden message)', () => {
  const d = bad({ ...minimal(), concurrency: { max_active_agents: 1 } }, { code: 'cross.concurrency', source: LABEL, pointer: '/concurrency/max_active_agents' });
  assert.equal(d.message, `${LABEL}:/concurrency/max_active_agents: max_implementers 2 at ${SHARED_LABEL}:/concurrency/max_implementers (shared) exceeds max_active_agents 1 at ${LABEL}:/concurrency/max_active_agents (project); expected max_implementers ≤ max_active_agents; fix set both`);
  assert.ok(d.related.some(related => related.pointer === '/concurrency/max_implementers' && related.layer === 'shared'), JSON.stringify(d.related));
});

test('X-01 project 1 and 2, and a task lowering only max_active_agents, are errors naming both pointers; nothing is clamped', () => {
  const both = bad({ ...minimal(), concurrency: { max_active_agents: 1, max_implementers: 2 } }, { code: 'cross.concurrency', source: LABEL, contains: ['/concurrency/max_implementers', '/concurrency/max_active_agents', '(project)', 'set both'] });
  assert.ok(both.message.includes('max_implementers 2'));
  const task = newTask();
  const lowered = runTask(task, [user(task, '/concurrency/max_active_agents', 1)], { ...minimal(), concurrency: { max_implementers: 2 } });
  const d = expectDiagnostic(lowered, { code: 'cross.concurrency', contains: ['/concurrency/max_implementers', '/concurrency/max_active_agents', '(task)', 'set both'] });
  assert.equal(d.layer, 'task');
  for (const config of [{ max_active_agents: 1, max_implementers: 1 }, { max_active_agents: 2, max_implementers: 2 }, { max_active_agents: 3, max_implementers: 2 }]) {
    assert.equal(run({ ...minimal(), concurrency: config }).ok, true, JSON.stringify(config));
  }
});

test('X-01 a rule runs only when its operands are valid (no cascade from a type error)', () => {
  const result = run({ ...minimal(), concurrency: { max_active_agents: '1' } });
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.every(d => d.code !== 'cross.concurrency'), messages(result).join(' | '));
});

test('X-02 bug work requires a branch with the configured bug prefix', () => {
  const task = newTask({ workflow: 'bug', branch: 'feat/x' });
  const d = expectDiagnostic(runTask(task), { code: 'cross.bug-prefix', pointer: '/task/branch', source: recordLabel(task), layer: 'task', contains: ['bug work requires a branch starting with the configured `tasks.branch_prefixes.bug` (`bug/`)', '/tasks/branch_prefixes/bug'] });
  assert.ok(d.related.some(related => related.pointer === '/tasks/branch_prefixes/bug'), JSON.stringify(d.related));
  assert.equal(runTask(newTask({ workflow: 'bug', branch: 'bug/x' })).ok, true);
  const custom = { ...minimal(), tasks: { root: 'docs/tasks', branch_prefixes: { bug: 'fix/' } } };
  const second = newTask({ workflow: 'bug', branch: 'bug/x' });
  expectDiagnostic(runTask(second, [], custom), { code: 'cross.bug-prefix', contains: '(`fix/`)' });
  assert.equal(runTask(newTask({ workflow: 'bug', branch: 'fix/x' }), [], custom).ok, true);
  assert.equal(runTask(newTask({ workflow: 'feature', branch: 'bug/x' })).ok, true, 'no rule restricts a feature branch');
  const launched = newTask({ workflow: 'bug', branch: 'feat/y' });
  expectDiagnostic(runTask(launched, [launch(launched, '/task/branch', 'feat/y'), launch(launched, '/task/workflow', 'bug')]), { code: 'cross.bug-prefix', source: 'task:launch-argument' });
});

test('X-03 --base together with a reused branch is cross.base-reuse naming both pointers, and not an evidence mismatch', () => {
  const task = newTask({ branch: 'feat/existing', branchMode: 'existing-local', baseRef: 'refs/heads/feat/existing' });
  const result = runTask(task, [launch(task, '/task/base', 'origin/main')]);
  const d = expectDiagnostic(result, { code: 'cross.base-reuse', layer: 'task', contains: ['--base is only for a new branch', '/task/base', '/task/branch'] });
  assert.ok(d.related.length >= 1);
  assert.equal(findDiagnostics(result.diagnostics, { code: 'task.evidence-mismatch' }).length, 0, messages(result).join(' | '));
  const clean = runTask(task);
  assert.equal(clean.ok, true, messages(clean).join('\n'));
  assert.equal(clean.config.task.base, null, 'config.task.base is null unless branch_mode is new');
  assert.equal(clean.config.task.branch_mode, 'existing-local');
});

const TRUNK = { ...minimal(), repository: { host: 'github', slug: 'owner/demo', default_branch: 'trunk', protected_branches: ['release'] } };
const REFUSED = [
  ['main', 'main'], ['MAIN', 'main'], ['master', 'master'], ['Master', 'master'], ['HEAD', 'head'], ['head', 'head'], ['HeAd', 'head'],
  ['trunk', 'default-branch'], ['TRUNK', 'default-branch'], ['release', 'protected-branch'],
  ['develop', 'remote-head-default'], ['DEVELOP', 'remote-head-default'], ['origin/x', 'remote-prefix'], ['refs/heads/x', 'refs-prefix']
];
for (const [branch, detail] of REFUSED) {
  test(`X-04 branch ${branch} is refused (${detail})`, () => {
    const task = newTask({ branch });
    const d = expectDiagnostic(runTask(task, [], TRUNK, { git: fakeGit({ remoteHeads: { origin: 'develop' } }) }), { code: 'cross.branch-refused', detail, pointer: '/task/branch', source: recordLabel(task), layer: 'task', contains: 'branch is refused' });
    assert.ok(Array.isArray(d.related));
  });
}

test('X-04 a refused branch passed as a launch argument is labelled task:launch-argument', () => {
  const task = newTask({ branch: 'master' });
  expectDiagnostic(runTask(task, [launch(task, '/task/branch', 'master')], TRUNK), { code: 'cross.branch-refused', detail: 'master', source: 'task:launch-argument', pointer: '/task/branch' });
});

test('X-04 / D-n exact comparisons: protected_branches, refs/ and <remote>/ prefixes are case-sensitive; unrelated names pass', () => {
  const ok = ['feat/x', 'Release', 'Refs/x', 'Origin/x', 'trunk2', 'develop2', 'mainline', 'headline', 'feat/main'];
  for (const branch of ok) {
    const task = newTask({ branch });
    const result = runTask(task, [], TRUNK, { git: fakeGit({ remoteHeads: { origin: 'develop' } }) });
    assert.equal(result.ok, true, `${branch}: ${messages(result).join(' | ')}`);
  }
});

test('X-04 the configured remote is used throughout: the remote prefix and the remote HEAD come from it, not from origin', () => {
  const config = { ...TRUNK, repository: { ...TRUNK.repository, remote: 'upstream' } };
  const git = () => fakeGit({ remoteHeads: { origin: 'origin-head', upstream: 'upstream-head' } });
  const refusedHead = newTask({ branch: 'upstream-head' });
  const g1 = git();
  expectDiagnostic(runTask(refusedHead, [], config, { git: g1 }), { code: 'cross.branch-refused', detail: 'remote-head-default' });
  assert.ok(g1.keys().includes('symbolic-ref --quiet refs/remotes/upstream/HEAD'), g1.keys().join('\n'));
  assert.ok(!g1.keys().some(key => key.includes('refs/remotes/origin/')), 'origin is not consulted');
  assertGitAllowlisted(g1);
  expectDiagnostic(runTask(newTask({ branch: 'upstream/x' }), [], config, { git: git() }), { code: 'cross.branch-refused', detail: 'remote-prefix' });
  for (const branch of ['origin-head', 'origin/x', 'Upstream/x']) {
    const result = runTask(newTask({ branch }), [], config, { git: git() });
    assert.equal(result.ok, true, `${branch}: ${messages(result).join(' | ')}`);
  }
});

test('D-f an unresolved remote HEAD still refuses the other names, warns and records null', () => {
  const git = fakeGit({ remoteHeads: {}, symbolicRefStatus: 1 });
  const task = newTask({ branch: 'feat/fine' });
  const result = runTask(task, [], TRUNK, { git });
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.equal(result.resolution.remote_head_default, null);
  assert.ok(result.warnings.some(d => d.code === 'git.remote-head-unknown'), JSON.stringify(result.warnings.map(d => d.code)));
  const refused = newTask({ branch: 'master' });
  expectDiagnostic(runTask(refused, [], TRUNK, { git: fakeGit({ symbolicRefStatus: 1 }) }), { code: 'cross.branch-refused', detail: 'master' });
});

test('X-05 an unknown command in a rule is cross.unknown-command at the element, listing the sorted known ids', () => {
  const ids = Object.keys(DAYFLOW.commands).filter(key => key !== '$comment').sort();
  const d = bad(mut(c => { c.verification.rules[0].commands = ['android-host-tests', 'not-a-command']; }), { code: 'cross.unknown-command', pointer: '/verification/rules/0/commands/1', source: LABEL, contains: ['known ids: ', 'not-a-command'] });
  const listed = d.message.slice(d.message.indexOf('known ids: '));
  assert.match(listed, new RegExp(ids.map(id => id.replace(/[-]/g, '\\-')).join('[\\s\\S]*')), listed);
  bad(mut(c => { c.verification.rules[1].commands = ['nope']; }), { code: 'cross.unknown-command', pointer: '/verification/rules/1/commands/0' });
  bad({ ...minimal(), verification: { rules: [{ id: 'r', applies_when: 'x', commands: ['anything'] }] } }, { code: 'cross.unknown-command', pointer: '/verification/rules/0/commands/0', contains: 'known ids' });
});

test('X-06 scratch_dir equal to or inside tasks.root is cross.scratch-in-root naming both pointers', () => {
  const ignored = ['docs/tasks', 'docs/tasks/scratch', '.dayflow', 'docs/tasks-scratch'];
  for (const scratch of ['docs/tasks', 'docs/tasks/scratch']) {
    bad({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: scratch } }, { code: 'cross.scratch-in-root', source: LABEL, contains: ['/tasks/scratch_dir', '/tasks/root'] }, { git: fakeGit({ ignored }) });
  }
  for (const scratch of ['.dayflow', 'docs/tasks-scratch']) good({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: scratch } }, { git: fakeGit({ ignored }) });
});

// ---------------------------------------------------------------------------------------------------------
// AC-12 Diagnostics: order, golden strings, escaping, determinism
// ---------------------------------------------------------------------------------------------------------

function goldenProject(extra = {}) {
  const config = minimal();
  config.repository.hostt = 'x';
  return { ...config, ...extra };
}
const HOSTT = "kordrun.config.json:/repository/hostt: unknown key 'hostt'; expected one of $comment, host, slug, default_branch, remote, protected_branches; fix remove or rename the key";
const rulesForbidden = task => `task:${task.path}/prompts/001.md:/verification/rules: the task layer cannot set this field; expected no task value; fix use /task/extra_verification to add checks, or change the project file through review`;

test('D-01 golden: five errors across four sources, in the documented order, exact text', () => {
  const task = newTask();
  const config = goldenProject({ docs: [{ path: 'docs/../README.md', when: 'always' }], concurrency: { max_active_agents: 1 } });
  const result = runTask(task, [user(task, '/verification/rules', [])], config, { platform: 'linux', machineLocal: { env: { DAYFLOW_AUDIT_HOME: 'relative-audit' } } });
  assert.equal(result.ok, false);
  assert.deepEqual(messages(result), [
    HOSTT,
    "kordrun.config.json:/docs/0/path: path contains '..'; expected a repository-relative POSIX path; fix remove '..' segments",
    'env:DAYFLOW_AUDIT_HOME:/machine/audit_data_dir: value is not an absolute native path; expected an absolute native path for linux (~ and environment variables are not expanded); fix set an absolute path',
    rulesForbidden(task),
    `kordrun.config.json:/concurrency/max_active_agents: max_implementers 2 at ${SHARED_LABEL}:/concurrency/max_implementers (shared) exceeds max_active_agents 1 at kordrun.config.json:/concurrency/max_active_agents (project); expected max_implementers ≤ max_active_agents; fix set both`
  ]);
  assert.deepEqual(result.diagnostics.map(d => d.layer), ['project', 'project', 'machine-local', 'task', 'project']);
});

test('X-07 golden: three errors across two layers, deterministic order, no configuration', () => {
  const task = newTask();
  const result = runTask(task, [user(task, '/concurrency/max_active_agents', 5), user(task, '/verification/rules', [])], goldenProject());
  assert.equal(result.ok, false);
  assert.equal(result.config, null);
  assert.deepEqual(messages(result), [
    HOSTT,
    `task:${task.path}/prompts/001.md:/concurrency/max_active_agents: 5 exceeds the resolved value 3 (shared cap 3); expected ≤ 3; fix lower the request, or change the shared defaults through review`,
    rulesForbidden(task)
  ]);
});

test('AC-12 the same inputs give byte-identical output on repeated runs, success or failure', () => {
  const failing = JSON.stringify(goldenProject({ docs: [{ path: 'a/../b', when: 'always' }] }));
  const outputs = [run(failing), run(failing), run(failing)].map(result => JSON.stringify(result));
  assert.equal(new Set(outputs).size, 1);
  const valid = [run(DAYFLOW), run(DAYFLOW)].map(result => JSON.stringify(result));
  assert.equal(valid[0], valid[1]);
});

test('AC-12 within one source, errors follow document order (source offset), not schema order', () => {
  const docsFirst = '{"schema_version":1,"docs":[{"path":"/a","when":"always"}],"project":{"id":"demo","name":""},"repository":{"host":"github","slug":"o/d","default_branch":"main"},"tasks":{"root":"docs/tasks"}}';
  const projectFirst = '{"schema_version":1,"project":{"id":"demo","name":""},"docs":[{"path":"/a","when":"always"}],"repository":{"host":"github","slug":"o/d","default_branch":"main"},"tasks":{"root":"docs/tasks"}}';
  assert.deepEqual(run(docsFirst).diagnostics.map(d => d.pointer), ['/docs/0/path', '/project/name']);
  assert.deepEqual(run(projectFirst).diagnostics.map(d => d.pointer), ['/project/name', '/docs/0/path']);
});

test('D-06 pointer segments are RFC 6901 escaped (~0, ~1) and array indexes are zero-based', () => {
  const config = minimal();
  config.repository['a/b~c'] = 1;
  const d = bad(config, { code: 'schema.unknown-key', source: LABEL });
  assert.equal(d.pointer, '/repository/a~1b~0c');
  assert.ok(d.message.startsWith('kordrun.config.json:/repository/a~1b~0c: '), d.message);
  const docs = bad({ ...minimal(), docs: [{ path: 'README.md', when: 'always' }, { path: 'x/../y', when: 'always' }] }, { code: 'schema.pattern', source: LABEL });
  assert.equal(docs.pointer, '/docs/1/path');
});

test('F-18 control characters in a key cannot forge a second diagnostic line', () => {
  const key = 'x\nkordrun.config.json:/a: fake';
  const config = minimal();
  config.repository[key] = 1;
  const result = run(config);
  assert.equal(result.ok, false);
  const d = result.diagnostics.find(item => item.code === 'schema.unknown-key');
  assert.ok(d, messages(result).join('|'));
  assert.ok(!d.message.includes('\n') && !d.message.includes('\r'), JSON.stringify(d.message));
  assert.match(d.message, /\\u000[aA]/);
  assert.equal(d.message.split('\n').length, 1);
  assert.ok(d.message.startsWith('kordrun.config.json:/repository/x'), d.message);
});

test('D-07 / 5.3 credential-shaped key names are rendered <redacted>, never echoed', () => {
  const token = credentialSamples()['github-classic'];
  const config = minimal();
  config.repository[token] = 1;
  const result = run(config);
  const d = expectDiagnostic(result, { code: 'schema.unknown-key', source: LABEL, excludes: token });
  assert.ok(d.message.includes('<redacted>'), d.message);
  assert.ok(d.pointer.includes('<redacted>') && !d.pointer.includes(token), d.pointer);
  assert.ok(!JSON.stringify(result).includes(token));
});

test('5.3 free text is described, never echoed: argv elements, descriptions and invalid paths', () => {
  const element = 'canary-free-text&element';
  const d = bad(withVariants(['./gradlew.bat', element]), { code: 'arg.batch-metachar', source: LABEL }, { platform: 'windows' });
  assert.ok(!d.message.includes('canary-free-text'));
  const path = bad(mut(c => { c.tasks.root = 'canary\\invalid\\path'; }, minimal()), { code: 'schema.pattern', pointer: '/tasks/root' });
  assert.ok(!path.message.includes('canary'));
  const unknown = bad(mut(c => { c.project.name = 5; }, minimal()), { code: 'schema.type', pointer: '/project/name' });
  assert.ok(!unknown.message.includes('5;'));
});

// ---------------------------------------------------------------------------------------------------------
// AC-13 Credentials
// ---------------------------------------------------------------------------------------------------------

for (const [name, sample] of Object.entries(credentialSamples())) {
  test(`K-01 a ${name} credential shape in argv is a warning with the element index and is never echoed`, () => {
    const result = good(withCommands({ c: { argv: ['tool', sample] } }));
    const warning = result.warnings.find(item => item.code === 'credential.suspected');
    assert.ok(warning, JSON.stringify(result.warnings.map(item => item.code)));
    assert.equal(warning.severity, 'warning');
    assert.equal(warning.pointer, '/commands/c/argv/1');
    assert.equal(warning.source, LABEL);
    assert.equal(warning.layer, 'project');
    for (const text of ['looks like a credential', 'fix use the environment or a credential store', '/commands/c/argv/1']) assert.ok(warning.message.includes(text), warning.message);
    for (const part of [result.warnings, result.diagnostics, result.resolution]) assert.ok(!JSON.stringify(part).includes(sample), name);
    assert.ok(JSON.stringify(result.resolution.effective).includes('<redacted>'));
  });
}

test('K-02 credential shapes in description, $comment, applies_when, check names and names are warnings with their pointers', () => {
  const sample = credentialSamples().jwt;
  const config = {
    ...minimal(), $comment: 'top',
    project: { id: 'demo', name: 'Demo ' + sample },
    commands: { c: { argv: ['tool'], description: 'Uses ' + sample, $comment: sample } },
    verification: { rules: [{ id: 'r', applies_when: sample, commands: ['c'] }] },
    ci: { required_checks: [sample] }
  };
  const result = good(config);
  const pointers = result.warnings.filter(item => item.code === 'credential.suspected').map(item => item.pointer);
  for (const pointer of ['/project/name', '/commands/c/description', '/commands/c/$comment', '/verification/rules/0/applies_when', '/ci/required_checks/0']) assert.ok(pointers.includes(pointer), pointer + ' in ' + pointers);
  assert.ok(!JSON.stringify(result.warnings).includes(sample));
  assert.ok(!JSON.stringify(result.resolution).includes(sample));
});

test('K-02 benign look-alikes give no warning and never block', () => {
  const lookAlikes = [sha256('digest'), '--tests', 'app.dayflow.task.*', 'Bearer short', 'AKIAshort', 'ghp_short', 'eyJhbGciOiJIUzI1NiJ9', 'https://example.com/path', 'postgres://user@host/db', 'user@example.com', 'token', '--token', '--verbose=true'];
  const result = good(withCommands({ c: { argv: ['tool', ...lookAlikes], description: `Digest ${sha256('x')}` } }));
  assert.deepEqual(result.warnings, []);
});

test('K-02 / V-01 / V-02 both examples are free of credential-shaped strings', () => {
  for (const config of [DAYFLOW, NOTES]) assert.deepEqual(good(config).warnings, []);
});

test('K-03 a credential-shaped override value is <redacted> in the resolution and absent from every output', () => {
  const sample = credentialSamples()['github-classic'];
  const task = newTask();
  const pointer = '/agents/profiles/planner/model';
  const result = runTask(task, [user(task, pointer, sample)]);
  assert.equal(result.ok, true, messages(result).join('\n'));
  const applied = result.resolution.applied_overrides.find(item => item.pointer === pointer);
  assert.equal(applied.value, '<redacted>');
  for (const part of [result.diagnostics, result.warnings, result.resolution]) assert.ok(!JSON.stringify(part).includes(sample));
  assert.ok(!JSON.stringify(result.resolution.effective).includes(sample));
  assert.ok(JSON.stringify(result.resolution.effective).includes('<redacted>'));
});

// ---------------------------------------------------------------------------------------------------------
// AC-14 Resolution metadata and hashes
// ---------------------------------------------------------------------------------------------------------

test('A-02 sourceHash vectors: LF normalisation, BOM kept, one-character change, fatal UTF-8', () => {
  assert.equal(sourceHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.match(sourceHash('abc'), /^[0-9a-f]{64}$/);
  assert.equal(sourceHash('a\r\nb'), sourceHash('a\nb'));
  assert.equal(sourceHash('a\nb'), sha256('a\nb'));
  assert.notEqual(sourceHash('a\rb'), sourceHash('a\nb'), 'a lone CR is not a line ending');
  assert.equal(sourceHash(Buffer.from('a\r\nb')), sourceHash('a\nb'));
  assert.equal(sourceHash(new Uint8Array(Buffer.from('a\r\nb'))), sourceHash('a\nb'));
  assert.equal(sourceHash('\uFEFFabc'), sha256(Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x62, 0x63])));
  assert.notEqual(sourceHash('\uFEFFabc'), sourceHash('abc'));
  assert.equal(sourceHash(Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x62, 0x63])), sourceHash('\uFEFFabc'));
  assert.notEqual(sourceHash('{"a":1}'), sourceHash('{"a":2}'));
  assert.throws(() => sourceHash(Buffer.from([0x61, 0xff, 0x62])), Error);
  assert.throws(() => sourceHash(Buffer.from([0xc0, 0xaf])), Error);
});

test('A-01 the resolution has exactly the settled members and no requested_*, observed_* or absolute path', () => {
  const { resolution } = good(DAYFLOW);
  assert.deepEqual(Object.keys(resolution).sort(), ['applied_overrides', 'configured_profiles', 'effective', 'evidence_verification', 'platform', 'project_id', 'remote_head_default', 'repository_slug', 'schema_version', 'shared_defaults', 'sources', 'superseded_overrides', 'task_id'].sort());
  const codex = runTask(newTask({ fields: { provider: 'codex' } }), [], DAYFLOW);
  assert.deepEqual(JSON.parse(JSON.stringify(codex.resolution.explicit_profiles)), DAYFLOW.agents?.profiles ?? {});
  assert.equal(resolution.schema_version, 1);
  assert.equal(resolution.project_id, 'dayflow');
  assert.equal(resolution.repository_slug, 'mmihaylov94/dayflow');
  assert.equal(resolution.platform, 'linux');
  assert.equal(resolution.task_id, null);
  const text = JSON.stringify(resolution);
  assert.ok(!/requested_|observed_/.test(text));
  const rootName = ROOT.split(/[\\/]/).pop();
  for (const form of [ROOT, ROOT.replace(/\\/g, '/'), JSON.stringify(ROOT).slice(1, -1), rootName]) assert.ok(!text.includes(form), 'resolution leaks the temporary root: ' + form);
  const project = resolution.sources.find(source => source.layer === 'project');
  assert.deepEqual({ ...project }, { layer: 'project', label: LABEL, algorithm: SHARED_ALGORITHM, sha256: lfHash(readFileSync(join(ROOT, PROJECT_CONFIG_FILE))) });
  assert.deepEqual(resolution.sources.map(source => source.layer).slice(0, 2), ['shared', 'project']);
});

test('A-04 / A-05 / A-06 configured and effective profiles are separate; failures have no resolution; warnings are kept', () => {
  const task = newTask();
  const result = runTask(task, [user(task, '/agents/profiles/planner/effort', 'max')], withCommands({ c: { argv: ['tool', credentialSamples()['token-flag']] } }));
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.notDeepEqual(JSON.parse(JSON.stringify(result.config.profiles.configured)), JSON.parse(JSON.stringify(result.config.profiles.effective)));
  assert.equal(result.resolution.configured_profiles.planner.effort, pluginProfiles().planner.effort);
  assert.equal(result.warnings.length, 1);
  const failed = run(goldenProject());
  assert.equal(failed.resolution, null);
});

test('A-03 the effective copy in the resolution redacts machine values and credential-shaped strings only', () => {
  const result = good(DAYFLOW, { machineLocal: { flags: { '--data-dir': '/canary-a03/audit' }, env: { KORDRUN_CLAUDE_EXECUTABLE: '/canary-a03/claude', DAYFLOW_COLLECTOR_HOME: '/canary-a03/collector' } } });
  assert.equal(result.resolution.effective.machine.audit_data_dir, '<redacted>');
  assert.equal(result.resolution.effective.machine.collector_install_dir, '<redacted>');
  assert.equal(result.resolution.effective.machine.claude_executable, '<redacted>');
  assert.deepEqual(result.resolution.applied_overrides.filter(item => item.layer === 'machine-local').map(item => [item.pointer, item.source, item.value]),
    [[AUDIT, 'flag:--data-dir', '<redacted>'], [COLLECTOR, 'env:DAYFLOW_COLLECTOR_HOME', '<redacted>'], [CLAUDE, 'env:KORDRUN_CLAUDE_EXECUTABLE', '<redacted>']]);
  assert.ok(!JSON.stringify(result.resolution).includes('canary-a03'));
  assert.equal(result.resolution.effective.project.id, 'dayflow');
  assert.equal(result.resolution.effective.tasks.root, 'docs/tasks');
  assert.deepEqual(JSON.parse(JSON.stringify(result.resolution.effective.concurrency)), { max_active_agents: 3, max_implementers: 2 });
});

// ---------------------------------------------------------------------------------------------------------
// AC-15 Examples, isolation and real git
// ---------------------------------------------------------------------------------------------------------

test('V-01 / V-07 the Dayflow example resolves to today\'s hard-coded constants for windows and linux', () => {
  for (const platform of ['windows', 'linux']) {
    const { config, resolution } = good(DAYFLOW, { platform });
    assert.equal(config.platform, platform);
    assert.equal(config.tasks.root, 'docs/tasks');
    assert.equal(config.tasks.scratch_dir, '.dayflow');
    assert.equal(config.tasks.branch_prefixes.feature, 'feat/');
    assert.equal(config.tasks.branch_prefixes.bug, 'bug/');
    assert.equal(config.repository.default_branch, 'main');
    assert.equal(config.repository.remote, 'origin');
    assert.equal(config.tasks.new_task.base, 'origin/main');
    assert.deepEqual([...config.repository.protected_branches], []);
    assert.deepEqual([...config.ci.required_checks], ['Android checks', 'Workflow tooling checks (Linux)', 'Workflow tooling checks (Windows)']);
    // The example keeps test-writer effort high as a project override of the shared medium (decision 003); all else is shared.
    assert.deepEqual(JSON.parse(JSON.stringify(config.agents.profiles)), { ...pluginProfiles(), 'test-writer': { ...pluginProfiles()['test-writer'], effort: 'high' } });
    assert.equal(pluginProfiles()['test-writer'].effort, 'medium');
    assert.deepEqual({ ...config.concurrency }, { max_active_agents: 3, max_implementers: 2 });
    assert.equal(config.task.delivery_mode, 'pull-request');
    const gradle = platform === 'windows' ? './gradlew.bat' : './gradlew';
    assert.deepEqual([...config.resolved_commands['android-build'].argv], [gradle, 'build']);
    assert.equal(config.resolved_commands['android-build'].cwd, 'apps/mobile');
    assert.equal(config.resolved_commands['android-build'].exclusive_group, 'gradle');
    assert.equal(config.resolved_commands['android-host-tests'].extra_args, true);
    assert.deepEqual([...config.resolved_commands['workflow-tests'].argv], ['node', '--test', 'tools/workflow/workflow.test.mjs', 'tools/workflow/agent-audit.test.mjs', 'tools/workflow/collector.test.mjs']);
    assert.equal(config.resolved_commands['workflow-tests'].cwd, '.');
    assert.equal(config.verification.rules.length, 6);
    assert.deepEqual([...config.verification.rules.find(rule => rule.id === 'prose').commands], []);
    assert.equal(config.manual_acceptance[0].id, 'android-ui');
    assert.equal(config.docs.length, 12);
    assert.equal(resolution.platform, platform);
  }
});

test('V-02 / V-09 the hypothetical example resolves with trunk, .workflow paths and per-key profile merging', () => {
  for (const platform of ['windows', 'linux']) {
    const { config } = good(NOTES, { platform });
    assert.equal(config.repository.default_branch, 'trunk');
    assert.equal(config.tasks.root, '.workflow/tasks');
    assert.equal(config.tasks.scratch_dir, '.workflow/scratch');
    assert.equal(config.tasks.new_task.base, 'origin/trunk');
    assert.deepEqual([...config.resolved_commands.tests.argv], platform === 'windows' ? ['py', '-m', 'pytest'] : ['python3', '-m', 'pytest']);
    assert.equal(config.resolved_commands.tests.extra_args, true);
    assert.deepEqual({ ...config.concurrency }, { max_active_agents: 2, max_implementers: 1 });
    assert.deepEqual({ ...config.agents.profiles['test-writer'] }, { model: 'sonnet', effort: 'medium', max_turns: 40 });
    assert.equal(config.agents.profiles.planner.max_turns, pluginProfiles().planner.max_turns);
    assert.deepEqual([...config.ci.required_checks], ['Python checks']);
    assert.deepEqual([...config.manual_acceptance], []);
  }
});

test('C-16 loading never executes a configured command and only allowlisted git subcommands run', t => {
  const marker = 'kordrun-executed-marker.txt';
  const markerDir = tempDir(t, 'kordrun-config-marker-');
  const absoluteMarker = join(markerDir, marker);
  // The script writes an absolute marker (outside every repository) and a relative one (whatever the child cwd is).
  const script = `const fs=require('fs');fs.writeFileSync('${absoluteMarker.split(String.fromCharCode(92)).join('/')}','ran');fs.writeFileSync('${marker}','ran')`;
  const config = withCommands({
    base: { argv: [process.execPath, '-e', script] },
    'in-cwd': { argv: [process.execPath, '-e', script], cwd: 'apps/mobile' },
    variants: { platforms: { windows: { argv: [process.execPath, '-e', script] }, linux: { argv: [process.execPath, '-e', script] } } }
  });
  const git = fakeGit({ ignored: SCRATCH });
  for (const platform of ['windows', 'linux']) {
    const result = good(config, { platform, git });
    resolveCommandArgv(result.config, 'base');
  }
  assert.equal(existsSync(absoluteMarker), false, 'a configured command ran');
  for (const dir of [ROOT, join(ROOT, 'apps/mobile'), process.cwd(), REPO]) assert.equal(existsSync(join(dir, marker)), false, dir);
  assert.ok(git.calls.length > 0);
  assertGitAllowlisted(git);
});

test('C-16 with a task the allowlist is the same four subcommands (rev-parse, check-ref-format, check-ignore, symbolic-ref)', () => {
  const git = fakeGit({ ignored: SCRATCH });
  const task = newTask();
  const result = runTask(task, [user(task, '/concurrency/max_implementers', 1)], DAYFLOW, { git });
  assert.equal(result.ok, true, messages(result).join('\n'));
  assertGitAllowlisted(git);
  const subcommands = new Set(git.calls.map(call => call.args[0]));
  assert.deepEqual([...subcommands].sort(), ['check-ignore', 'check-ref-format', 'rev-parse', 'symbolic-ref']);
  assert.ok(git.calls.every(call => typeof call.cwd === 'string' && call.cwd.length > 0));
});

// Real git (isolated adapter) -------------------------------------------------------------------------------

function realWorld(t, directoryName = 'repository') {
  const base = tempDir(t, 'kordrun-config-real-');
  const env = isolatedGitEnv(base);
  const root = join(base, directoryName);
  return { base, env, root, adapter: createGitAdapter({ env }) };
}

function prepareExample(world, exampleName, config) {
  mkdirSync(world.root, { recursive: true });
  materialize(world.root, config);
  copyFileSync(join(REPO, 'docs/workflow-config/examples', exampleName), join(world.root, PROJECT_CONFIG_FILE));
  put(world.root, '.claude/settings.json', '{"hooks":{}}\n');
  initRepository(world.root, world.env);
}

for (const [label, directoryName] of [['plain root', 'plainroot-canary'], ['C-13 root with a space, quote, brackets, $ and a non-ASCII character', "dir with ' [x] $y é 中"]]) {
  test(`AC-15 / V-01 / V-02 both examples load from real git repositories for windows and linux (${label})`, t => {
    for (const [file, config, name] of [['dayflow.example.json', DAYFLOW, 'dayflow'], ['hypothetical-notes-cli.example.json', NOTES, 'notes']]) {
      const world = realWorld(t, directoryName);
      prepareExample(world, file, config);
      for (const platform of ['windows', 'linux']) {
        const result = loadConfig({ repositoryRoot: world.root, platform, git: world.adapter });
        assertResult(result);
        assert.equal(result.ok, true, `${name}/${platform}: ${messages(result).join('\n')}`);
        assert.deepEqual(result.warnings, [], `${name}/${platform}`);
        assert.equal(result.config.project.id, config.project.id);
        const text = JSON.stringify(result.resolution);
        assert.ok(!text.includes(directoryName.replace(/\\/g, '/')) && !text.includes('kordrun-config-real-'), 'the root path never reaches the resolution');
      }
    }
  });
}

test('G-03 loading does not mutate the repository: status, .git/HEAD, .git/index, .git/config and .claude/settings.json are identical', t => {
  const world = realWorld(t);
  prepareExample(world, 'dayflow.example.json', DAYFLOW);
  const status = () => runGit(world.root, ['status', '--porcelain=v1', '--untracked-files=all'], world.env);
  const bytes = rel => readFileSync(join(world.root, ...rel.split('/')));
  const snapshot = () => ({ status: status(), head: bytes('.git/HEAD'), index: bytes('.git/index'), config: bytes('.git/config'), settings: bytes('.claude/settings.json'), tree: treeSnapshot(world.root) });
  const before = snapshot();
  assert.equal(before.status, '', 'the fixture starts clean');
  for (const platform of ['windows', 'linux']) assert.equal(loadConfig({ repositoryRoot: world.root, platform, git: world.adapter }).ok, true);
  const after = snapshot();
  assert.deepEqual(after.status, before.status);
  for (const key of ['head', 'index', 'config', 'settings']) assert.ok(before[key].equals(after[key]), key);
  assert.deepEqual(after.tree, before.tree);
});

test('S-08 / S-10 real git: ignore rules and ref-name rules agree with the fake used by the tables', t => {
  const world = realWorld(t);
  mkdirSync(world.root, { recursive: true });
  initRepository(world.root, world.env);
  mkdirSync(join(world.root, '.dayflow'), { recursive: true });
  mkdirSync(join(world.root, 'plain-dir'), { recursive: true });
  const options = { repositoryRoot: world.root, platform: 'linux', git: world.adapter };
  const real = config => { writeFileSync(join(world.root, PROJECT_CONFIG_FILE), json(config)); const result = loadConfig(options); assertResult(result); return result; };
  assert.equal(real({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: '.dayflow' } }).ok, true);
  expectDiagnostic(real({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: 'plain-dir' } }), { code: 'scratch.not-ignored', pointer: '/tasks/scratch_dir' });
  for (const name of ['a.lock', 'a//b', 'a/', 'a.b.', '@']) {
    const result = real({ ...minimal(), repository: { ...minimal().repository, default_branch: name } });
    assert.equal(result.ok, false, name);
    assert.ok(result.diagnostics.some(d => ['ref.format', 'schema.pattern'].includes(d.code) && d.pointer === '/repository/default_branch'), `${name}: ${messages(result)}`);
  }
  for (const name of ['a.lock', 'a//b', 'a/']) {
    expectDiagnostic(real({ ...minimal(), repository: { ...minimal().repository, default_branch: name } }), { code: 'ref.format', pointer: '/repository/default_branch', contains: 'git check-ref-format' });
  }
  assert.equal(real({ ...minimal(), repository: { ...minimal().repository, default_branch: 'release/1.0-rc.1' } }).ok, true);
  // FU-AC-10: the recorded base_ref is judged by the same git rules, and the fake used by the tables agrees with real git.
  writeFileSync(join(world.root, PROJECT_CONFIG_FILE), json(minimal()));
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const bases = [['origin/invalid.lock', false], ['origin/main', true], ['HEAD', true], [sha, true], ['refs/remotes/origin/feat/x', true], ['v1.2.3', true], ['refs/heads/feat/x.lock', false]];
  for (const [baseRef, accepted] of bases) {
    const task = makeTask(world.root, { baseRef });
    const viaReal = loadConfig({ ...options, task: taskOptions(task) });
    assertResult(viaReal);
    const viaFake = loadConfig({ repositoryRoot: world.root, platform: 'linux', git: fakeGit(), task: taskOptions(task) });
    assertResult(viaFake);
    assert.equal(viaReal.ok, accepted, `real git, base_ref ${baseRef}: ${messages(viaReal).join('\n')}`);
    assert.equal(viaFake.ok, viaReal.ok, `the fake agrees with real git for base_ref ${baseRef}`);
    for (const result of [viaReal, viaFake]) {
      assert.equal(findDiagnostics(result.diagnostics, { code: 'task.record', pointer: '/base_ref' }).length, accepted ? 0 : 1, `base_ref ${baseRef}`);
    }
    if (accepted) assert.equal(viaReal.config.task.base, baseRef);
  }
});

test('D-f real git: the remote HEAD default is read from refs/remotes/<remote>/HEAD and refuses that branch', t => {
  const world = realWorld(t);
  initRepository(world.root, world.env);
  runGit(world.root, ['update-ref', 'refs/remotes/origin/develop', 'HEAD'], world.env);
  runGit(world.root, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop'], world.env);
  writeFileSync(join(world.root, PROJECT_CONFIG_FILE), json(minimal()));
  const refused = makeTask(world.root, { branch: 'develop' });
  const refusedResult = loadConfig({ repositoryRoot: world.root, platform: 'linux', git: world.adapter, task: taskOptions(refused) });
  assertResult(refusedResult);
  expectDiagnostic(refusedResult, { code: 'cross.branch-refused', detail: 'remote-head-default' });
  const fine = makeTask(world.root, { branch: 'feat/fine' });
  const result = loadConfig({ repositoryRoot: world.root, platform: 'linux', git: world.adapter, task: taskOptions(fine) });
  assertResult(result);
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.equal(result.resolution.remote_head_default, 'develop');
  const unset = tempDir(t, 'kordrun-config-real-');
  const second = join(unset, 'repo');
  initRepository(second, world.env);
  writeFileSync(join(second, PROJECT_CONFIG_FILE), json(minimal()));
  const noHead = loadConfig({ repositoryRoot: second, platform: 'linux', git: world.adapter, task: taskOptions(makeTask(second, { branch: 'feat/fine' })) });
  assertResult(noHead);
  assert.equal(noHead.ok, true, messages(noHead).join('\n'));
  assert.equal(noHead.resolution.remote_head_default, null);
  assert.ok(noHead.warnings.some(d => d.code === 'git.remote-head-unknown'));
});

test('D-f the real adapter returns {status, stdout, stderr} and refuses every non-allowlisted git call', t => {
  const world = realWorld(t);
  initRepository(world.root, world.env);
  const top = world.adapter(['rev-parse', '--show-toplevel'], { cwd: world.root });
  assert.equal(top.status, 0);
  assert.equal(typeof top.stdout, 'string');
  assert.equal(typeof top.stderr, 'string');
  assert.equal(realpathSync.native(top.stdout.trim()), realpathSync.native(world.root));
  assert.equal(world.adapter(['check-ref-format', 'refs/heads/ok'], { cwd: world.root }).status, 0);
  assert.equal(world.adapter(['check-ref-format', 'refs/heads/a.lock'], { cwd: world.root }).status, 1);
  assert.equal(world.adapter(['check-ignore', '--quiet', '--no-index', '--', '.dayflow/kordrun-probe'], { cwd: world.root }).status, 0);
  assert.equal(world.adapter(['check-ignore', '--quiet', '--no-index', '--', 'plain-dir/kordrun-probe'], { cwd: world.root }).status, 1);
  assert.equal(world.adapter(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], { cwd: world.root }).status, 1);
  for (const args of [['status'], ['config', '--global', 'user.name', 'x'], ['rev-parse', '--git-dir'], ['check-ref-format', '--branch', 'x'], ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main'], ['fetch'], ['commit', '-m', 'x'], ['check-ignore', '.dayflow']]) {
    throwsCode(() => world.adapter(args, { cwd: world.root }), 'ERR_KORDRUN_GIT_FORBIDDEN');
  }
});

// ---------------------------------------------------------------------------------------------------------
// Repair round 1 regressions (D012): F-1 .. F-11, F-16 of reviews/002-code-review-dispositions.md
// ---------------------------------------------------------------------------------------------------------

const CREDS = credentialSamples();
const leaked = result => JSON.stringify([result.diagnostics, result.warnings, result.resolution]);

test('F-1 credential-shaped model names never reach the resolution (configured_profiles, effective, applied_overrides)', () => {
  for (const name of ['github-classic', 'github-fine-grained', 'cloud-access-key', 'jwt', 'url-userinfo']) {
    const sample = CREDS[name];
    const config = mut(c => { c.agents.profiles.planner.model = sample; }, DAYFLOW);
    const result = run(config);
    assert.equal(result.ok, true, `${name}: ${messages(result).join('\n')}`);
    assert.ok(result.warnings.some(d => d.code === 'credential.suspected' && d.pointer === '/agents/profiles/planner/model'), name);
    assert.ok(!JSON.stringify(result.resolution).includes(sample), `${name}: resolution carries the credential-shaped model`);
    assert.ok(!JSON.stringify(result.warnings).includes(sample), `${name}: warnings carry the credential-shaped model`);
    assert.equal(result.resolution.configured_profiles.planner.model, '<redacted>', name);
    const codex = runTask(newTask({ fields: { provider: 'codex' } }), [], config);
    assert.equal(codex.resolution.explicit_profiles.planner.model, '<redacted>', name);
    assert.equal(result.resolution.effective.agents.profiles.planner.model, '<redacted>', name);
  }
  const sample = CREDS['url-userinfo'];
  assert.ok(!JSON.stringify(run(mut(c => { c.agents.profiles.planner.model = sample; })).resolution).includes('s3cr3tPass'));
});

test('F-1 a credential-shaped repository slug is redacted in resolution.repository_slug', () => {
  const sample = CREDS['github-classic'];
  const result = run(mut(c => { c.repository.slug = `owner/${sample}`; }, minimal()));
  assert.equal(result.ok, true, messages(result).join('\n'));
  assert.ok(!JSON.stringify(result.resolution).includes(sample));
  assert.equal(result.resolution.repository_slug, '<redacted>');
  assert.ok(!JSON.stringify(result.warnings).includes(sample));
});

test('F-1 a credential-shaped tasks.root never reaches source labels, evidence or applied_overrides', t => {
  const sample = CREDS['github-classic'];
  const root = freshRoot(t);
  const tasksRoot = `docs/${sample}`;
  const task = makeTask(root, { tasksRoot });
  const config = { ...minimal(), tasks: { root: tasksRoot } };
  const options = overrides => ({ root, task: taskOptions(task, overrides) });
  const withUser = run(config, options([user(task, '/concurrency/max_implementers', 1)]));
  assert.equal(withUser.ok, true, messages(withUser).join('\n'));
  assert.ok(!JSON.stringify(withUser.resolution).includes(sample), 'user-instruction evidence and task labels are redacted');
  assert.ok(!JSON.stringify(withUser.warnings).includes(sample));
  const withLaunch = run(config, options([launch(task, '/task/branch', task.record.branch)]));
  assert.equal(withLaunch.ok, true, messages(withLaunch).join('\n'));
  assert.ok(withLaunch.resolution.applied_overrides.length > 0, 'the launch-argument entry was applied, so the leak check below is not vacuous');
  assert.ok(!JSON.stringify(withLaunch.resolution).includes(sample), 'launch-argument evidence is redacted');
  assert.ok(!JSON.stringify(withLaunch.diagnostics).includes(sample));
  const failing = run(config, options([user(task, '/verification/rules', [])]));
  assert.equal(failing.ok, false);
  assert.ok(!JSON.stringify(failing.diagnostics).includes(sample), 'task diagnostics carry no credential-shaped label');
});

const F2_SITES = [
  ['missing doc path (path.missing)', () => ({ config: c => { c.docs = [{ path: `docs/${CREDS['github-classic']}.md`, when: 'always' }]; }, code: 'path.missing' })],
  ['default_branch ref.format', () => ({ config: c => { c.repository.default_branch = `${CREDS['github-classic']}.lock`; }, code: 'ref.format' })],
  ['protected_branches ref.format', () => ({ config: c => { c.repository.protected_branches = [`${CREDS['github-classic']}.lock`]; }, code: 'ref.format' })],
  ['scratch.not-ignored', () => ({ config: c => { c.tasks.scratch_dir = CREDS['github-classic']; }, code: 'scratch.not-ignored' })],
  ['cross.scratch-in-root', () => ({ config: c => { c.tasks.root = CREDS['github-classic']; c.tasks.scratch_dir = `${CREDS['github-classic']}/scratch`; }, code: 'cross.scratch-in-root', git: fakeGit({ ignored: [`${CREDS['github-classic']}/scratch`] }) })],
  ['command cwd that does not exist', () => ({ config: c => { c.commands = { c: { argv: ['tool'], cwd: `dir/${CREDS['github-classic']}` } }; }, code: null })]
];
for (const [name, build] of F2_SITES) {
  test(`F-2 a credential-shaped value is never echoed: ${name}`, () => {
    const sample = CREDS['github-classic'];
    const { config, code, git } = build();
    const result = run(mut(config, minimal()), { git });
    assert.equal(result.ok, false, name);
    if (code) assert.ok(result.diagnostics.some(d => d.code === code), `${code} in ${result.diagnostics.map(d => d.code)}`);
    assert.ok(!leaked(result).includes(sample), `${name}: ${messages(result).join(' | ')}`);
    assert.ok(!formatDiagnostic(result.diagnostics[0]).includes(sample));
  });
}

test('F-2 task-layer echoes (bug prefix, remote, branch refusals, record branch) are redacted when credential-shaped', () => {
  const sample = CREDS['github-classic'];
  const bugPrefix = newTask({ workflow: 'bug', branch: 'fix/x' });
  const prefixResult = runTask(bugPrefix, [], mut(c => { c.tasks.branch_prefixes = { feature: 'feat/', bug: `${sample}/` }; }, DAYFLOW));
  expectDiagnostic(prefixResult, { code: 'cross.bug-prefix' });
  assert.ok(!leaked(prefixResult).includes(sample), 'bug prefix echo');
  const remoteTask = newTask({ branch: 'feat/remote-check' });
  const remoteResult = runTask(remoteTask, [], mut(c => { c.repository.remote = sample; c.tasks.new_task = { base: `${sample}/main` }; }, DAYFLOW), { git: fakeGit({ ignored: SCRATCH }) });
  assert.ok(remoteResult.warnings.some(d => d.code === 'git.remote-head-unknown'), 'the remote-head-unknown warning is produced: ' + JSON.stringify(remoteResult.warnings.map(d => d.code)));
  assert.ok(!leaked(remoteResult).includes(sample), 'remote name echo (remote-head-unknown warning)');
  const refused = newTask({ branch: `origin/${sample}` });
  const refusedResult = runTask(refused, [], DAYFLOW);
  expectDiagnostic(refusedResult, { code: 'cross.branch-refused' });
  assert.ok(!leaked(refusedResult).includes(sample), 'branch refusal echo');
  const badRef = newTask({ branch: `${sample}.lock` });
  const badRefResult = runTask(badRef, [], DAYFLOW);
  assert.equal(badRefResult.ok, false);
  assert.ok(!leaked(badRefResult).includes(sample), 'task.record branch echo');
});

test('F-2 "known ids" lists only schema-valid command IDs, never an invalid or credential-shaped key', () => {
  const sample = CREDS['github-classic'];
  const config = {
    ...minimal(),
    commands: { [sample]: { argv: ['tool'] }, 'Bad Key': { argv: ['tool'] }, good: { argv: ['tool'] } },
    verification: { rules: [{ id: 'r', applies_when: 'always', commands: ['nope'] }] }
  };
  const result = run(config);
  const d = expectDiagnostic(result, { code: 'cross.unknown-command', contains: 'known ids' });
  assert.ok(d.message.includes('good'), d.message);
  assert.ok(!d.message.includes(sample) && !d.message.includes('Bad Key'), d.message);
  assert.ok(!leaked(result).includes(sample), 'no diagnostic carries the credential-shaped key');
});

test('F-3 a scratch_dir starting with "-" yields a diagnostic or loads, and never throws (fake git)', () => {
  const config = { ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: '-scratch' } };
  const notIgnored = run(config, { git: fakeGit({ checkIgnoreStatus: 1 }) });
  expectDiagnostic(notIgnored, { code: 'scratch.not-ignored', pointer: '/tasks/scratch_dir' });
  const ignored = run(config, { git: fakeGit({ checkIgnoreStatus: 0 }) });
  assert.equal(ignored.ok, true, messages(ignored).join('\n'));
  const git = fakeGit({ checkIgnoreStatus: 0 });
  run({ ...config, tasks: { root: 'docs/tasks', scratch_dir: '-x/-y' } }, { git });
  assertGitAllowlisted(git);
  const probe = git.calls.find(call => call.args[0] === 'check-ignore');
  assert.ok(probe, 'the ignore probe is made');
  assert.equal(probe.args[3], '--', 'the probe stays behind -- so a leading - is data, not an option');
});

test('F-3 real git: a scratch_dir named "-scratch" is judged by the repository ignore rules', t => {
  const world = realWorld(t);
  initRepository(world.root, world.env);
  const options = { repositoryRoot: world.root, platform: 'linux', git: world.adapter };
  const load = scratch => { writeFileSync(join(world.root, PROJECT_CONFIG_FILE), json({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: scratch } })); const result = loadConfig(options); assertResult(result); return result; };
  expectDiagnostic(load('-scratch'), { code: 'scratch.not-ignored', pointer: '/tasks/scratch_dir' });
  writeFileSync(join(world.root, '.gitignore'), '/.dayflow/\n/-scratch/\n');
  const ok = load('-scratch');
  assert.equal(ok.ok, true, messages(ok).join('\n'));
});

test('F-4 a symlink loop inside tasks.root or scratch_dir is a path diagnostic, never a thrown fs error', t => {
  const root = freshRoot(t, 'kordrun-config-loop-');
  const self = tryLink('self', join(root, 'self'), 'dir');
  if (!self.ok) return t.skip(`${self.reason}; cannot build a symlink loop here`);
  const pairA = tryLink('pair-b', join(root, 'pair-a'), 'dir');
  const pairB = tryLink('pair-a', join(root, 'pair-b'), 'dir');
  const candidates = ['self', 'self/inner', ...(pairA.ok && pairB.ok ? ['pair-a/x/y'] : [])];
  for (const field of ['root', 'scratch_dir']) {
    for (const value of candidates) {
      const config = { ...minimal(), tasks: field === 'root' ? { root: value } : { root: 'docs/tasks', scratch_dir: value } };
      const result = run(config, { root, git: fakeGit({ ignored: [value] }) });
      assert.equal(result.ok, false, `${field}=${value}`);
      assert.ok(result.diagnostics.some(d => d.code.startsWith('path.') && d.pointer === `/tasks/${field}`), `${field}=${value}: ${result.diagnostics.map(d => d.code + ' ' + d.pointer)}`);
    }
  }
});

function dangling(t, root, name) {
  const outside = tempDir(t, 'kordrun-config-outside-');
  const target = join(outside, 'gone');
  mkdirSync(target);
  const link = tryLink(target, join(root, name), 'junction');
  if (!link.ok) return link;
  rmSync(target, { recursive: true, force: true });
  return { ok: true };
}

test('F-5 a dangling link in tasks.root or scratch_dir is rejected, whether it is the last or a middle segment', t => {
  const root = freshRoot(t, 'kordrun-config-dangling-');
  const made = dangling(t, root, 'dangling');
  if (!made.ok) return t.skip(`${made.reason}; no link can be created here`);
  for (const field of ['root', 'scratch_dir']) {
    for (const value of ['dangling', 'dangling/inner']) {
      const config = { ...minimal(), tasks: field === 'root' ? { root: value } : { root: 'docs/tasks', scratch_dir: value } };
      const result = run(config, { root, git: fakeGit({ ignored: [value] }) });
      assert.equal(result.ok, false, `tasks.${field}=${value} must not be accepted`);
      assert.ok(result.diagnostics.some(d => d.code.startsWith('path.') && d.code !== 'path.missing' && d.pointer === `/tasks/${field}`), `${field}=${value}: ${result.diagnostics.map(d => d.code + ' ' + d.pointer)}`);
    }
  }
});

test('F-6 a batch target hidden by trailing dots or spaces is still a batch target (load time)', () => {
  for (const target of ['./run.bat.', './run.bat..', 'npm.cmd ', 'npm.cmd  ', './run.cmd. ', 'x/RUN.BAT. .']) {
    bad(withVariants([target, 'a&b']), { code: 'arg.batch-metachar', pointer: '/commands/c/platforms/windows/argv/1', source: LABEL }, { platform: 'windows' });
  }
  good(withVariants(['./run.bat.', 'plain'], ['./run', 'a&b']), { platform: 'windows' });
});

test('F-6 the same trailing dot or space rule applies to appended arguments in resolveCommandArgv', () => {
  for (const target of ['./run.bat.', 'npm.cmd ', './run.cmd. ']) {
    const result = good(withCommands({ b: { argv: [target, 'base'], extra_args: true } }), { platform: 'windows' });
    const refused = resolveCommandArgv(result.config, 'b', ['a&b']);
    assert.equal(refused.ok, false, JSON.stringify(target));
    assert.equal(refused.diagnostics[0].code, 'arg.batch-metachar', JSON.stringify(target));
    assert.equal(resolveCommandArgv(result.config, 'b', ['plain']).ok, true);
  }
  const linux = good(withCommands({ b: { argv: ['./run.bat.', 'base'], extra_args: true } }), { platform: 'linux' });
  assert.equal(resolveCommandArgv(linux.config, 'b', ['a&b']).ok, true, 'no batch rule on linux');
});

test('F-7 a mistyped branch_prefixes does not cascade into a spurious cross.bug-prefix', () => {
  for (const prefixes of [5, { feature: 'feat/', bug: 5 }, { feature: 'feat/', bug: 'bug' }]) {
    const task = newTask({ workflow: 'bug', branch: 'fix/x' });
    const result = runTask(task, [], mut(c => { c.tasks.branch_prefixes = prefixes; }, minimal()));
    assert.equal(result.ok, false, JSON.stringify(prefixes));
    assert.ok(result.diagnostics.some(d => d.pointer.startsWith('/tasks/branch_prefixes')), 'the real error is reported: ' + messages(result).join(' | '));
    assert.deepEqual(result.diagnostics.filter(d => d.code === 'cross.bug-prefix').map(d => d.message), [], JSON.stringify(prefixes));
  }
  const feature = newTask({ workflow: 'feature', branch: 'other/x' });
  const result = runTask(feature, [], mut(c => { c.tasks.branch_prefixes = 5; }, minimal()));
  assert.deepEqual(result.diagnostics.filter(d => d.code.startsWith('cross.') && /prefix/.test(d.code)).map(d => d.code), []);
});

test('F-8 the default git adapter ignores inherited GIT_DIR and GIT_WORK_TREE', t => {
  const world = realWorld(t);
  const other = join(world.base, 'other-repository');
  initRepository(other, world.env);
  initRepository(world.root, world.env);
  const plain = join(world.base, 'not-a-repository');
  mkdirSync(plain);
  const inherited = { ...world.env, GIT_DIR: join(other, '.git') };
  const polluted = createGitAdapter({ env: inherited });
  throwsCode(() => loadConfig({ repositoryRoot: plain, platform: 'linux', git: polluted }), 'ERR_KORDRUN_NOT_REPOSITORY');
  const config = { ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: '.dayflow' } };
  writeFileSync(join(world.root, PROJECT_CONFIG_FILE), json(config));
  for (const extra of [{ GIT_DIR: join(other, '.git') }, { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other }, { GIT_INDEX_FILE: join(other, '.git', 'index'), GIT_COMMON_DIR: join(other, '.git') }]) {
    const result = loadConfig({ repositoryRoot: world.root, platform: 'linux', git: createGitAdapter({ env: { ...world.env, ...extra } }) });
    assertResult(result);
    assert.equal(result.ok, true, `${Object.keys(extra)}: ${messages(result).join('\n')}`);
  }
});

test('F-10 a drive-less Windows root is rejected rather than resolved against the process drive', { skip: process.platform === 'win32' ? false : 'Windows host only (drive-less roots exist only on Windows)' }, () => {
  const git = fakeGit();
  const driveless = ROOT.replace(/^[A-Za-z]:/, '');
  for (const repositoryRoot of [driveless, driveless.replace(/\\/g, '/'), 'C:relative', `${ROOT.slice(0, 2)}relative`]) {
    assert.throws(() => loadConfig({ repositoryRoot, platform: 'windows', git }), error => {
      assert.ok(error instanceof TypeError, repositoryRoot);
      assert.equal(error.code, 'ERR_KORDRUN_ROOT_NOT_ABSOLUTE', repositoryRoot);
      return true;
    });
  }
  assert.deepEqual(git.calls, [], 'git is never asked about a drive-less root');
  good(minimal(), { platform: 'windows' });
});

test('F-11 tasks.root or scratch_dir that exists as a file is path.not-directory', t => {
  const root = freshRoot(t, 'kordrun-config-file-');
  put(root, 'afile.txt', 'not a directory\n');
  bad({ ...minimal(), tasks: { root: 'afile.txt' } }, { code: 'path.not-directory', pointer: '/tasks/root', source: LABEL }, { root });
  bad({ ...minimal(), tasks: { root: 'docs/tasks', scratch_dir: 'afile.txt' } }, { code: 'path.not-directory', pointer: '/tasks/scratch_dir', source: LABEL }, { root, git: fakeGit({ ignored: ['afile.txt'] }) });
  const missing = run({ ...minimal(), tasks: { root: 'not-yet-created', scratch_dir: 'also-missing' } }, { root, git: fakeGit({ ignored: ['also-missing'] }) });
  assert.equal(missing.ok, true, 'a missing tasks.root or scratch_dir is still valid: ' + messages(missing).join('\n'));
  mkdirSync(join(root, 'realdir'));
  assert.equal(run({ ...minimal(), tasks: { root: 'realdir' } }, { root }).ok, true);
});

test('F-9 / N-2 on Windows a git.exe or git.com in the repository root is never run, even with a relative PATH', { skip: process.platform === 'win32' ? false : 'Windows host only (the executable search order that includes the current directory is a Windows behaviour)' }, t => {
  const root = tempDir(t, 'kordrun-config-gitexe-');
  const marker = join(tempDir(t, 'kordrun-config-gitexe-marker-'), 'executed.txt');
  const hook = join(root, 'hook.cjs');
  writeFileSync(hook, `require('fs').writeFileSync('${marker.split(String.fromCharCode(92)).join('/')}','ran');`);
  // A real executable (a copy of node) named git.exe: if it were started it would load the hook through NODE_OPTIONS and
  // leave the marker. A junk git.com sits next to it.
  copyFileSync(process.execPath, join(root, 'git.exe'));
  writeFileSync(join(root, 'git.com'), 'not an executable\n');
  put(root, PROJECT_CONFIG_FILE, json(minimal()));
  const env = { PATH: '.;relative', NODE_OPTIONS: `--require ${hook.split(String.fromCharCode(92)).join('/')}` };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const adapter = createGitAdapter({ env });
  throwsCode(() => loadConfig({ repositoryRoot: root, platform: 'windows', git: adapter }), 'ERR_KORDRUN_GIT_UNAVAILABLE');
  assert.equal(existsSync(marker), false, 'the git.exe in the repository root was executed');
  assert.equal(existsSync(join(root, 'executed.txt')), false);
});

// ---------------------------------------------------------------------------------------------------------
// Follow-up regressions (PR #3 follow-up, plan revision 4): FU-AC-1 .. FU-AC-11, dispositions F-1, F-2, F-4, F-5, F-7
// of reviews/004-followup-plan-dispositions.md. Tests that must fail on the unfixed loader are marked (fails before);
// the others are locks that must pass both before and after the fix.
// ---------------------------------------------------------------------------------------------------------

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';
const fuRoot = t => tempDir(t, 'kordrun-config-fu-');
const absIn = (root, rel) => join(root, ...rel.split('/'));
const projectWith = (root, scratch) => ({ ...minimal(), tasks: scratch === undefined ? { root } : { root, scratch_dir: scratch } });

/** Create `targetRel` (a directory, before linking) and `alias` pointing at it. Returns tryLink's result. */
function aliasTo(root, alias, targetRel) {
  mkdirSync(absIn(root, targetRel), { recursive: true });
  return tryLink(absIn(root, targetRel), absIn(root, alias), LINK_TYPE);
}

const resolvedScratchText = (scratch, root) => `tasks.scratch_dir '${scratch}' resolves to a location equal to or inside tasks.root '${root}' (${LABEL}:/tasks/scratch_dir and ${LABEL}:/tasks/root, project)`;

function expectResolvedScratch(result, scratch, root) {
  const d = expectDiagnostic(result, { code: 'cross.scratch-in-root', pointer: '/tasks/scratch_dir', source: LABEL, detail: 'resolved' });
  assert.equal(d.problem, resolvedScratchText(scratch, root));
  assert.equal(d.expected, 'a scratch directory outside tasks.root');
  assert.equal(d.fix, 'move tasks.scratch_dir outside tasks.root');
  assert.ok(d.related.some(related => related.source === LABEL && related.pointer === '/tasks/root'), JSON.stringify(d.related));
  assert.equal(findDiagnostics(result.diagnostics, { code: 'cross.scratch-in-root' }).length, 1, 'exactly one scratch-in-root diagnostic');
  return d;
}

function expectAncestor(result, field, value, at) {
  const d = expectDiagnostic(result, { code: 'path.not-directory', pointer: `/tasks/${field}`, source: LABEL, detail: 'ancestor' });
  assert.equal(d.problem, `path '${value}' cannot be a directory because '${at}' exists and is not a directory`);
  assert.equal(d.expected, 'a directory (it need not exist yet) whose existing ancestors are directories');
  assert.equal(d.fix, 'rename the file or choose another directory');
  return d;
}

// --- Finding 1: resolved scratch containment ---------------------------------------------------------------

test('FU-AC-1 (fails before) a scratch alias that resolves to tasks.root itself is cross.scratch-in-root, detail resolved', t => {
  const root = fuRoot(t);
  const made = aliasTo(root, 'scratch-alias', 'docs/tasks');
  if (!made.ok) return t.skip(made.reason);
  const git = fakeGit({ ignored: ['scratch-alias'] });
  const result = run(projectWith('docs/tasks', 'scratch-alias'), { root, git });
  expectResolvedScratch(result, 'scratch-alias', 'docs/tasks');
  assertGitAllowlisted(git);
});

test('FU-AC-2 (fails before) a scratch alias inside tasks.root, also through a missing descendant, is cross.scratch-in-root, detail resolved', t => {
  const root = fuRoot(t);
  const made = aliasTo(root, 'scratch-alias', 'docs/tasks/scratch');
  if (!made.ok) return t.skip(made.reason);
  for (const scratch of ['scratch-alias', 'scratch-alias/new', 'scratch-alias/new/deeper']) {
    const git = fakeGit({ ignored: [scratch] });
    expectResolvedScratch(run(projectWith('docs/tasks', scratch), { root, git }), scratch, 'docs/tasks');
    assertGitAllowlisted(git);
  }
});

test('FU-AC-3 (fails before) tasks.root that is itself an alias of the directory holding scratch_dir is flagged, detail resolved', t => {
  const root = fuRoot(t);
  const made = aliasTo(root, 'audit-alias', 'docs/tasks');
  if (!made.ok) return t.skip(made.reason);
  mkdirSync(absIn(root, 'docs/tasks/scratch'), { recursive: true });
  for (const scratch of ['docs/tasks/scratch', 'docs/tasks/not-yet/created', 'docs/tasks']) {
    const git = fakeGit({ ignored: [scratch] });
    expectResolvedScratch(run(projectWith('audit-alias', scratch), { root, git }), scratch, 'audit-alias');
  }
});

test('FU-AC-3 lock: a lexical match through a root alias keeps detail null and the lexical text', t => {
  const root = fuRoot(t);
  const made = aliasTo(root, 'audit-alias', 'docs/tasks');
  if (!made.ok) return t.skip(made.reason);
  const d = expectDiagnostic(run(projectWith('audit-alias', 'audit-alias/scratch'), { root, git: fakeGit({ ignored: ['audit-alias/scratch'] }) }), { code: 'cross.scratch-in-root', pointer: '/tasks/scratch_dir', source: LABEL, detail: null });
  assert.equal(d.problem, `tasks.scratch_dir 'audit-alias/scratch' is equal to or inside tasks.root 'audit-alias' (${LABEL}:/tasks/scratch_dir and ${LABEL}:/tasks/root, project)`);
});

test('FU-AC-4 lock: aliases that resolve outside tasks.root (a sibling, a parent, an unrelated directory) are accepted', t => {
  const root = fuRoot(t);
  mkdirSync(absIn(root, 'docs/tasks'), { recursive: true });
  const sibling = aliasTo(root, 'sibling-alias', '.workflow/scratch');
  if (!sibling.ok) return t.skip(sibling.reason);
  assert.equal(aliasTo(root, 'parent-alias', 'docs').ok, true);
  for (const scratch of ['sibling-alias', 'sibling-alias/new/deeper', 'parent-alias']) {
    const result = run(projectWith('docs/tasks', scratch), { root, git: fakeGit({ ignored: [scratch] }) });
    assert.equal(result.ok, true, `${scratch}: ${messages(result).join('\n')}`);
  }
  // a root alias with a scratch directory elsewhere
  const rootAlias = aliasTo(root, 'audit-alias', 'docs/tasks');
  assert.equal(rootAlias.ok, true);
  const elsewhere = run(projectWith('audit-alias', '.dayflow'), { root, git: fakeGit({ ignored: ['.dayflow'] }) });
  assert.equal(elsewhere.ok, true, messages(elsewhere).join('\n'));
});

test('FU-AC-4 lock: a missing segment below an escaping link whose next segment is a file stays path.outside-repository', t => {
  const outside = tempDir(t, 'kordrun-config-outside-');
  put(outside, 'secret.md', 'outside\n');
  const root = fuRoot(t);
  const made = tryLink(outside, absIn(root, 'escape-dir'), LINK_TYPE);
  if (!made.ok) return t.skip(made.reason);
  for (const value of ['escape-dir/secret.md/tasks', 'escape-dir/secret.md/s', 'escape-dir/secret.md']) {
    bad(projectWith(value), { code: 'path.outside-repository', pointer: '/tasks/root', source: LABEL, detail: null }, { root });
    bad(projectWith('docs/tasks', value), { code: 'path.outside-repository', pointer: '/tasks/scratch_dir', source: LABEL, detail: null }, { root, git: fakeGit({ ignored: [value] }) });
  }
});

test('FU-AC-4 lock (F-2a): case-variant missing paths without links are accepted on every host', t => {
  const root = fuRoot(t);
  for (const [rootValue, scratch] of [['docs/tasks', 'Docs/Tasks/x'], ['Docs/Tasks', 'docs/tasks/x'], ['docs/tasks', 'DOCS/TASKS']]) {
    const result = run(projectWith(rootValue, scratch), { root, git: fakeGit({ ignored: [scratch] }) });
    assert.equal(result.ok, true, `${rootValue} / ${scratch}: ${messages(result).join('\n')}`);
  }
});

test('FU-AC-4 lock: the lexical rule is unchanged for links-free equal and inside scratch directories', () => {
  const ignored = ['docs/tasks', 'docs/tasks/scratch/deeper'];
  for (const scratch of ignored) {
    const d = bad(projectWith('docs/tasks', scratch), { code: 'cross.scratch-in-root', pointer: '/tasks/scratch_dir', source: LABEL, detail: null }, { git: fakeGit({ ignored }) });
    assert.equal(d.problem, `tasks.scratch_dir '${scratch}' is equal to or inside tasks.root 'docs/tasks' (${LABEL}:/tasks/scratch_dir and ${LABEL}:/tasks/root, project)`);
  }
});

// --- Finding 2: an existing non-directory used as a parent folder ------------------------------------------

test('FU-AC-5 (fails before) a file used as an ancestor of tasks.root or tasks.scratch_dir is path.not-directory, detail ancestor, naming the file', t => {
  const root = fuRoot(t);
  put(root, 'file.txt', 'not a directory\n');
  put(root, 'dir/file.txt', 'not a directory\n');
  const cases = [['file.txt/tasks', 'file.txt'], ['file.txt/scratch', 'file.txt'], ['file.txt/a/b', 'file.txt'], ['dir/file.txt/x', 'dir/file.txt'], ['dir/file.txt/x/y/z', 'dir/file.txt']];
  for (const [value, at] of cases) {
    expectAncestor(run(projectWith(value), { root }), 'root', value, at);
    expectAncestor(run(projectWith('docs/tasks', value), { root, git: fakeGit({ ignored: [value] }) }), 'scratch_dir', value, at);
  }
});

test('FU-AC-5 lock: the direct case keeps detail null and its original text', t => {
  const root = fuRoot(t);
  put(root, 'afile.txt', 'not a directory\n');
  const d = bad(projectWith('afile.txt'), { code: 'path.not-directory', pointer: '/tasks/root', source: LABEL, detail: null }, { root });
  assert.equal(d.problem, "path 'afile.txt' exists but is not a directory");
  assert.equal(d.expected, 'a directory (it need not exist yet)');
  assert.equal(d.fix, 'rename the file or choose another directory');
});

test('FU-AC-5 (fails before) a path error on tasks.root or scratch_dir suppresses cross.scratch-in-root as before', t => {
  const root = fuRoot(t);
  put(root, 'file.txt', 'not a directory\n');
  const result = run(projectWith('file.txt/tasks', 'file.txt/tasks/s'), { root, git: fakeGit({ ignored: ['file.txt/tasks/s'] }) });
  expectAncestor(result, 'root', 'file.txt/tasks', 'file.txt');
  expectAncestor(result, 'scratch_dir', 'file.txt/tasks/s', 'file.txt');
  assert.deepEqual(findDiagnostics(result.diagnostics, { code: 'cross.scratch-in-root' }), []);
});

test('FU-AC-6 lock: genuinely absent directories with valid ancestors are accepted for both fields', t => {
  const root = fuRoot(t);
  mkdirSync(absIn(root, 'realdir'), { recursive: true });
  put(root, 'file.txt', 'not a directory\n');
  for (const value of ['realdir/new/deeper', 'not-yet/created', 'realdir', 'brand-new']) {
    const asRoot = run(projectWith(value), { root });
    assert.equal(asRoot.ok, true, `root ${value}: ${messages(asRoot).join('\n')}`);
    const asScratch = run(projectWith('docs/tasks', value), { root, git: fakeGit({ ignored: [value] }) });
    assert.equal(asScratch.ok, true, `scratch ${value}: ${messages(asScratch).join('\n')}`);
  }
  // a file named like a directory elsewhere does not poison its neighbours
  assert.equal(run(projectWith('file-txt/tasks'), { root }).ok, true);
});

test('FU-AC-7 lock: a file ancestor of a docs path, procedure or command cwd stays path.missing', t => {
  const root = fuRoot(t);
  put(root, 'file.txt', 'not a directory\n');
  bad({ ...minimal(), docs: [{ path: 'file.txt/x.md', when: 'always' }] }, { code: 'path.missing', pointer: '/docs/0/path', source: LABEL, detail: null }, { root });
  bad({ ...minimal(), manual_acceptance: [{ id: 'm', applies_when: 'x', requirement: 'y', procedure: 'file.txt/p.md' }] }, { code: 'path.missing', pointer: '/manual_acceptance/0/procedure', source: LABEL, detail: null }, { root });
  bad(withCommands({ build: { argv: ['node', 'x'], cwd: 'file.txt/sub' } }), { code: 'path.missing', pointer: '/commands/build/cwd', source: LABEL, detail: null, contains: ['build', 'resolved cwd is not an existing directory'] }, { root });
});

// --- Finding 3: base_ref ref-format validation -------------------------------------------------------------

const baseOptions = (task, git = fakeGit({ ignored: SCRATCH })) => ({ task: taskOptions(task), git });

test('FU-AC-8 (fails before) a new-task base_ref rejected by git check-ref-format is task.record at /base_ref and nothing is exposed', () => {
  const task = newTask({ baseRef: 'origin/invalid.lock' });
  const result = run(minimal(), baseOptions(task));
  const d = expectDiagnostic(result, { code: 'task.record', pointer: '/base_ref', source: recordLabel(task), layer: 'task' });
  assert.equal(d.problem, "base_ref 'origin/invalid.lock' is rejected by git check-ref-format");
  assert.equal(d.expected, 'a name accepted by git check-ref-format');
  assert.equal(result.config, null);
  assert.ok(d.message.startsWith(`${recordLabel(task)}:/base_ref: `), d.message);
  assert.deepEqual(findDiagnostics(result.diagnostics, { code: 'git.unverifiable' }), []);
});

test('FU-AC-8 (fails before) the same base_ref rule applies to every branch mode', () => {
  const cases = [
    ['existing-local', 'refs/heads/feat/x.lock'],
    ['existing-remote', 'refs/remotes/origin/feat/x.lock'],
    ['new', 'origin/feat.']
  ];
  for (const [branchMode, baseRef] of cases) {
    const task = newTask({ branch: 'feat/x', branchMode, baseRef });
    const result = run(minimal(), baseOptions(task));
    assert.equal(result.ok, false, `${branchMode} ${baseRef}`);
    assert.equal(result.config, null, `${branchMode} ${baseRef}`);
    const d = expectDiagnostic(result, { code: 'task.record', pointer: '/base_ref', source: recordLabel(task) });
    assert.equal(d.problem, `base_ref '${baseRef}' is rejected by git check-ref-format`, branchMode);
  }
});

test('FU-AC-9 (fails before) an unexpected check-ref-format status for base_ref only is exactly one git.unverifiable at /base_ref', () => {
  const inner = fakeGit({ ignored: SCRATCH });
  const adapter = (args, options) => {
    if (args.join(' ') === 'check-ref-format refs/heads/origin/unverifiable-base') {
      inner.calls.push({ args: [...args], cwd: options?.cwd });
      return { status: 128, stdout: '', stderr: '' };
    }
    return inner(args, options);
  };
  adapter.calls = inner.calls;
  adapter.keys = inner.keys;
  const task = newTask({ baseRef: 'origin/unverifiable-base' });
  const config = { ...minimal(), tasks: { root: 'docs/tasks', new_task: { base: 'origin/main' } } };
  const result = run(config, { task: taskOptions(task), git: adapter });
  expectDiagnostic(result, { code: 'git.unverifiable', pointer: '/base_ref', source: recordLabel(task) });
  assert.equal(result.config, null);
  const unverifiable = findDiagnostics(result.diagnostics, { code: 'git.unverifiable' });
  assert.equal(unverifiable.length, 1, JSON.stringify(unverifiable.map(d => d.pointer)));
  assert.deepEqual(findDiagnostics(result.diagnostics, { pointer: '/tasks/new_task/base' }), []);
  assert.deepEqual(findDiagnostics(result.diagnostics, { code: 'task.record' }), [], 'an unexpected status is not a format verdict');
  assert.ok(adapter.keys().includes('check-ref-format refs/heads/origin/unverifiable-base'), adapter.keys().join('\n'));
  assertGitAllowlisted(inner);
});

const ACCEPTED_BASES = ['origin/main', 'prepared-base', 'refs/heads/feat/x', 'refs/remotes/origin/feat/x', 'HEAD', 'v1.2.3', '0123456789abcdef0123456789abcdef01234567'];

test('FU-AC-10 lock: supported bases are accepted; config.task.base is the value for new tasks and null for existing modes', () => {
  for (const baseRef of ACCEPTED_BASES) {
    const created = newTask({ branchMode: 'new', baseRef });
    const viaNew = run(minimal(), baseOptions(created));
    assert.equal(viaNew.ok, true, `new ${baseRef}: ${messages(viaNew).join('\n')}`);
    assert.equal(viaNew.config.task.base, baseRef);
    for (const branchMode of ['existing-local', 'existing-remote']) {
      const existing = newTask({ branch: 'feat/x', branchMode, baseRef });
      const viaExisting = run(minimal(), baseOptions(existing));
      assert.equal(viaExisting.ok, true, `${branchMode} ${baseRef}: ${messages(viaExisting).join('\n')}`);
      assert.equal(viaExisting.config.task.base, null, `${branchMode} ${baseRef}`);
    }
  }
});

test('FU-AC-11 (fails before) the base_ref is checked through the allowlisted check-ref-format call and no other git call is added', () => {
  const git = fakeGit({ ignored: SCRATCH });
  const task = newTask({ branch: 'feat/fu-allowlist', baseRef: 'origin/fu-base-probe' });
  const result = run(minimal(), baseOptions(task, git));
  assert.equal(result.ok, true, messages(result).join('\n'));
  assertGitAllowlisted(git);
  const keys = git.keys();
  assert.equal(keys.filter(key => key === 'check-ref-format refs/heads/origin/fu-base-probe').length, 1, keys.join('\n'));
  assert.equal(keys.filter(key => key === 'check-ref-format refs/heads/feat/fu-allowlist').length, 1, keys.join('\n'));
  assert.deepEqual([...new Set(git.calls.map(call => call.args[0]))].sort(), ['check-ref-format', 'rev-parse', 'symbolic-ref']);
});

// --- F-4: redaction at the new message sites ---------------------------------------------------------------

test('FU F-4 a credential-shaped ancestor file name is redacted in the path.not-directory diagnostic', t => {
  const sample = CREDS['github-classic'];
  const root = fuRoot(t);
  put(root, sample, 'not a directory\n');
  const asRoot = run(projectWith(`${sample}/tasks`), { root });
  const d = expectDiagnostic(asRoot, { code: 'path.not-directory', pointer: '/tasks/root', source: LABEL, detail: 'ancestor' });
  assert.ok(d.message.includes('<redacted>'), d.message);
  assert.ok(!leaked(asRoot).includes(sample), 'tasks.root diagnostic');
  const asScratch = run(projectWith('docs/tasks', `${sample}/s`), { root, git: fakeGit({ ignored: [`${sample}/s`] }) });
  const scratchDiagnostic = expectDiagnostic(asScratch, { code: 'path.not-directory', pointer: '/tasks/scratch_dir', source: LABEL, detail: 'ancestor' });
  assert.ok(scratchDiagnostic.message.includes('<redacted>'), scratchDiagnostic.message);
  assert.ok(!leaked(asScratch).includes(sample), 'tasks.scratch_dir diagnostic');
});

test('FU F-4 a credential-shaped scratch alias that resolves into tasks.root is redacted in the resolved scratch-in-root diagnostic', t => {
  const sample = CREDS['github-classic'];
  const root = fuRoot(t);
  const made = aliasTo(root, sample, 'docs/tasks');
  if (!made.ok) return t.skip(made.reason);
  const result = run(projectWith('docs/tasks', sample), { root, git: fakeGit({ ignored: [sample] }) });
  const d = expectDiagnostic(result, { code: 'cross.scratch-in-root', pointer: '/tasks/scratch_dir', source: LABEL, detail: 'resolved' });
  assert.ok(d.message.includes('<redacted>'), d.message);
  assert.ok(!leaked(result).includes(sample));
});

test('FU F-4 a credential-shaped base_ref is redacted in the task.record diagnostic', () => {
  const sample = CREDS['github-classic'];
  const task = newTask({ baseRef: `${sample}.lock` });
  const result = run(minimal(), baseOptions(task));
  const d = expectDiagnostic(result, { code: 'task.record', pointer: '/base_ref', source: recordLabel(task) });
  assert.ok(d.message.includes('<redacted>'), d.message);
  assert.ok(!leaked(result).includes(sample), messages(result).join(' | '));
});
