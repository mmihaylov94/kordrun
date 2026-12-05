// Project configuration context for the plugin runtime. The only runtime caller of loadConfig.
// Machine-local inputs are deliberately not passed (A-03 deferred), so effective.machine stays null.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { git } from './start-task.mjs';
import { PROJECT_CONFIG_FILE, loadConfig, platformFromNode } from './config-loader.mjs';

export const CONFIG_FILE = PROJECT_CONFIG_FILE;
export const BOOTSTRAP_POLICY = Object.freeze({
  configured: false, remote: 'origin', tasksRoot: 'docs/tasks', prefixes: Object.freeze({ feature: 'feat/', bug: 'bug/' }),
  protectedBranches: Object.freeze([]), defaultBranch: null, newTaskBase: null, scratchDir: null, projectId: null,
});
export const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];
const TEMPORARY = '<temporary worktree>';
export const platform = () => platformFromNode(process.platform);

function optionalGit(cwd, ...args) {
  try { return git(cwd, ...args); } catch (error) { if (error.status === 1 || error.status === 128) return null; throw error; }
}

/** Presence by directory entry (exact name); tracked means present in HEAD; modified covers staged and unstaged edits. */
export function detectConfig(root) {
  const present = readdirSync(root).includes(CONFIG_FILE);
  const tracked = Boolean(optionalGit(root, 'ls-tree', '--name-only', 'HEAD', '--', CONFIG_FILE));
  const modified = present && tracked ? Boolean(git(root, 'status', '--porcelain=v1', '--', CONFIG_FILE)) : false;
  return { present, tracked, modified };
}

export function requireCommitted(detected, message = 'commit or restore kordrun.config.json; resolutions record committed configuration only') {
  if (detected.present && (!detected.tracked || detected.modified)) throw new Error(message);
}

export function loadProject(root, { task } = {}) {
  return loadConfig({ repositoryRoot: root, platform: platform(), ...(task ? { task } : {}) });
}

/** Printable diagnostics: every message, then the warnings. Nothing is written by the caller on failure. */
export function diagnosticLines(result) {
  return [...(result?.diagnostics ?? []).map(item => item.message), ...(result?.warnings ?? []).map(item => 'warning: ' + item.message)];
}
export function diagnosticsError(headline, result) {
  return Object.assign(new Error([headline, ...diagnosticLines(result)].join('\n')), { diagnostics: result?.diagnostics ?? [] });
}

/** Operational policy. A null result is the bootstrap (unconfigured) policy. */
export function policyFrom(result) {
  if (!result) return BOOTSTRAP_POLICY;
  if (!result.ok) throw new Error('Configuration is invalid; no policy is available.');
  const { repository, tasks, project } = result.config;
  return Object.freeze({
    configured: true, remote: repository.remote, tasksRoot: tasks.root, prefixes: { ...tasks.branch_prefixes },
    protectedBranches: [...repository.protected_branches], defaultBranch: repository.default_branch,
    newTaskBase: tasks.new_task.base, scratchDir: tasks.scratch_dir, projectId: project.id,
  });
}

/** Raw launch arguments become launch-argument override entries with task.json as evidence. Slug is not overridable. */
export function launchOverrides(taskPath, launchArguments) {
  if (!launchArguments) return [];
  const entries = [];
  for (const field of ['workflow', 'branch', 'base']) {
    const value = launchArguments[field];
    if (value !== null && value !== undefined) entries.push({ pointer: '/task/' + field, value, source: 'launch-argument', evidence: taskPath + '/task.json' });
  }
  return entries;
}

function inside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
function samePathKey(path) { return process.platform === 'win32' ? path.toLowerCase() : path; }

/**
 * Validate the target configuration in a temporary detached worktree outside the repository (C1).
 * The worktree is always removed (git worktree prune as fallback) and its path is never returned or printed.
 */
