#!/usr/bin/env node
// Start a new audited task. Exit 0: initialized/Claude succeeded; 1: failure.
// Uses native Claude Code on Windows (claude.exe), and claude on Linux/macOS.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function optionalGit(cwd, ...args) {
  try { return git(cwd, ...args); } catch (error) {
    if (error.status === 1) return null;
    throw error;
  }
}

function commitAt(root, ref) {
  return optionalGit(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}');
}

function isAncestor(root, ancestor, descendant) {
  return optionalGit(root, 'merge-base', '--is-ancestor', ancestor, descendant) !== null;
}

export function launchSpec(taskPath, sessionId, platform = process.platform, env = process.env, workflow = 'feature') {
  if (!['feature', 'bug'].includes(workflow)) throw new Error('Use --workflow feature or bug.');
  return {
    command: platform === 'win32' ? 'claude.exe' : 'claude',
    args: ['--session-id', sessionId, (workflow === 'bug' ? '/dayflow-bug ' : '/dayflow-task ') + taskPath],
    env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
  };
}

export function startTask({
  cwd = process.cwd(), slug, prompt, base, branch: requestedBranch, workflow = 'feature', launch = true,
  fetch = true, now = new Date(), runClaude = spawnSync,
  requiredEntrypoints, runtime, runtimeArtifact, forbiddenBasePaths = [], defaultBase = 'origin/main',
}) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug ?? '') || slug.length > 60) {
    throw new Error('Use a lowercase task slug of at most 60 letters/digits/hyphens.');
  }
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('A nonempty task prompt is required.');
  if (!['feature', 'bug'].includes(workflow)) throw new Error('Use --workflow feature or bug.');
  if (base !== undefined && (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(base) || base.includes('..'))) {
    throw new Error('Use an explicit branch, tag or commit as --base.');
  }
  if (requestedBranch !== undefined && (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(requestedBranch) || requestedBranch.includes('..') ||
    /^(refs|origin)\//.test(requestedBranch) || requestedBranch.toLowerCase() === 'head'
  )) {
    throw new Error('Use a local branch name for --branch, not a ref or origin/ prefix.');
  }
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  const id = now.toISOString().slice(0, 10) + '-' + slug;
  const branch = requestedBranch ?? (workflow === 'bug' ? 'bug/' : 'feat/') + id;
  try { git(root, 'check-ref-format', 'refs/heads/' + branch); } catch {
    throw new Error('Invalid --branch name.');
  }
  if (workflow === 'bug' && !branch.startsWith('bug/')) {
    throw new Error('Bug fixes require a bug/ branch. Use --base to build a new bug branch on other work.');
  }
  if (git(root, 'status', '--porcelain=v1', '-uall')) {
    throw new Error('Working tree is not clean. Finish the current task or use a separate worktree; nothing was stashed.');
  }
  const taskPath = 'docs/tasks/' + id;
  if (existsSync(join(root, taskPath))) {
    throw new Error('This task already exists. Resume its record or choose a different slug.');
  }
  const sessionId = launch ? randomUUID() : null;
  const spec = launchSpec(taskPath, sessionId, process.platform, process.env, workflow);
  if (launch) {
    const version = runClaude(spec.command, ['--version'], { cwd: root, encoding: 'utf8' });
    if (version.error || version.status !== 0) {
      throw new Error('Native Claude Code is unavailable. Install it or use --no-launch to prepare only.');
    }
  }
  if (fetch) git(root, 'fetch', '--prune', 'origin');
  const defaultRef = optionalGit(root, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
  const defaultBranch = defaultRef?.replace(/^refs\/remotes\/origin\//, '');
  if (['main', 'master', defaultBranch?.toLowerCase()].includes(branch.toLowerCase())) {
    throw new Error('Cannot work on main, master or the origin default branch. Choose a task branch.');
  }

  const localRef = 'refs/heads/' + branch;
  const remoteRef = 'refs/remotes/origin/' + branch;
  const localCommit = commitAt(root, localRef);
  const remoteCommit = commitAt(root, remoteRef);
  if (requestedBranch === undefined && (localCommit || remoteCommit)) {
    throw new Error('This task branch already exists. Resume its record or choose a different slug.');
  }
  if (base !== undefined && (localCommit || remoteCommit)) {
    throw new Error('--base is only for a new branch; omit it when reusing an existing --branch.');
  }
  let branchMode, baseRef, baseCommit;
  if (localCommit) {
    branchMode = 'existing-local';
    baseRef = localRef;
    baseCommit = localCommit;
    if (remoteCommit && localCommit !== remoteCommit) {
      if (isAncestor(root, localCommit, remoteCommit)) {
        baseRef = remoteRef;
        baseCommit = remoteCommit;
      } else if (!isAncestor(root, remoteCommit, localCommit)) {
        throw new Error('Local and origin branches have diverged. Resolve the divergence before starting; no history was rewritten.');
      }
    }
  } else if (remoteCommit) {
    branchMode = 'existing-remote';
    baseRef = remoteRef;
    baseCommit = remoteCommit;
  } else {
    branchMode = 'new';
    baseRef = base ?? defaultBase;
    baseCommit = git(root, 'rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}');
  }

  const basePaths = new Set(git(root, 'ls-tree', '-r', '--name-only', baseCommit).split('\n'));
  if (forbiddenBasePaths.some(path => basePaths.has(path))) throw new Error('Selected base requires unsupported configuration; nothing was checked out.');
  const entrypoints = requiredEntrypoints ?? [
    '.claude/skills/dayflow-' + (workflow === 'bug' ? 'bug' : 'task') + '/SKILL.md',
    '.claude/agents/dayflow-' + (workflow === 'bug' ? 'bug-investigator' : 'planner') + '.md',
    'tools/workflow/start-task.mjs',
    'docs/CLAUDE_WORKFLOW.md',
    'docs/WORKFLOW_EXECUTION.md',
  ];
  if (entrypoints.some(path => !basePaths.has(path))) {
    throw new Error('Selected base lacks the workflow. Merge its setup PR first, or select a base that contains it.');
  }
  if ([...basePaths].some(path => path.startsWith(taskPath + '/'))) {
    throw new Error('The task record already exists on the selected base. Resume it instead.');
  }
  // Git refuses a branch checked out in another worktree. No force/ignore-other-worktrees flags.
  // Resolve first, then pin the checked commit; a new task branch must not track origin/main.
  if (branchMode === 'existing-local') {
    if (commitAt(root, localRef) !== localCommit) throw new Error('Branch changed during startup. Retry from a clean checkout.');
    git(root, 'switch', branch);
    if (localCommit !== baseCommit) git(root, 'merge', '--ff-only', baseCommit);
  } else if (branchMode === 'existing-remote') {
    git(root, 'switch', '--no-track', '-c', branch, baseCommit);
    git(root, 'branch', '--set-upstream-to=origin/' + branch, branch);
  } else {
    git(root, 'switch', '--no-track', '-c', branch, baseCommit);
  }
  if (git(root, 'rev-parse', 'HEAD') !== baseCommit ||
      git(root, 'branch', '--show-current') !== branch ||
      git(root, 'status', '--porcelain=v1', '-uall')) {
    throw new Error('Checkout changed during startup. Inspect it before retrying; no task record was written.');
  }
  // Check again after switching: the selected base can introduce linked audit directories.
  let checked = root;
  for (const part of taskPath.split('/')) {
    checked = join(checked, part);
    try { if (lstatSync(checked).isSymbolicLink()) throw new Error('Task audit directories cannot be symlinks or junctions.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const taskDir = join(root, taskPath);
  mkdirSync(join(taskDir, 'prompts'), { recursive: true });
  const task = {
    id, created_at: now.toISOString(), workflow, branch, branch_mode: branchMode,
    base_ref: baseRef, base_commit: baseCommit,
    session_id: sessionId, delivery: 'pull-request', initial_state: 'initialized',
    ...(runtime ? { runtime, runtime_artifact: runtimeArtifact ?? null, default_branch: defaultBranch } : {}),
  };
  writeFileSync(join(taskDir, 'task.json'), JSON.stringify(task, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(join(taskDir, 'prompts/001.md'), prompt, { flag: 'wx' });
  const next = workflow === 'bug'
    ? 'read the original report, reproduce the bug and establish its root cause before planning a fix.'
    : 'read the original prompt, draft the plan, then clarify.';
  writeFileSync(join(taskDir, 'status.md'), '# Task status\n\nInitialized. Next: ' + next + '\n', { flag: 'wx' });
  const result = { root, branch, taskPath, sessionId, workflow, branchMode };
  if (launch) {
    const child = runClaude(spec.command, spec.args, { cwd: root, env: spec.env, stdio: 'inherit' });
    if (child.error || child.status !== 0) {
      throw new Error('Claude stopped or could not start. Task preserved at ' + taskPath +
        '. Resume from its status.md; do not rerun the new-task launcher.');
    }
  }
  return result;
}

export function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, options: {
      prompt: { type: 'string' }, 'prompt-file': { type: 'string' }, base: { type: 'string' },
      branch: { type: 'string' }, workflow: { type: 'string' },
      'no-launch': { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('node tools/workflow/start-task.mjs <slug> --prompt "task" | --prompt-file <file>');
    console.log('Options: --workflow feature|bug (feature default), --branch <name>, --base <ref>, --no-launch.');
    console.log('Named branches are reused if present, otherwise created. Omit --branch for a fresh feat/ or bug/ branch.');
    console.log('--base defaults to origin/main for new branches only. Requires a clean checkout.');
    return;
  }
  if (positionals.length !== 1 || Boolean(values.prompt) === Boolean(values['prompt-file'])) {
    throw new Error('Supply one slug and exactly one of --prompt or --prompt-file. See --help.');
  }
  const prompt = values['prompt-file'] ? readFileSync(resolve(values['prompt-file']), 'utf8') : values.prompt;
  const result = startTask({
    slug: positionals[0], prompt, base: values.base, branch: values.branch,
    workflow: values.workflow, launch: !values['no-launch'],
  });
  console.log('Task: ' + result.taskPath + '\nBranch: ' + result.branch + '\nWorkflow: ' + result.workflow);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
