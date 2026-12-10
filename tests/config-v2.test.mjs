// Configuration schema version 2 (plan revision 005, section 2; acceptance criteria 1 and 2): command coverage, expected durations,
// neutral verification paths, the device acceptance section and progress thresholds, loaded through the real loader with the
// recording fake git of tests/config-fixtures.mjs. Version 1 must resolve exactly as before.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, SUPPORTED_SCHEMA_VERSIONS, PROJECT_CONFIG_FILE } from '../tools/workflow/config-loader.mjs';
import { REPO, tempDir, put, clone, json, lfHash, minimal, example, materialize, fakeGit, assertPlainDeep, assertFrozenDeep, expectDiagnostic, findDiagnostics } from './config-fixtures.mjs';

const suite = { after };
const ROOT = tempDir(suite, 'kordrun-config-v2-');
put(ROOT, 'docs/procedure.md', 'procedure\n');
const SCRATCH = ['.dayflow', '.workflow/scratch'];

function run(config, { platform = 'linux', root = ROOT } = {}) {
  writeFileSync(join(root, PROJECT_CONFIG_FILE), typeof config === 'string' ? config : json(config));
  const result = loadConfig({ repositoryRoot: root, platform, git: fakeGit({ ignored: SCRATCH }) });
  assertPlainDeep(result, 'result');
  if (result.ok) assertFrozenDeep(result, 'result');
  return result;
}
function good(config, options) {
  const result = run(config, options);
  assert.equal(result.ok, true, result.diagnostics.map(d => d.message).join('\n'));
  return result;
}
const messages = result => result.diagnostics.map(d => `${d.code} ${d.pointer}`).join(' | ');

/** A valid version 2 document with a small command set; `patch` is applied to the document. */
function v2(patch = () => {}) {
  const config = {
    ...minimal(), schema_version: 2,
    commands: {
      build: { description: 'Build and test', argv: ['node', 'build.mjs'], covers: ['unit', 'lint-check'] },
      unit: { description: 'Unit tests', argv: ['node', '--test'], extra_args: true },
      'lint-check': { description: 'Lint', argv: ['node', 'lint.mjs'] },
      assemble: { description: 'Assemble', argv: ['node', 'assemble.mjs'], expected_minutes: 20 },
      validate: { description: 'Validate documents', argv: ['node', 'validate.mjs'], reads_neutral_paths: true }
    },
    verification: {
      rules: [{ id: 'code', applies_when: 'code changes', commands: ['build', 'unit', 'lint-check', 'assemble'] }],
      neutral_paths: [{ path: 'docs', kind: 'directory', extensions: ['.md'] }, { path: 'NOTES.txt', kind: 'file' }]
    },
    manual_acceptance: [{ id: 'ui', applies_when: 'UI changes', requirement: 'Owner confirms', procedure: 'docs/procedure.md' }],
    device_acceptance: { shared_paths: [{ path: 'shared', kind: 'directory' }, { path: 'build.gradle', kind: 'file' }], full_suite_policy: 'Run the full suite when shared code changes', environment_retry_limit: 1 },
    progress: { thresholds: { quiet_minutes: 5, long_running_minutes: 20, stall_multiple: 4 } }
  };
  patch(config);
  return config;
}

// ---------------------------------------------------------------------------------------------------------
// AC 1: version 1 stays the same

