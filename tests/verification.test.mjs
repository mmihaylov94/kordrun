// Configuration-aware verification (AC1 to AC8, plan revision 3 R3.2/R3.5/R3.8): `verify context|select|check` through the
// runtime CLI in isolated temporary repositories with a bare remote, plus hook-path isolation, a static no-child_process guard
// and the installed artifact running outside the source checkout. Configured commands are never executed here: only their
// rendered lines are compared (tests/shell-probe.test.mjs runs harmless probes through real shells).
//
// Runtime budget: one configured repository serves the whole configured flow (steps run in a fixed order; the steps that change
// the configuration come last). Large validation matrices (decisions, evidence shape, leak forms) run through the exported pure
// functions of verification.mjs on the real resolution of that repository, with a few CLI cases per exit code; the many
// `verify check` variants share one prepared selection and manifest and run concurrently (the command is read-only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync, realpathSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, json, lfHash, tempDir } from './config-fixtures.mjs';
import { mergeConfig } from './runtime-fixtures.mjs';
import { compareManifests } from '../tools/workflow/fingerprint.mjs';
import { renderCommand } from '../tools/workflow/command-render.mjs';
import { validateDecisions, evidenceShapeDiagnostics, leakPointers, decodeText } from '../tools/workflow/verification.mjs';
import { buildPlugin, installPlugin, verifyPlugin } from '../scripts/plugin-package.mjs';
import {
  GUIDE, verificationConfig, verificationProject, bootstrapProject, standardDecisions, decisionsFor, select, context, check, selectBuildCheck, buildEvidence,
  saveEvidence, saveManifest, writeTaskFile, readTaskFile, forgeOtherPlatformResolution, configurationReference, argvSha, absoluteForms, parsed, writeScratch, idOf, checkMany, contextCli, selectCli, checkCli
} from './verification-fixtures.mjs';
import { fixtureEdits, routeProject } from './verification-v2-fixtures.mjs';
import { LINUX, WORKFLOW_FILE, DERIVED_WORKFLOW_YAML, writeGhCase, utf16le, utf16be, utf8bom } from './ci-fixtures.mjs';

const HOST = process.platform === 'win32' ? 'windows' : 'linux';
const SHELL = process.platform === 'win32' ? 'powershell' : 'posix';
const E1 = 'evidence/005-verification.json';
const sha = text => /^[0-9a-f]{64}$/.test(text);
const codes = out => out.diagnostics.map(item => item.code);

function expectInvalid(r, code) {
  assert.equal(r.status, 2, r.raw);
  assert.equal(r.out.kind, 'kordrun-diagnostics');
  if (code) assert.ok(codes(r.out).includes(code), `no ${code} in ${JSON.stringify(r.out.diagnostics)}`);
  return r.out;
}
const expectPrecondition = (r, code) => {
  assert.equal(r.status, 3, r.raw);
  assert.equal(r.out.kind, 'kordrun-precondition');
  assert.equal(r.out.code, code);
  return r.out;
};

/** The line `verify select` must print for `id`: rendered from the loader's argv in the resolution, for this checkout. */
function expectedLine(p, taskPath, id, shell, extra = []) {
  const record = p.configRecords(taskPath).at(-1);
  const resolution = p.evidence(taskPath, record).resolution;
  const command = resolution.effective.resolved_commands[id];
  return renderCommand({ argv: [...command.argv, ...extra], cwd: command.cwd, repositoryRoot: realpathSync(p.root), platform: resolution.platform, shell });
}
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const effectiveOf = (p, taskPath) => p.evidence(taskPath, p.configRecords(taskPath).at(-1)).resolution.effective;

function installedArtifact(p) {
  const artifact = buildPlugin({ output: join(p.dir, 'artifact-build') });
  const home = join(p.dir, 'claude-home');
  const install = installPlugin(artifact.destination, home);
  const copy = join(p.dir, 'elsewhere', 'kordrun');
  mkdirSync(dirname(copy), { recursive: true });
  cpSync(install.target, copy, { recursive: true });
  return { artifact, home, install, copy, runtime: join(copy, 'tools/workflow/plugin-runtime.mjs') };
}

// ---------------------------------------------------------------------------------------------------------------

test('verification fixtures seed one clean commit with overrides and a tracked custom remote branch', t => {
  const config = verificationConfig({ repository: { remote: 'mirror', default_branch: 'stable' } });
  const files = { 'README.md': 'custom readme\n', [GUIDE]: 'custom guide\n', 'nested/extra.txt': 'extra\n' };
  const { p, taskPath } = verificationProject(t, { config, remoteName: 'mirror', defaultBranch: 'stable', files, start: false });
  assert.equal(taskPath, null);
  assert.equal(p.git('status', '--porcelain=v1', '--branch', '-uall'), '## stable...mirror/stable');
  assert.equal(p.git('symbolic-ref', 'refs/remotes/mirror/HEAD'), 'refs/remotes/mirror/stable');
  assert.equal(p.git('rev-list', '--all'), p.git('--git-dir=' + p.remote, 'rev-parse', 'HEAD'));
  const expected = {
    '.gitignore': '/.scratch/\n', 'kordrun.config.json': json(config), 'tools/placeholder.txt': 'tools\n',
    'app/placeholder.txt': 'app\n', 'src/code.txt': 'code\n', ...files
  };
  assert.deepEqual(p.git('ls-tree', '-r', '--name-only', 'HEAD').split('\n'), Object.keys(expected).sort());
  for (const [path, content] of Object.entries(expected)) assert.equal(p.read(path), content, path);
});

test('route fixtures start on the seeded commit and restore the original bytes for each row', t => {
  const bytes = Buffer.from([0xff, 0, 13, 10]);
  const files = { [GUIDE]: '', 'docs/PROCEDURE.md': 'procedure\n', 'assets/sample.bin': bytes };
  const { p, taskPath } = routeProject(t, { files });
  assert.equal(p.git('rev-list', '--all'), p.taskJson(taskPath).base_commit);
  assert.equal(p.read('README.md'), '# Runtime fixture\n');
  assert.equal(p.read('src/code.txt'), null, 'route files replace the default set');
  const index = () => readFileSync(join(p.root, '.git/index'));
  const before = index();
  const { edit, remove, restore, touched } = fixtureEdits(p);
  const other = fixtureEdits(p);
  other.edit('README.md', 'independent edit');
  edit('assets/sample.bin', 'first');
  edit('assets/sample.bin', 'second');
  remove(GUIDE);
  edit('new/file.txt', 'temporary');
  assert.equal(p.read('assets/sample.bin'), 'second');
  assert.equal(p.read(GUIDE), null);
  assert.equal(p.read('new/file.txt'), 'temporary');
  assert.deepEqual(index(), before);
  restore();
  assert.deepEqual(readFileSync(join(p.root, 'assets/sample.bin')), bytes);
  assert.equal(p.read(GUIDE), '');
  assert.equal(p.read('new/file.txt'), null);
  assert.deepEqual(touched(), []);
  assert.equal(p.read('README.md'), 'independent edit');
  other.restore();
  assert.equal(p.read('README.md'), '# Runtime fixture\n');
  p.write(GUIDE, 'next baseline');
  edit(GUIDE, 'another change');
  restore();
  assert.equal(p.read(GUIDE), 'next baseline');
  assert.deepEqual(index(), before);
});