export function validateInWorktree(root, baseCommit, taskPath, taskBytes, overrides) {
  const created = mkdtempSync(join(tmpdir(), 'kordrun-validate-'));
  let parent = created;
  try { parent = realpathSync.native(created); } catch { /* keep the created path */ }
  const variants = [...new Set([created, parent, created.replaceAll('\\', '/'), parent.replaceAll('\\', '/')])].sort((a, b) => b.length - a.length);
  const scrub = text => {
    let value = String(text);
    for (const variant of variants) value = value.split(variant).join(TEMPORARY);
    return value;
  };
  const worktree = join(parent, 'w');
  let attempted = false;
  const madeDirectories = [];
  let writtenFile = null;
  try {
    if (inside(samePathKey(realpathSync.native(root)), samePathKey(parent))) {
      throw new Error('The temporary validation directory would be inside the repository; set the temporary directory outside it. Nothing was checked out.');
    }
    // Marked before the call: a failing post-checkout hook or filter can leave a registered worktree behind.
    attempted = true;
    try { git(root, 'worktree', 'add', '--detach', '--quiet', worktree, baseCommit); }
    catch (error) {
      const cause = String(error.stderr ?? '').split(/\r?\n/).map(line => line.trim()).find(Boolean);
      const detail = cause ? scrub(cause) : 'git exited with status ' + (error.status ?? 'unknown') + '; a post-checkout hook or filter may have failed';
      throw new Error('Could not create the temporary validation worktree for the selected base/branch (' + detail + '); nothing was checked out.');
    }
    let current = worktree;
    for (const part of taskPath.split('/')) {
      current = join(current, part);
      let stat = null;
      try { stat = lstatSync(current); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (stat === null) { mkdirSync(current); madeDirectories.push(current); }
      else if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('The selected base has a link or file on the task path; nothing was checked out.');
    }
    writtenFile = join(current, 'task.json');
    writeFileSync(writtenFile, taskBytes, { flag: 'wx' });
    const result = loadProject(worktree, { task: { path: taskPath, overrides } });
    if (result.ok) return result;
    const clean = item => ({ ...item, message: scrub(item.message) });
    return { ok: false, config: null, resolution: null, diagnostics: result.diagnostics.map(clean), warnings: result.warnings.map(clean) };
  } catch (error) {
    throw Object.assign(new Error(scrub(error.message)), { code: error.code });
  } finally {
    try { if (writtenFile) rmSync(writtenFile, { force: true }); } catch { /* removal below */ }
    for (const directory of madeDirectories.reverse()) { try { rmdirSync(directory); } catch { /* removal below */ } }
    if (attempted) {
      let removed = false;
      try { git(root, 'worktree', 'remove', worktree); removed = true; } catch { /* hook or filter output left files */ }
      if (!removed) {
        try { rmSync(parent, { recursive: true, force: true }); } catch { /* prune still runs */ }
        // Prune only while our entry is still registered, so other worktrees' admin entries are left alone.
        if (worktreeListed(root, [worktree, join(created, 'w')])) {
          try { git(root, 'worktree', 'prune'); } catch { /* reported by git status later */ }
        }
      }
    }
    try { rmSync(parent, { recursive: true, force: true }); } catch { /* best effort; never printed */ }
  }
}

// Separator-, trailing-slash- and (on Windows) case-insensitive comparison against git's porcelain listing.
const worktreeKey = path => {
  const value = String(path).replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? value.toLowerCase() : value;
};
function worktreeListed(root, candidates) {
  let listing;
  try { listing = git(root, 'worktree', 'list', '--porcelain'); } catch { return true; } // unknown: prune to be safe
  const keys = new Set();
  for (const candidate of candidates) {
    keys.add(worktreeKey(candidate));
    try { keys.add(worktreeKey(realpathSync.native(candidate))); } catch { /* removed already */ }
  }
  return listing.split(/\r?\n/).filter(line => line.startsWith('worktree ')).some(line => keys.has(worktreeKey(line.slice('worktree '.length))));
}

const sourceOf = (resolution, layer) => resolution?.sources?.find(item => item.layer === layer) ?? null;
export function taskSource(resolution, taskPath) {
  return resolution?.sources?.find(item => item.layer === 'task' && item.label === taskPath + '/task.json') ?? null;
}

/** Changed sources that justify an append: the project file and the shared defaults label only. */
export function changedSources(previous, next) {
  const changed = [];
  if (sourceOf(previous, 'project')?.sha256 !== sourceOf(next, 'project')?.sha256) changed.push(CONFIG_FILE);
  const a = sourceOf(previous, 'shared'), b = sourceOf(next, 'shared');
  if (a?.label !== b?.label || a?.sha256 !== b?.sha256) changed.push('shared');
  return changed;
}

/** Installed agent definitions (frontmatter model, effort, maxTurns); missing files give nulls. */
export function installedProfiles(agentsDirectory) {
  const profiles = {};
  for (const role of ROLES) {
    let source = null;
    try { source = readFileSync(join(agentsDirectory, role + '.md'), 'utf8'); } catch { /* not installed */ }
    const field = name => source?.match(new RegExp('^' + name + ':[ \\t]*(.+)$', 'm'))?.[1].trim() ?? null;
    const turns = field('maxTurns');
    profiles[role] = { model: field('model'), effort: field('effort'), max_turns: turns === null || !/^\d+$/.test(turns) ? turns : Number(turns) };
  }
  return profiles;
}

export const UNMIGRATED = Object.freeze([
  'machine-local inputs (audit data directory, collector directory, Claude executable) are not passed; deferred (A-03)',
  'the binding/event store stays at .dayflow/agent-audit and DAYFLOW_* variable names are unchanged',
  'user-instruction overrides (delivery mode, profiles, caps, extra_verification) are not recorded',
  'the legacy start-task CLI (tools/workflow/start-task.mjs) ignores configuration',
  'validator profiles (tools/workflow/validate.mjs) ignore configuration',
  'CI readiness (ci.required_checks) is not evaluated',
  'configured commands are neither executed nor shell-rendered',
]);

/**
 * Coordinator summary built from resolution.effective only (never the raw config).
 * status: recorded | unchanged | appended | adopted.
 */
export function summary({ resolution, warnings = [], latest = null, installedProfiles: installed = {}, notes = [], status, taskPath = null,
  record = null, evidence = null, changedSources: changed = [] }) {
  const effective = resolution.effective;
  const allNotes = [...notes];
  if (latest?.resolution?.platform && latest.resolution.platform !== resolution.platform) {
    allNotes.push('platform differs from the recorded resolution (recorded ' + latest.resolution.platform + ', current ' + resolution.platform + ')');
  }
  if (status === 'unchanged' && latest) allNotes.unshift('unchanged since record ' + latest.sequence);
  const prefix = path => (path && taskPath && !path.startsWith(taskPath + '/') ? taskPath + '/' + path : path);
  const profiles = [];
  const configuredProfiles = effective.profiles?.effective ?? {};
  for (const role of ROLES) {
    for (const field of ['model', 'effort', 'max_turns']) {
      const configured = configuredProfiles[role]?.[field] ?? null;
      const current = installed[role]?.[field] ?? null;
      if (configured !== null && configured !== current) profiles.push({ role, field, configured, installed: current, status: 'not applied; installed value used' });
    }
  }
  const commands = {};
  for (const [id, command] of Object.entries(effective.resolved_commands ?? {})) commands[id] = { argv: [...command.argv], cwd: command.cwd };
  return {
    status,
    project_id: resolution.project_id,
    record: prefix(record),
    evidence: prefix(evidence),
    changed_sources: [...changed],
    warnings: warnings.map(item => item.message),
    notes: allNotes,
    enforced: {
      remote: effective.repository.remote,
      default_branch: effective.repository.default_branch,
      protected_branches: [...effective.repository.protected_branches],
      new_task_base: effective.tasks.new_task.base,
      branch_prefixes: { ...effective.tasks.branch_prefixes },
      tasks_root: effective.tasks.root,
      scratch_dir: effective.tasks.scratch_dir,
    },
    guidance: {
      note: 'Follow these on top of project instructions. They never relax a shared gate, and the runtime does not enforce them.',
      commands,
      verification_rules: effective.verification?.rules ?? [],
      ci_required_checks: effective.ci?.required_checks ?? [],
      manual_acceptance: effective.manual_acceptance ?? [],
      docs: effective.docs ?? [],
      concurrency: effective.concurrency ?? null,
      delivery_mode: effective.task?.delivery_mode ?? null,
    },
    profiles,
    unmigrated: [...UNMIGRATED],
  };
}

const short = commit => (commit ? commit.slice(0, 12) : 'unknown');

/**
 * Section 5.2 text after a switch. Never rewinds; every printed ref change is conditional and switches away first.
 * state: { reason, diagnostics, branch, head, currentBranch, original: { branch, commit }, branchMode, baseCommit, localCommit, branchCommit }
 */
export function failureOutput(state) {
  const lines = ['Startup stopped after switching: ' + state.reason + '. No task files were written.', ...(state.diagnostics ?? [])];
  const previously = state.original.branch ? state.original.branch : 'detached ' + short(state.original.commit);
  lines.push('Current state: branch ' + (state.currentBranch || '(detached)') + ' at ' + short(state.head) + '; previously ' + previously + '.');
  const b = state.branch;
  const fastForwarded = state.branchMode === 'existing-local' && state.localCommit && state.branchCommit && state.branchCommit !== state.localCommit;
  if (state.original.branch === b) {
    lines.push('Nothing was rewound automatically.');
    lines.push(fastForwarded
      ? 'branch ' + b + ' was fast-forwarded from ' + state.localCommit + ' to ' + state.baseCommit + '; fast-forward only, no commits lost.'
      : 'branch ' + b + ' was already checked out and was not moved.');
    return lines.join('\n');
  }
  lines.push('Nothing was rewound automatically. To return manually:');
  lines.push(state.original.branch ? '  git switch ' + state.original.branch : '  git switch --detach ' + state.original.commit);
  if (state.branchMode === 'new') {
    lines.push('  git branch -d ' + b + '     (if git reports it unmerged: git update-ref -d refs/heads/' + b + ' ' + state.baseCommit + ')');
  } else if (state.branchMode === 'existing-remote') {
    lines.push('  git branch -d ' + b + '     (if git reports it unmerged: git update-ref -d refs/heads/' + b + ' ' + state.baseCommit + ')');
  } else if (fastForwarded) {
    lines.push('  optional, after switching away (branch ' + b + ' was fast-forwarded from ' + state.localCommit + '):');
    // git update-ref <ref> <new> <old>: restores localCommit only while the ref still equals baseCommit.
    lines.push('  git update-ref refs/heads/' + b + ' ' + state.localCommit + ' ' + state.baseCommit);
  }
  return lines.join('\n');
}