// Hashes of JSON.stringify({ config, resolution }) produced by the loader before version 2 existed (the base commit's loader),
// for the two committed examples on both platforms. A new key anywhere in a version 1 result changes them.
const V1_GOLDEN = {
  'dayflow:windows': 'cf662cba5bfc417b3255babd3424f1b1cbae6de0d2f1a324da6019d213d07d8e',
  'dayflow:linux': 'e3eda7eaf5190266286612f0db6597b762622baa739f9a2bab12f6d397d61132',
  'hypothetical:windows': '497bd0f26afe2a87036acc899a28da4cffa761977ccb751b8f2cba28a8a108d1',
  'hypothetical:linux': '73a6d3d0d5c87d0436ed8c6472bd27e0960095abf6feec625ce98a8d9431cae5'
};
// The goldens predate decision 003 (shared test-writer effort high -> medium). Before hashing, the result is mapped back to the old
// shared defaults: the defaults hash becomes the old one and, for a project that sets no test-writer effort of its own (rewriteEffort),
// a test-writer effort "medium" (only the shared value can produce it there) becomes "high". A project that states its own effort
// (Dayflow's "high") is never rewritten, so a dropped override would change the digest. Anything else that changed still fails.
const OLD_DEFAULTS_SHA256 = '16f0421ae139b606425244fa916662d53d44ddfda6b9f691481bea86e2e65bde';
function asBeforeDefaultsChange(value, { rewriteEffort }) {
  const currentHash = lfHash(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json')));
  const walk = node => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key,
        rewriteEffort && key === 'test-writer' && item && item.effort === 'medium' ? walk({ ...item, effort: 'high' }) : walk(item)]));
    }
    return node === currentHash ? OLD_DEFAULTS_SHA256 : node;
  };
  return walk(JSON.parse(JSON.stringify(value)));
}
const V1_SCHEMA_LF_SHA256 = '0cb9533fb5221bf4672e5ddbaad6ca380ce0ab868ef72ff83fdff258d97430b6';

test('AC1 version 1 documents resolve byte-identically to the pre-change loader (config and resolution)', () => {
  for (const name of ['dayflow', 'hypothetical']) {
    const config = example(name);
    materialize(ROOT, config);
    // Dayflow states test-writer effort itself (high); the hypothetical example leaves it to the shared default (medium).
    const projectEffort = config.agents?.profiles?.['test-writer']?.effort ?? null;
    assert.equal(projectEffort, name === 'dayflow' ? 'high' : null, name + ': the example sets what this test assumes');
    for (const platform of ['windows', 'linux']) {
      const result = good(config, { platform });
      assert.equal(result.config.profiles.effective['test-writer'].effort, projectEffort ?? 'medium', name + ': the effective test-writer effort before any mapping');
      const digest = createHash('sha256').update(JSON.stringify(asBeforeDefaultsChange({ config: result.config, resolution: result.resolution }, { rewriteEffort: projectEffort === null }))).digest('hex');
      assert.equal(digest, V1_GOLDEN[`${name}:${platform}`], `${name}/${platform}: a version 1 result changed`);
    }
  }
});

test('AC1 a version 1 result has no version 2 key: effective.schema_version 1, closed resolved_commands, closed verification', () => {
  const config = example('dayflow');
  materialize(ROOT, config);
  const result = good(config);
  assert.equal(result.config.schema_version, 1);
  assert.equal(result.resolution.schema_version, 1);
  for (const command of Object.values(result.config.resolved_commands)) assert.deepEqual(Object.keys(command).sort(), ['argv', 'cwd', 'description', 'exclusive_group', 'extra_args']);
  assert.deepEqual(Object.keys(result.config.verification), ['rules']);
  for (const key of ['device_acceptance', 'progress']) assert.equal(Object.hasOwn(result.config, key), false, key);
  assert.equal(Object.hasOwn(result.resolution.effective ?? {}, 'device_acceptance'), false);
});

