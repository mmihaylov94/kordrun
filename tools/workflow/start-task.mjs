#!/usr/bin/env node
// Start a new audited task. Exit 0: initialized/Claude succeeded; 1: failure.
// Uses native Claude Code on Windows (claude.exe), and claude on Linux/macOS.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
/** Raw stdout bytes of a read-only git command (no decoding, no trimming), for example workflow blobs. */
export function gitBytes(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 });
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

// Configured repositories launch the user-level plugin entry point with the machine-local Claude executable
// (/machine/claude_executable), otherwise the platform default; unconfigured ones keep the legacy /dayflow-* launch.
export function launchSpec(taskPath, sessionId, platform = process.platform, env = process.env, workflow = 'feature', { configured = false, claudeExecutable } = {}) {
  if (!['feature', 'bug'].includes(workflow)) throw new Error('Use --workflow feature or bug.');
  const entry = configured ? (workflow === 'bug' ? '/kordrun:bug ' : '/kordrun:task ') : (workflow === 'bug' ? '/dayflow-bug ' : '/dayflow-task ');
  return {
    command: (configured && claudeExecutable) || (platform === 'win32' ? 'claude.exe' : 'claude'),
    args: ['--session-id', sessionId, entry + taskPath],
    env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
  };
}

const BOOTSTRAP_POLICY = { remote: 'origin', tasksRoot: 'docs/tasks', prefixes: { feature: 'feat/', bug: 'bug/' }, protectedBranches: [], defaultBranch: null };

// Read-only planning: argument checks, clean tree, branch mode and base resolution. Fetching is the only ref update.
export function planTask({
  cwd = process.cwd(), slug, prompt, base, branch: requestedBranch, workflow = 'feature', launch = true,
  fetch = true, now = new Date(), runClaude = spawnSync, sessionId: presetSessionId,
  requiredEntrypoints, runtime, runtimeArtifact, forbiddenBasePaths = [], defaultBase = 'origin/main',
  policy, launchArguments, writeOrder = 'legacy', beforeResolve, files,
}) {
  const p = { ...BOOTSTRAP_POLICY, ...(policy ?? {}) };
  const remote = p.remote;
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
    requestedBranch.startsWith('refs/') || requestedBranch.startsWith(remote + '/') || requestedBranch.toLowerCase() === 'head'
  )) {
    throw new Error('Use a local branch name for --branch, not a ref or ' + remote + '/ prefix.');
  }
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  const id = now.toISOString().slice(0, 10) + '-' + slug;
  const branch = requestedBranch ?? (workflow === 'bug' ? p.prefixes.bug : p.prefixes.feature) + id;
  try { git(root, 'check-ref-format', 'refs/heads/' + branch); } catch {
    throw new Error('Invalid --branch name.');
  }
  if (workflow === 'bug' && !branch.startsWith(p.prefixes.bug)) {
    throw new Error('Bug fixes require a ' + p.prefixes.bug + ' branch. Use --base to build a new bug branch on other work.');
  }
  const taskPath = p.tasksRoot + '/' + id;
  // `files` (task-files.mjs) is the runtime's task-file root, a central audit tree for opted-in projects; without it the
  // repository-only checks below apply (the legacy CLI and unconfigured or repository-audit projects).
  const taskEntry = rel => (files ? existsSync(files.path(taskPath, rel)) : existsSync(rel ? join(root, taskPath, rel) : join(root, taskPath)));
  const taskExists = () => {
    if (!taskEntry('')) return;
    if (runtime && !taskEntry('task.json')) {
      throw new Error('Task directory ' + taskPath + ' exists without task.json (incomplete initialization); remove it before starting again.');
    }
    throw new Error('This task already exists. Resume its record or choose a different slug.');
  };
  // The runtime names an incomplete directory before the generic clean-tree refusal.
  if (runtime) taskExists();
  if (git(root, 'status', '--porcelain=v1', '-uall')) {
    throw new Error('Working tree is not clean. Finish the current task or use a separate worktree; nothing was stashed.');
  }
  taskExists();
  const sessionId = presetSessionId ?? (launch ? randomUUID() : null);
  const spec = launchSpec(taskPath, sessionId, process.platform, process.env, workflow);
  if (launch) {
    const version = runClaude(spec.command, ['--version'], { cwd: root, encoding: 'utf8' });
    if (version.error || version.status !== 0) {
      throw new Error('Native Claude Code is unavailable. Install it or use --no-launch to prepare only.');
    }
  }
  const resolved = beforeResolve?.({ root, id, branch, taskPath }) ?? {};
  if (resolved.defaultBase !== undefined) defaultBase = resolved.defaultBase;
  if (fetch) git(root, 'fetch', '--prune', remote);
  const defaultRef = optionalGit(root, 'symbolic-ref', '--quiet', 'refs/remotes/' + remote + '/HEAD');
  const remotePrefix = 'refs/remotes/' + remote + '/';
  const remoteDefault = defaultRef?.startsWith(remotePrefix) ? defaultRef.slice(remotePrefix.length) : defaultRef;
  const defaultBranch = p.defaultBranch ?? remoteDefault;
  if (['main', 'master', defaultBranch?.toLowerCase()].includes(branch.toLowerCase()) ||
      (policy && (branch.toLowerCase() === 'head' || branch.toLowerCase() === remoteDefault?.toLowerCase()))) {
    throw new Error('Cannot work on main, master or the ' + remote + ' default branch. Choose a task branch.');
  }
  if (p.protectedBranches.includes(branch)) {
    throw new Error('Cannot work on a protected branch (repository.protected_branches). Choose a task branch.');
  }

  const localRef = 'refs/heads/' + branch;
  const remoteRef = 'refs/remotes/' + remote + '/' + branch;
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
        throw new Error('Local and ' + remote + ' branches have diverged. Resolve the divergence before starting; no history was rewritten.');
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
  return {
    root, id, slug, prompt, workflow, branch, taskPath, sessionId, spec, launch, runClaude, now,
    branchMode, baseRef, baseCommit, localCommit, remoteCommit, remote, defaultBranch,
    runtime, runtimeArtifact, launchArguments, writeOrder,
  };
}