test('AT-07/AC1-AC8 configured verification flow: context, selection, rendering, evidence checks, reuse, isolation and the installed artifact', async t => {
  const config = verificationConfig({ ci: { required_checks: [LINUX] } });
  const env = verificationProject(t, { config, files: {
    '.claude/settings.json': '{ "permissions": { "allow": [] } }\n',
    // A workflow whose inventory facts are all derived (ci-inventory.mjs): name, applicability and the two matrix check names.
    [WORKFLOW_FILE]: DERIVED_WORKFLOW_YAML
  } });
  const { p, taskPath } = env;
  const settingsBefore = readFileSync(join(p.root, '.claude/settings.json'));
  const effective = effectiveOf(p, taskPath);
  const dec = decisionsFor(['code']);
  const step = (title, fn) => t.test(title, fn);
  let installedRuntime = null;

  // ---- shared evidence preparation -------------------------------------------------------------------------
  const prepared = new Map();
  /** One selection and one saved manifest per decisions object (valid while the repository content is unchanged). */
  const prepare = async decisions => {
    const key = JSON.stringify(decisions);
    if (!prepared.has(key)) {
      const selected = (await select(p, taskPath, decisions));
      assert.equal(selected.status, 0, selected.raw);
      prepared.set(key, { selected, saved: saveManifest(p, taskPath, `m${prepared.size}-content.json`) });
    }
    return prepared.get(key);
  };
  let counter = 100;
  /** Build and save an evidence variant without checking it. `opts.saved` / `opts.manifestName` override the shared manifest. */
  const make = async (mutate, decisions = dec, opts = {}) => {
    const shared = (await prepare(decisions));
    counter += 1;
    const built = buildEvidence(p, taskPath, shared.selected, decisions, { mutate, ...(opts.manifestName ? { manifestName: opts.manifestName } : { saved: opts.saved ?? shared.saved }) });
    const rel = saveEvidence(p, taskPath, built.evidence, `${counter}-verification.json`);
    return { ...built, rel, selected: shared.selected };
  };
  /** Build every variant, then check them concurrently. Returns [{ ...built, result }]. */
  const batch = async specs => {
    const built = [];
    for (const [mutate, decisions, opts] of specs) built.push(await make(mutate, decisions, opts));
    const results = await checkMany(p, taskPath, built.map(item => item.rel));
    return built.map((item, index) => ({ ...item, result: results[index] }));
  };

  // ---- context and selection --------------------------------------------------------------------------------

  await step('AC1 verify context prints the configuration reference, rules, commands, docs, manual acceptance and checks (read-only)', async () => {
    const before = p.snapshot();
    const r = (await context(p, taskPath));
    assert.equal(r.status, 0, r.raw);
    const out = r.out;
    assert.equal(out.kind, 'kordrun-verification-context');
    assert.equal(out.configured, true);
    assert.deepEqual(out.configuration, configurationReference(p, taskPath));
    assert.equal(out.configuration.record_sequence, 1);
    assert.equal(out.configuration.resolution_path, 'config/001-resolution.json');
    assert.ok(sha(out.configuration.resolution_sha256) && sha(out.configuration.project_sha256) && sha(out.configuration.shared_sha256));
    assert.equal(out.configuration.platform, HOST);
    assert.deepEqual(out.rules.map(rule => rule.id), ['code', 'bundle', 'prose']);
    assert.equal(out.rules.find(rule => rule.id === 'prose').review_only, true, 'an empty command list is review-only');
    assert.equal(out.rules.find(rule => rule.id === 'code').review_only, false);
    assert.deepEqual(out.rules.find(rule => rule.id === 'code').commands, ['lint', 'unit-tests']);
    assert.equal(out.rules.find(rule => rule.id === 'code').applies_when, 'source changes');
    assert.deepEqual(out.commands['unit-tests'], { description: 'Unit tests', argv: ['node', '--test'], cwd: 'tools', exclusive_group: 'build', extra_args: true });
    assert.equal(out.commands.lint.cwd, '.');
    assert.equal(out.commands.lint.exclusive_group, null);
    assert.equal(out.commands.lint.extra_args, false);
    assert.deepEqual(out.docs, [{ path: 'README.md', when: 'always', auto_applies: true }, { path: GUIDE, when: 'user-facing changes', auto_applies: false }]);
    assert.equal(out.manual_acceptance[0].id, 'ui');
    assert.deepEqual(out.ci_required_checks, [LINUX]);
    assert.deepEqual(out.extra_verification, []);
    assert.equal(out.runner, 'single-sequential');
    assert.ok(out.decisions_template.rules.every(item => item.applies === null));
    assert.ok(!JSON.stringify(out).includes(realpathSync(p.root)), 'no absolute root in the context');
    assert.deepEqual(p.snapshot(), before, 'verify context is read-only');
  });

  await step('AC2/AC3/AC5 select prints audit-safe selection and template, and rendered lines only under run', async () => {
    const r = (await select(p, taskPath, decisionsFor(['code', 'bundle']), { shell: SHELL }));
    assert.equal(r.status, 0, r.raw);
    const out = r.out;
    assert.equal(out.kind, 'kordrun-verification-selection');
    assert.equal(out.configured, true);
    const ids = out.selection.commands.map(command => command.command_id);
    assert.deepEqual(ids, ['lint', 'unit-tests', 'build'], 'rule order, repeated lint keeps its first position (T-09)');
    assert.deepEqual(out.selection.commands[0].from_rules, ['code', 'bundle']);
    assert.equal(out.selection.runner, 'single-sequential');
    assert.deepEqual(out.selection.exclusive_groups, { build: ['unit-tests', 'build'] }, 'C-12');
    assert.deepEqual(out.selection.review_only, []);
    for (const command of out.selection.commands) {
      const resolved = effective.resolved_commands[command.command_id];
      assert.equal(command.argv_sha256, argvSha(resolved.argv));
      assert.equal(command.cwd, resolved.cwd, 'repository-relative cwd');
      assert.equal(command.additional, false);
    }
    assert.deepEqual(out.run.map(item => [item.command_id, item.sequence]), [['lint', 1], ['unit-tests', 2], ['build', 3]]);
    for (const item of out.run) assert.ok(same(item.line, expectedLine(p, taskPath, item.command_id, SHELL)), `${item.command_id}: ${item.line}`);
    if (SHELL === 'powershell') for (const item of out.run) assert.ok(item.line.includes('-ErrorAction Stop'));
    const safe = JSON.stringify({ selection: out.selection, evidence_template: out.evidence_template });
    for (const form of [...p.absoluteSecrets(), ...absoluteForms(realpathSync(p.root))]) assert.ok(!safe.includes(form), 'absolute form in selection/template: ' + form);
    assert.ok(!safe.includes('lint.mjs') && !safe.includes('--test'), 'no argv text in selection or template');
    assert.equal(out.evidence_template.kind, 'kordrun-verification');
    assert.equal(out.evidence_template.content.fingerprint, null);
    assert.ok(out.evidence_template.results.every(item => item.outcome === 'not-run'));
  });

  await step('AC3/C-07/C-07b the POSIX form (Git Bash style cwd on Windows) and literal arguments render as one quoted element each', async () => {
    const r = (await select(p, taskPath, decisionsFor(['bundle'], { additional_commands: ['quirky'] }), { shell: 'posix' }));
    assert.equal(r.status, 0, r.raw);
    for (const item of r.out.run) {
      assert.ok(same(item.line, expectedLine(p, taskPath, item.command_id, 'posix')));
      assert.match(item.line, /^cd -- '/);
      assert.ok(!item.line.includes('\\') || item.command_id === 'quirky', 'no backslash in a POSIX cwd');
    }
    const quirky = r.out.run.find(item => item.command_id === 'quirky').line;
    assert.ok(quirky.includes("'app.dayflow.task.* extra'") && quirky.includes("'$HOME'") && quirky.includes("'it'\\''s'"), quirky);
  });

  await step('T-09 additional commands are unioned after the rule commands, deduplicated, and never remove anything', async () => {
    const r = (await select(p, taskPath, decisionsFor(['code'], { additional_commands: ['lint', 'build'] }), { shell: SHELL }));
    assert.equal(r.status, 0, r.raw);
    assert.deepEqual(r.out.selection.commands.map(command => command.command_id), ['lint', 'unit-tests', 'build']);
    assert.equal(r.out.selection.commands[0].additional, true);
    assert.equal(r.out.selection.commands[2].additional, true);
    assert.deepEqual(r.out.selection.commands[2].from_rules, []);
    assert.deepEqual(r.out.run.map(item => item.sequence), [1, 2, 3]);
  });

  await step('V-06 a rule without commands is review-only: listed, never a command and never a passed check', async () => {
    const r = (await select(p, taskPath, decisionsFor(['prose']), { shell: SHELL }));
    assert.equal(r.status, 0, r.raw);
    assert.deepEqual(r.out.selection.commands, []);
    assert.deepEqual(r.out.selection.review_only, ['prose']);
    assert.deepEqual(r.out.run, []);
    assert.equal(r.out.evidence_template.review_only_results[0].outcome, 'pending');
  });

  await step('C-11 extra_args: allowed only for extra_args commands, validated by the loader, one element each', async () => {
    const ok = (await select(p, taskPath, decisionsFor(['code'], { extra_args: { 'unit-tests': ['--test-name-pattern', 'a b'] } }), { shell: 'posix' }));
    assert.equal(ok.status, 0, ok.raw);
    const line = ok.out.run.find(item => item.command_id === 'unit-tests').line;
    assert.ok(line.endsWith("'--test-name-pattern' 'a b'"), line);
    assert.equal(ok.out.selection.commands.find(item => item.command_id === 'unit-tests').argv_sha256, argvSha(effective.resolved_commands['unit-tests'].argv, ['--test-name-pattern', 'a b']));
    // Pure decision validation (the same function the CLI runs) for the refusals that do not need the loader.
    const diagnosticsOf = value => validateDecisions(value, effective).diagnostics.map(item => item.code);
    assert.ok(diagnosticsOf(decisionsFor(['code'], { extra_args: { lint: ['--fix'] } })).includes('arg.extra-not-allowed'));
    assert.ok(diagnosticsOf(decisionsFor(['code'], { extra_args: { 'unit-tests': 'a b' } })).includes('decisions.extra-args-type'));
    assert.ok(diagnosticsOf(decisionsFor(['code'], { extra_args: { ghost: ['x'] } })).includes('decisions.unknown-command'));
    // End to end: the loader's own diagnostics are passed through.
    expectInvalid((await select(p, taskPath, decisionsFor(['code'], { extra_args: { lint: ['--fix'] } }))), 'arg.extra-not-allowed');
    expectInvalid((await select(p, taskPath, decisionsFor(['code'], { extra_args: { 'unit-tests': [''] } }))), 'arg.empty');
    expectInvalid((await select(p, taskPath, decisionsFor(['code'], { extra_args: { 'unit-tests': ['a\nb'] } }))), 'arg.control-character');
    expectInvalid((await select(p, taskPath, decisionsFor(['code'], { extra_args: { build: [] } }))), 'decisions.extra-args-unselected');
    const wrapper = (await select(p, taskPath, decisionsFor([], { additional_commands: ['wrapper'], extra_args: { wrapper: ['%x'] } })));
    if (HOST === 'windows') {
      expectInvalid(wrapper, undefined);
      assert.ok(JSON.stringify(wrapper.out.diagnostics).includes('%'), 'the batch-target rule names the argument');
    } else assert.equal(wrapper.status, 0, wrapper.raw);
  });

  await step('AC2 decisions validation: every rule, manual entry and conditional doc is decided once with a reason', async () => {
    const dec0 = standardDecisions();
    const cases = {
      'decisions.missing': { ...dec0, rules: dec0.rules.slice(1) },
      'decisions.unknown-id': { ...dec0, rules: [...dec0.rules, { id: 'ghost', applies: true, reason: 'x' }] },
      'decisions.duplicate': { ...dec0, rules: [...dec0.rules, dec0.rules[0]] },
      'decisions.reason': { ...dec0, rules: [{ id: 'code', applies: true, reason: '   ' }, ...dec0.rules.slice(1)] },
      'decisions.applies': { ...dec0, rules: [{ id: 'code', applies: 'yes', reason: 'x' }, ...dec0.rules.slice(1)] },
      'decisions.entry-shape': { ...dec0, rules: [{ id: 'code', applies: true, reason: 'x', extra: 1 }, ...dec0.rules.slice(1)] },
      'decisions.unknown-command': { ...dec0, additional_commands: ['ghost'] },
      'decisions.docs-always': { ...dec0, docs: [...dec0.docs, { path: 'README.md', applies: true, reason: 'always applies' }] },
      'decisions.unknown-field': { ...dec0, surprise: true },
      'decisions.schema-version': { ...dec0, schema_version: 3 } // 2 is a supported decisions version since the verification-route change
    };
    const pure = value => validateDecisions(value, effective).diagnostics.map(item => item.code);
    for (const [code, value] of Object.entries(cases)) assert.ok(pure(value).includes(code), `${code}: ${pure(value)}`);
    assert.ok(pure({ ...dec0, manual_acceptance: [] }).includes('decisions.missing'));
    assert.ok(pure({ ...dec0, docs: [] }).includes('decisions.missing'));
    assert.ok(pure({ ...dec0, docs: [{ path: 'docs/nope.md', applies: true, reason: 'x' }] }).includes('decisions.unknown-id'));
    assert.ok(pure({ ...dec0, manual_acceptance: [{ id: 'ui', applies: true, reason: '' }] }).includes('decisions.reason'));
    assert.ok(pure(['not', 'an object']).includes('decisions.type'));
    assert.deepEqual(pure(dec0), [], 'the standard decisions are valid');
    // CLI: one case per diagnostic channel and the argument errors.
    expectInvalid((await select(p, taskPath, cases['decisions.missing'])), 'decisions.missing');
    expectInvalid((await select(p, taskPath, cases['decisions.docs-always'])), 'decisions.docs-always');
    const notJson = writeScratch(p, 'broken.json', '{ broken');
    expectInvalid(parsed(p.run(['verify', 'select', taskPath, '--decisions', notJson, '--shell', SHELL])), 'decisions.read');
    expectInvalid(parsed(p.run(['verify', 'select', taskPath, '--decisions', '.scratch/does-not-exist.json', '--shell', SHELL])), 'decisions.read');
    expectInvalid(parsed(p.run(['verify', 'select', taskPath, '--decisions', notJson, '--shell', 'cmd'])), 'usage.shell');
    expectInvalid(parsed(p.run(['verify', 'select', taskPath, '--shell', SHELL])), 'usage.decisions');
    expectInvalid(parsed(p.run(['verify', 'frobnicate', taskPath])), 'usage');
  });

  await step('AC5 a decisions file that contains an absolute path is rejected before anything is selected', async () => {
    const dec0 = standardDecisions({ rules: standardDecisions().rules.map((rule, index) => (index === 0 ? { ...rule, reason: 'changed ' + realpathSync(p.root) + '/src' } : rule)) });
    const r = (await select(p, taskPath, dec0));
    expectInvalid(r, 'decisions.absolute-path');
    assert.ok(!JSON.stringify(r.out).includes(realpathSync(p.root)), 'diagnostics never echo the path');
  });

  await step('F7 a wrong branch is exit 3 task-branch-mismatch for context, select and check', async () => {
    p.git('switch', '-q', '-c', 'elsewhere');
    try {
      expectPrecondition((await context(p, taskPath)), 'task-branch-mismatch');
      expectPrecondition((await select(p, taskPath, standardDecisions())), 'task-branch-mismatch');
      expectPrecondition((await check(p, taskPath, E1)), 'task-branch-mismatch');
    } finally { p.git('switch', '-q', env.branch); }
  });

  await step('F7 an uncommitted configuration edit is exit 3 config-uncommitted', async () => {
    const original = readFileSync(join(p.root, 'kordrun.config.json'), 'utf8');
    writeFileSync(join(p.root, 'kordrun.config.json'), json(mergeConfig(p.config, { project: { name: 'Edited, not committed' } })));
    try { expectPrecondition((await context(p, taskPath)), 'config-uncommitted'); } finally { writeFileSync(join(p.root, 'kordrun.config.json'), original); }
  });

  // ---- verify check ----------------------------------------------------------------------------------------

  await step('AC7 current and passed: exit 0, quoted sha256-utf8-lf-v1 of the evidence, nothing pending; task- and repository-relative paths agree', async () => {
    const built = (await selectBuildCheck(p, taskPath, dec, { name: '005-verification.json' }));
    const r = built.check;
    assert.equal(r.status, 0, r.raw);
    assert.equal(r.out.kind, 'kordrun-verification-check');
    assert.equal(r.out.status, 'current');
    assert.equal(r.out.verdict, 'passed');
    assert.deepEqual(r.out.stale_reasons, []);
    assert.equal(r.out.config_delta, null);
    assert.equal(r.out.content_delta, null);
    assert.deepEqual(r.out.pending, { manual: [], review_only: [] });
    assert.equal(r.out.evidence_sha256, lfHash(readFileSync(join(p.root, taskPath, E1))));
    assert.equal(built.selected.out.selection.commands.length, 2);
    const relative = parsed(p.run(['verify', 'check', taskPath, '--evidence', E1]));
    assert.equal(relative.status, 0, relative.raw);
    assert.equal(relative.out.evidence_path, E1);
  });

  await step('AC7 failed, not-run and additional-check failures exit 1 with the matching verdict', async () => {
    const [failedRun, notRun, additional, additionalOk] = await batch([
      [e => { e.results[1] = { ...e.results[1], exit_status: 3, outcome: 'failed', summary: 'tests failed' }; }],
      [e => { e.results[1] = { ...e.results[1], exit_status: null, outcome: 'not-run', summary: null }; }],
      [e => { e.additional_checks = [{ label: 'Project instruction: run the formatter', source: 'project-instructions', outcome: 'failed', note: 'diffs found' }]; }],
      [e => { e.additional_checks = [{ label: 'Acceptance criterion 3', source: 'task-acceptance', outcome: 'passed', note: null }]; }]
    ]);
    assert.equal(failedRun.result.status, 1, failedRun.result.raw);
    assert.equal(failedRun.result.out.status, 'current');
    assert.equal(failedRun.result.out.verdict, 'failed');
    assert.equal(notRun.result.status, 1);
    assert.equal(notRun.result.out.verdict, 'incomplete');
    assert.equal(additional.result.status, 1);
    assert.equal(additional.result.out.verdict, 'failed');
    assert.equal(additionalOk.result.status, 0, additionalOk.result.raw);
  });

  await step('AC7 invalid evidence is exit 2: outcome/exit status mismatch, coverage, sequence order (C-12) and forged selections', async () => {
    const specs = [
      ['evidence.outcome-exit-status', e => { e.results[0] = { ...e.results[0], outcome: 'passed', exit_status: 1 }; }],
      ['evidence.outcome-exit-status', e => { e.results[0] = { ...e.results[0], outcome: 'failed', exit_status: 0 }; }],
      ['evidence.results-coverage', e => { e.results.pop(); }],
      ['evidence.results-coverage', e => { e.results.push({ ...e.results[0], sequence: 3 }); }],
      ['evidence.results-coverage', e => { e.results[1].command_id = 'build'; }],
      ['evidence.results-sequence', e => { e.results[1].sequence = 1; }],
      ['evidence.results-sequence', e => { e.results[0].sequence = 2; e.results[1].sequence = 4; }],
      // m-7: a valid 1..n permutation that is not the selection order still claims a different run order than the printed one.
      ['evidence.results-sequence', e => { e.results[0].sequence = 2; e.results[1].sequence = 1; }],
      ['evidence.results-sequence', e => { e.results.reverse(); e.results[0].sequence = 1; e.results[1].sequence = 2; }],
      ['evidence.selection-mismatch', e => { e.selection.commands.pop(); }],
      ['evidence.selection-mismatch', e => { e.selection.commands[0].argv_sha256 = '0'.repeat(64); }],
      ['evidence.selection-mismatch', e => { e.selection.exclusive_groups = { build: ['lint'] }; }],
      [undefined, e => { e.decisions.rules[0].id = 'ghost'; }],
      [undefined, e => { e.decisions.rules[0].reason = ''; }],
      ['evidence.task-id', e => { e.task_id = '2026-01-01-other-task'; }],
      ['evidence.project-id', e => { e.project_id = 'someone-else'; }],
      ['evidence.configuration', e => { e.configuration.project_sha256 = 'f'.repeat(64); }],
      ['evidence.configuration-unknown', e => { e.configuration.record_sequence = 7; }],
      ['evidence.configuration-unknown', e => { e.configuration.resolution_sha256 = '1'.repeat(64); }]
    ];
    const built = await batch(specs.map(([, mutate]) => [mutate]));
    built.forEach((item, index) => expectInvalid(item.result, specs[index][0]));
  });

  await step('AC7 schema errors are exit 2: kind, version, shape, an unreadable file', async () => {
    const valid = readTaskFile(p, taskPath, E1);
    assert.deepEqual(evidenceShapeDiagnostics(structuredClone(valid)), [], 'the reference evidence has a valid shape');
    const shape = (code, mutate) => {
      const copy = structuredClone(valid);
      mutate(copy);
      assert.ok(evidenceShapeDiagnostics(copy).some(item => item.code === code), `${code} was not reported`);
    };
    shape('evidence.kind', e => { e.kind = 'other'; });
    shape('evidence.schema-version', e => { e.schema_version = 3; }); // 2 is a supported evidence version since the verification-route change
    shape('evidence.shell', e => { e.shell = 'cmd'; });
    shape('evidence.shape', e => { e.surprise = true; });
    shape('evidence.shape', e => { delete e.results; });
    shape('evidence.results', e => { e.results[0].outcome = 'maybe'; });
    shape('evidence.manual', e => { e.manual = [{ id: 'ui', status: 'done', evidence_path: null }]; });
    shape('evidence.manual', e => { e.manual = [{ id: 'ui', status: 'satisfied', evidence_path: '../x.md' }]; });
    shape('evidence.configuration', e => { e.configuration.platform = 'macos'; });
    shape('evidence.content', e => { e.content.manifest_path = '/etc/manifest.json'; });
    shape('evidence.reuse', e => { e.reuse = { from: 'evidence/x.json' }; });
    // CLI: one schema failure, an unreadable and a missing file, path and usage errors.
    writeTaskFile(p, taskPath, 'evidence/bad.json', '{ nope');
    const [kind] = await batch([[e => { e.kind = 'other'; }]]);
    expectInvalid(kind.result, 'evidence.kind');
    const [unreadable, missing, escape, notEvidence] = await checkMany(p, taskPath, ['evidence/bad.json', 'evidence/missing.json', '../task.json', 'task.json']);
    expectInvalid(unreadable, 'evidence.read');
    expectInvalid(missing, 'evidence.read');
    expectInvalid(escape, 'evidence.path');
    expectInvalid(notEvidence, 'evidence.path');
    expectInvalid(parsed(p.run(['verify', 'check', taskPath])), 'usage.evidence');
  });

  await step('AC7 manifests: a tampered manifest, a mismatched fingerprint and files changed during the run are exit 2', async () => {
    const tampered = (await make(() => {}, dec, { manifestName: 'tamper-content.json' }));
    const manifest = readTaskFile(p, taskPath, 'evidence/tamper-content.json');
    manifest.files[0] = { ...manifest.files[0], sha256: 'e'.repeat(64) };
    writeTaskFile(p, taskPath, 'evidence/tamper-content.json', manifest);
    // After-run manifest that differs from the before-run manifest: files changed while the commands ran.
    p.write('src/during-run.txt', 'created during the run\n');
    saveManifest(p, taskPath, 'after-run.json');
    rmSync(join(p.root, 'src/during-run.txt'));
    const built = await batch([
      [e => { e.content.fingerprint = 'd'.repeat(64); }],
      [e => { e.content.manifest_path = 'evidence/no-such-manifest.json'; }],
      [e => { e.content.after_manifest_path = 'evidence/after-run.json'; }]
    ]);
    const [tamperedResult] = await checkMany(p, taskPath, [tampered.rel]);
    expectInvalid(tamperedResult, 'evidence.manifest');
    expectInvalid(built[0].result, 'evidence.fingerprint');
    expectInvalid(built[1].result, 'evidence.manifest');
    expectInvalid(built[2].result, 'evidence.changed-during-run');
  });

  await step('L-06/AC7 content delta against the manifest is stale (exit 1) and lists added, removed and changed paths', async () => {
    const [fresh] = [(await make(() => {}))];
    assert.equal((await check(p, taskPath, fresh.rel)).status, 0);
    p.write('src/code.txt', 'changed\n');
    p.write('src/new-output.txt', 'untracked and not ignored\n');
    p.write('.scratch/ignored.txt', 'ignored\n');
    unlinkSync(join(p.root, 'tools/placeholder.txt'));
    try {
      const r = (await check(p, taskPath, fresh.rel));
      assert.equal(r.status, 1, r.raw);
      assert.equal(r.out.status, 'stale');
      assert.equal(r.out.verdict, 'passed');
      assert.ok(r.out.stale_reasons.find(item => item.code === 'content-delta'), JSON.stringify(r.out.stale_reasons));
      assert.deepEqual(r.out.content_delta.changed, ['src/code.txt']);
      assert.deepEqual(r.out.content_delta.removed, ['tools/placeholder.txt']);
      assert.ok(r.out.content_delta.added.includes('src/new-output.txt'), 'untracked, non-ignored output shows up (m10)');
      assert.ok(!r.out.content_delta.added.includes('.scratch/ignored.txt'));
      assert.ok(!JSON.stringify(r.out.content_delta).includes(taskPath), 'task audit files are never part of the delta');
    } finally {
      rmSync(join(p.root, 'src/new-output.txt'));
      p.write('src/code.txt', 'code\n');
      p.write('tools/placeholder.txt', 'tools\n');
    }
    assert.equal((await check(p, taskPath, fresh.rel)).status, 0, 'restored content is current again');
  });

  await step('R3.8 a platform that differs from the current one is stale (exit 1), not invalid', async () => {
    const other = HOST === 'windows' ? 'linux' : 'windows';
    const [item] = await batch([[e => { e.configuration.platform = other; }]]);
    assert.equal(item.result.status, 1, item.result.raw);
    assert.equal(item.result.out.status, 'stale');
    assert.ok(item.result.out.stale_reasons.some(reason => reason.code === 'platform-differs'), JSON.stringify(item.result.out.stale_reasons));
  });

  await step('AC7 manual acceptance: pending is listed but does not change the exit code; satisfied needs in-task evidence', async () => {
    const ui = standardDecisions({ rules: decisionsFor(['code']).rules, manual_acceptance: [{ id: 'ui', applies: true, reason: 'UI changed' }] });
    writeTaskFile(p, taskPath, 'evidence/ui-accepted.md', '# UI accepted\n');
    const specs = [
      [undefined, () => {}],
      [undefined, e => { e.manual = [{ id: 'ui', status: 'satisfied', evidence_path: 'evidence/ui-accepted.md' }]; }],
      ['evidence.manual', e => { e.manual = [{ id: 'ui', status: 'satisfied', evidence_path: null }]; }],
      ['evidence.manual', e => { e.manual = [{ id: 'ui', status: 'satisfied', evidence_path: 'evidence/never-written.md' }]; }],
      ['evidence.manual', e => { e.manual = []; }],
      ['evidence.manual', e => { e.manual = [{ id: 'ui', status: 'not-applicable', evidence_path: null }]; }],
      ['evidence.manual', e => { e.manual = [{ id: 'ghost', status: 'pending', evidence_path: null }, { id: 'ui', status: 'pending', evidence_path: null }]; }]
    ];
    const built = await batch(specs.map(([, mutate]) => [mutate, ui]));
    assert.equal(built[0].result.status, 0, built[0].result.raw);
    assert.deepEqual(built[0].result.out.pending.manual, ['ui']);
    assert.equal(built[1].result.status, 0, built[1].result.raw);
    assert.deepEqual(built[1].result.out.pending.manual, []);
    for (let index = 2; index < built.length; index += 1) expectInvalid(built[index].result, specs[index][0]);
  });

  await step('V-06 pending review-only rules are listed; every applicable review-only rule needs an entry', async () => {
    const prose = decisionsFor(['prose']);
    const [pending, reviewed, none, noReviewer] = await batch([
      [e => { e.review_only_results = [{ rule_id: 'prose', outcome: 'pending', reviewer: null, note: null }]; }, prose],
      [() => {}, prose],
      [e => { e.review_only_results = []; }, prose],
      [e => { e.review_only_results[0].reviewer = ''; }, prose]
    ]);
    assert.deepEqual(pending.result.out.pending.review_only, ['prose']);
    assert.equal(pending.selected.out.selection.commands.length, 0, 'a review-only rule is never a command');
    assert.deepEqual(reviewed.result.out.pending.review_only, []);
    expectInvalid(none.result, 'evidence.review-only-coverage');
    expectInvalid(noReviewer.result, 'evidence.review-only');
  });

  await step('AC5/R3.8 the leak scan rejects the repository root, home and temporary directories in every spelling', async () => {
    const root = realpathSync(p.root);
    const explicit = ['D:\\elsewhere\\file.txt', 'd:/elsewhere/file.txt', '\\\\server\\share\\x', 'see C:/Users/someone/x'];
    // K-8: the scan takes the temporary directory from the environment it runs in, so each directory is scanned under the
    // environment that names it: the process's own tmpdir() by default, p.tmp under the TMPDIR/TEMP/TMP override.
    const scans = [
      ['default environment', absoluteForms(p.root, root, homedir(), tmpdir()), null],
      ['TMPDIR override', absoluteForms(p.root, root, homedir(), p.tmp), p.tmp]
    ];
    assert.ok(new Set([...scans.flatMap(([, list]) => list), ...explicit]).size > 15);
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
    const restore = () => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
    try {
      for (const [label, list, override] of scans) {
        if (override) Object.assign(process.env, { TMPDIR: override, TEMP: override, TMP: override }); else restore();
        for (const form of new Set([...list, ...explicit])) {
          const found = leakPointers({ additional_checks: [{ label: 'note', note: 'ran at ' + form }] }, root);
          assert.ok(found.length > 0, `${label}: ${JSON.stringify(form)} was not rejected`);
          assert.ok(!JSON.stringify(found).includes(form), 'the pointers never echo the path');
        }
        assert.ok(leakPointers({ [root]: [] }, root).length > 0, 'a leaking key is found');
        assert.deepEqual(leakPointers({ note: 'tools/workflow/x.mjs and src/code.txt, 3:4, a:b' }, root), [], 'relative paths are fine');
      }
    } finally { restore(); }
    // End to end: native root, forward-slash root, the home directory and a stray drive path.
    const samples = [p.root, root.replaceAll('\\', '/'), homedir(), 'D:\\elsewhere\\file.txt'];
    const built = await batch(samples.map(form => [e => { e.additional_checks = [{ label: 'note', source: 'project-instructions', outcome: 'passed', note: 'ran at ' + form }]; }]));
    built.forEach((item, index) => {
      assert.equal(item.result.status, 2, `${samples[index]}: ${item.result.raw}`);
      assert.ok(codes(item.result.out).some(code => code.endsWith('.absolute-path')));
      assert.ok(!item.result.raw.includes(samples[index]), 'the diagnostics never echo the path');
    });
    const [keyed, clean] = await batch([
      [e => { e.decisions.extra_args = { [root]: [] }; }],
      [e => { e.additional_checks = [{ label: 'relative paths are fine', source: 'project-instructions', outcome: 'passed', note: 'tools/workflow/x.mjs and src/code.txt' }]; }]
    ]);
    assert.equal(keyed.result.status, 2);
    assert.equal(clean.result.status, 0, clean.result.raw);
  });

  await step('m3/R3.8 reuse is verified against manifests, not typed text', async () => {
    const base = (await prepare(dec));
    p.write('src/code.txt', 'edited after the first verification\n');
    p.write('src/extra.txt', 'new file\n');
    try {
      const fresh = saveManifest(p, taskPath, 'reuse-content.json');
      const truth = compareManifests(base.saved.manifest, fresh.manifest);
      assert.deepEqual(truth.changed, ['src/code.txt']);
      assert.deepEqual(truth.added, ['src/extra.txt']);
      const delta = { added: truth.added, removed: truth.removed, changed: truth.changed };
      const broken = readTaskFile(p, taskPath, E1);
      broken.kind = 'other';
      writeTaskFile(p, taskPath, 'evidence/009-broken.json', broken);
      const reuse = (expected, mutate, { overrides = {}, decisions = dec, content = delta } = {}) => [expected, (e) => {
        if (mutate) mutate(e);
        e.reuse = { from: E1, rationale: 'Only src/ prose changed; the tests do not read it.', reviewer: 'fixture reviewer', content_delta: content, ...overrides };
      }, decisions];
      const specs = [
        reuse(0),
        reuse('evidence.reuse-mismatch', null, { content: { added: [], removed: [], changed: [] } }),
        reuse('evidence.reuse-mismatch', null, { content: { added: ['src/extra.txt'], removed: [], changed: [] } }),
        reuse(undefined, null, { overrides: { from: 'evidence/never-existed.json' } }),
        reuse('evidence.reuse', null, { overrides: { rationale: '' } }),
        reuse('evidence.reuse', null, { overrides: { reviewer: ' ' } }),
        reuse('evidence.path', null, { overrides: { from: 'task.json' } }),
        reuse('evidence.reuse-mismatch', e => { e.results[0] = { ...e.results[0], summary: 'a different result' }; }),
        reuse('evidence.reuse-mismatch', null, { decisions: decisionsFor(['code', 'bundle']) }),
        reuse(undefined, null, { overrides: { from: 'evidence/009-broken.json' } })
      ];
      const built = await batch(specs.map(([, mutate, decisions]) => [mutate, decisions, { saved: fresh }]));
      assert.equal(built[0].result.status, 0, built[0].result.raw);
      assert.equal(built[0].result.out.status, 'current');
      for (let index = 1; index < specs.length; index += 1) expectInvalid(built[index].result, specs[index][0] || undefined);
      // A chain back to itself is refused.
      const own = built[0];
      const looped = structuredClone(own.evidence);
      looped.reuse.from = own.rel;
      writeTaskFile(p, taskPath, own.rel, looped);
      expectInvalid((await check(p, taskPath, own.rel)));
    } finally {
      rmSync(join(p.root, 'src/extra.txt'));
      p.write('src/code.txt', 'code\n');
    }
  });

  // ---- isolation, no execution and the installed artifact ----------------------------------------------------

  await step('AT-07 CLI end to end: verify context, select and check exit 0, stale 1, invalid evidence 2 and a missing task 3', async () => {
    // The tables above run in process through the same main functions; this step spawns the runtime itself (K-7).
    const context1 = contextCli(p, taskPath);
    assert.equal(context1.status, 0, context1.raw);
    const selected = selectCli(p, taskPath, dec);
    assert.equal(selected.status, 0, selected.raw);
    const built = buildEvidence(p, taskPath, selected, dec, { manifestName: 'cli-content.json' });
    const rel = saveEvidence(p, taskPath, built.evidence, 'cli-verification.json');
    const current = checkCli(p, taskPath, rel);
    assert.equal(current.status, 0, current.raw);
    assert.equal(current.out.status, 'current');
    p.write('src/code.txt', 'changed for the CLI case' + String.fromCharCode(10));
    try {
      const stale = checkCli(p, taskPath, rel);
      assert.equal(stale.status, 1, stale.raw);
      assert.equal(stale.out.status, 'stale');
    } finally { p.write('src/code.txt', 'code' + String.fromCharCode(10)); }
    const broken = structuredClone(built.evidence);
    broken.kind = 'other';
    saveEvidence(p, taskPath, broken, 'cli-broken.json');
    expectInvalid(checkCli(p, taskPath, 'cli-broken.json'));
    expectPrecondition(parsed(p.run(['verify', 'context', 'work/audit/2026-01-01-no-such-task'])), 'task-invalid');
  });

  await step('m-1 verdict review-only: nothing ran, so it is never "passed"; exit 0 only when every applicable review-only rule is reviewed', async () => {
    const prose = decisionsFor(['prose']);
    const note = { label: 'Instructions check', source: 'project-instructions', outcome: 'passed', note: 'ran' };
    const [reviewed, pending, withCheck, failedCheck, ran] = await batch([
      [() => {}, prose],
      [e => { e.review_only_results = [{ rule_id: 'prose', outcome: 'pending', reviewer: null, note: null }]; }, prose],
      [e => { e.additional_checks = [note]; }, prose],
      [e => { e.additional_checks = [{ ...note, outcome: 'failed' }]; }, prose],
      [() => {}]
    ]);
    assert.equal(reviewed.result.out.status, 'current');
    assert.equal(reviewed.result.out.verdict, 'review-only');
    assert.equal(reviewed.result.status, 0, reviewed.result.raw);
    assert.deepEqual(reviewed.result.out.pending.review_only, []);
    assert.equal(pending.result.out.verdict, 'review-only');
    assert.equal(pending.result.status, 1, pending.result.raw);
    assert.deepEqual(pending.result.out.pending.review_only, ['prose']);
    assert.equal(withCheck.result.out.verdict, 'passed', 'an additional check that ran makes it a verification');
    assert.equal(withCheck.result.status, 0, withCheck.result.raw);
    assert.equal(failedCheck.result.out.verdict, 'failed');
    assert.equal(failedCheck.result.status, 1);
    assert.equal(ran.result.out.verdict, 'passed', 'commands that ran keep the passed verdict');
  });

  await step('m-2 the leak scan matches home, temporary and root directories only at path boundaries', async () => {
    // A fake root makes the boundary rules testable on every host; the real home and temporary directories still leak.
    const clean = ['src/tmp/x', 'tests/tmpl', 'a/tmp', 'rootfs', 'src/root/x', 'the rootfs image', 'tmp and root'];
    for (const root of ['/tmp', '/root']) {
      assert.deepEqual(leakPointers({ notes: clean.map(text => ({ reason: text })), tmp: 'tmp/x' }, root), [], root);
    }
    const leaking = ['/tmp', '/tmp/', '/tmp/x', 'wrote /tmp/x', 'see "/tmp/x" for', 'x (/tmp/y)', '(/tmp)'];
    for (const text of leaking) assert.deepEqual(leakPointers({ reason: text }, '/tmp'), ['/reason'], text);
    for (const text of ['/root', '/root/.ssh/id', 'in /root now', "'/root/x'"]) assert.deepEqual(leakPointers({ reason: text }, '/root'), ['/reason'], text);
    for (const base of [tmpdir(), homedir(), p.root]) {
      assert.ok(leakPointers({ reason: 'ran in ' + join(base, 'x') }, realpathSync(p.root)).length > 0, base);
      assert.ok(leakPointers({ reason: join(base, 'x') }, realpathSync(p.root)).length > 0, base);
    }
    // r-3: file:// URLs of the home, temporary and repository directories are leaks too; a relative src/tmp/x is still not.
    const fileUrl = path => pathToFileURL(path).href;
    const locations = [join(homedir(), 'x', 'y.txt'), join(tmpdir(), 'x', 'y.txt'), join(realpathSync(p.root), 'src', 'code.txt'), tmpdir(), homedir()];
    for (const location of locations) {
      for (const text of [fileUrl(location), 'saved to ' + fileUrl(location) + ' for review', '(' + fileUrl(location) + ')']) {
        assert.deepEqual(leakPointers({ reason: text }, realpathSync(p.root)), ['/reason'], text);
      }
    }
    for (const [root, text] of [['/tmp', 'file:///tmp/x'], ['/tmp', 'see file:///tmp'], ['/root', 'file:///root/.ssh/id'], ['/home/someone', 'file:///home/someone/work/a.txt']]) {
      assert.deepEqual(leakPointers({ reason: text }, root), ['/reason'], root + ' ' + text);
    }
    for (const [root, text] of [['/tmp', 'file:///src/tmp/x'], ['/tmp', 'src/tmp/x'], ['/tmp', 'file:///tmpl/x'], ['/root', 'file:///rootfs/x']]) {
      assert.deepEqual(leakPointers({ reason: text }, root), [], root + ' ' + text);
    }
    // End to end: relative paths that merely contain "tmp" or "root" are accepted by verify select.
    const decisions = structuredClone(dec);
    decisions.rules[0].reason = 'source changed under src/tmp/x and tests/tmpl, see rootfs';
    const r = (await select(p, taskPath, decisions));
    assert.equal(r.status, 0, r.raw);
  });

  await step('m-6 a decisions path that cannot be read reports an error code, never an absolute path', async () => {
    const missing = join(p.tmp, 'no-such-dir', 'decisions.json');
    const garbage = join(p.tmp, 'decisions-garbage.json');
    writeFileSync(garbage, '{ not json');
    for (const [label, target] of [['missing file', missing], ['directory', p.tmp], ['not json', garbage]]) {
      const r = parsed(p.run(['verify', 'select', taskPath, '--decisions', target, '--shell', SHELL]));
      assert.equal(r.status, 2, `${label}: ${r.raw}`);
      assert.ok(codes(r.out).includes('decisions.read'), `${label}: ${r.raw}`);
      for (const form of absoluteForms(target, p.tmp, p.root, realpathSync(p.root))) assert.ok(!r.raw.includes(form), `${label}: the output contains ${form}`);
    }
  });

  await step('M-2 evidence, manifest and decisions files may be UTF-16LE, UTF-16BE or UTF-8 with a BOM (Windows PowerShell 5.1)', async () => {
    const text = '{"note":"café ✓","list":[1,2]}\r\n';
    const forms = { utf16le, utf16be, utf8bom };
    for (const [label, encode] of Object.entries(forms)) assert.equal(decodeText(encode(text)), text, label);
    assert.equal(decodeText(Buffer.from(text, 'utf8')), text);
    assert.throws(() => decodeText(Buffer.from([0x7b, 0xff, 0xfe, 0x7d])), 'invalid UTF-8 is refused, not guessed');

    const shared = (await prepare(dec));
    const base = (await make(() => {}));
    const evidenceText = readFileSync(join(p.root, ...taskPath.split('/'), ...base.rel.split('/')), 'utf8');
    const manifestText = JSON.stringify(shared.saved.manifest, null, 2);
    const names = [];
    for (const [label, encode] of Object.entries(forms)) {
      writeTaskFile(p, taskPath, `evidence/enc-${label}.json`, encode(evidenceText));
      names.push(`evidence/enc-${label}.json`);
      writeTaskFile(p, taskPath, `evidence/enc-manifest-${label}.json`, encode(manifestText));
    }
    const viaManifest = [];
    for (const label of Object.keys(forms)) viaManifest.push((await make(() => {}, dec, { saved: { ...shared.saved, manifest_path: `evidence/enc-manifest-${label}.json` } })).rel);
    const results = await checkMany(p, taskPath, [...names, ...viaManifest]);
    results.forEach((result, index) => {
      assert.equal(result.status, 0, `${[...names, ...viaManifest][index]}: ${result.raw}`);
      assert.equal(result.out.status, 'current');
      assert.equal(result.out.verdict, 'passed');
    });
    // sha256-utf8-lf-v1: UTF-16 evidence is hashed over its decoded text as UTF-8; a UTF-8 BOM stays part of the text.
    const lf = evidenceText.replaceAll('\r\n', '\n');
    assert.equal(results[0].out.evidence_sha256, createHash('sha256').update(Buffer.from(lf, 'utf8')).digest('hex'));
    assert.equal(results[1].out.evidence_sha256, results[0].out.evidence_sha256);
    assert.equal(results[2].out.evidence_sha256, createHash('sha256').update(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lf, 'utf8')])).digest('hex'));

    const plain = (await select(p, taskPath, dec));
    for (const [label, encode] of Object.entries(forms)) {
      const rel = `.scratch/decisions-${label}.json`;
      writeFileSync(join(p.root, rel), encode(JSON.stringify(dec, null, 2)));
      const r = parsed(p.run(['verify', 'select', taskPath, '--decisions', rel, '--shell', 'powershell']));
      assert.equal(r.status, 0, `${label}: ${r.raw}`);
      assert.deepEqual(r.out.selection, plain.out.selection, label);
    }
  });

  await step('RT-20 pattern: the hook path loads none of the verification, delivery, CI, rendering or loader modules', async t2 => {
    const logFile = join(p.dir, 'module-load.log');
    const preload = join(p.dir, 'log-modules.mjs');
    writeFileSync(preload, `import { registerHooks } from 'node:module';
import { appendFileSync } from 'node:fs';
const log = process.env.KORDRUN_LOAD_LOG;
if (typeof registerHooks !== 'function') appendFileSync(log, 'NO-REGISTER-HOOKS\\n');
else registerHooks({ resolve(specifier, context, next) { const result = next(specifier, context); appendFileSync(log, result.url + '\\n'); return result; } });
`);
    const options = { nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_LOAD_LOG: logFile } };
    const loaded = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');
    const forbidden = ['verification.mjs', 'ci-readiness.mjs', 'delivery.mjs', 'command-render.mjs', 'config-loader.mjs', 'project-context.mjs',
      'verification-route.mjs', 'device-scope.mjs', 'progress.mjs', 'process-runner.mjs', 'verify-run.mjs', 'ci-wait.mjs', 'output-diagnostics.mjs'];
    const hook = p.run(['hook'], { ...options, input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'isolation-session', agent_id: 'isolation-agent', agent_type: 'kordrun:planner' }) });
    assert.equal(hook.status, 0, hook.out);
    const seen = loaded();
    if (seen.includes('NO-REGISTER-HOOKS')) {
      // m-5: hosted runs must fail rather than silently skip the isolation proof; a local skip says it was not run.
      assert.ok(!process.env.GITHUB_ACTIONS, 'module.registerHooks is required on hosted runs to prove hook-path isolation');
      t2.skip('not run: this Node has no module.registerHooks');
      return;
    }
    assert.match(seen, /plugin-runtime\.mjs/, 'the preload observed the runtime loading');
    for (const name of forbidden) assert.ok(!seen.includes('/' + name), `the hook path loaded ${name}`);
    rmSync(logFile);
    const verify = p.run(['verify', 'context', taskPath], options);
    assert.equal(verify.status, 0, verify.out);
    const after = loaded();
    for (const name of ['verification.mjs', 'command-render.mjs', 'config-loader.mjs']) assert.ok(after.includes('/' + name), `verify did not load ${name}`);
    assert.ok(!after.includes('/ci-readiness.mjs') && !after.includes('/delivery.mjs'), 'a command loads only its own module');
    assert.ok(!after.includes('/progress.mjs'), 'verify never loads the progress classifier');
    // Criterion 30: verify context, like the hook, never loads the modules that execute commands or poll gh (only verify run and ci wait load them).
    for (const name of ['process-runner.mjs', 'verify-run.mjs', 'ci-wait.mjs', 'output-diagnostics.mjs']) assert.ok(!after.includes('/' + name), `verify context loaded ${name}`);
  });

  await step('AT-12 no execution: verify and delivery-context leave the working tree and permission files untouched (G-03)', async () => {
    const built = (await selectBuildCheck(p, taskPath, decisionsFor(['code', 'bundle'], { additional_commands: ['quirky', 'wrapper'] }), { name: '006-verification-all.json', manifestName: '006-content.json' }));
    assert.equal(built.check.status, 0, built.check.raw);
    p.run(['delivery-context', taskPath]);
    assert.ok(readFileSync(join(p.root, '.claude/settings.json')).equals(settingsBefore), 'settings.json is byte-identical');
    assert.deepEqual(readdirSync(join(p.root, '.claude')).sort(), ['settings.json']);
    for (const name of ['lint.mjs', 'build.mjs']) assert.equal(existsSync(join(p.root, name)), false, 'nothing is executed');
  });

  await step('AC14 the installed, relocated artifact runs verify, delivery-context and ci-readiness in a consuming repository', async () => {
    const { home, copy, runtime } = installedArtifact(p);
    assert.ok(home.startsWith(p.dir) && copy.startsWith(p.dir) && !copy.startsWith(REPO), 'an isolated Claude home outside the source checkout');
    assert.equal(existsSync(join(copy, 'docs/tasks')), false);
    const options = { runtime };
    const ctx = parsed(p.run(['verify', 'context', taskPath], options));
    assert.equal(ctx.status, 0, ctx.raw);
    assert.deepEqual(ctx.out.configuration, configurationReference(p, taskPath));
    const built = (await selectBuildCheck(p, taskPath, dec, { name: '007-verification-installed.json', manifestName: '007-content.json', shell: SHELL, run: options, options }));
    assert.equal(built.selected.status, 0, built.selected.raw);
    assert.ok(same(built.selected.out.run[0].line, expectedLine(p, taskPath, 'lint', SHELL)), 'the installed renderer matches the source renderer');
    assert.equal(built.check.status, 0, built.check.raw);
    assert.equal(built.check.out.status, 'current');

    const delivery = parsed(p.run(['delivery-context', taskPath], options));
    assert.equal(delivery.status, 1, 'the fixture remote is a local path, so delivery stops (U-2): ' + delivery.raw);
    assert.ok(delivery.out.problems.some(problem => problem.code === 'remote-url-unparsed'));
    const localUrl = p.git('remote', 'get-url', 'upstream');
    p.git('remote', 'set-url', 'upstream', 'https://github.com/owner/rt-demo.git');
    try {
      const delivered = parsed(p.run(['delivery-context', taskPath], options));
      assert.equal(delivered.status, 0, delivered.raw);
      assert.equal(delivered.out.remote, 'upstream');
    } finally { p.git('remote', 'set-url', 'upstream', localUrl); }

    const head = p.git('rev-parse', 'HEAD');
    const written = writeGhCase(p, taskPath, 'installed', { head, base: 'trunk', verification: E1 });
    const ci = parsed(p.run(['ci-readiness', taskPath, '--input', written.arg], options));
    assert.equal(ci.status, 0, ci.raw);
    assert.equal(ci.out.decision, 'ready');
    assert.deepEqual(ci.out.declared, [LINUX]);
    assert.equal(ci.out.verification.status, 'current');
    assert.equal(ci.out.verification.evidence_sha256, lfHash(readFileSync(join(p.root, taskPath, E1))));
    installedRuntime = runtime;
  });

  // ---- configuration changes (these mutate the repository: keep them last) ------------------------------------

  await step('F7 an invalid committed configuration is exit 3 config-invalid with the loader diagnostics; no fallback (source and installed runtime)', async () => {
    p.commitConfig(json({ ...p.config, bogus_setting: true }));
    for (const options of [undefined, installedRuntime ? { runtime: installedRuntime } : undefined]) {
      const r = parsed(p.run(['verify', 'context', taskPath], options));
      expectPrecondition(r, 'config-invalid');
      assert.ok(r.raw.includes('bogus_setting'), 'the loader diagnostics are printed:\n' + r.raw);
    }
    expectPrecondition((await select(p, taskPath, standardDecisions())), 'config-invalid');
    p.git('revert', '--no-edit', 'HEAD');
    assert.equal((await context(p, taskPath)).status, 0);
  });

  await step('R2-6 a machine-local resolver failure is exit 3 machine-local-invalid (not config-invalid), with its own headline and no value', async () => {
    const canary = 'relative-audit-canary';
    const r = parsed(p.run(['verify', 'context', taskPath], { env: { KORDRUN_AUDIT_HOME: canary, DAYFLOW_AUDIT_HOME: canary } }));
    const out = expectPrecondition(r, 'machine-local-invalid');
    assert.match(out.message, /Machine-local configuration is invalid/);
    assert.doesNotMatch(out.message, /kordrun\.config\.json is invalid/);
    assert.ok((out.details?.diagnostics ?? []).length > 0, r.raw);
    assert.ok(!r.raw.includes(canary), 'values are never printed');
    assert.equal((await context(p, taskPath)).status, 0, 'without the bad variable the context resolves again');
  });

  await step('F7/L-06 a committed configuration change is exit 3 until resume; then older evidence is stale (exit 1) with the changed sources', async () => {
    const base = (await make(() => {}));
    assert.equal((await check(p, taskPath, base.rel)).status, 0);
    p.commitConfig(json(mergeConfig(p.config, { project: { name: 'Renamed after verification' } })));
    const out = expectPrecondition((await context(p, taskPath)), 'config-changed-unresolved');
    assert.ok(out.details.changed_sources.includes('kordrun.config.json'));
    assert.match(out.message, /resume/);
    expectPrecondition((await select(p, taskPath, standardDecisions())), 'config-changed-unresolved');
    const unresolved = expectPrecondition((await check(p, taskPath, base.rel)), 'config-changed-unresolved');
    assert.ok(unresolved.details.changed_sources.includes('kordrun.config.json'));
    p.ok(['resume', taskPath]);
    const after = (await context(p, taskPath));
    assert.equal(after.status, 0, after.raw);
    assert.equal(after.out.configuration.record_sequence, 2);
    const stale = (await check(p, taskPath, base.rel));
    assert.equal(stale.status, 1, stale.raw);
    assert.equal(stale.out.status, 'stale', 'stale configuration is exit 1, not exit 2');
    const newer = stale.out.stale_reasons.find(item => item.code === 'config-newer-record');
    assert.ok(newer, JSON.stringify(stale.out.stale_reasons));
    assert.equal(newer.details.from, 1);
    assert.equal(newer.details.to, 2);
    assert.deepEqual(stale.out.config_delta, newer.details);
    assert.ok(newer.details.changed_sources.includes('kordrun.config.json'));
    assert.ok(!JSON.stringify(stale.out).includes('Renamed after verification'), 'no configuration values in the output');
  });

  await step('M-1 a resolution recorded on the other platform still yields current evidence on this one; platform-differs only when the evidence platform differs', async () => {
    const other = forgeOtherPlatformResolution(p, taskPath);
    assert.notEqual(other, HOST);
    const hostWrapper = HOST === 'windows' ? './wrapper.bat' : './wrapper.sh';
    const otherWrapper = other === 'windows' ? './wrapper.bat' : './wrapper.sh';
    const decisions = decisionsFor(['code'], { additional_commands: ['wrapper'] });
    assert.equal((await context(p, taskPath)).status, 0, 'the sources are unchanged: the configuration is current, not changed-unresolved');

    // verify select computes the selection from the live configuration for this platform, which is what it renders.
    const selected = (await select(p, taskPath, decisions));
    assert.equal(selected.status, 0, selected.raw);
    const wrapper = selected.out.selection.commands.find(command => command.command_id === 'wrapper');
    assert.equal(wrapper.argv_sha256, argvSha([hostWrapper]), 'argv_sha256 describes the argv that was rendered for this platform');
    assert.notEqual(wrapper.argv_sha256, argvSha([otherWrapper]));
    assert.equal(selected.out.evidence_template.configuration.platform, HOST);
    assert.ok(selected.out.run.find(item => item.command_id === 'wrapper').line.includes(hostWrapper.slice(2)), 'the rendered line is for this platform');

    // Evidence recorded for this platform is current and passed.
    const onHost = buildEvidence(p, taskPath, selected, decisions, { manifestName: 'm1-host.json', mutate: e => { e.configuration.platform = HOST; } });
    const hostRel = saveEvidence(p, taskPath, onHost.evidence, 'm1-host-verification.json');
    const current = (await check(p, taskPath, hostRel));
    assert.equal(current.status, 0, current.raw);
    assert.equal(current.out.status, 'current');
    assert.equal(current.out.verdict, 'passed');
    assert.ok(!current.out.stale_reasons.some(reason => reason.code === 'platform-differs'), JSON.stringify(current.out.stale_reasons));

    // Evidence that names the other platform (the recorded one) is stale because the evidence platform differs from this one.
    const onOther = buildEvidence(p, taskPath, selected, decisions, { manifestName: 'm1-other.json', mutate: e => {
      e.configuration.platform = other;
      e.selection.commands.find(command => command.command_id === 'wrapper').argv_sha256 = argvSha([otherWrapper]);
    } });
    const otherRel = saveEvidence(p, taskPath, onOther.evidence, 'm1-other-verification.json');
    const differs = (await check(p, taskPath, otherRel));
    assert.equal(differs.status, 1, differs.raw);
    assert.equal(differs.out.status, 'stale');
    const reason = differs.out.stale_reasons.find(item => item.code === 'platform-differs');
    assert.ok(reason, JSON.stringify(differs.out.stale_reasons));
    assert.equal(reason.details.evidence, other);
    assert.equal(reason.details.current, HOST);

    // r-2: reuse from evidence recorded on another platform is refused at /reuse/platform; reuse from this platform is accepted.
    const reuseOf = (name, from) => buildEvidence(p, taskPath, selected, decisions, { saved: onHost.saved, mutate: e => {
      e.configuration.platform = HOST;
      e.reuse = { from, rationale: 'Nothing changed since the referenced run.', reviewer: 'fixture reviewer', content_delta: { added: [], removed: [], changed: [] } };
    } });
    const sameRel = saveEvidence(p, taskPath, reuseOf('same', hostRel).evidence, 'm1-reuse-same.json');
    const crossRel = saveEvidence(p, taskPath, reuseOf('cross', otherRel).evidence, 'm1-reuse-cross.json');
    const same = await check(p, taskPath, sameRel);
    assert.equal(same.status, 0, same.raw);
    assert.equal(same.out.status, 'current');
    const cross = await check(p, taskPath, crossRel);
    assert.equal(cross.status, 2, cross.raw);
    assert.ok(cross.out.diagnostics.some(item => item.code === 'evidence.reuse-mismatch' && item.pointer === '/reuse/platform'), JSON.stringify(cross.out.diagnostics));
  });
});

