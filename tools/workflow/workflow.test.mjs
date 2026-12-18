import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, cpSync, chmodSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTask, launchSpec, main } from './start-task.mjs';
import { fingerprint, manifest, compareManifests, validateManifest } from './fingerprint.mjs';
import { classifyDelta } from './verification-route.mjs';
import { recordTask, renderTask, readTaskRecords } from './task-record.mjs';
import { validate, templateProfiles } from './validate.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const date = new Date('2026-12-03T10:20:30.000Z');
const entrypoints = [
  '.claude/skills/dayflow-task/SKILL.md',
  '.claude/agents/dayflow-planner.md',
  'tools/workflow/start-task.mjs',
  'docs/CLAUDE_WORKFLOW.md',
  'docs/WORKFLOW_EXECUTION.md',
];
const taskPath = 'docs/tasks/2026-12-03-example';

function runGit(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function put(root, path, text) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function fixture(t, { workflow = true, bugWorkflow = true } = {}) {
  const container = mkdtempSync(join(tmpdir(), 'dayflow-workflow-test-'));
  const root = join(container, 'repo');
  mkdirSync(root);
  t.after(() => {
    const target = resolve(container);
    const parent = resolve(tmpdir());
    const rel = relative(parent, target);
    assert.ok(rel.startsWith('dayflow-workflow-test-') && !rel.includes(sep) && !rel.includes('..'),
      'Cleanup must remain inside this test-owned temporary directory');
    rmSync(target, { recursive: true, force: true });
  });
  runGit(root, 'init', '--initial-branch=main');
  runGit(root, 'config', 'user.name', 'Workflow Test');
  runGit(root, 'config', 'user.email', 'workflow-test@example.invalid');
  runGit(root, 'config', 'commit.gpgsign', 'false');
  runGit(root, 'config', 'core.autocrlf', 'false');
  const hooks = join(container, 'empty-hooks');
  mkdirSync(hooks);
  runGit(root, 'config', 'core.hooksPath', hooks);
  const paths = ['source.txt', '.gitignore'];
  put(root, 'source.txt', 'original\n');
  put(root, '.gitignore', '.dayflow/\n');
  if (workflow) {
    for (const path of entrypoints) put(root, path, 'fixture entrypoint\n');
    paths.push(...entrypoints);
    if (bugWorkflow) {
      for (const path of ['.claude/skills/dayflow-bug/SKILL.md', '.claude/agents/dayflow-bug-investigator.md']) {
        put(root, path, 'fixture bug entrypoint');
        paths.push(path);
      }
    }
  }
  runGit(root, 'add', '--', ...paths);
  runGit(root, 'commit', '-m', 'Create test fixture');
  runGit(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const start = overrides => startTask({
    cwd: root, slug: 'example', prompt: 'Build the requested change.',
    launch: false, fetch: false, now: date, ...overrides,
  });
  return { root, container, start };
}

test('launch specification starts a fresh interactive session without bypass or resume flags', () => {
  for (const platform of ['win32', 'linux', 'darwin']) {
    const spec = launchSpec(taskPath, 'new-session-id', platform, { KEEP_ME: 'yes' });
    assert.equal(spec.command, platform === 'win32' ? 'claude.exe' : 'claude');
    assert.deepEqual(spec.args, ['--session-id', 'new-session-id', '/dayflow-task ' + taskPath]);
    assert.deepEqual(spec.env, { KEEP_ME: 'yes', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
    assert.ok(!spec.args.some(arg => /resume|continue|fork|skip-permissions|--print/.test(arg)));
  }
});

test('new task preserves the exact prompt and binds its branch and fresh session to the selected base', t => {
  const { root, start } = fixture(t);
  const originalBranch = runGit(root, 'branch', '--show-current');
  const originalHead = runGit(root, 'rev-parse', 'HEAD');
  const prompt = '  Keep my whitespace.\r\nБългарски 😀\n$(literal) and \x60literal\x60\n\n';
  const calls = [];
  const result = start({
    prompt, launch: true,
    runClaude(command, args, options) {
      calls.push({ command, args, options });
      return { status: 0 };
    },
  });
  assert.equal(readFileSync(join(root, taskPath, 'prompts/001.md'), 'utf8'), prompt);
  const record = JSON.parse(readFileSync(join(root, taskPath, 'task.json'), 'utf8'));
  assert.equal(record.base_commit, originalHead);
  assert.equal(record.base_ref, 'origin/main');
  assert.equal(record.created_at, date.toISOString());
  assert.equal(record.branch, 'feat/2026-12-03-example');
  assert.equal(record.initial_state, 'initialized');
  assert.equal(record.delivery, 'pull-request');
  assert.match(record.session_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(record.session_id, result.sessionId);
  assert.equal(runGit(root, 'branch', '--show-current'), record.branch);
  assert.equal(runGit(root, 'rev-parse', originalBranch), originalHead);
  assert.throws(() => runGit(root, 'rev-parse', '--abbrev-ref', '@{upstream}'));
  assert.deepEqual(calls[0].args, ['--version']);
  assert.deepEqual(calls[1].args, ['--session-id', result.sessionId, '/dayflow-task ' + taskPath]);
  assert.equal(calls[1].options.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.equal(calls[1].options.stdio, 'inherit');
  assert.ok(existsSync(join(root, taskPath, 'status.md')));
});

test('an explicit feature base is pinned without moving main or adding an upstream', t => {
  const { root, start } = fixture(t);
  const mainHead = runGit(root, 'rev-parse', 'main');
  runGit(root, 'switch', '-c', 'feat/existing-base');
  put(root, 'source.txt', 'feature base\n');
  runGit(root, 'add', '--', 'source.txt');
  runGit(root, 'commit', '-m', 'Prepare feature base');
  const baseHead = runGit(root, 'rev-parse', 'HEAD');
  start({ base: 'feat/existing-base' });
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), baseHead);
  assert.equal(runGit(root, 'rev-parse', 'main'), mainHead);
  assert.equal(JSON.parse(readFileSync(join(root, taskPath, 'task.json'))).base_commit, baseHead);
});

for (const stage of [false, true]) {
  test('dirty ' + (stage ? 'index' : 'working tree') + ' is preserved and blocks task startup', t => {
    const { root, start } = fixture(t);
    put(root, 'source.txt', 'unfinished user work\n');
    if (stage) runGit(root, 'add', '--', 'source.txt');
    const before = runGit(root, 'status', '--porcelain=v1', '-uall');
    assert.throws(() => start(), /not clean/);
    assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), before);
    assert.equal(runGit(root, 'branch', '--show-current'), 'main');
    assert.equal(readFileSync(join(root, 'source.txt'), 'utf8'), 'unfinished user work\n');
    assert.ok(!existsSync(join(root, taskPath)));
  });
}

test('untracked files also block startup', t => {
  const { root, start } = fixture(t);
  put(root, 'new-user-work.txt', 'do not touch\n');
  assert.throws(() => start(), /not clean/);
  assert.equal(readFileSync(join(root, 'new-user-work.txt'), 'utf8'), 'do not touch\n');
});

test('invalid slug, empty prompt and unsafe base fail before Git mutation', t => {
  const { root, start } = fixture(t);
  for (const slug of ['../escape', 'Uppercase', '--bad', 'two words', 'a'.repeat(61)]) {
    assert.throws(() => start({ slug }), /slug/);
  }
  for (const base of ['--help', '../outside', 'main..HEAD', 'main;echo injected']) {
    assert.throws(() => start({ base }), /--base/);
  }
  assert.throws(() => start({ prompt: ' \n\t' }), /prompt/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), '');
});

test('existing task branch is not reused or overwritten', t => {
  const { root, start } = fixture(t);
  runGit(root, 'branch', 'feat/2026-12-03-example');
  assert.throws(() => start(), /already exists/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.ok(!existsSync(join(root, taskPath)));
});

test('a base missing workflow files is refused before switching branches', t => {
  const { root, start } = fixture(t, { workflow: false });
  assert.throws(() => start(), /base lacks the workflow/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), '');
  assert.equal(runGit(root, 'branch', '--list', 'feat/2026-12-03-example'), '');
});

test('a task record present only on the chosen base is not overwritten', t => {
  const { root, start } = fixture(t);
  runGit(root, 'switch', '-c', 'base-with-record');
  put(root, taskPath + '/prompts/001.md', 'existing record\n');
  runGit(root, 'add', '--', taskPath + '/prompts/001.md');
  runGit(root, 'commit', '-m', 'Existing task record');
  runGit(root, 'switch', 'main');
  assert.throws(() => start({ base: 'base-with-record' }), /record already exists/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'show', 'base-with-record:' + taskPath + '/prompts/001.md'), 'existing record');
});