test('AC1 the version 1 schema file is byte-identical to the committed one', () => {
  assert.equal(lfHash(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'))), V1_SCHEMA_LF_SHA256);
});

test('AC1/AC2 the supported versions are 1, 2 and 3 and the version 2 schema is a separate file declaring const 2', () => {
  assert.deepEqual([...SUPPORTED_SCHEMA_VERSIONS], [1, 2, 3]);
  const schema = JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/project-config.v2.schema.json'), 'utf8'));
  assert.equal(schema.properties.schema_version.const, 2);
  const v1 = JSON.parse(readFileSync(join(REPO, 'docs/workflow-config/project-config.v1.schema.json'), 'utf8'));
  assert.equal(v1.properties.schema_version.const, 1);
});

test('AC1 version 2 fields are unknown keys and errors in a version 1 file', () => {
  const cases = [
    ['/commands/build/covers', c => { c.commands.build.covers = ['unit']; }],
    ['/commands/build/expected_minutes', c => { c.commands.build.expected_minutes = 5; }],
    ['/commands/build/reads_neutral_paths', c => { c.commands.build.reads_neutral_paths = true; }],
    ['/verification/neutral_paths', c => { c.verification.neutral_paths = []; }],
    ['/device_acceptance', c => { c.device_acceptance = { environment_retry_limit: 1 }; }],
    ['/progress', c => { c.progress = { thresholds: { quiet_minutes: 5 } }; }]
  ];
  for (const [pointer, mutate] of cases) {
    const config = v2(mutate);
    config.schema_version = 1;
    const result = run(config);
    assert.equal(result.ok, false, pointer);
    expectDiagnostic(result, { code: 'schema.unknown-key', pointer });
  }
});

test('AC2 version 4 and version 0 stay unsupported and the message lists 1, 2, 3', () => {
  for (const literal of [4, 0, -1]) {
    const result = run(v2(c => { c.schema_version = literal; }));
    expectDiagnostic(result, { code: 'version.unsupported', pointer: '/schema_version', contains: ['supported: 1, 2, 3', 'no migration'] });
    assert.equal(result.diagnostics.length, 1);
  }
});

// ---------------------------------------------------------------------------------------------------------
// AC 2: version 2 loads and exposes exactly the settled effective fields

test('AC2 a version 2 document loads and exposes exactly the settled effective fields', () => {
  const result = good(v2());
  const effective = result.config;
  assert.equal(effective.schema_version, 2);
  assert.equal(result.resolution.schema_version, 1, 'the resolution record keeps its own format version');
  const commands = effective.resolved_commands;
  assert.deepEqual(Object.keys(commands.build).sort(), ['argv', 'covers', 'cwd', 'description', 'exclusive_group', 'expected_minutes', 'extra_args', 'reads_neutral_paths']);
  assert.deepEqual(commands.build.covers, ['unit', 'lint-check'], 'the declared list, not the closure');
  assert.equal(commands.build.expected_minutes, null);
  assert.equal(commands.build.reads_neutral_paths, false);
  assert.deepEqual(commands.unit.covers, []);
  assert.equal(commands.assemble.expected_minutes, 20);
  assert.equal(commands.validate.reads_neutral_paths, true);
  assert.deepEqual(effective.verification.neutral_paths, [{ path: 'docs', kind: 'directory', extensions: ['.md'] }, { path: 'NOTES.txt', kind: 'file' }]);
  assert.equal(effective.verification.rules.length, 1);
  assert.deepEqual(effective.device_acceptance, {
    shared_paths: [{ path: 'shared', kind: 'directory' }, { path: 'build.gradle', kind: 'file' }],
    full_suite_policy: 'Run the full suite when shared code changes', environment_retry_limit: 1
  });
  assert.deepEqual(effective.progress, { thresholds: { quiet_minutes: 5, long_running_minutes: 20, stall_multiple: 4 } }, 'only the keys the project declared');
  assert.deepEqual(result.resolution.effective.resolved_commands.build.covers, ['unit', 'lint-check']);
});

test('AC2 absent version 2 sections resolve to empty values; the defaults live in the consumer modules', () => {
  const result = good(v2(c => {
    delete c.verification.neutral_paths; delete c.device_acceptance; delete c.progress;
    c.commands = { build: { description: 'Build', argv: ['node', 'b.mjs'] } };
    c.verification.rules = [{ id: 'code', applies_when: 'code', commands: ['build'] }];
  }));
  const effective = result.config;
  assert.deepEqual(effective.verification, { rules: [{ id: 'code', applies_when: 'code', commands: ['build'] }], neutral_paths: [] });
  assert.deepEqual(effective.device_acceptance, { shared_paths: [], full_suite_policy: null, environment_retry_limit: null });
  assert.deepEqual(effective.progress, { thresholds: {} });
  assert.deepEqual(effective.resolved_commands.build.covers, []);
  const shared = JSON.parse(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'), 'utf8'));
  assert.equal(JSON.stringify(shared).includes('quiet_minutes'), false, 'config-defaults.v1.json is not extended');
});

test('AC2 platform variants keep covers, expected_minutes and reads_neutral_paths on the command, not the variant', () => {
  const config = v2(c => {
    c.commands.build = { description: 'Build', platforms: { windows: { argv: ['./gradlew.bat', 'build'] }, linux: { argv: ['./gradlew', 'build'] } }, covers: ['unit'], expected_minutes: 12 };
  });
  for (const platform of ['windows', 'linux']) {
    const result = good(config, { platform });
    assert.deepEqual(result.config.resolved_commands.build.covers, ['unit']);
    assert.equal(result.config.resolved_commands.build.expected_minutes, 12);
  }
  const variant = v2(c => { c.commands.build = { description: 'Build', platforms: { linux: { argv: ['x'], covers: ['unit'] } } }; });
  assert.equal(run(variant).ok, false, 'covers inside a platform variant is not allowed');
});

// ---------------------------------------------------------------------------------------------------------
// Load-time rules (plan section 2.3)

test('AC2 covers.unknown-command at /commands/<id>/covers/<n>', () => {
  const result = run(v2(c => { c.commands.build.covers = ['unit', 'ghost']; }));
  const d = expectDiagnostic(result, { code: 'covers.unknown-command', pointer: '/commands/build/covers/1' });
  assert.ok(d.message.includes('ghost'));
  assert.equal(findDiagnostics(result.diagnostics, { code: 'covers.unknown-command' }).length, 1);
});

test('AC2 covers.self at /commands/<id>/covers/<n>', () => {
  expectDiagnostic(run(v2(c => { c.commands.unit.covers = ['unit']; })), { code: 'covers.self', pointer: '/commands/unit/covers/0' });
});

test('AC2 covers.cycle at /commands/<id>/covers names the cycle (direct and transitive)', () => {
  const direct = run(v2(c => { c.commands.unit.covers = ['build']; }));
  const d1 = expectDiagnostic(direct, { code: 'covers.cycle' });
  assert.match(d1.pointer, /^\/commands\/(build|unit)\/covers$/);
  assert.ok(d1.message.includes('build') && d1.message.includes('unit'), d1.message);
  const transitive = run(v2(c => {
    c.commands.build.covers = ['unit'];
    c.commands.unit.covers = ['lint-check'];
    c.commands['lint-check'].covers = ['build'];
  }));
  const d2 = expectDiagnostic(transitive, { code: 'covers.cycle' });
  assert.match(d2.pointer, /^\/commands\/(build|unit|lint-check)\/covers$/);
  for (const id of ['build', 'unit', 'lint-check']) assert.ok(d2.message.includes(id), d2.message);
  assert.equal(findDiagnostics(transitive.diagnostics, { code: 'covers.cycle' }).length, 1, 'one diagnostic per cycle');
});

test('AC2 a diamond and a chain are not cycles, and covers works across exclusive groups', () => {
  const result = good(v2(c => {
    c.commands.build.covers = ['unit', 'lint-check'];
    c.commands.unit.covers = ['lint-check'];
    c.commands.build.exclusive_group = 'gradle';
    c.commands['lint-check'].exclusive_group = 'other';
  }));
  assert.deepEqual(result.config.resolved_commands.unit.covers, ['lint-check']);
});

test('AC2 neutral.path-rule and device.path-rule apply the loader path rules lexically; the path need not exist', () => {
  for (const bad of ['docs/aux.md', 'docs/a:b', 'docs/trailing.', 'docs/NUL']) {
    expectDiagnostic(run(v2(c => { c.verification.neutral_paths = [{ path: bad, kind: 'file' }]; })), { code: 'neutral.path-rule', pointer: '/verification/neutral_paths/0/path' });
    expectDiagnostic(run(v2(c => { c.device_acceptance.shared_paths = [{ path: bad, kind: 'file' }]; })), { code: 'device.path-rule', pointer: '/device_acceptance/shared_paths/0/path' });
  }
  good(v2(c => { c.verification.neutral_paths = [{ path: 'does/not/exist.md', kind: 'file' }]; c.device_acceptance.shared_paths = [{ path: 'also/missing', kind: 'directory' }]; }));
  // The pointer names the failing entry, not the first one.
  expectDiagnostic(run(v2(c => { c.verification.neutral_paths = [{ path: 'docs', kind: 'directory' }, { path: 'x/con', kind: 'file' }]; })), { code: 'neutral.path-rule', pointer: '/verification/neutral_paths/1/path' });
});

test('AC2 neutral.inside-tasks-root for the root itself and anything below it', () => {
  for (const path of ['docs/tasks', 'docs/tasks/2026-12-08-x/notes.md']) {
    const result = run(v2(c => { c.verification.neutral_paths = [{ path, kind: path.endsWith('.md') ? 'file' : 'directory' }]; }));
    expectDiagnostic(result, { code: 'neutral.inside-tasks-root', pointer: '/verification/neutral_paths/0/path' });
  }
  good(v2(c => { c.verification.neutral_paths = [{ path: 'docs/tasks-notes', kind: 'directory' }]; }));
});

test('AC2 neutral.never-neutral names the entry for instruction files, tool folders, settings, the config file and procedures', () => {
  const never = [
    ['CLAUDE.md', 'file'], ['docs/AGENTS.md', 'file'], ['claude.local.md', 'file'], ['plugin/skills/x/SKILL.md', 'file'],
    ['.claude', 'directory'], ['.claude/skills', 'directory'], ['.claude-plugin', 'directory'], ['.github', 'directory'], ['.github/workflows/ci.yml', 'file'],
    ['kordrun.config.json', 'file'], ['.gitignore', 'file'], ['sub/.gitattributes', 'file'], ['.gitmodules', 'file'], ['sub/.editorconfig', 'file'],
    ['docs/procedure.md', 'file']
  ];
  for (const [path, kind] of never) {
    const result = run(v2(c => { c.verification.neutral_paths = [{ path: 'docs', kind: 'directory' }, { path, kind }]; }));
    expectDiagnostic(result, { code: 'neutral.never-neutral', pointer: '/verification/neutral_paths/1/path' });
    assert.equal(findDiagnostics(result.diagnostics, { code: 'neutral.never-neutral' }).length, 1, path);
  }
  // Other files in the same places are fine: only the named never-neutral paths are refused.
  good(v2(c => { c.verification.neutral_paths = [{ path: 'docs', kind: 'directory' }, { path: 'README.md', kind: 'file' }, { path: 'docs/guide.md', kind: 'file' }, { path: 'kordrun.config.json.bak', kind: 'file' }]; }));
});

test('AC2 progress.threshold-order compares quiet_minutes with probable_stall_minutes after merging the defaults', () => {
  const quiet = (quiet_minutes, extra = {}) => v2(c => { c.progress = { thresholds: { quiet_minutes, ...extra } }; });
  expectDiagnostic(run(quiet(45)), { code: 'progress.threshold-order', pointer: '/progress/thresholds/quiet_minutes' });
  expectDiagnostic(run(quiet(60)), { code: 'progress.threshold-order', pointer: '/progress/thresholds/quiet_minutes' });
  good(quiet(44));
  expectDiagnostic(run(quiet(10, { probable_stall_minutes: 10 })), { code: 'progress.threshold-order', pointer: '/progress/thresholds/quiet_minutes' });
  good(quiet(10, { probable_stall_minutes: 11 }));
  expectDiagnostic(run(v2(c => { c.progress = { thresholds: { probable_stall_minutes: 5 } }; })), { code: 'progress.threshold-order', pointer: '/progress/thresholds/quiet_minutes' });
  good(v2(c => { c.progress = { thresholds: { probable_stall_minutes: 11 } }; }));
});

// ---------------------------------------------------------------------------------------------------------
// Schema bounds

test('AC2 schema bounds of the version 2 fields are enforced at the entry pointer', () => {
  const rows = [
    ['/commands/build/covers', c => { c.commands.build.covers = []; }],
    ['/commands/build/covers', c => { c.commands.build.covers = ['unit', 'unit']; }],
    ['/commands/build/covers/0', c => { c.commands.build.covers = [5]; }],
    ['/commands/assemble/expected_minutes', c => { c.commands.assemble.expected_minutes = 0; }],
    ['/commands/assemble/expected_minutes', c => { c.commands.assemble.expected_minutes = 1441; }],
    ['/commands/assemble/expected_minutes', c => { c.commands.assemble.expected_minutes = 1.5; }],
    ['/commands/validate/reads_neutral_paths', c => { c.commands.validate.reads_neutral_paths = 'yes'; }],
    ['/verification/neutral_paths/0/kind', c => { c.verification.neutral_paths[0].kind = 'glob'; }],
    ['/verification/neutral_paths/0/extensions', c => { c.verification.neutral_paths[0].extensions = []; }],
    ['/verification/neutral_paths/0/extensions', c => { c.verification.neutral_paths[0].extensions = ['.md', '.md']; }],
    ['/verification/neutral_paths/0/extensions/0', c => { c.verification.neutral_paths[0].extensions = ['md']; }],
    ['/verification/neutral_paths/0/extensions/0', c => { c.verification.neutral_paths[0].extensions = ['.' + 'x'.repeat(17)]; }],
    ['/verification/neutral_paths/0/extensions/0', c => { c.verification.neutral_paths[0].extensions = ['.m/d']; }],
    ['/device_acceptance/environment_retry_limit', c => { c.device_acceptance.environment_retry_limit = 4; }],
    ['/device_acceptance/environment_retry_limit', c => { c.device_acceptance.environment_retry_limit = -1; }],
    ['/device_acceptance/shared_paths/0/kind', c => { c.device_acceptance.shared_paths[0].kind = 'tree'; }],
    ['/device_acceptance/surprise', c => { c.device_acceptance.surprise = 1; }],
    ['/progress/thresholds/stall_multiple', c => { c.progress.thresholds.stall_multiple = 1; }],
    ['/progress/thresholds/stall_multiple', c => { c.progress.thresholds.stall_multiple = 11; }],
    ['/progress/thresholds/quiet_minutes', c => { c.progress.thresholds.quiet_minutes = 0; }],
    ['/progress/thresholds/long_running_minutes', c => { c.progress.thresholds.long_running_minutes = 1441; }],
    ['/progress/thresholds/surprise_minutes', c => { c.progress.thresholds.surprise_minutes = 5; }],
    ['/progress/thresholds', c => { c.progress.thresholds = {}; }],
    ['/progress', c => { c.progress = {}; }]
  ];
  for (const [pointer, mutate] of rows) {
    const result = run(v2(mutate));
    assert.equal(result.ok, false, pointer + ' accepted');
    assert.ok(result.diagnostics.some(d => d.pointer === pointer || d.pointer.startsWith(pointer + '/') || pointer.startsWith(d.pointer + '/')), `${pointer}: ${messages(result)}`);
  }
  // The documented edges are accepted.
  good(v2(c => {
    c.commands.assemble.expected_minutes = 1440; c.commands.validate.expected_minutes = 1;
    c.verification.neutral_paths[0].extensions = ['.md', '.MD', '.a1B2c3D4e5F6g7H8'];
    c.device_acceptance.environment_retry_limit = 0;
    c.progress.thresholds = { stall_multiple: 2, ci_long_running_minutes: 1440, usage_limit_grace_minutes: 1, agent_long_running_minutes: 1, probable_stall_minutes: 1440, quiet_minutes: 1 };
  }));
  good(v2(c => { c.device_acceptance.environment_retry_limit = 3; c.progress.thresholds = { stall_multiple: 10 }; }));
});

test('AC2 $comment is accepted in the new version 2 objects', () => {
  good(v2(c => {
    c.verification.neutral_paths[0].$comment = 'documents';
    c.device_acceptance.$comment = 'device';
    c.device_acceptance.shared_paths[0].$comment = 'shared';
    c.progress.$comment = 'progress';
    c.progress.thresholds.$comment = 'thresholds';
  }));
});

// ---------------------------------------------------------------------------------------------------------
// AC 2: lazy loading of the version 2 schema

function packageCopy(owner, { withV2 = true, v2Schema } = {}) {
  const dir = tempDir(owner, 'kordrun-config-pkg-');
  const copy = (from, to) => { mkdirSync(dirname(join(dir, to)), { recursive: true }); copyFileSync(join(REPO, from), join(dir, to)); };
  for (const name of ['config-json.mjs', 'config-schema.mjs', 'config-loader.mjs', 'config-defaults.v1.json']) copy('tools/workflow/' + name, 'tools/workflow/' + name);
  copy('docs/workflow-config/project-config.v1.schema.json', 'docs/workflow-config/project-config.v1.schema.json');
  if (withV2) copy('docs/workflow-config/project-config.v2.schema.json', 'docs/workflow-config/project-config.v2.schema.json');
  if (v2Schema) writeFileSync(join(dir, 'docs/workflow-config/project-config.v2.schema.json'), v2Schema(readFileSync(join(REPO, 'docs/workflow-config/project-config.v2.schema.json'), 'utf8')));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'kordrun', version: '9.9.9-copy', type: 'module', private: true }));
  return pathToFileURL(join(dir, 'tools/workflow/config-loader.mjs')).href;
}
async function useCopy(url, config) {
  put(ROOT, PROJECT_CONFIG_FILE, typeof config === 'string' ? config : json(config));
  const module = await import(url);
  return module.loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit({ ignored: SCRATCH }) });
}

