// Legacy start-task CLI (checklist row 1, AT-15): configured repositories hand off to the runtime's startPortable, the
// unconfigured path stays byte-identical to the behaviour before this change. Every case runs in an isolated temporary
// repository with a bare local remote; no Claude, network, service or real store is used (always --no-launch or launchSpec).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { REPO, json, tempDir } from './config-fixtures.mjs';
import { createProject, defaultConfig, mergeConfig, readTree } from './runtime-fixtures.mjs';
import { START_TASK, isolate, legacyCliScenario } from './step5-fixtures.mjs';
import * as startTask from '../tools/workflow/start-task.mjs';

const today = () => new Date().toISOString().slice(0, 10);
const LEGACY_KEYS = ['id', 'created_at', 'workflow', 'branch', 'branch_mode', 'base_ref', 'base_commit', 'session_id', 'delivery', 'initial_state'];
const LEGACY_STATUS = {
  feature: '# Task status\n\nInitialized. Next: read the original prompt, draft the plan, then clarify.\n',
  bug: '# Task status\n\nInitialized. Next: read the original report, reproduce the bug and establish its root cause before planning a fix.\n'
};
/** The files the legacy (unconfigured) launcher requires on the selected base (start-task.mjs planTask). */
const LEGACY_ENTRYPOINTS = [
  '.claude/skills/dayflow-task/SKILL.md', '.claude/skills/dayflow-bug/SKILL.md', '.claude/agents/dayflow-planner.md',
  '.claude/agents/dayflow-bug-investigator.md', 'tools/workflow/start-task.mjs', 'docs/CLAUDE_WORKFLOW.md', 'docs/WORKFLOW_EXECUTION.md'
];

function unconfiguredProject(t) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  isolate(p);
  for (const path of LEGACY_ENTRYPOINTS) p.write(path, 'fixture\n');
  p.commitAll('Legacy workflow files');
  p.git('push', '-q', 'origin', 'main');
  return p;
}
const cli = (p, args, options = {}) => p.run(args, { runtime: START_TASK, ...options });

/** Strip what legitimately differs between two runs on the same day: the timestamp and the commit hashes. */
function normalized(p, taskPath) {
  const task = p.taskJson(taskPath);
  delete task.created_at;
  task.base_commit = task.base_commit ? 'BASE' : task.base_commit;
  return task;
}

// ---------------------------------------------------------------------------------------------------------------
// AT-15 before/after: the unconfigured path is byte-identical

test('LC-01 an unconfigured repository keeps today\'s output, task.json, status and branch exactly (feature and bug)', t => {
  const p = unconfiguredProject(t);
  const feature = cli(p, ['golden', '--prompt-file', p.prompt, '--no-launch']);
  assert.equal(feature.status, 0, feature.out);
  const id = today() + '-golden';
  assert.equal(feature.stdout, `Task: docs/tasks/${id}\nBranch: feat/${id}\nWorkflow: feature\n`);
  assert.equal(feature.stderr, '');
  assert.equal(p.git('branch', '--show-current'), 'feat/' + id);
  const task = p.taskJson('docs/tasks/' + id);
  assert.deepEqual(Object.keys(task), LEGACY_KEYS, 'task.json keeps the historical fields in the historical order');
  assert.deepEqual({ ...task, created_at: null, base_commit: null }, {
    id, created_at: null, workflow: 'feature', branch: 'feat/' + id, branch_mode: 'new', base_ref: 'origin/main', base_commit: null,
    session_id: null, delivery: 'pull-request', initial_state: 'initialized'
  });
  assert.equal(task.base_commit, p.git('rev-parse', 'origin/main'));
  assert.equal(p.read(`docs/tasks/${id}/status.md`), LEGACY_STATUS.feature);
  assert.equal(p.read(`docs/tasks/${id}/prompts/001.md`), 'Build a small feature.\n');
  assert.deepEqual(Object.keys(readTree(join(p.root, 'docs/tasks', id))).sort(), ['prompts/001.md', 'status.md', 'task.json']);
  for (const absent of ['records', 'config', '.kordrun']) assert.equal(existsSync(join(p.root, 'docs/tasks', id, absent)) || existsSync(join(p.root, absent)), false, absent);

  p.commitAll('Finish the first task');
  p.git('switch', '-q', 'main');
  const bug = cli(p, ['golden-bug', '--prompt', 'It crashes.', '--workflow', 'bug', '--no-launch']);
  assert.equal(bug.status, 0, bug.out);
  const bugId = today() + '-golden-bug';
  assert.equal(bug.stdout, `Task: docs/tasks/${bugId}\nBranch: bug/${bugId}\nWorkflow: bug\n`);
  assert.equal(p.read(`docs/tasks/${bugId}/status.md`), LEGACY_STATUS.bug);
  assert.equal(p.read(`docs/tasks/${bugId}/prompts/001.md`), 'It crashes.');
});