test('missing Claude fails before creating a branch', t => {
  const { root, start } = fixture(t);
  assert.throws(() => start({ launch: true, runClaude: () => ({ status: null, error: new Error('not found') }) }),
    /Claude Code is unavailable/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.ok(!existsSync(join(root, taskPath)));
});

test('interrupted Claude launch preserves the new branch and task for recovery', t => {
  const { root, start } = fixture(t);
  assert.throws(() => start({
    launch: true,
    runClaude: (_command, args) => ({ status: args[0] === '--version' ? 0 : 130 }),
  }), /Task preserved/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'feat/2026-12-03-example');
  assert.equal(readFileSync(join(root, taskPath, 'prompts/001.md'), 'utf8'), 'Build the requested change.');
  assert.ok(existsSync(join(root, taskPath, 'status.md')));
});

test('CLI refuses ambiguous or unknown arguments before changing a repository', () => {
  assert.throws(() => main(['example', '--prompt', 'one', '--prompt-file', 'two']), /exactly one/);
  assert.throws(() => main(['example']), /exactly one/);
  assert.throws(() => main(['example', '--prompt', 'one', '--unknown']), /Unknown option/);
});

test('CLI --prompt-file reads an external file exactly and --no-launch never calls Claude', t => {
  const { root, container } = fixture(t);
  const remote = join(container, 'origin.git');
  runGit(container, 'init', '--bare', remote);
  runGit(root, 'remote', 'add', 'origin', remote);
  runGit(root, 'push', 'origin', 'main');
  const prompt = 'Long prompt with spaces\r\nUnicode: седмица 😀\n';
  const promptFile = join(container, 'my task prompt.md');
  writeFileSync(promptFile, prompt);
  const child = spawnSync(process.execPath, [
    join(projectRoot, 'tools/workflow/start-task.mjs'), 'cli-task',
    '--prompt-file', promptFile, '--no-launch',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const match = child.stdout.match(/Task: (docs\/tasks\/[^\r\n]+)/);
  assert.ok(match, child.stdout);
  assert.equal(readFileSync(join(root, match[1], 'prompts/001.md'), 'utf8'), prompt);
});

test('fingerprint detects edits, additions and deletions but ignores audit and ignored output', t => {
  const { root } = fixture(t);
  const initial = fingerprint(root);
  put(root, 'source.txt', 'changed\n');
  const edited = fingerprint(root);
  assert.notEqual(edited, initial);
  put(root, 'new-file.txt', 'new content\n');
  const added = fingerprint(root);
  assert.notEqual(added, edited);
  rmSync(join(root, 'source.txt'));
  const deleted = fingerprint(root);
  assert.notEqual(deleted, added);
  put(root, 'docs/tasks/current/verification.md', 'Checks passed, exact evidence.\n');
  put(root, '.dayflow/build.log', 'generated output\n');
  assert.equal(fingerprint(root), deleted);
});

test('staging and committing the same edited, added and deleted content preserves its fingerprint', t => {
  const { root } = fixture(t);
  put(root, 'new-file.txt', 'new content\n');
  put(root, 'docs/CLAUDE_WORKFLOW.md', 'edited guide\n');
  rmSync(join(root, 'source.txt'));
  const verified = fingerprint(root);
  runGit(root, 'add', '--', 'new-file.txt', 'docs/CLAUDE_WORKFLOW.md', 'source.txt');
  assert.equal(fingerprint(root), verified, 'Staging unchanged working content must not stale evidence');
  runGit(root, 'commit', '-m', 'Commit tested content');
  assert.equal(fingerprint(root), verified, 'The same committed content must retain its evidence hash');
});

test('tooling validator detects writable reviewer tools and permission expansion', t => {
  const { root } = fixture(t);
  cpSync(join(projectRoot, 'templates/dayflow/.claude'), join(root, '.claude'), { recursive: true });
  for (const path of ['AGENTS.md', 'CLAUDE.md', 'docs/WORKFLOW_SOURCES.md', 'docs/WORKFLOW_AUDIT_RECORDS.md',
    'tools/workflow/fingerprint.mjs', 'tools/workflow/task-record.mjs', 'tools/workflow/workflow.test.mjs',
    'tools/workflow/agent-audit.mjs', 'tools/workflow/audit-report.mjs',
    'tools/workflow/agent-audit.test.mjs', 'docs/AGENT_AUDIT.md',
    'tools/workflow/audit-store.mjs', 'tools/workflow/claude-settings.mjs', 'tools/workflow/collector.mjs',
    'tools/workflow/collector-windows.mjs', 'tools/workflow/collector.test.mjs', 'tools/workflow/collector-lifecycle.test.mjs',
    '.github/workflows/workflow-tools.yml']) put(root, path, 'fixture\n');
  assert.deepEqual(validate(root, { profiles: templateProfiles(projectRoot) }), []);
  const critic = '.claude/agents/dayflow-plan-critic.md';
  put(root, critic, readFileSync(join(root, critic), 'utf8').replace('Read, Glob, Grep', 'Read, Glob, Grep, Bash'));
  put(root, '.claude/settings.json', JSON.stringify({
    autoMemoryEnabled: false, permissions: { allow: ['Bash(*)'] },
  }));
  const errors = validate(root, { profiles: templateProfiles(projectRoot) });
  assert.ok(errors.some(message => /read-only/.test(message)), errors.join('\n'));
  assert.ok(errors.some(message => /permission expansion/.test(message)), errors.join('\n'));
});

function commitFile(root, path, content, message = 'Add fixture work') {
  put(root, path, content);
  runGit(root, 'add', '--', path);
  runGit(root, 'commit', '-m', message);
  return runGit(root, 'rev-parse', 'HEAD');
}

function localOrigin(root, container) {
  const remote = join(container, 'origin.git');
  runGit(container, 'init', '--bare', remote);
  runGit(root, 'remote', 'add', 'origin', remote);
  runGit(root, 'push', 'origin', 'main');
  runGit(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return remote;
}

function record(root, path = taskPath) {
  return JSON.parse(readFileSync(join(root, path, 'task.json'), 'utf8'));
}

test('named existing local branch retains its history and records existing-local mode', t => {
  const { root, start } = fixture(t);
  const originalMain = runGit(root, 'rev-parse', 'main');
  runGit(root, 'switch', '-c', 'feat/weekly-view');
  const existingHead = commitFile(root, 'feature.txt', 'existing work\n');
  runGit(root, 'switch', 'main');
  const result = start({ branch: 'feat/weekly-view' });
  assert.equal(result.branchMode, 'existing-local');
  assert.equal(result.sessionId, null, 'No-launch initialization must not invent a resumable session');
  assert.equal(record(root).session_id, null);
  assert.equal(runGit(root, 'branch', '--show-current'), 'feat/weekly-view');
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), existingHead);
  assert.equal(runGit(root, 'rev-parse', 'main'), originalMain);
  assert.equal(readFileSync(join(root, 'feature.txt'), 'utf8'), 'existing work\n');
  assert.equal(record(root).base_ref, 'refs/heads/feat/weekly-view');
  assert.equal(record(root).base_commit, existingHead);
});

test('named local branch ahead of origin keeps the unpushed commit', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'switch', '-c', 'feat/ahead');
  runGit(root, 'push', 'origin', 'feat/ahead');
  const remoteHead = runGit(root, 'rev-parse', 'origin/feat/ahead');
  const localHead = commitFile(root, 'unpushed.txt', 'keep this\n');
  runGit(root, 'switch', 'main');
  start({ branch: 'feat/ahead' });
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), localHead);
  assert.equal(runGit(root, 'rev-parse', 'origin/feat/ahead'), remoteHead);
  assert.equal(record(root).base_commit, localHead);
});