// ---------------------------------------------------------------------------------------------------------------

test('AC8/L-06 unconfigured, historical and adopted tasks', async t => {
  const hist = bootstrapProject(t, { slug: 'historic' });
  const { p, taskPath } = hist;

  await t.test('AC8 a bootstrap task: context, select and check print "configuration not recorded" and require nothing (exit 0)', async () => {
    const ctx = (await context(p, taskPath));
    assert.equal(ctx.status, 0, ctx.raw);
    assert.equal(ctx.out.configured, false);
    assert.equal(ctx.out.configuration, 'configuration not recorded');
    assert.ok(ctx.out.guidance);
    const sel = parsed(p.run(['verify', 'select', taskPath, '--decisions', '.scratch/none.json', '--shell', SHELL]));
    assert.equal(sel.status, 0, sel.raw);
    assert.equal(sel.out.configured, false);
    const chk = parsed(p.run(['verify', 'check', taskPath, '--evidence', 'evidence/none.json']));
    assert.equal(chk.status, 0, chk.raw);
    assert.equal(chk.out.configured, false);
  });

  await t.test('historical audits still read and render: record, report and fingerprint work on the bootstrap task', async () => {
    p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'History', next_action: 'Continue', open_items: [] }));
    p.ok(['record', taskPath, '--input', '.scratch/event.json', '--adopt-legacy']);
    p.ok(['report', taskPath]);
    assert.ok(existsSync(join(p.root, taskPath, 'metrics/agents.json')));
    assert.match(p.ok(['fingerprint']).stdout.trim(), /^[0-9a-f]{64}$/);
  });

  await t.test('F7 configuration committed later is not adopted: exit 3 config-not-adopted until resume; then it works', async () => {
    p.commitConfig(json({ schema_version: 1, project: { id: 'hist-demo', name: 'Historical' },
      repository: { host: 'github', slug: 'owner/hist-demo', default_branch: 'trunk' }, tasks: { root: 'docs/tasks' } }));
    const out = expectPrecondition((await context(p, taskPath)), 'config-not-adopted');
    assert.match(out.message, /resume/);
    expectPrecondition((await select(p, taskPath, standardDecisions())), 'config-not-adopted');
    p.ok(['resume', taskPath]);
    const adopted = (await context(p, taskPath));
    assert.equal(adopted.status, 0, adopted.raw);
    assert.equal(adopted.out.configured, true);
    assert.deepEqual(adopted.out.rules, []);
    p.ok(['report', taskPath]);
    assert.equal(readTaskFile(p, taskPath, 'task.json').id, idOf(taskPath), 'task.json is untouched');
  });
});