const GOLDEN = JSON.parse(readFileSync(new URL('./fixtures/legacy-cli/golden-1a044c8.json', import.meta.url), 'utf8'));

test('LC-01b before/after: the candidate launcher reproduces, byte for byte, the output captured once from the 1a044c8 runtime (committed golden, runs in hosted CI)', t => {
  const observed = legacyCliScenario(t, START_TASK);
  assert.deepEqual(observed.feature.task_keys, LEGACY_KEYS.filter(key => key !== 'created_at'), 'task.json keeps the historical key order');
  assert.deepEqual(observed, GOLDEN);
  assert.equal(observed.feature.stdout, 'Task: docs/tasks/<DATE>-parity\nBranch: feat/<DATE>-parity\nWorkflow: feature\n');
  assert.equal(observed.refusals.bad_slug.status, 1);
  for (const refusal of Object.values(observed.refusals)) assert.equal(refusal.stdout, '', 'a refusal prints nothing on stdout');
});

test('LC-01c the golden itself holds no machine value: no absolute path, drive letter, home directory or commit hash', () => {
  const text = JSON.stringify(GOLDEN);
  assert.doesNotMatch(text, /[A-Za-z]:[\/]|\/(?:home|Users|tmp|var)\//, 'no absolute path');
  assert.doesNotMatch(text, /\b[0-9a-f]{40}\b/, 'no commit hash');
  assert.ok(text.includes('<DATE>') && text.includes('<COMMIT>'));
});

test('LC-01d extra when the history has it: the 1a044c8 runtime run now equals the golden and the candidate (skipped quietly in a shallow clone)', t => {
  const before = spawnSync('git', ['show', '1a044c8:tools/workflow/start-task.mjs'], { cwd: REPO, encoding: 'utf8' });
  if (before.status !== 0) { t.diagnostic('commit 1a044c8 is not available in this clone; the committed golden (LC-01b) is the comparison'); return; }
  const scratch = tempDir(t, 'kordrun-baseline-');
  const baseline = join(scratch, 'baseline-start-task.mjs');
  writeFileSync(baseline, before.stdout);
  assert.deepEqual(legacyCliScenario(t, baseline), GOLDEN, 'the golden still equals what the old runtime produces');
});

test('LC-02 launchSpec without configuration is unchanged (claude.exe/claude, /dayflow-task and /dayflow-bug, auto-memory off)', () => {
  const env = { KEEP: 'yes' };
  assert.deepEqual(startTask.launchSpec('docs/tasks/x', 'sid', 'win32', env), {
    command: 'claude.exe', args: ['--session-id', 'sid', '/dayflow-task docs/tasks/x'], env: { KEEP: 'yes', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
  });
  assert.deepEqual(startTask.launchSpec('docs/tasks/x', 'sid', 'linux', env, 'bug'), {
    command: 'claude', args: ['--session-id', 'sid', '/dayflow-bug docs/tasks/x'], env: { KEEP: 'yes', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
  });
  assert.throws(() => startTask.launchSpec('docs/tasks/x', 'sid', 'linux', env, 'chore'), /Use --workflow feature or bug/);
});

test('LC-02b the module keeps the unconfigured path light: plugin-runtime is reached only by a dynamic import', () => {
  const source = readFileSync(START_TASK, 'utf8');
  assert.doesNotMatch(source, /^\s*import\b[^;]*plugin-runtime/m, 'a static import would load the configuration stack for every legacy start');
  assert.match(source, /import\(\s*['"]\.\/plugin-runtime\.mjs['"]\s*\)/, 'the configured hand-off is a dynamic import of plugin-runtime.mjs');
});

// ---------------------------------------------------------------------------------------------------------------
// Configured hand-off

test('LC-03 launchSpec for a configured repository launches /kordrun:task|bug with the machine-local Claude executable', () => {
  const claude = process.platform === 'win32' ? 'C:\\Tools\\Claude\\claude.exe' : '/opt/claude/bin/claude';
  const spec = startTask.launchSpec('work/audit/2026-12-06-x', 'sid-1', process.platform, { KEEP: '1' }, 'feature', { configured: true, claudeExecutable: claude });
  assert.equal(spec.command, claude);
  assert.deepEqual(spec.args, ['--session-id', 'sid-1', '/kordrun:task work/audit/2026-12-06-x']);
  assert.equal(spec.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.equal(spec.env.KEEP, '1');
  const bug = startTask.launchSpec('work/audit/2026-12-06-x', 'sid-2', process.platform, {}, 'bug', { configured: true, claudeExecutable: claude });
  assert.deepEqual(bug.args, ['--session-id', 'sid-2', '/kordrun:bug work/audit/2026-12-06-x']);
  for (const [platform, expected] of [['win32', 'claude.exe'], ['linux', 'claude']]) {
    const fallback = startTask.launchSpec('work/audit/x', 'sid', platform, {}, 'feature', { configured: true });
    assert.equal(fallback.command, expected, 'without /machine/claude_executable the default executable is used');
    assert.equal(fallback.args[2], '/kordrun:task work/audit/x');
  }
});

test('LC-04 a configured repository hands off to the runtime start: custom root, prefixes and remote, recorded configuration, no /dayflow entry points', t => {
  const p = createProject(t);
  isolate(p);
  const before = p.snapshot();
  const feature = cli(p, ['cli-demo', '--prompt-file', p.prompt, '--no-launch']);
  assert.equal(feature.status, 0, feature.out);
  assert.equal(feature.stderr, '');
  const id = today() + '-cli-demo';
  const lines = feature.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 4, feature.stdout);
  assert.equal(lines[0], `Task: work/audit/${id}`);
  assert.equal(lines[1], `Branch: feature/${id}`);
  assert.equal(lines[2], 'Workflow: feature');
  const recorded = /^Configuration: recorded \((.+)\)$/.exec(lines[3]);
  assert.ok(recorded, lines[3]);
  assert.match(recorded[1], /records\/000001\.json$/);
  assert.notEqual(p.git('rev-parse', 'HEAD'), '', 'a branch was created');
  assert.equal(p.git('branch', '--show-current'), 'feature/' + id);
  const task = p.taskJson('work/audit/' + id);
  assert.equal(task.runtime, 'kordrun-bootstrap-v1');
  assert.deepEqual(task.configuration, { mode: 'configured', file: 'kordrun.config.json', project_id: 'rt-demo' });
  assert.equal(task.base_ref, 'upstream/trunk');
  assert.deepEqual(task.launch_arguments, { slug: 'cli-demo', workflow: null, branch: null, base: null });
  const [record] = p.records('work/audit/' + id);
  assert.equal(record.event.type, 'config-resolution');
  assert.equal(record.event.phase, 'start');
  assert.equal(existsSync(join(p.root, 'docs/tasks')), false, 'the bootstrap tasks root is not used');
  assert.equal(existsSync(join(p.root, '.claude')), false, 'no /dayflow-* entry point is required or created');

  // The same hand-off for a bug workflow (configured fix/ prefix) and an inline prompt.
  p.commitAll('First task');
  p.git('switch', '-q', 'trunk');
  const bug = cli(p, ['cli-bug', '--prompt', 'It crashes.', '--workflow', 'bug', '--no-launch']);
  assert.equal(bug.status, 0, bug.out);
  assert.match(bug.stdout, new RegExp(`^Task: work/audit/${today()}-cli-bug\\nBranch: fix/${today()}-cli-bug\\nWorkflow: bug\\nConfiguration: recorded \\(`));
  assert.equal(p.read(`work/audit/${today()}-cli-bug/prompts/001.md`), 'It crashes.');
});

test('LC-04b the legacy CLI and the runtime start write the same task.json and the same resolution for the same inputs', t => {
  const a = createProject(t), b = createProject(t);
  isolate(a); isolate(b);
  const viaCli = cli(a, ['same-inputs', '--prompt-file', a.prompt, '--no-launch']);
  assert.equal(viaCli.status, 0, viaCli.out);
  const started = b.start('same-inputs');
  const taskPath = 'work/audit/' + today() + '-same-inputs';
  assert.equal(started.taskPath, taskPath);
  assert.deepEqual(normalized(a, taskPath), normalized(b, taskPath));
  assert.equal(a.read(taskPath + '/prompts/001.md'), b.read(taskPath + '/prompts/001.md'));
  const strip = p => { const { resolution } = p.evidence(taskPath, p.records(taskPath)[0]); return { ...resolution, sources: resolution.sources.map(source => ({ ...source, sha256: null })) }; };
  const left = strip(a), right = strip(b);
  assert.deepEqual(left.effective, right.effective);
  assert.deepEqual(left.sources.map(source => source.label), right.sources.map(source => source.label));
});

test('LC-05 an invalid, uncommitted, legacy-hook or dirty configured repository fails on stderr with exit 1 and changes nothing', t => {
  const cases = [
    ['invalid configuration', p => p.commitConfig('{"schema_version": 1}\n'), /kordrun\.config\.json is invalid; nothing was changed\./],
    ['uncommitted configuration', p => p.write('kordrun.config.json', json(mergeConfig(defaultConfig(), { project: { name: 'Edited' } }))), /commit or restore kordrun\.config\.json/],
    ['legacy audit hooks', p => {
      p.write('.claude/settings.json', JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node tools/workflow/agent-audit.mjs hook' }] }] } }));
      p.commitAll('Legacy hooks');
    }, /legacy audit hooks/],
    ['dirty working tree', p => p.write('unrelated.txt', 'keep\n'), /not clean/]
  ];
  for (const [label, arrange, pattern] of cases) {
    const p = createProject(t);
    isolate(p);
    arrange(p);
    const before = p.snapshot();
    const result = cli(p, ['refused', '--prompt-file', p.prompt, '--no-launch']);
    assert.equal(result.status, 1, `${label}: ${result.out}`);
    assert.match(result.stderr, pattern, label);
    assert.equal(result.stdout, '', `${label}: nothing is printed on stdout`);
    assert.deepEqual(p.snapshot(), before, `${label}: refs, tree, exclude file and worktrees are untouched`);
    assert.equal(existsSync(join(p.root, 'work')), false, `${label}: no task directory`);
    assert.equal(p.worktreeCount(), 1, label);
    assert.deepEqual(p.leakedTemporaries(), [], label);
  }
});

test('LC-06 a configured repository does not need the legacy workflow definitions even when other legacy files exist', t => {
  // The unconfigured launcher refuses a base without .claude entry points; the configured hand-off never asks for them.
  const p = createProject(t);
  isolate(p);
  mkdirSync(join(p.root, 'tools/workflow'), { recursive: true });
  p.write('tools/workflow/start-task.mjs', '// local copy that must not be used\n');
  p.commitAll('A stray tool file');
  const result = cli(p, ['no-entrypoints', '--prompt-file', p.prompt, '--no-launch']);
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /^Configuration: recorded \(/m);
});

// ---------------------------------------------------------------------------------------------------------------
// Repair S3 / M1: the configured launch path through startConfigured with an injected runClaude (no real Claude).
// The driver runs in a child process with the isolated fixture environment (both test guards on, isolated git and home).

const DRIVER = [
  "const [moduleUrl, specJson] = process.argv.slice(2);",
  "const spec = JSON.parse(specJson);",
  "const { startConfigured } = await import(moduleUrl);",
  "const calls = [];",
  "const runClaude = (command, args, options = {}) => {",
  "  calls.push({ command, args, cwd: options.cwd ?? null, memory: options.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? null, stdio: options.stdio ?? null });",
  "  return { status: args[0] === '--version' ? spec.versionStatus : spec.launchStatus, stdout: '', stderr: '' };",
  "};",
  "try {",
  "  const result = await startConfigured({ slug: spec.slug, prompt: spec.prompt, workflow: spec.workflow, launch: true, runClaude });",
  "  console.log(JSON.stringify({ ok: true, result, calls }));",
  "} catch (error) { console.log(JSON.stringify({ ok: false, message: error.message, calls })); }",
  ""
].join('\n');

function launchDriver(t, p, spec, env = {}) {
  const file = join(p.dir, 'launch-driver.mjs');
  writeFileSync(file, DRIVER);
  const run = p.run([pathToFileURL(START_TASK).href, JSON.stringify({ versionStatus: 0, launchStatus: 0, prompt: 'Build it.\n', ...spec })], { runtime: file, env });
  assert.equal(run.status, 0, run.out);
  return JSON.parse(run.stdout);
}
const executable = p => join(p.dir, 'bin', process.platform === 'win32' ? 'claude-custom.exe' : 'claude-custom');

test('LC-07 startConfigured resolves the executable from KORDRUN_CLAUDE_EXECUTABLE, DAYFLOW_CLAUDE_BIN or the machine file, probes it, then launches /kordrun:task', async t => {
  const cases = [
    ['KORDRUN_CLAUDE_EXECUTABLE', p => ({ KORDRUN_CLAUDE_EXECUTABLE: executable(p) })],
    ['DAYFLOW_CLAUDE_BIN', p => ({ DAYFLOW_CLAUDE_BIN: executable(p) })],
    ['machine file', p => {
      const file = join(p.dir, 'machine.json');
      writeFileSync(file, JSON.stringify({ schema_version: 1, claude_executable: executable(p) }));
      return { KORDRUN_MACHINE_FILE: file };
    }],
    ['default', () => ({})]
  ];
  for (const [label, envOf] of cases) {
    await t.test(label, t2 => {
      const p = createProject(t2);
      isolate(p);
      const out = launchDriver(t2, p, { slug: 'launch-' + label.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''), workflow: label === 'default' ? 'bug' : undefined }, envOf(p));
      assert.equal(out.ok, true, out.message);
      const expected = label === 'default' ? (process.platform === 'win32' ? 'claude.exe' : 'claude') : executable(p);
      assert.equal(out.calls.length, 2, JSON.stringify(out.calls));
      assert.deepEqual(out.calls[0].args, ['--version'], 'the version probe comes first');
      assert.equal(out.calls[0].command, expected);
      assert.equal(out.calls[1].command, expected);
      const entry = label === 'default' ? '/kordrun:bug ' : '/kordrun:task ';
      assert.deepEqual(out.calls[1].args, ['--session-id', out.result.sessionId, entry + out.result.taskPath]);
      assert.equal(out.calls[1].memory, '1');
      assert.equal(out.calls[1].stdio, 'inherit');
      assert.equal(p.taskJson(out.result.taskPath).session_id, out.result.sessionId, 'task.json carries the launched session');
      assert.match(out.result.record, /records\/000001\.json$/);
      const recorded = readFileSync(join(p.root, out.result.taskPath, 'config', '001-resolution.json'), 'utf8');
      if (label !== 'default') assert.ok(!recorded.includes(executable(p)) && !recorded.includes(executable(p).replaceAll('\\', '/')), 'the executable path never reaches the evidence');
    });
  }
});

test('LC-08 an invalid machine-file claude_executable is relevant: machine-local headline naming the file, no value, no probe, nothing changed', t => {
  const p = createProject(t);
  isolate(p);
  const file = join(p.dir, 'machine.json');
  writeFileSync(file, JSON.stringify({ schema_version: 1, claude_executable: 'relative-claude-canary' }));
  const before = p.snapshot();
  const out = launchDriver(t, p, { slug: 'machine-invalid' }, { KORDRUN_MACHINE_FILE: file });
  assert.equal(out.ok, false);
  assert.match(out.message.split('\n')[0], /^Machine-local configuration is invalid \(the machine-local file \(KORDRUN_MACHINE_FILE or its default location\)\); nothing was changed\.$/);
  assert.match(out.message, /\/claude_executable/);
  assert.doesNotMatch(out.message, /kordrun\.config\.json is invalid/);
  assert.ok(!out.message.includes('relative-claude-canary'), 'values are never printed');
  assert.deepEqual(out.calls, [], 'no executable is probed');
  assert.deepEqual(p.snapshot(), before);
});

test('LC-09 a failed version probe changes nothing; a failed launch keeps the task and names the resume entry point', t => {
  const p = createProject(t);
  isolate(p);
  const before = p.snapshot();
  const probe = launchDriver(t, p, { slug: 'probe-fails', versionStatus: 1 });
  assert.equal(probe.ok, false);
  assert.equal(probe.message, 'Native Claude Code is unavailable. Install it or use --no-launch to prepare only.');
  assert.equal(probe.calls.length, 1);
  assert.deepEqual(p.snapshot(), before, 'nothing was created or switched');
  const launch = launchDriver(t, p, { slug: 'launch-fails', launchStatus: 2 });
  assert.equal(launch.ok, false);
  const taskPath = `work/audit/${today()}-launch-fails`;
  assert.equal(launch.message, 'Claude stopped or could not start. Task preserved at ' + taskPath + '. Resume it with /kordrun:task in a fresh conversation; do not rerun the new-task launcher.');
  assert.equal(launch.calls.length, 2);
  assert.ok(existsSync(join(p.root, taskPath, 'task.json')), 'the task is preserved');
});

test('LC-10 / M1 a machine-local environment error is reported under its own headline, never as an invalid kordrun.config.json', t => {
  const p = createProject(t);
  isolate(p);
  const before = p.snapshot();
  const result = cli(p, ['env-invalid', '--prompt-file', p.prompt, '--no-launch'], { env: { KORDRUN_AUDIT_HOME: 'relative-audit-canary', DAYFLOW_AUDIT_HOME: 'relative-audit-canary' } });
  assert.equal(result.status, 1, result.out);
  assert.equal(result.stdout, '');
  const first = result.stderr.split(/\r?\n/)[0];
  assert.match(first, /^Machine-local configuration is invalid \(environment variable KORDRUN_AUDIT_HOME(, environment variable DAYFLOW_AUDIT_HOME)?\); nothing was changed\.$/);
  assert.doesNotMatch(result.stderr, /kordrun\.config\.json is invalid/);
  assert.ok(!result.stderr.includes('relative-audit-canary'), 'values are never printed');
  assert.deepEqual(p.snapshot(), before);
});

test('LC-11 machine-local resolver warnings reach the loadProject result, the start summary and the evidence, without any path', t => {
  const p = createProject(t);
  const { audit } = isolate(p); // isolate sets KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME to the same path: a labels-only warning
  const started = p.start('machine-warning');
  const expected = 'KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME are both set to the same path; using KORDRUN_AUDIT_HOME.';
  const shown = JSON.stringify(started.configuration.warnings);
  assert.ok(shown.includes(expected), shown);
  const evidence = readFileSync(join(p.root, started.taskPath, 'config', '001-resolution.json'), 'utf8');
  assert.ok(evidence.includes(expected), 'the warning is part of the recorded evidence');
  for (const text of [shown, evidence]) for (const form of [audit, audit.replaceAll('\\', '/'), p.dir, p.dir.replaceAll('\\', '/')]) assert.ok(!text.includes(form), 'no path: ' + form);
});