test('named local branch behind origin is fast-forwarded without a merge commit', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'branch', 'feat/behind');
  const oldHead = runGit(root, 'rev-parse', 'feat/behind');
  runGit(root, 'switch', '-c', 'prepare-remote');
  const remoteHead = commitFile(root, 'remote-work.txt', 'remote work\n');
  runGit(root, 'push', 'origin', 'HEAD:refs/heads/feat/behind');
  runGit(root, 'switch', 'main');
  start({ branch: 'feat/behind' });
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), remoteHead);
  assert.equal(runGit(root, 'rev-parse', 'HEAD^'), oldHead);
  assert.equal(record(root).base_ref, 'refs/remotes/origin/feat/behind');
  assert.equal(record(root).base_commit, remoteHead);
  assert.equal(record(root).branch_mode, 'existing-local');
});

test('diverged local and origin branches fail without moving either branch or current checkout', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'switch', '-c', 'feat/diverged');
  const localHead = commitFile(root, 'local.txt', 'local work\n');
  runGit(root, 'switch', '-c', 'prepare-remote', 'main');
  const remoteHead = commitFile(root, 'remote.txt', 'remote work\n');
  runGit(root, 'push', 'origin', 'HEAD:refs/heads/feat/diverged');
  runGit(root, 'switch', 'main');
  assert.throws(() => start({ branch: 'feat/diverged' }), /diverged/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'rev-parse', 'feat/diverged'), localHead);
  assert.equal(runGit(root, 'rev-parse', 'origin/feat/diverged'), remoteHead);
  assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), '');
  assert.ok(!existsSync(join(root, taskPath)));
});

test('remote-only named branch becomes a local tracking branch at the same commit', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'switch', '-c', 'prepare-remote');
  const remoteHead = commitFile(root, 'remote-only.txt', 'preserve origin\n');
  runGit(root, 'push', 'origin', 'HEAD:refs/heads/feat/remote-only');
  runGit(root, 'switch', 'main');
  start({ branch: 'feat/remote-only' });
  assert.equal(runGit(root, 'branch', '--show-current'), 'feat/remote-only');
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), remoteHead);
  assert.equal(runGit(root, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/remote-only');
  assert.equal(record(root).branch_mode, 'existing-remote');
  assert.equal(record(root).base_ref, 'refs/remotes/origin/feat/remote-only');
});

test('a missing named branch is created from the selected base without tracking main', t => {
  const { root, start } = fixture(t);
  runGit(root, 'switch', '-c', 'prepared-base');
  const baseHead = commitFile(root, 'base.txt', 'selected base\n');
  runGit(root, 'switch', 'main');
  start({ branch: 'feat/named-task', base: 'prepared-base' });
  assert.equal(runGit(root, 'branch', '--show-current'), 'feat/named-task');
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), baseHead);
  assert.equal(record(root).branch_mode, 'new');
  assert.equal(record(root).base_ref, 'prepared-base');
  assert.throws(() => runGit(root, 'rev-parse', '--abbrev-ref', '@{upstream}'));
});

test('explicit base conflicts with an existing local or remote-only branch before switching', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'branch', 'feat/existing-local');
  runGit(root, 'push', 'origin', 'HEAD:refs/heads/feat/existing-remote');
  for (const branch of ['feat/existing-local', 'feat/existing-remote']) {
    assert.throws(() => start({ branch, base: 'origin/main' }), /--base is only for a new branch/);
    assert.equal(runGit(root, 'branch', '--show-current'), 'main');
    assert.ok(!existsSync(join(root, taskPath)));
  }
});

test('default bug task creates bug branch and launches the investigation workflow', t => {
  const { root, start } = fixture(t);
  const calls = [];
  const result = start({
    workflow: 'bug', launch: true,
    runClaude(command, args) {
      calls.push({ command, args });
      return { status: 0 };
    },
  });
  assert.equal(result.branch, 'bug/2026-12-03-example');
  assert.equal(result.workflow, 'bug');
  assert.equal(runGit(root, 'branch', '--show-current'), result.branch);
  assert.equal(record(root).workflow, 'bug');
  assert.equal(record(root).branch_mode, 'new');
  assert.equal(calls[1].args[2], '/dayflow-bug ' + taskPath);
  assert.match(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), /reproduce the bug/);
  assert.throws(() => runGit(root, 'rev-parse', '--abbrev-ref', '@{upstream}'));
});

test('existing bug branch is reused, while bug tasks refuse other branch prefixes', t => {
  const { root, start } = fixture(t);
  for (const branch of ['feat/wrong', 'fix/wrong', 'Bug/wrong']) {
    assert.throws(() => start({ workflow: 'bug', branch }), /bug\/ branch/);
    assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  }
  runGit(root, 'branch', 'bug/editor-failure');
  start({ workflow: 'bug', branch: 'bug/editor-failure' });
  assert.equal(record(root).branch_mode, 'existing-local');
  assert.equal(record(root).workflow, 'bug');
});