test('AC2 a loader copy that ships only the version 1 schema still loads version 1 files', async t => {
  const url = packageCopy(t, { withV2: false });
  const result = await useCopy(url, minimal());
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
  assert.equal(result.config.schema_version, 1);
  const dayflow = example('dayflow');
  materialize(ROOT, dayflow);
  assert.equal((await useCopy(url, dayflow)).ok, true);
});

test('AC2 a corrupted version 2 schema throws only for version 2 documents; version 1 files are unaffected (lazy keyword check)', async t => {
  const url = packageCopy(t, { v2Schema: text => JSON.stringify({ ...JSON.parse(text), format: 'email' }, null, 2) });
  assert.equal((await useCopy(url, minimal())).ok, true, 'version 1 does not read the version 2 schema');
  let error;
  try { await useCopy(url, v2(c => { c.commands = {}; c.verification.rules = []; delete c.manual_acceptance; })); } catch (caught) { error = caught; }
  assert.ok(error, 'a version 2 document needs a valid version 2 schema');
  assert.equal(error.code, 'ERR_KORDRUN_DEFAULTS_INVALID');
});

test('AC2 a version 2 document loads from a copy that ships the version 2 schema', async t => {
  const url = packageCopy(t);
  const result = await useCopy(url, v2(c => { delete c.manual_acceptance; }));
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
  assert.equal(result.config.schema_version, 2);
});

test('AC2 the loader export list is unchanged by version 2', async () => {
  const loaderModule = await import('../tools/workflow/config-loader.mjs');
  assert.deepEqual(Object.keys(loaderModule).sort(), ['PROJECT_CONFIG_FILE', 'SUPPORTED_PLATFORMS', 'SUPPORTED_SCHEMA_VERSIONS', 'createGitAdapter', 'defaultMachineLocal', 'formatDiagnostic', 'loadConfig', 'platformFromNode', 'resolveCommandArgv', 'sourceHash']);
});

test('AC2 resolveCommandArgv still works on a version 2 configuration and ignores the version 2 fields', async () => {
  const { resolveCommandArgv } = await import('../tools/workflow/config-loader.mjs');
  const result = good(v2());
  const resolved = resolveCommandArgv(result.config, 'unit', ['--x']);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  assert.deepEqual(resolved.argv, ['node', '--test', '--x']);
  assert.equal(resolveCommandArgv(result.config, 'build', ['--x']).ok, false, 'extra_args is still false for build');
});

test('AC2 the version 2 example documents round-trip through clone without losing fields', () => {
  const config = v2();
  const copy = clone(config);
  assert.deepEqual(good(copy).config.verification.neutral_paths, config.verification.neutral_paths);
});