// ---------------------------------------------------------------------------------------------------------------

/**
 * Source with comments and string/template literal text blanked, so only executable tokens remain. Template
 * substitutions (dollar-brace expressions) are code and are kept, recursively. Regex literals are not special-cased.
 */
function codeOnly(source) {
  const TICK = '`';
  function scan(start, inSubstitution) {
    let out = '', i = start, depth = 0;
    while (i < source.length) {
      const c = source[i], n = source[i + 1];
      if (c === '/' && n === '/') { while (i < source.length && source[i] !== '\n') i++; }
      else if (c === '/' && n === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; out += ' '; }
      else if (c === '"' || c === "'") {
        i++;
        while (i < source.length && source[i] !== c) { if (source[i] === '\\') i++; i++; }
        i++; out += '""';
      } else if (c === TICK) {
        i++; out += '""';
        while (i < source.length && source[i] !== TICK) {
          if (source[i] === '\\') i += 2;
          else if (source[i] === '$' && source[i + 1] === '{') { const inner = scan(i + 2, true); out += ' ( ' + inner.out + ' ) '; i = inner.i; }
          else i++;
        }
        i++;
      } else if (inSubstitution && c === '{') { depth++; out += c; i++; }
      else if (inSubstitution && c === '}') { if (depth === 0) return { out, i: i + 1 }; depth--; out += c; i++; }
      else { out += c; i++; }
    }
    return { out, i };
  }
  return scan(0, false).out;
}