test('protected main, master and advertised origin default branches are never selected', t => {
  const { root, start } = fixture(t);
  runGit(root, 'branch', 'master');
  runGit(root, 'branch', 'trunk');
  runGit(root, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  runGit(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  for (const branch of ['main', 'MAIN', 'master', 'Master', 'trunk', 'TRUNK']) {
    assert.throws(() => start({ branch }), /Cannot work on main, master or the origin default branch/);
    assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  }
  assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), '');
});

test('invalid branch names and workflow choices fail without side effects', t => {
  const { root, start } = fixture(t);
  for (const branch of ['refs/heads/topic', 'origin/topic', 'HEAD', 'head', '--help', 'one two',
    'feat/../bad', 'feat/trailing.', 'feat/lock.lock', 'feat//double', 'feat/@{1}', 'feat/end/']) {
    assert.throws(() => start({ branch }), /branch/);
  }
  assert.throws(() => start({ workflow: 'unknown' }), /--workflow feature or bug/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'status', '--porcelain=v1', '-uall'), '');
});

test('a branch occupied by another worktree and its unfinished files remain untouched', t => {
  const { root, container, start } = fixture(t);
  runGit(root, 'branch', 'feat/occupied');
  const other = join(container, 'other-worktree');
  runGit(root, 'worktree', 'add', other, 'feat/occupied');
  put(other, 'source.txt', 'unfinished in another worktree\n');
  const before = runGit(other, 'status', '--porcelain=v1', '-uall');
  assert.throws(() => start({ branch: 'feat/occupied' }), /git switch/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(other, 'status', '--porcelain=v1', '-uall'), before);
  assert.equal(readFileSync(join(other, 'source.txt'), 'utf8'), 'unfinished in another worktree\n');
  assert.ok(!existsSync(join(root, taskPath)));
});

test('selected branch lacking bug workflow is refused before moving from the current checkout', t => {
  const { root, start } = fixture(t, { bugWorkflow: false });
  runGit(root, 'branch', 'bug/old-setup');
  assert.throws(() => start({ branch: 'bug/old-setup', workflow: 'bug' }), /base lacks the workflow/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.ok(!existsSync(join(root, taskPath)));
});

test('existing task record on a named branch is never overwritten', t => {
  const { root, start } = fixture(t);
  runGit(root, 'switch', '-c', 'feat/with-record');
  commitFile(root, taskPath + '/prompts/001.md', 'original task, do not replace\n');
  runGit(root, 'switch', 'main');
  assert.throws(() => start({ branch: 'feat/with-record' }), /record already exists/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'show', 'feat/with-record:' + taskPath + '/prompts/001.md'),
    'original task, do not replace');
});

test('default branch name colliding with origin is not silently reused', t => {
  const { root, container, start } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'push', 'origin', 'HEAD:refs/heads/bug/2026-12-03-example');
  assert.throws(() => start({ workflow: 'bug' }), /already exists/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'branch', '--list', 'bug/2026-12-03-example'), '');
});