// Switch, fast-forward or create, then verify the checkout. Errors after the first mutation carry afterSwitch.
export function applyTask(plan) {
  const { root, branch, branchMode, localCommit, baseCommit, remote = 'origin', taskPath } = plan;
  const localRef = 'refs/heads/' + branch;
  let mutated = false;
  try {
    // Git refuses a branch checked out in another worktree. No force/ignore-other-worktrees flags.
    // Resolve first, then pin the checked commit; a new task branch must not track the remote default.
    if (branchMode === 'existing-local') {
      if (commitAt(root, localRef) !== localCommit) throw new Error('Branch changed during startup. Retry from a clean checkout.');
      git(root, 'switch', branch);
      mutated = true;
      if (localCommit !== baseCommit) git(root, 'merge', '--ff-only', baseCommit);
    } else if (branchMode === 'existing-remote') {
      git(root, 'switch', '--no-track', '-c', branch, baseCommit);
      mutated = true;
      git(root, 'branch', '--set-upstream-to=' + remote + '/' + branch, branch);
    } else {
      git(root, 'switch', '--no-track', '-c', branch, baseCommit);
      mutated = true;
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
  } catch (error) {
    if (mutated) error.afterSwitch = true;
    throw error;
  }
}

// task.json fields in their historical order. Runtime fields (and launch arguments) only for runtime tasks.
export function taskMetadata(plan, extra = {}) {
  const { id, now, workflow, branch, branchMode, baseRef, baseCommit, sessionId, runtime, runtimeArtifact, defaultBranch, launchArguments } = plan;
  return {
    id, created_at: now.toISOString(), workflow, branch, branch_mode: branchMode,
    base_ref: baseRef, base_commit: baseCommit,
    session_id: sessionId, delivery: 'pull-request', initial_state: 'initialized',
    ...(plan.provider ? { provider: plan.provider } : {}),
    ...(runtime ? { runtime, runtime_artifact: runtimeArtifact ?? null, default_branch: defaultBranch, ...(launchArguments ? { launch_arguments: launchArguments } : {}) } : {}),
    ...extra,
  };
}

const STATUS_NEXT = {
  bug: 'read the original report, reproduce the bug and establish its root cause before planning a fix.',
  feature: 'read the original prompt, draft the plan, then clarify.',
};

// Legacy order writes task.json first. The runtime order writes it last and removes only what this call created.
export function writeTask(plan) {
  const { root, taskPath, prompt, workflow } = plan;
  const taskDir = join(root, taskPath);
  const taskBytes = JSON.stringify(taskMetadata(plan), null, 2) + '\n';
  // The unconfigured Codex starter hands this view directly to the shared recorder at bind.
  const marker = plan.provider === 'codex' ? '<!-- dayflow-generated-task-record:1 -->\n' : '';
  const status = marker + '# Task status\n\nInitialized. Next: ' + (workflow === 'bug' ? STATUS_NEXT.bug : STATUS_NEXT.feature) + '\n';
  if (plan.writeOrder !== 'task-json-last') {
    mkdirSync(join(taskDir, 'prompts'), { recursive: true });
    writeFileSync(join(taskDir, 'task.json'), taskBytes, { flag: 'wx' });
    writeFileSync(join(taskDir, 'prompts/001.md'), prompt, { flag: 'wx' });
    writeFileSync(join(taskDir, 'status.md'), status, { flag: 'wx' });
    return;
  }
  const directories = [], files = [];
  try {
    let current = root;
    for (const part of (taskPath + '/prompts').split('/')) {
      current = join(current, part);
      if (!existsSync(current)) { mkdirSync(current); directories.push(current); }
    }
    for (const [name, content] of [['prompts/001.md', prompt], ['status.md', status], ['task.json', taskBytes]]) {
      writeFileSync(join(taskDir, name), content, { flag: 'wx' });
      files.push(join(taskDir, name));
    }
  } catch (error) {
    for (const path of files.reverse()) { try { unlinkSync(path); } catch { /* keep reporting the write failure */ } }
    for (const path of directories.reverse()) { try { rmdirSync(path); } catch { /* not empty or already gone */ } }
    throw error;
  }
}

export function startTask(options) {
  const plan = planTask(options);
  applyTask(plan);
  writeTask(plan);
  const { root, branch, taskPath, sessionId, workflow, branchMode, spec, launch, runClaude } = plan;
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

/** True when the checkout's kordrun.config.json opts in to central audit storage (version 3, audit.storage central). */
function centralAuditRoot(cwd) {
  const root = configuredRoot(cwd);
  if (!root) return false;
  try {
    const doc = JSON.parse(readFileSync(join(root, 'kordrun.config.json'), 'utf8').replace(/^\uFEFF/, ''));
    return doc?.schema_version === 3 && doc?.audit?.storage === 'central';
  } catch { return false; }
}

/** True when the git top level of cwd has a kordrun.config.json entry (the runtime then validates it). */
function configuredRoot(cwd) {
  let root;
  try { root = git(cwd, 'rev-parse', '--show-toplevel'); } catch { return null; }
  try { return readdirSync(root).includes('kordrun.config.json') ? root : null; } catch { return null; }
}

/**
 * Configured repository: hand off to the plugin runtime's startPortable (one implementation; configuration resolved,
 * validated and recorded, task.json written last). Invalid, uncommitted or legacy-hook configurations throw before any change.
 */
export async function startConfigured({ cwd = process.cwd(), slug, prompt, base, branch, workflow, launch = true, runClaude = spawnSync, env = process.env } = {}) {
  // An omitted --workflow stays omitted so launch_arguments match the runtime start; planTask defaults it to feature.
  if (workflow !== undefined && !['feature', 'bug'].includes(workflow)) throw new Error('Use --workflow feature or bug.');
  const runtime = await import('./plugin-runtime.mjs');
  let claudeExecutable = null, sessionId;
  if (launch) {
    const { resolveMachineLocal, FILE_SOURCE } = await import('./machine-local.mjs');
    const { machineLocalHeadline } = await import('./project-context.mjs');
    const machine = resolveMachineLocal({ platform: process.platform, env, home: homedir(), repositoryRoot: configuredRoot(cwd) ?? cwd });
    // Relevant to the executable: its variables or flag, and every machine-file diagnostic (file keys such as
    // /claude_executable; a file with any error yields no entries at all), plus diagnostics without a pointer.
    const relevant = machine.diagnostics.filter(item => item.pointer === '/machine/claude_executable' || item.source === FILE_SOURCE || !item.pointer);
    if (relevant.length) throw new Error([machineLocalHeadline(relevant), ...relevant.map(item => item.message)].join('\n'));
    claudeExecutable = machine.values['/machine/claude_executable'] ?? null;
    sessionId = randomUUID();
    const probe = launchSpec('-', sessionId, process.platform, env, workflow ?? 'feature', { configured: true, claudeExecutable });
    const version = runClaude(probe.command, ['--version'], { cwd, encoding: 'utf8' });
    if (version.error || version.status !== 0) throw new Error('Native Claude Code is unavailable. Install it or use --no-launch to prepare only.');
  }
  const started = runtime.startPortable({ cwd, slug, prompt, base, branch, workflow, ...(sessionId ? { sessionId } : {}) });
  const record = started.configuration?.record ?? null;
  const result = { branch: started.branch, taskPath: started.taskPath, sessionId: started.sessionId, workflow: started.workflow, branchMode: started.branchMode, record };
  if (launch) {
    const spec = launchSpec(started.taskPath, started.sessionId, process.platform, env, started.workflow, { configured: true, claudeExecutable });
    const child = runClaude(spec.command, spec.args, { cwd: runtime.rootAt(cwd), env: spec.env, stdio: 'inherit' });
    if (child.error || child.status !== 0) {
      throw new Error('Claude stopped or could not start. Task preserved at ' + started.taskPath + '. Resume it with /kordrun:' + (started.workflow === 'bug' ? 'bug' : 'task') +
        ' in a fresh conversation; do not rerun the new-task launcher.');
    }
  }
  return result;
}

// Synchronous for argument errors and the unconfigured path (unchanged); a configured repository returns the hand-off promise.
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
  // Projects that keep their audit in the central store (config version 3, audit.storage central) start through the plugin
  // runtime only; the legacy CLI refuses them and writes nothing.
  if (centralAuditRoot(process.cwd())) {
    console.log(JSON.stringify({ kind: 'kordrun-precondition', code: 'audit-central-unsupported',
      message: 'this project keeps its task audit in the central store; start tasks with /kordrun:task or /kordrun:bug (plugin runtime start). Nothing was written.', details: {} }, null, 2));
    process.exitCode = 3;
    return;
  }
  if (configuredRoot(process.cwd())) {
    return startConfigured({ slug: positionals[0], prompt, base: values.base, branch: values.branch,
      workflow: values.workflow, launch: !values['no-launch'] }).then(result => {
      console.log('Task: ' + result.taskPath + '\nBranch: ' + result.branch + '\nWorkflow: ' + result.workflow +
        '\nConfiguration: recorded (' + result.record + ')');
    });
  }
  const result = startTask({
    slug: positionals[0], prompt, base: values.base, branch: values.branch,
    workflow: values.workflow, launch: !values['no-launch'],
  });
  console.log('Task: ' + result.taskPath + '\nBranch: ' + result.branch + '\nWorkflow: ' + result.workflow);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const fail = error => {
    console.error(error.message);
    process.exitCode = 1;
  };
  try { main()?.catch(fail); } catch (error) { fail(error); }
}