test('AT-12 static guard: codeOnly blanks comments and literal text but keeps code, including template substitutions', () => {
  const uses = source => /\bprocess\b/.test(codeOnly(source));
  const sub = expression => 'const a = `x ${' + expression + '} y`;';
  // Mentions in comments and literals are not executable use.
  assert.equal(uses("// process.env\nconst a = 'process.env' + `process.argv`; /* process.exit() */ const b = \"process['env']\";"), false);
  assert.equal(uses('const a = `the process is {not code}`;'), false);
  // Executable use is found, however it is spelled.
  assert.equal(uses('const a = process.env.X;'), true);
  assert.equal(uses('const a = process\n  .env.X;'), true);
  assert.equal(uses(sub('process.env.X')), true);
  assert.equal(uses(sub('{ k: 1 }.k + process.pid')), true);
  assert.equal(uses("const a = process['env'];"), true);
  assert.equal(uses('const a = globalThis.process;'), true);
  assert.equal(uses('const { process: p } = globalThis;'), true);
});

/**
 * The module specifiers a source file really imports: `import ... from '...'` and `export ... from '...'` statements (single or
 * multi-line, starting a line), side-effect `import '...'`, dynamic `import('...')` and `require('...')`. Comments are removed
 * first; text inside a string that merely contains `from '` is not an import (repair round 1: no reworded strings are needed).
 */