test('CLI --branch and --workflow bug select the existing branch and preserve the prompt', t => {
  const { root, container } = fixture(t);
  localOrigin(root, container);
  runGit(root, 'branch', 'bug/cli-existing');
  const prompt = 'Fix the observed editor failure.';
  const child = spawnSync(process.execPath, [
    join(projectRoot, 'tools/workflow/start-task.mjs'), 'cli-bug',
    '--branch', 'bug/cli-existing', '--workflow', 'bug', '--prompt', prompt, '--no-launch',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /Branch: bug\/cli-existing/);
  assert.match(child.stdout, /Workflow: bug/);
  const match = child.stdout.match(/Task: (docs\/tasks\/[^\r\n]+)/);
  assert.ok(match, child.stdout);
  assert.equal(record(root, match[1]).branch_mode, 'existing-local');
  assert.equal(record(root, match[1]).workflow, 'bug');
  assert.equal(record(root, match[1]).session_id, null);
  assert.equal(readFileSync(join(root, match[1], 'prompts/001.md'), 'utf8'), prompt);
});

test('validator enforces the intended model and effort profiles for all seven roles', t => {
  const { root } = fixture(t);
  cpSync(join(projectRoot, 'templates/dayflow/.claude'), join(root, '.claude'), { recursive: true });
  for (const path of ['AGENTS.md', 'CLAUDE.md', 'docs/WORKFLOW_SOURCES.md', 'docs/WORKFLOW_AUDIT_RECORDS.md',
    'tools/workflow/fingerprint.mjs', 'tools/workflow/task-record.mjs', 'tools/workflow/workflow.test.mjs',
    'tools/workflow/agent-audit.mjs', 'tools/workflow/audit-report.mjs',
    'tools/workflow/agent-audit.test.mjs', 'docs/AGENT_AUDIT.md',
    'tools/workflow/audit-store.mjs', 'tools/workflow/claude-settings.mjs', 'tools/workflow/collector.mjs',
    'tools/workflow/collector-windows.mjs', 'tools/workflow/collector.test.mjs', 'tools/workflow/collector-lifecycle.test.mjs',
    '.github/workflows/workflow-tools.yml']) put(root, path, 'fixture\n');
  assert.deepEqual(validate(root, { profiles: templateProfiles(projectRoot) }), []);
  const profiles = {
    planner: ['opus', 'high'], 'plan-critic': ['opus', 'xhigh'],
    implementer: ['opus', 'high'], 'test-writer': ['sonnet', 'high'],
    'code-reviewer': ['opus', 'xhigh'], 'docs-updater': ['sonnet', 'medium'],
    'bug-investigator': ['opus', 'xhigh'],
  };
  for (const [role, [model, effort]] of Object.entries(profiles)) {
    const path = '.claude/agents/dayflow-' + role + '.md';
    const original = readFileSync(join(root, path), 'utf8');
    assert.match(original, new RegExp('^model: ' + model + '$', 'm'));
    assert.match(original, new RegExp('^effort: ' + effort + '$', 'm'));
    put(root, path, original.replace('model: ' + model, 'model: inherit'));
    assert.ok(validate(root, { profiles: templateProfiles(projectRoot) }).some(message => message.startsWith(path) && /model\/effort/.test(message)));
    put(root, path, original.replace('effort: ' + effort, 'effort: low'));
    assert.ok(validate(root, { profiles: templateProfiles(projectRoot) }).some(message => message.startsWith(path) && /model\/effort/.test(message)));
    put(root, path, original);
  }
  assert.deepEqual(validate(root, { profiles: templateProfiles(projectRoot) }), []);
});


test('missing execution protocol blocks startup before changing branch or creating a task', t => {
  const { root, start } = fixture(t);
  rmSync(join(root, 'docs/WORKFLOW_EXECUTION.md'));
  runGit(root, 'add', '--', 'docs/WORKFLOW_EXECUTION.md');
  runGit(root, 'commit', '-m', 'Fixture without execution protocol');
  runGit(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const before = runGit(root, 'rev-parse', 'HEAD');
  assert.throws(() => start(), /base lacks the workflow/);
  assert.equal(runGit(root, 'branch', '--show-current'), 'main');
  assert.equal(runGit(root, 'rev-parse', 'HEAD'), before);
  assert.equal(runGit(root, 'status', '--porcelain'), '');
  assert.ok(!existsSync(join(root, taskPath)));
});


function recordingFixture(t) {
  const state = fixture(t);
  state.start();
  put(state.root, taskPath + '/agents/001-prompt.md', 'Exact first assignment.\n');
  put(state.root, taskPath + '/agents/001-result.md', 'Exact completed result.\n');
  put(state.root, taskPath + '/agents/002-prompt.md', 'Exact follow-up assignment.\n');
  put(state.root, taskPath + '/agents/002-result.md', 'Exact follow-up result.\n');
  put(state.root, taskPath + '/verification.md', 'Checks and their limitations.\n');
  return state;
}
const dispatchInput = (fields = {}) => ({
  type: 'dispatch', dispatch_id: 'D001', worker_id: 'worker-one', mode: 'new',
  role: 'dayflow-test-writer', prompt_path: 'agents/001-prompt.md', runtime_id: null, ...fields,
});
const resultInput = (fields = {}) => ({
  type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/001-result.md',
  runtime_id: 'runtime-one', ...fields,
});

test('[efficiency] audit recording timestamps itself and preserves linked dispatch/resume evidence immutably', t => {
  const { root } = recordingFixture(t);
  const before = Date.now();
  const first = recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  const after = Date.now();
  assert.ok(Date.parse(first.record.recorded_at) >= before && Date.parse(first.record.recorded_at) <= after);
  assert.equal(first.record.sequence, 1);
  assert.equal(first.record.event.runtime_id, null, 'unobserved runtime identity stays unavailable');
  assert.match(first.record.evidence.sha256, /^[a-f0-9]{64}$/);
  assert.equal(first.record.evidence.algorithm, 'sha256-utf8-lf-v1');
  const firstPath = join(root, taskPath, 'records/000001.json');
  const original = readFileSync(firstPath, 'utf8');
  recordTask(root, taskPath, resultInput());
  recordTask(root, taskPath, dispatchInput({
    dispatch_id: 'D002', mode: 'resume', runtime_id: 'runtime-one', prompt_path: 'agents/002-prompt.md',
  }));
  recordTask(root, taskPath, resultInput({ dispatch_id: 'D002', result_path: 'agents/002-result.md' }));
  const checkpoint = recordTask(root, taskPath, {
    type: 'checkpoint', stage: 'verified', next_action: 'Prepare local delivery', open_items: [],
    summary: 'Checks completed; no publication is authorized.',
  });
  assert.equal(readFileSync(firstPath, 'utf8'), original, 'later transitions must not rewrite earlier records');
  const records = readTaskRecords(root, taskPath);
  assert.equal(records.length, 5);
  assert.deepEqual(records.map(record => record.sequence), [1, 2, 3, 4, 5]);
  assert.match(checkpoint.ledger, /D001/);
  assert.match(checkpoint.ledger, /D002/);
  assert.match(checkpoint.ledger, /001-prompt\.md/);
  assert.match(checkpoint.ledger, /002-result\.md/);
  assert.match(checkpoint.status, /Prepare local delivery/);
  assert.equal(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), checkpoint.status);
});

test('[efficiency] audit rejects invented timestamps, duplicate calls and invalid resume/result linkage', t => {
  const { root } = recordingFixture(t);
  assert.throws(() => recordTask(root, taskPath, { ...dispatchInput(), recorded_at: '2000-01-01T00:00:00Z' }, { adoptLegacy: true }));
  assert.throws(() => recordTask(root, taskPath, resultInput(), { adoptLegacy: true }), /dispatch|unknown|existing/i);
  recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  assert.throws(() => recordTask(root, taskPath, dispatchInput()), /duplicate|already|dispatch/i);
  const activeRecords = JSON.stringify(readTaskRecords(root, taskPath));
  const activeStatus = readFileSync(join(root, taskPath, 'status.md'), 'utf8');
  assert.throws(() => recordTask(root, taskPath, dispatchInput({ dispatch_id: 'D002', mode: 'resume' })));
  assert.equal(JSON.stringify(readTaskRecords(root, taskPath)), activeRecords, 'a rejected resume cannot append records');
  assert.equal(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), activeStatus, 'a rejected resume cannot change worker state');
  recordTask(root, taskPath, resultInput());
  assert.throws(() => recordTask(root, taskPath, resultInput()), /duplicate|already|result/i);
  assert.throws(() => recordTask(root, taskPath, dispatchInput({
    dispatch_id: 'D002', mode: 'resume', runtime_id: 'different-runtime', prompt_path: 'agents/002-prompt.md',
  })), /runtime|identity|same|resume/i);
  assert.equal(readTaskRecords(root, taskPath).length, 2, 'invalid inputs must not append partial events');
});

test('[efficiency] audit refuses silent legacy overwrite and can rebuild missing views after explicit adoption', t => {
  const { root } = recordingFixture(t);
  const oldStatus = readFileSync(join(root, taskPath, 'status.md'), 'utf8');
  const oldLedger = '# Earlier handwritten audit\n\nEvidence kept verbatim.\n';
  put(root, taskPath + '/agents/execution.md', oldLedger);
  assert.throws(() => recordTask(root, taskPath, dispatchInput()), /legacy|adopt|handwritten|overwrite/i);
  assert.equal(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), oldStatus);
  assert.equal(readFileSync(join(root, taskPath, 'agents/execution.md'), 'utf8'), oldLedger);
  const recorded = recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  assert.equal(readFileSync(join(root, taskPath, 'records/legacy/status.md'), 'utf8'), oldStatus);
  assert.equal(readFileSync(join(root, taskPath, 'records/legacy/execution.md'), 'utf8'), oldLedger);
  rmSync(join(root, taskPath, 'status.md'));
  rmSync(join(root, taskPath, 'agents/execution.md'));
  const rebuilt = renderTask(root, taskPath);
  assert.equal(rebuilt.status, recorded.status);
  assert.equal(rebuilt.ledger, recorded.ledger);
  assert.ok((rebuilt.status + rebuilt.ledger).includes('legacy/status.md'));
  assert.ok((rebuilt.status + rebuilt.ledger).includes('legacy/execution.md'));
  assert.equal(readTaskRecords(root, taskPath).length, 1, 're-rendering is recovery, not another event');
  assert.equal(readFileSync(join(root, taskPath, 'records/legacy/status.md'), 'utf8'), oldStatus);
});

test('[efficiency] audit detects modified and missing evidence instead of presenting it as the original report', t => {
  const { root } = recordingFixture(t);
  recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  const recorded = recordTask(root, taskPath, resultInput());
  const originalResult = readFileSync(join(root, taskPath, 'agents/001-result.md'), 'utf8');
  put(root, taskPath + '/agents/001-result.md', 'A different result that must not replace the first.\n');
  assert.throws(() => readTaskRecords(root, taskPath), /hash|evidence|changed|modified/i);
  assert.throws(() => renderTask(root, taskPath), /hash|evidence|changed|modified/i);
  assert.equal(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), recorded.status);
  put(root, taskPath + '/agents/001-result.md', originalResult);
  rmSync(join(root, taskPath, 'agents/001-prompt.md'));
  assert.throws(() => renderTask(root, taskPath), /evidence|missing|ENOENT|file/i);
});

test('[efficiency] audit reference and output paths cannot escape or overwrite non-file targets', t => {
  const { root, container } = recordingFixture(t);
  put(root, 'outside.md', 'Outside evidence must not be used.\n');
  const originalStatus = readFileSync(join(root, taskPath, 'status.md'), 'utf8');
  for (const prompt_path of ['../outside.md', '/outside.md', 'agents/../../outside.md', 'agents\\001-prompt.md']) {
    assert.throws(() => recordTask(root, taskPath, dispatchInput({ prompt_path }), { adoptLegacy: true }));
    assert.equal(readTaskRecords(root, taskPath).length, 0, 'unsafe evidence cannot append a record');
    assert.equal(readFileSync(join(root, taskPath, 'status.md'), 'utf8'), originalStatus, 'unsafe evidence cannot replace the existing view');
  }
  assert.throws(() => recordTask(root, 'docs/tasks/../outside', dispatchInput(), { adoptLegacy: true }), /task|path/i);
  const external = join(container, 'outside-records');
  mkdirSync(external);
  const recordDirectory = join(root, taskPath, 'records');
  if (existsSync(recordDirectory)) rmSync(recordDirectory, { recursive: true });
  symlinkSync(external, recordDirectory, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true }), /link|path|directory|real|symbolic/i);
  assert.ok(!existsSync(join(external, '000001.json')));
});

test('[efficiency] local completion remains distinct from observed remote delivery and requires evidence', t => {
  const { root } = recordingFixture(t);
  const local = recordTask(root, taskPath, {
    type: 'delivery', state: 'local-complete', evidence_path: 'verification.md', open_items: [],
  }, { adoptLegacy: true });
  assert.equal(local.record.event.state, 'local-complete');
  assert.match(local.status, /not published/i);
  assert.ok(!/https:\/\/github\.com/.test(local.status), 'local completion must not fabricate a PR');
  assert.throws(() => recordTask(root, taskPath, {
    type: 'delivery', state: 'ready', evidence_path: 'verification.md',
  }), /head|sha|PR|pr_url|remote|evidence/i);
  const remote = { head_sha: 'a'.repeat(40), pr_url: 'https://github.com/example/dayflow/pull/9', evidence_path: 'verification.md', open_items: [] };
  const published = recordTask(root, taskPath, { type: 'delivery', state: 'published', ...remote });
  assert.match(published.status, /published|pending/i);
  const ready = recordTask(root, taskPath, { type: 'delivery', state: 'ready', ...remote });
  assert.match(ready.status, /ready/i);
  assert.match(ready.status, /https:\/\/github\.com\/example\/dayflow\/pull\/9/);
  assert.match(ready.status, new RegExp(remote.head_sha));
  assert.match(ready.status, /observ|record|report/i, 'readiness is an evidence-backed observation, not an automatic approval');
});

test('[efficiency] manifests identify actual changed paths without exempting executable instructions', t => {
  const { root } = fixture(t);
  const before = manifest(root);
  assert.equal(before.fingerprint, fingerprint(root));
  validateManifest(before);
  put(root, 'source.txt', 'Changed behavior\n');
  put(root, '.claude/skills/dayflow-task/SKILL.md', 'Changed executable instructions\n');
  put(root, 'new-note.md', 'New prose still appears in the reviewed delta.\n');
  rmSync(join(root, 'docs/CLAUDE_WORKFLOW.md'));
  const after = manifest(root);
  const delta = compareManifests(before, after);
  assert.equal(delta.unchanged, false);
  assert.equal(delta.before_fingerprint, before.fingerprint);
  assert.equal(delta.after_fingerprint, after.fingerprint);
  assert.deepEqual(delta.added, ['new-note.md']);
  assert.deepEqual(delta.removed, ['docs/CLAUDE_WORKFLOW.md']);
  assert.deepEqual(delta.changed, ['.claude/skills/dayflow-task/SKILL.md', 'source.txt']);
  put(root, 'docs/tasks/example/verification.md', 'Later audit-only observations\n');
  assert.deepEqual(compareManifests(after, manifest(root)), {
    before_fingerprint: after.fingerprint, after_fingerprint: after.fingerprint,
    unchanged: true, added: [], removed: [], changed: [],
  });
});

test('[efficiency] manifest validation rejects tampering, duplicate paths and unsupported versions', t => {
  const { root } = fixture(t);
  const original = manifest(root);
  const tampered = structuredClone(original);
  tampered.files.find(file => file.path === 'source.txt').sha256 = 'f'.repeat(64);
  assert.throws(() => validateManifest(tampered), /hash|fingerprint|manifest/i);
  assert.throws(() => compareManifests(tampered, original), /hash|fingerprint|manifest/i);
  const duplicate = structuredClone(original);
  duplicate.files.push({ ...duplicate.files[0] });
  assert.throws(() => validateManifest(duplicate), /duplicate|order|path|manifest/i);
  assert.throws(() => validateManifest({ ...original, schema_version: 99 }), /version|manifest/i);
  const escaped = structuredClone(original);
  escaped.files[0].path = '../outside';
  assert.throws(() => validateManifest(escaped), /path|manifest|fingerprint/i);
});

test('F003 tracked link placeholders invalidate reuse even on a declared neutral path', t => {
  const { root } = fixture(t, { workflow: false });
  runGit(root, 'config', 'core.symlinks', 'false');
  const ordinary = manifest(root);
  // Original v1 encoding of .gitignore and source.txt, before adding placeholder support.
  assert.equal(ordinary.fingerprint, '2ae22fbc3b1e96ea36926bd9d805997a5d2c27f6d4adf454e7bc8a6449d74f2f');
  const path = 'source.txt';
  const spec = { neutralPaths: [{ path, kind: 'file' }] };
  const blob = runGit(root, 'rev-parse', 'HEAD:' + path);
  runGit(root, 'update-index', '--cacheinfo', '120000,' + blob + ',' + path);
  const link = validateManifest(manifest(root));
  assert.deepEqual(compareManifests(ordinary, link).changed, [path]);
  for (const [before, after] of [[ordinary, link], [link, ordinary]]) {
    const delta = classifyDelta(before, after, spec);
    assert.deepEqual(delta.affecting, [path]);
    assert.equal(delta.entries[0].reason_code, 'type-change');
  }
  put(root, path, 'original\r\n');
  const edited = manifest(root);
  assert.deepEqual(compareManifests(link, edited).changed, [path]);
  assert.equal(classifyDelta(link, edited, spec).entries[0].reason_code, 'link-change');
  rmSync(join(root, path));
  const missing = manifest(root);
  assert.deepEqual(classifyDelta(link, missing, spec).affecting, [path]);
  assert.deepEqual(classifyDelta(missing, link, spec).affecting, [path]);
  put(root, path, 'original\r\n');
  runGit(root, 'update-index', '--cacheinfo', '100644,' + blob + ',' + path);
  assert.deepEqual(classifyDelta(ordinary, manifest(root), spec).neutral, [path]);
});