const importsOf = text => {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '').replace(/([^:'"`])\/\/.*$/gm, '$1');
  const found = [];
  for (const pattern of [/^[ \t]*(?:import|export)\s[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]/gm, /^[ \t]*import\s*['"]([^'"]+)['"]/gm,
    /(?<![\w.$])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /(?<![\w.$])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g]) {
    for (const match of code.matchAll(pattern)) found.push([match.index, match[1]]);
  }
  return found.sort((a, b) => a[0] - b[0]).map(item => item[1]);
};

test('AT-12 static guard: the import scanner finds real imports and ignores text that only looks like one', () => {
  const real = [
    ["import { a } from './a.mjs';", ['./a.mjs']], ["import x from 'node:fs';", ['node:fs']], ["export { a } from './b.mjs';", ['./b.mjs']], ["export * from './c.mjs';", ['./c.mjs']],
    ['import {\n  a,\n  b\n} from "./d.mjs";', ['./d.mjs']], ["import './side.mjs';", ['./side.mjs']], ["const m = await import('./e.mjs');", ['./e.mjs']],
    ['const m = await import( "./f.mjs" );', ['./f.mjs']], ["const c = require('node:child_process');", ['node:child_process']],
    ["import { a } from './a.mjs';\nimport { b } from './b.mjs';", ['./a.mjs', './b.mjs']], ["  import * as ns from 'node:path';", ['node:path']]
  ];
  for (const [source, expected] of real) assert.deepEqual(importsOf(source), expected, source);
  const lookalikes = [
    "const a = 'imported from \\'./x.mjs\\' by the caller';", 'const b = "(from \'./y.mjs\')";', "const c = `the file comes from './z.mjs'`;",
    "throw new Error('refused (from \\'./w.mjs\\')');", "// import { q } from './comment.mjs';", "/* import './block.mjs'; */",
    "const d = 'a string with import(\\'./nope.mjs\\') inside';", "const e = x.from('./method.mjs'); const f = Array.from('abc');"
  ];
  for (const source of lookalikes) assert.deepEqual(importsOf(source), [], source);
  // Real imports next to such text are still found.
  assert.deepEqual(importsOf("import { a } from './a.mjs';\nconst s = 'text from \\'./not.mjs\\'';\n// from './not-either.mjs'\nexport { b } from './b.mjs';"), ['./a.mjs', './b.mjs']);
});

/** Criterion 30: every way to start a process. `.exec(` is a RegExp method, so exec is matched only as a free call. */
const PROCESS_CALL = /\b(?:execFileSync|execFile|execSync|spawnSync|spawn|fork)\s*\(|(?<![\w$.])exec\s*\(/;

test('AT-12 static guard: the process-call pattern finds every spelling and ignores regular expression exec (criterion 30)', () => {
  for (const call of ["exec('x')", "execFile('x')", "execSync('x')", "execFileSync('x')", "spawn('x')", "spawnSync('x')", "fork('x')", "cp.spawn ('x')",
    "childProcess.execFile('x')", "await exec('x')"]) assert.ok(PROCESS_CALL.test(call), call);
  for (const text of ['const m = /a(b)/.exec(line);', 'GH_ERROR.exec(text)', 'const execution = 1;', 'forked(1)', 'preexec (x)']) assert.equal(PROCESS_CALL.test(text), false, text);
});

test('AT-12 static guard: the new modules never import child_process and only delivery-neutral dependencies', () => {
  const expected = {
    'command-render.mjs': [],
    'verification.mjs': ['./config-loader.mjs', './command-render.mjs', './verification-route.mjs', './device-scope.mjs'],
    // The route classifier and the device rules are pure: node:crypto at most, no local import (plan 005 section 7.1).
    'verification-route.mjs': [],
    'device-scope.mjs': [],
    // The progress classifier has no import at all and no process object (plan 005 section 7.2).
    'progress.mjs': [],
    // The derived workflow inventory is pure: the caller passes git output in.
    'ci-readiness.mjs': ['./ci-inventory.mjs'],
    'ci-inventory.mjs': [],
    'delivery.mjs': [],
    // The profile evaluator is imported by task-record.mjs and project-context.mjs, so it is also loaded on the hook path:
    // no local import and no process API keeps that path loader-free (plan delta 008, section 2.1).
    'dispatch-profile.mjs': [],
    // verify run and ci wait receive their process and gh access through injected functions (criterion 30): no child_process import and no
    // process call. verify-run builds on the verification module, ci-wait on the readiness and delivery modules, nothing else.
    'verify-run.mjs': ['./verification.mjs', './verify-coordination.mjs', './output-diagnostics.mjs'],
    // Issue #22 repair round 4: the output digest is pure text processing; no local import and no process API.
    'output-diagnostics.mjs': [],
    'ci-wait.mjs': ['./ci-readiness.mjs', './delivery.mjs'],
    // Issue #22: the coordination helpers are imported by verify-run.mjs and (statically) by task-record.mjs, so they are also on
    // the hook path: no process API and no static local import; verify focused and verify stats load the verification modules lazily.
    'verify-coordination.mjs': ['./config-loader.mjs', './command-render.mjs', './verification.mjs']
  };
  for (const [file, allowedLocal] of Object.entries(expected)) {
    const text = readFileSync(join(REPO, 'tools/workflow', file), 'utf8');
    const imports = importsOf(text);
    assert.ok(!imports.some(item => /child_process/.test(item)), `${file} imports child_process`);
    assert.ok(!PROCESS_CALL.test(text.replace(/\/\/.*$/gm, '')), `${file} calls a process API`);
    // The evaluator is loaded on the hook path and must stay pure: no process object at all (the environment is injected).
    if (file === 'progress.mjs') assert.deepEqual(imports, [], 'progress.mjs has no import at all');
    if (file === 'verification-route.mjs' || file === 'device-scope.mjs') for (const item of imports) assert.equal(item, 'node:crypto', `${file} imports ${item}`);
    if (file === 'dispatch-profile.mjs' || file === 'progress.mjs') assert.ok(!/\bprocess\b/.test(codeOnly(text)), `${file} refers to the process object`);
    for (const item of imports.filter(entry => entry.startsWith('.'))) assert.ok(allowedLocal.includes(item), `${file} imports ${item}`);
    for (const item of imports.filter(entry => entry.startsWith('node:'))) assert.ok(!/child_process|worker_threads|cluster|net|http|https/.test(item), `${file} imports ${item}`);
  }
  const coordination = readFileSync(join(REPO, 'tools/workflow/verify-coordination.mjs'), 'utf8');
  assert.ok(!/^\s*import\s[^\n]*from\s*['"]\.\//m.test(coordination), 'verify-coordination.mjs has no static local import (it is loaded on the hook path)');
  const cli = readFileSync(join(REPO, 'tools/workflow/plugin-runtime.mjs'), 'utf8');
  // Criterion 30: process-runner.mjs is the only new module that starts processes and has no local import; the three new modules are
  // reached only through dynamic imports (verify run and ci wait), never when the runtime loads.
  const runner = readFileSync(join(REPO, 'tools/workflow/process-runner.mjs'), 'utf8');
  assert.deepEqual(importsOf(runner).filter(item => !item.startsWith('node:')), [], 'process-runner.mjs imports no local module');
  assert.ok(importsOf(runner).includes('node:child_process'), 'process-runner.mjs is the one place that starts processes');
  for (const name of ['process-runner', 'verify-run', 'ci-wait']) {
    assert.match(cli, new RegExp(`import\\(\\s*['"]\\./${name}\\.mjs['"]\\s*\\)`), `${name}.mjs is imported dynamically`);
    assert.ok(!new RegExp(`^\\s*(?:import|export)\\b[^\\n]*${name}\\.mjs`, 'm').test(cli), `${name}.mjs has no static import in the runtime`);
  }
  for (const name of ['task-record.mjs', 'audit-report.mjs', 'project-context.mjs', 'dispatch-profile.mjs']) {
    // Module references only: the recorder's refusal codes (verify-run-active:, verify-run-status-unknown:) are text, not imports.
    assert.ok(!/process-runner\.mjs|verify-run\.mjs|ci-wait\.mjs/.test(readFileSync(join(REPO, 'tools/workflow', name), 'utf8')), `${name} (loaded on the hook path) never refers to the new modules`);
  }
  for (const name of ['verification', 'delivery', 'ci-readiness']) assert.match(cli, new RegExp(`import\\(\\s*['"]\\./${name}\\.mjs['"]\\s*\\)`), `${name}.mjs is imported dynamically`);
  assert.match(cli, /import\(\s*['"]\.\/progress\.mjs['"]\s*\)/, 'progress.mjs is imported dynamically');
  assert.ok(!/^\s*import\b[^\n]*progress\.mjs/m.test(cli), 'progress.mjs has no static import in the runtime');
  for (const name of ['task-record.mjs', 'audit-report.mjs']) assert.ok(!/progress\.mjs/.test(readFileSync(join(REPO, 'tools/workflow', name), 'utf8')), `${name} never refers to progress.mjs (hook-path isolation)`);
});

test('AC14 the artifact contains the new modules and no tests or audits', t => {
  const dir = tempDir(t, 'kordrun-runtime-');
  const artifact = buildPlugin({ output: join(dir, 'artifact') });
  const meta = verifyPlugin(artifact.destination);
  for (const name of ['command-render', 'verification', 'delivery', 'ci-readiness', 'dispatch-profile', 'verification-route', 'device-scope', 'progress', 'process-runner', 'verify-run', 'verify-coordination', 'output-diagnostics', 'ci-wait']) assert.ok(meta.files[`tools/workflow/${name}.mjs`], name);
  assert.ok(meta.files['docs/workflow-config/project-config.v2.schema.json'], 'the version 2 schema ships');
  const names = Object.keys(meta.files);
  assert.equal(names.some(name => name.startsWith('tests/') || name.startsWith('docs/tasks') || /fixtures/.test(name)), false);
  for (const name of ['verification', 'delivery', 'ci-readiness', 'command-render', 'dispatch-profile', 'verification-route', 'device-scope', 'progress', 'process-runner', 'verify-run', 'verify-coordination', 'output-diagnostics', 'ci-wait']) {
    const text = readFileSync(join(artifact.destination, 'tools/workflow', name + '.mjs'), 'utf8');
    for (const specifier of importsOf(text).filter(item => /^\.{1,2}\//.test(item))) assert.ok(meta.files['tools/workflow/' + specifier.replace(/^\.\//, '')], `${name} imports ${specifier}`);
  }
});