test('F003 manifests reject hidden and unsupported Git entries even when ordinary bytes are present', t => {
  const { root } = fixture(t, { workflow: false });
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    runGit(root, 'update-index', '--' + flag, 'source.txt');
    assert.throws(() => manifest(root), /full checkout/);
    runGit(root, 'update-index', '--no-' + flag, 'source.txt');
  }
  const commit = runGit(root, 'rev-parse', 'HEAD');
  runGit(root, 'update-index', '--cacheinfo', '160000,' + commit + ',source.txt');
  assert.throws(() => manifest(root), /Unsupported tracked path.*160000.*source\.txt/);
});

test('F003 an untracked directory link fingerprints the link without reading through it', t => {
  const { root, container } = fixture(t, { workflow: false });
  const target = join(container, 'outside');
  put(target, 'one.txt', 'one');
  put(target, 'nested/two.txt', 'two');
  symlinkSync(target, join(root, 'linked'), 'junction');
  const before = validateManifest(manifest(root));
  assert.deepEqual(before.files.filter(file => file.path.startsWith('linked')).map(file => [file.path, file.type]),
    [['linked', 'link']]);
  put(target, 'one.txt', 'changed');
  assert.deepEqual(manifest(root), before);
  const blob = runGit(root, 'rev-parse', 'HEAD:source.txt');
  runGit(root, 'update-index', '--add', '--cacheinfo', '100644,' + blob + ',linked/one.txt');
  assert.throws(() => manifest(root), /linked|parent/);
});

test('[efficiency] manifests detect executable-mode changes where the filesystem supports them', t => {
  if (process.platform === 'win32') { t.skip('Windows filesystem executable bits do not model Unix modes'); return; }
  const { root } = fixture(t);
  const before = manifest(root);
  chmodSync(join(root, 'source.txt'), 0o755);
  const after = manifest(root);
  assert.deepEqual(compareManifests(before, after).changed, ['source.txt']);
  assert.notEqual(after.fingerprint, before.fingerprint);
});

test('[efficiency] manifests retain symlink target/type and detect target changes without following them', t => {
  const { root } = fixture(t);
  const link = join(root, 'reference-link');
  try { symlinkSync('source.txt', link, 'file'); }
  catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      t.skip('Creating a file symlink is unavailable for this Windows account'); return;
    }
    throw error;
  }
  const before = manifest(root);
  assert.deepEqual(before.files.find(file => file.path === 'reference-link'), { path: 'reference-link', type: 'link', target: 'source.txt' });
  rmSync(link);
  symlinkSync('missing-target', link, 'file');
  const after = manifest(root);
  assert.deepEqual(compareManifests(before, after).changed, ['reference-link']);
  assert.notEqual(after.fingerprint, before.fingerprint);
  // A native link over a tracked regular file is an unstaged type change.
  runGit(root, 'config', 'core.symlinks', 'true');
  const blob = runGit(root, 'rev-parse', 'HEAD:source.txt');
  runGit(root, 'update-index', '--add', '--cacheinfo', '100644,' + blob + ',reference-link');
  assert.throws(() => manifest(root), /stage.*type change/i);
  runGit(root, 'add', '--', 'reference-link');
  assert.deepEqual(manifest(root), after);
});


test('[efficiency] manifest CLI keeps default hash output and distinguishes changed from invalid evidence', t => {
  const { root } = fixture(t);
  const script = join(projectRoot, 'tools/workflow/fingerprint.mjs');
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
  const plain = run([]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout.trim(), /^[a-f0-9]{64}$/);
  const snapshot = run(['--manifest']);
  assert.equal(snapshot.status, 0, snapshot.stderr);
  assert.equal(JSON.parse(snapshot.stdout).fingerprint, plain.stdout.trim());
  put(root, '.dayflow/before.json', snapshot.stdout);
  const same = run(['--compare', '.dayflow/before.json']);
  assert.equal(same.status, 0, same.stderr);
  assert.equal(JSON.parse(same.stdout).unchanged, true);
  put(root, 'source.txt', 'Changed behavior\n');
  const changed = run(['--compare', '.dayflow/before.json']);
  assert.equal(changed.status, 1, changed.stderr);
  assert.deepEqual(JSON.parse(changed.stdout).changed, ['source.txt']);
  put(root, '.dayflow/before.json', '{"schema_version":99}');
  const invalid = run(['--compare', '.dayflow/before.json']);
  assert.equal(invalid.status, 2, invalid.stderr);
});

test('[efficiency] record CLI writes structured input and render recovery without creating a second event', t => {
  const { root, container } = recordingFixture(t);
  const script = join(projectRoot, 'tools/workflow/task-record.mjs');
  const input = join(container, 'dispatch.json');
  writeFileSync(input, JSON.stringify(dispatchInput()));
  const run = args => spawnSync(process.execPath, [script, taskPath, ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
  const added = run(['--input', input, '--adopt-legacy']);
  assert.equal(added.status, 0, added.stderr);
  assert.equal(readTaskRecords(root, taskPath).length, 1);
  rmSync(join(root, taskPath, 'status.md'));
  const recovered = run(['--render']);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(readTaskRecords(root, taskPath).length, 1);
  assert.ok(existsSync(join(root, taskPath, 'status.md')));
});


test('[efficiency] generated audit views and record files cannot become self-invalidating evidence', t => {
  const { root } = recordingFixture(t);
  for (const prompt_path of ['status.md', 'agents/execution.md', 'records/000001.json']) {
    assert.throws(() => recordTask(root, taskPath, dispatchInput({ prompt_path }), { adoptLegacy: true }),
      /generated|record|evidence|reference/i);
  }
});

test('[efficiency] portable evidence survives checkout line endings but detects substantive edits and BOM changes', t => {
  const { root } = recordingFixture(t);
  const prompt = join(root, taskPath, 'agents/001-prompt.md');
  const result = join(root, taskPath, 'agents/001-result.md');
  writeFileSync(prompt, 'First line\nSecond line\n');
  writeFileSync(result, '\uFEFFResult line\nSecond line\n');
  recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  const finished = recordTask(root, taskPath, resultInput());
  assert.equal(finished.record.evidence.algorithm, 'sha256-utf8-lf-v1');
  const hashes = readTaskRecords(root, taskPath).map(record => record.evidence.sha256);
  for (const name of ['agents/001-prompt.md', 'agents/001-result.md', 'status.md', 'agents/execution.md']) {
    const path = join(root, taskPath, name);
    writeFileSync(path, readFileSync(path, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  assert.deepEqual(readTaskRecords(root, taskPath).map(record => record.evidence.sha256), hashes);
  renderTask(root, taskPath);
  for (const name of ['status.md', 'agents/execution.md']) {
    const path = join(root, taskPath, name);
    writeFileSync(path, readFileSync(path, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  recordTask(root, taskPath, { type: 'checkpoint', stage: 'verified', next_action: 'Prepare delivery' });
  writeFileSync(prompt, 'First line\nChanged second line\n');
  assert.throws(() => renderTask(root, taskPath), /hash|evidence|changed|modified/i);
  writeFileSync(prompt, 'First line\nSecond line\n');
  writeFileSync(result, 'Result line\nSecond line\n');
  assert.throws(() => readTaskRecords(root, taskPath), /hash|evidence|changed|modified/i,
    'the portable hash must preserve the UTF-8 BOM rather than silently discarding it');
});

test('[efficiency] evidence rejects invalid UTF-8 and unrecognized hash modes', t => {
  const { root } = recordingFixture(t);
  const prompt = join(root, taskPath, 'agents/001-prompt.md');
  writeFileSync(prompt, Buffer.from([0xc3, 0x28]));
  assert.throws(() => recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true }), /utf|encoding|decode|valid/i);
  writeFileSync(prompt, 'Valid evidence again.\n');
  recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  const recordPath = join(root, taskPath, 'records/000001.json');
  const saved = JSON.parse(readFileSync(recordPath, 'utf8'));
  saved.evidence.algorithm = 'unknown-mode';
  writeFileSync(recordPath, JSON.stringify(saved));
  assert.throws(() => readTaskRecords(root, taskPath), /algorithm|evidence|hash|mode/i);
});


test('[efficiency] Windows aliases of generated evidence are rejected before records or views change', t => {
  if (process.platform !== 'win32') { t.skip('Windows case-insensitive filesystem alias behavior'); return; }
  const { root } = recordingFixture(t);
  put(root, taskPath + '/agents/execution.md', '# Handwritten history\nKeep this original.\n');
  recordTask(root, taskPath, { type: 'checkpoint', stage: 'prepared', next_action: 'Dispatch the first worker' }, { adoptLegacy: true });
  const paths = ['status.md', 'agents/execution.md', 'records/000001.json', 'records/legacy/status.md', 'records/legacy/execution.md'];
  const saved = paths.map(path => readFileSync(join(root, taskPath, path)));
  for (const prompt_path of ['Status.md', 'agents/Execution.md', 'Records/000001.json']) {
    assert.throws(() => recordTask(root, taskPath, dispatchInput({ prompt_path })));
    assert.equal(readTaskRecords(root, taskPath).length, 1, prompt_path + ' cannot append a record');
    paths.forEach((path, index) => assert.deepEqual(readFileSync(join(root, taskPath, path)), saved[index], prompt_path + ' cannot alter ' + path));
  }
});


test('[closure] new delivery requires explicit valid remaining items and does not append on rejection', t => {
  const { root } = recordingFixture(t);
  const base = { type: 'delivery', state: 'local-complete', evidence_path: 'verification.md' };
  for (const fields of [{}, { open_items: null }, { open_items: 'none' }, { open_items: [null] }]) {
    assert.throws(() => recordTask(root, taskPath, { ...base, ...fields }, { adoptLegacy: true }), /open.items|delivery/i);
    assert.equal(readTaskRecords(root, taskPath).length, 0);
  }
  const result = recordTask(root, taskPath, { ...base, open_items: [] }, { adoptLegacy: true });
  assert.match(result.status, /Recorded open items: none/);
});

test('[closure] publication reconciles open items without rewriting earlier evidence', t => {
  const { root } = recordingFixture(t);
  recordTask(root, taskPath, { type: 'checkpoint', stage: 'deliver', next_action: 'Publish', open_items: ['Commit and push', 'Run CI'] }, { adoptLegacy: true });
  const historical = readFileSync(join(root, taskPath, 'records/000001.json'), 'utf8');
  const remote = { head_sha: 'b'.repeat(40), pr_url: 'https://github.com/example/dayflow/pull/10', evidence_path: 'verification.md' };
  const published = recordTask(root, taskPath, { type: 'delivery', state: 'published', ...remote, open_items: ['Run CI', 'Owner review'] });
  assert.match(published.status, /Run CI/);
  assert.match(published.status, /Owner review/);
  assert.doesNotMatch(published.status, /Commit and push/);
  assert.equal(readFileSync(join(root, taskPath, 'records/000001.json'), 'utf8'), historical);
  const ready = recordTask(root, taskPath, { type: 'delivery', state: 'ready', ...remote, open_items: ['Owner review'] });
  assert.doesNotMatch(ready.status, /Run CI/);
  assert.match(ready.status, /Owner review/);
  const merged = recordTask(root, taskPath, { type: 'delivery', state: 'merged', ...remote, open_items: [] });
  assert.match(merged.status, /Recorded open items: none/);
  assert.doesNotMatch(merged.status, /Owner review/);
  assert.equal(renderTask(root, taskPath).status, merged.status);
});

test('[closure] legacy delivery keeps unreconciled items visible without changing stored history', t => {
  const { root } = recordingFixture(t);
  recordTask(root, taskPath, { type: 'checkpoint', stage: 'deliver', next_action: 'Publish', open_items: ['Pending device acceptance'] }, { adoptLegacy: true });
  recordTask(root, taskPath, { type: 'delivery', state: 'published', head_sha: 'c'.repeat(40), pr_url: 'https://github.com/example/dayflow/pull/11', evidence_path: 'verification.md', open_items: [] });
  const path = join(root, taskPath, 'records/000002.json');
  const old = JSON.parse(readFileSync(path, 'utf8'));
  delete old.event.open_items; // Historical schema-1 representation, before explicit reconciliation.
  const bytes = JSON.stringify(old, null, 2) + '\n';
  writeFileSync(path, bytes);
  const restored = renderTask(root, taskPath);
  assert.match(restored.status, /not reconciled at delivery/);
  assert.match(restored.status, /Pending device acceptance/);
  assert.equal(readFileSync(path, 'utf8'), bytes);
  assert.equal(readTaskRecords(root, taskPath).length, 2);
  const later = recordTask(root, taskPath, { type: 'checkpoint', stage: 'published', next_action: 'See PR', open_items: [] });
  assert.match(later.status, /Recorded open items: none/);
  assert.doesNotMatch(later.status, /not reconciled/);
});

test('[closure] reconciliation never bypasses worker joins or matching-head readiness', t => {
  const { root } = recordingFixture(t);
  recordTask(root, taskPath, dispatchInput(), { adoptLegacy: true });
  const remote = { head_sha: 'd'.repeat(40), pr_url: 'https://github.com/example/dayflow/pull/12', evidence_path: 'verification.md', open_items: [] };
  assert.throws(() => recordTask(root, taskPath, { type: 'delivery', state: 'published', ...remote }), /Join active/);
  recordTask(root, taskPath, resultInput());
  recordTask(root, taskPath, { type: 'delivery', state: 'published', ...remote });
  assert.throws(() => recordTask(root, taskPath, { type: 'delivery', state: 'ready', ...remote, head_sha: 'e'.repeat(40) }), /matching prior/);
});
