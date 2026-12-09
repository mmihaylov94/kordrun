#!/usr/bin/env node
// Explicit project boundary for the user-level plugin. Unconfigured repositories keep the bootstrap behaviour;
// a committed kordrun.config.json is resolved through project-context.mjs (the only loader caller).
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, appendFileSync, realpathSync, writeFileSync, linkSync, renameSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { git, gitBytes, planTask, applyTask, writeTask, taskMetadata } from './start-task.mjs';
import { bindTask, readBindings, normalizeHook, writeEvent, userStoreDir, projectStoreDir, LEGACY_PROJECT_STORE, PROJECT_STORE } from './agent-audit.mjs';
import { openStore, pathKey } from './audit-store.mjs';
import { STORE_ERROR_CODES } from './machine-local.mjs';
import {
  main as record, readTaskRecords, initializeTask, appendConfigResolution, appendTaskOverride, appendProgressStates, configResolutions, latestConfigResolution, openItems,
  workerState, OVERRIDE_EVIDENCE_CHANGED, TASK_LOCKED,
} from './task-record.mjs';
import { main as report } from './audit-report.mjs';
import { main as fingerprint, manifest as manifestOf, compareManifests, validateManifest } from './fingerprint.mjs';
// The hook never resolves configuration: hook processes do not load project-context.mjs or the loader.
const hookEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === 'hook';
const ctx = hookEntry ? null : await import('./project-context.mjs');
// Project skill and specialist checks (routing, dispatch-profile, and the recorder's repository deps): never loaded on the hook path.
const routing = hookEntry ? null : await import('./routing.mjs');

export const RUNTIME = 'kordrun-bootstrap-v1';
const pluginRoot = fileURLToPath(new URL('../..', import.meta.url));
const roles = new Set(['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator']);
const taskPattern = /^docs\/tasks\/[a-z0-9][a-z0-9-]*$/;
const NOT_RECORDED = 'configuration not recorded';
const CHANGED_NOTE = 'configuration changed since the last resolution';
const ADOPTED_NOTE = 'configuration adopted at this resume; earlier configuration not recorded';
const NO_LAUNCH_ARGUMENTS = 'launch arguments not recorded; --base/reuse consistency not verifiable';
const OUTSIDE_ROOT = 'record is outside tasks.root; changing tasks.root with existing records is unsupported in v1';
export const rootAt = cwd => realpathSync(git(cwd, 'rev-parse', '--show-toplevel'));

// Configured tasks live at <tasks.root>/<id>; the loader enforces the dated ID and root membership.
function genericTaskPath(value) {
  if (typeof value !== 'string' || value.length > 1024) return false;
  const parts = value.split('/');
  return parts.length >= 2 && parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\u0000-\u001f\u007f]/.test(part) && !/[. ]$/.test(part)) &&
    /^[a-z0-9][a-z0-9-]*$/.test(parts.at(-1));
}
const parentOf = taskPath => taskPath.split('/').slice(0, -1).join('/');

// Validate every existing path component before reading/writing; reject dangling links too.
function safe(root, relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error('Workflow paths cannot be symlinks or junctions.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
function smallJson(file, limit = 65536) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('Invalid workflow metadata.');
  return JSON.parse(readFileSync(file, 'utf8'));
}
/** Task metadata checks without the branch comparison. */
function readTask(root, taskPath, workflow) {
  const bootstrapPath = taskPattern.test(taskPath ?? '');
  if (!bootstrapPath && !genericTaskPath(taskPath)) throw new Error('Use docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
  const directory = safe(root, taskPath);
  if (!existsSync(directory)) throw new Error('Task directory ' + taskPath + ' does not exist.');
  const metadata = safe(root, taskPath + '/task.json');
  if (!existsSync(metadata)) throw new Error('Task directory ' + taskPath + ' exists without task.json (incomplete initialization); remove it before starting again.');
  const task = smallJson(metadata);
  if (task.runtime !== RUNTIME || task.id !== taskPath.split('/').at(-1)) throw new Error('Not a Kordrun bootstrap task.');
  if (!bootstrapPath && task.configuration?.mode !== 'configured') throw new Error('Use docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
  if (!['feature', 'bug'].includes(task.workflow) || (workflow && task.workflow !== workflow)) throw new Error('Task workflow does not match this entrypoint.');
  return task;
}
const BRANCH_MISMATCH = 'Task branch differs from this checkout; resume on its recorded branch.';
function taskAt(root, taskPath, workflow) {
  const task = readTask(root, taskPath, workflow);
  if (git(root, 'branch', '--show-current') !== task.branch) throw new Error(BRANCH_MISMATCH);
  return task;
}
/** F7 precondition failure: the verify, delivery-context and ci-readiness commands print it as JSON and exit 3. */
export function preconditionError(code, message, details = {}) {
  return Object.assign(new Error(message), { code: 'ERR_KORDRUN_PRECONDITION', precondition: code, details });
}
// Classification only (R3); integrity is verified by the recorder afterwards. Anything unreadable counts as
// configured, so a configured task never degrades silently to the unconfigured path.
function hasConfigEvidence(root, taskPath) {
  const folder = safe(root, taskPath + '/config');
  if (!existsSync(folder)) return false;
  try { return readdirSync(folder).some(name => /^[0-9]{3}-resolution\.json$/.test(name)); } catch { return true; }
}
function hasConfigRecords(root, taskPath) {
  const folder = safe(root, taskPath + '/records');
  if (!existsSync(folder)) return false;
  for (const name of readdirSync(folder)) {
    if (!/^[0-9]{6}\.json$/.test(name)) continue;
    let stored = null;
    try { stored = smallJson(join(folder, name), 2 * 1024 * 1024); } catch { return true; }
    if (stored?.event?.type === 'config-resolution') return true;
  }
  return false;
}
const isConfiguredTask = (root, taskPath, task) =>
  task.configuration?.mode === 'configured' || hasConfigEvidence(root, taskPath) || hasConfigRecords(root, taskPath);
// Hook path: no record scan. Resolution evidence files exist for every configured or adopted task.
const isConfiguredForHook = (root, taskPath, task) => task.configuration?.mode === 'configured' || hasConfigEvidence(root, taskPath);
function hasLegacyHooks(root) {
  for (const name of ['.claude/settings.json', '.claude/settings.local.json']) {
    const file = safe(root, name);
    if (!existsSync(file)) continue;
    const hooks = smallJson(file).hooks;
    if (hooks && /agent-audit\.mjs/.test(JSON.stringify(hooks))) return true;
  }
  return false;
}
function requireUnmigratedHooksAbsent(root) {
  if (hasLegacyHooks(root)) throw new Error('Project still enables legacy audit hooks. Use its existing workflow until explicit migration; duplicate capture is refused.');
}
function agentsDirectory(installedRoot = pluginRoot) {
  const installed = join(installedRoot, 'agents');
  return existsSync(installed) ? installed : join(installedRoot, 'plugin', 'agents');
}
const firstLine = text => String(text).split(/\r?\n/)[0].replace(/\.$/, '');
const restLines = text => String(text).split(/\r?\n/).slice(1).map(line => line.trim()).filter(Boolean);
function tryGit(root, ...args) { try { return git(root, ...args); } catch { return null; } }

/** Checkout configuration (S1): bootstrap policy without a file; committed and valid configuration otherwise. */
function projectContext(root) {
  const detected = ctx.detectConfig(root);
  if (!detected.present) return { detected, result: null, policy: ctx.BOOTSTRAP_POLICY };
  ctx.requireCommitted(detected, 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const result = ctx.loadProject(root);
  if (!result.ok) throw ctx.diagnosticsError('kordrun.config.json is invalid; nothing was changed.', result);
  return { detected, result, policy: ctx.policyFrom(result) };
}

export function prepare(root, context = projectContext(root)) {
  const { policy } = context;
  const scratch = policy.scratchDir ?? '.kordrun';
  for (const path of [policy.tasksRoot, scratch, LEGACY_PROJECT_STORE, PROJECT_STORE]) safe(root, path);
  // One project store rule (agent-audit.projectStoreDir): the legacy store while it exists; both present is refused.
  const store = projectStoreDir(root);
  const exclude = git(root, 'rev-parse', '--git-path', 'info/exclude');
  const destination = resolve(root, exclude);
  // Git owns the location (including linked worktree common dirs). Never follow an exclude-file link.
  if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) throw new Error('Git exclude file cannot be a link.');
  mkdirSync(dirname(destination), { recursive: true });
  // A configured scratch_dir must already be ignored (the loader checks it). Both store parents are always excluded.
  for (const pattern of ['/.kordrun/', '/.dayflow/']) {
    let ignored = false;
    try { git(root, 'check-ignore', '--no-index', pattern.slice(1) + 'kordrun-probe'); ignored = true; } catch (error) { if (error.status !== 1) throw error; }
    if (!ignored) appendFileSync(destination, '\n# Kordrun bootstrap local scratch\n' + pattern + '\n');
  }
  mkdirSync(safe(root, scratch), { recursive: true });
  return { configured: policy.configured, scratch_dir: scratch, store_dir: store.dir };
}

export function startPortable({ cwd = process.cwd(), ...options }) {
  // S0-S1: read-only checks of the checkout and its configuration.
  const root = rootAt(cwd);
  requireUnmigratedHooksAbsent(root);
  const context = projectContext(root);
  const { policy } = context;
  const artifactFile = join(pluginRoot, 'kordrun-install.json');
  const artifact = existsSync(artifactFile) ? smallJson(artifactFile) : null;
  const launchArguments = { slug: options.slug ?? null, workflow: options.workflow ?? null, branch: options.branch ?? null, base: options.base ?? null };
  // S2-S5: plan (read-only apart from the fetch and remote HEAD update, as before).
  const plan = planTask({
    ...options, cwd: root, launch: false, fetch: false, requiredEntrypoints: [], runtime: RUNTIME,
    runtimeArtifact: artifact ? { version: artifact.version, source_hash: artifact.source_hash } : null,
    policy: policy.configured ? policy : undefined, launchArguments, writeOrder: 'task-json-last',
    beforeResolve() {
      prepare(root, context);
      git(root, 'fetch', '--prune', policy.remote);
      git(root, 'remote', 'set-head', policy.remote, '--auto');
      if (policy.configured) return { defaultBase: policy.newTaskBase };
      const defaultBranch = git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD').replace(/^refs\/remotes\/origin\//, '');
      return { defaultBase: 'origin/' + defaultBranch };
    },
  });
  // S6: the target tree decides the mode; a presence difference stops before any worktree or switch.
  const entry = git(root, 'ls-tree', plan.baseCommit, '--', ctx.CONFIG_FILE);
  const targetPresent = entry !== '';
  if (targetPresent !== context.detected.present) {
    throw new Error('the selected base/branch ' + (targetPresent ? 'adds' : 'removes') + ' ' + ctx.CONFIG_FILE +
      '; start from a checkout of that commit (git switch --detach ' + plan.baseCommit + ') or a worktree');
  }
  if (targetPresent && !/^100(?:644|755) blob /.test(entry)) throw new Error(ctx.CONFIG_FILE + ' at the selected base/branch is not a regular file; nothing was checked out.');
  // S7: full validation of a configured target in a temporary detached worktree outside the repository.
  let target = null, taskBytes = null;
  if (policy.configured) {
    taskBytes = JSON.stringify(taskMetadata(plan, { configuration: { mode: 'configured', file: ctx.CONFIG_FILE, project_id: policy.projectId } }), null, 2) + '\n';
    target = ctx.validateInWorktree(root, plan.baseCommit, plan.taskPath, taskBytes, ctx.launchOverrides(plan.taskPath, launchArguments));
    if (!target.ok) throw ctx.diagnosticsError('The configuration at the selected base/branch rejects this task; nothing was checked out.', target);
    const drift = enforcedDifferences(policy, ctx.policyFrom(target));
    if (drift.length) {
      throw new Error('the selected base/branch changes enforced configuration (' + drift.join(', ') +
        '); start from a checkout of that commit (git switch --detach ' + plan.baseCommit + ') or a worktree');
    }
  }
  // S8: switch exactly as before. Failures after the switch write nothing and rewind nothing (section 5.2).
  const original = { branch: tryGit(root, 'branch', '--show-current') || null, commit: git(root, 'rev-parse', 'HEAD') };
  const stopped = (reason, diagnostics = []) => new Error(ctx.failureOutput({
    reason, diagnostics, branch: plan.branch, original, branchMode: plan.branchMode, baseCommit: plan.baseCommit, localCommit: plan.localCommit,
    currentBranch: tryGit(root, 'branch', '--show-current'), head: tryGit(root, 'rev-parse', 'HEAD'),
    branchCommit: tryGit(root, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + plan.branch),
  }));
  try { applyTask(plan); } catch (error) {
    // A failing post-checkout hook makes git switch exit non-zero after HEAD already moved: compare live state.
    const moved = (tryGit(root, 'branch', '--show-current') || null) !== original.branch || tryGit(root, 'rev-parse', 'HEAD') !== original.commit;
    if (!error.afterSwitch && !moved) throw error;
    if (!error.afterSwitch) {
      const output = String(error.stderr ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      throw stopped('git reported a failure after changing the checkout (for example a failing post-checkout hook)', output);
    }
    throw stopped(firstLine(error.message), restLines(error.message));
  }
  // S9: configured only, re-resolve the project layer in the real tree and compare its sources.
  if (policy.configured) {
    const post = ctx.loadProject(root);
    if (!post.ok) throw stopped('the configuration in the switched checkout does not resolve', ctx.diagnosticLines(post));
    if (ctx.changedSources(target.resolution, post.resolution, { overrides: false }).length) throw stopped('the configuration in the switched checkout differs from the validated target');
  }
  // S10: write; task.json last. Only files created by this run are removed on failure.
  const result = { branch: plan.branch, taskPath: plan.taskPath, sessionId: plan.sessionId, workflow: plan.workflow, branchMode: plan.branchMode };
  if (!policy.configured) {
    try { writeTask(plan); } catch (error) { throw stopped('writing the task files failed (' + firstLine(error.message) + ')'); }
    return { ...result, configuration: NOT_RECORDED };
  }
  let initialized;
  try {
    initialized = initializeTask(root, plan.taskPath, { taskBytes, prompt: plan.prompt, resolution: target.resolution, warnings: target.warnings, tasksRoot: policy.tasksRoot });
  } catch (error) { throw stopped('writing the task record failed (' + firstLine(error.message) + ')'); }
  // S11: safe summary from resolution.effective; no absolute root.
  return { ...result, configuration: ctx.summary({
    status: 'recorded', resolution: target.resolution, warnings: target.warnings, taskPath: plan.taskPath,
    record: initialized.recordPath ?? 'records/' + String(initialized.record.sequence).padStart(6, '0') + '.json',
    evidence: initialized.evidencePath ?? initialized.record.event.resolution_path,
    installedProfiles: ctx.installedProfiles(agentsDirectory()),
  }) };
}
function enforcedDifferences(checkout, target) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const fields = [['repository.remote', 'remote'], ['repository.default_branch', 'defaultBranch'], ['repository.protected_branches', 'protectedBranches'],
    ['tasks.new_task.base', 'newTaskBase'], ['tasks.branch_prefixes', 'prefixes'], ['tasks.root', 'tasksRoot'], ['tasks.scratch_dir', 'scratchDir'], ['project.id', 'projectId']];
  return fields.filter(([, key]) => !same(checkout[key], target[key])).map(([label]) => label);
}

/** Overrides for re-resolution; a changed instruction file of a recorded override is the override-evidence-changed precondition. */
function overridesFor(root, taskPath, task) {
  try { return ctx.taskOverrides(root, taskPath, task); } catch (error) {
    if (error?.code === OVERRIDE_EVIDENCE_CHANGED) throw preconditionError('override-evidence-changed', scrubRoot(root, error.message));
    throw error;
  }
}

/** R4 steps 1-4 for a configured task: committed, valid configuration and immutable task identity. */
// Failures are precondition errors (same messages as before) so the step 5 consumers can map them to exit 3.
function verifyConfigured(root, taskPath, task, { checkRoot = false } = {}) {
  const detected = ctx.detectConfig(root);
  if (!detected.present) {
    throw preconditionError('config-missing', 'task was initialized with configuration; ' + ctx.CONFIG_FILE + ' is missing on ' + task.branch + '; restore the committed file. A configured task never resumes unconfigured.');
  }
  if (!detected.tracked || detected.modified) throw preconditionError('config-uncommitted', 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  // Launch arguments plus every recorded user-instruction override, in record order (their instruction files are verified).
  const current = ctx.loadProject(root, { task: { path: taskPath, overrides: overridesFor(root, taskPath, task) } });
  if (!current.ok) {
    // A machine-local resolver failure (environment variables, flags, the machine file) is its own precondition code.
    throw Object.assign(ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current),
      { code: 'ERR_KORDRUN_PRECONDITION', precondition: current.machineLocal ? 'machine-local-invalid' : 'config-invalid', details: { diagnostics: ctx.diagnosticLines(current) } });
  }
  const tasksRoot = current.config.tasks.root;
  if (checkRoot && parentOf(taskPath) !== tasksRoot) throw preconditionError('outside-tasks-root', OUTSIDE_ROOT);
  const records = readTaskRecords(root, taskPath, { tasksRoot });
  const history = configResolutions(root, taskPath, { tasksRoot });
  if (!history.length) throw preconditionError('task-invalid', 'initialization incomplete: task.json declares configuration but no config-resolution record exists; inspect and remove the incomplete task directory, then start again.');
  const first = history[0], latest = history.at(-1);
  const fixed = ['workflow', 'branch', 'base', 'branch_mode'];
  if (ctx.taskSource(first.resolution, taskPath)?.sha256 !== ctx.taskSource(current.resolution, taskPath)?.sha256 ||
      fixed.some(key => first.resolution.effective?.task?.[key] !== current.resolution.effective?.task?.[key])) {
    throw preconditionError('task-json-immutable', 'task.json is immutable; restore it from git');
  }
  const projectId = current.resolution.project_id;
  if ((task.configuration?.project_id !== undefined && task.configuration.project_id !== projectId) || latest.event.project_id !== projectId) {
    throw preconditionError('identity-changed', 'task identity (project.id, task ID) is fixed; restore project.id or start a new task');
  }
  return { current, tasksRoot, latest, history, records };
}

const PRECONDITION = 'ERR_KORDRUN_PRECONDITION';
/** Scrub this checkout's absolute root from messages that leave the runtime as JSON. */
function scrubRoot(root, text) {
  let value = String(text);
  for (const form of new Set([root, root.replaceAll('\\', '/'), (() => { try { return realpathSync.native(root); } catch { return root; } })()])) value = value.split(form).join('<repository>');
  return value;
}
/**
 * Read-only task configuration for the step 5 consumers (verify, delivery-context, ci-readiness).
 * bootstrap: { configured:false, state:'bootstrap', task, taskPath, tasksRoot:'docs/tasks', current_branch, branch_matches, policy }
 * configured: { configured:true, state:'current'|'changed-unresolved', changed_sources, task, taskPath, tasksRoot, current_branch,
 *   branch_matches, platform, config (live, loader-validated), resolution, warnings, policy,
 *   latest:{ sequence, resolution_path, evidence_sha256, resolution }, history:[same shape, ascending] }
 * Every other F7 precondition is thrown as preconditionError (a branch mismatch unless allowBranchMismatch).
 */
export function taskConfiguration(root, taskPath, { allowBranchMismatch = false } = {}) {
  let task;
  try { task = readTask(root, taskPath); } catch (error) { throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message))); }
  const current_branch = tryGit(root, 'branch', '--show-current') || null;
  const branch_matches = current_branch === task.branch;
  if (!branch_matches && !allowBranchMismatch) {
    throw preconditionError('task-branch-mismatch', BRANCH_MISMATCH, { recorded_branch: task.branch, current_branch });
  }
  const base = { task, taskPath, current_branch, branch_matches };
  let configured;
  try { configured = isConfiguredTask(root, taskPath, task); } catch (error) { throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message))); }
  if (!configured) {
    if (ctx.detectConfig(root).present) throw preconditionError('config-not-adopted', 'configuration not adopted for this task; run runtime resume ' + taskPath + ' first');
    return { configured: false, state: 'bootstrap', ...base, tasksRoot: ctx.BOOTSTRAP_POLICY.tasksRoot, policy: ctx.BOOTSTRAP_POLICY };
  }
  let verified;
  try { verified = verifyConfigured(root, taskPath, task, { checkRoot: true }); } catch (error) {
    if (error.code === PRECONDITION) throw error;
    throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message)));
  }
  const { current, tasksRoot, history: resolutions, records } = verified;
  const history = resolutions.map(entry => ({ sequence: entry.sequence, resolution_path: entry.event.resolution_path,
    evidence_sha256: records[entry.sequence - 1].evidence.sha256, resolution: entry.resolution }));
  const latest = history.at(-1);
  const changed = ctx.changedSources(latest.resolution, current.resolution);
  return { configured: true, state: changed.length ? 'changed-unresolved' : 'current', changed_sources: changed, ...base, tasksRoot,
    platform: ctx.platform(), config: current.config, resolution: current.resolution, warnings: current.warnings, policy: ctx.policyFrom(current), latest, history };
}

/**
 * Earlier tasks recorded on the same branch with their latest open items (carried gates). Scans <tasksRoot>/* and
 * docs/tasks. A task.json that cannot be parsed, or a task directory that is a link, cannot be attributed to a branch
 * and is returned as { task, unreadable: true, error } whatever its branch; an earlier same-branch audit that cannot be
 * read is returned the same way. Either must still be settled.
 */
export function listBranchTasks(root, { branch, tasksRoot = 'docs/tasks', exclude = null } = {}) {
  const found = [];
  for (const parent of new Set([tasksRoot, 'docs/tasks'])) {
    let folder;
    try { folder = safe(root, parent); if (!existsSync(folder) || !lstatSync(folder).isDirectory()) continue; } catch { continue; }
    for (const name of readdirSync(folder).sort()) {
      const taskPath = parent + '/' + name;
      if (taskPath === exclude || !/^[a-z0-9][a-z0-9-]*$/.test(name)) continue;
      let metadata;
      try {
        const directory = join(folder, name);
        const stat = lstatSync(directory);
        if (stat.isSymbolicLink()) throw new Error('task directory is a link');
        if (!stat.isDirectory() || !existsSync(join(directory, 'task.json'))) continue;
        metadata = smallJson(join(directory, 'task.json'));
      } catch {
        // Its branch cannot be determined, so it may carry gates for this branch: it must be settled (m-3).
        found.push({ task: taskPath, unreadable: true, error: 'task.json unreadable; its branch cannot be determined' });
        continue;
      }
      if (typeof metadata?.branch !== 'string' || metadata.branch !== branch) continue;
      try {
        const items = openItems(root, taskPath, { tasksRoot: parent });
        found.push({ task: taskPath, open_items: items.items, reconciled: items.reconciled, source: items.source, sequence: items.sequence, unreadable: false });
      } catch (error) {
        found.push({ task: taskPath, unreadable: true, error: scrubRoot(root, firstLine(error.message)) });
      }
    }
  }
  return found;
}

const taskRelativePath = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.startsWith('/') &&
  !/[\\:\u0000-\u001f\u007f]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
function taskFilePath(root, taskPath, rel) {
  if (!taskPattern.test(taskPath ?? '') && !genericTaskPath(taskPath)) throw new Error('Invalid task directory.');
  if (!taskRelativePath(rel)) throw new Error('Task files must be named by a task-relative path: ' + JSON.stringify(String(rel).slice(0, 200)));
  return safe(root, taskPath + '/' + rel);
}
/** Bytes of one regular file inside the task directory; links, junctions and paths leaving the task are refused. */
export function readTaskFile(root, taskPath, rel, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const path = taskFilePath(root, taskPath, rel);
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Task file not found: ' + rel);
    throw new Error('Task file cannot be read: ' + rel);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + rel);
  if (stat.size > maxBytes) throw new Error('Task file is too large: ' + rel);
  return readFileSync(path);
}
/**
 * Rename over an existing file. On Windows the rename fails with EPERM/EACCES/EBUSY while another process (a scanner,
 * an indexer, a concurrent reader) briefly holds the target open; retry with short synchronous waits before giving up.
 */
function replaceFile(temporary, path) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try { renameSync(temporary, path); return; } catch (error) {
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      Atomics.wait(pause, 0, 0, 10 + attempt * 10);
    }
  }
}
/**
 * Write one file inside the task directory (verify run, ci wait). The parent must exist (makeTaskDir). The bytes go to a
 * temporary sibling first; exclusive (default) links it into place and fails with EEXIST when the file exists, otherwise
 * it is renamed over the target (replaceFile). Links, junctions and paths leaving the task are refused.
 */
export function writeTaskFile(root, taskPath, rel, data, { exclusive = true } = {}) {
  const path = taskFilePath(root, taskPath, rel);
  const temporary = path + '.tmp-' + process.pid + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  writeFileSync(temporary, data, { flag: 'wx' });
  try {
    if (!exclusive) replaceFile(temporary, path);
    else {
      try { linkSync(temporary, path); } catch (error) {
        // Filesystems without hard links: check, then rename (single writer per run directory).
        if (error.code === 'EEXIST' || existsSync(path) || !['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error;
        renameSync(temporary, path);
      }
    }
  } finally {
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* removed below or already gone */ }
  }
  return rel;
}
/**
 * F001 F1 (verify run admission lock): create one file inside the task directory by exclusive creation of the file itself
 * (open with O_CREAT|O_EXCL, CREATE_NEW on Windows; never a temporary file linked into place). Fails with EEXIST when
 * anything exists at the path. A reader can briefly see the file empty before its bytes are written.
 */
export function createTaskFile(root, taskPath, rel, data) {
  writeFileSync(taskFilePath(root, taskPath, rel), data, { flag: 'wx' });
  return rel;
}
const retryBusy = action => {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try { return action(); } catch (error) {
      if (attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      Atomics.wait(pause, 0, 0, 10 + attempt * 10);
    }
  }
};
/** Remove one regular file inside the task directory; false when it does not exist. Links and directories are refused. */
export function removeTaskFile(root, taskPath, rel) {
  const path = taskFilePath(root, taskPath, rel);
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + rel);
  try { retryBusy(() => unlinkSync(path)); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
/**
 * Rename one regular file inside the task directory to a new name (atomic; ENOENT when another process moved it first).
 * verify run uses it to set a stale admission lock aside under a unique name.
 */
export function moveTaskFile(root, taskPath, from, to) {
  const source = taskFilePath(root, taskPath, from), target = taskFilePath(root, taskPath, to);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + from);
  renameSync(source, target);
  return to;
}
/** Create one directory inside the task directory (parents created as needed); exclusive fails with EEXIST when it exists. */
export function makeTaskDir(root, taskPath, rel, { exclusive = false } = {}) {
  const parts = rel.split('/');
  for (let index = 1; index <= parts.length; index++) {
    const partial = parts.slice(0, index).join('/');
    const path = taskFilePath(root, taskPath, partial);
    const last = index === parts.length;
    try { mkdirSync(path); } catch (error) {
      if (error.code !== 'EEXIST' || (last && exclusive)) throw error;
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Task directory component is not a directory: ' + partial);
    }
  }
  return rel;
}
/** Entry names of one directory inside the task directory ([] when it does not exist). */
export function listTaskDir(root, taskPath, rel) {
  const path = taskFilePath(root, taskPath, rel);
  try {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
    return readdirSync(path).sort();
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
/** True only for an existing regular file inside the task directory (false for links, invalid paths and anything else). */
export function taskFileExists(root, taskPath, rel) {
  try {
    const stat = lstatSync(taskFilePath(root, taskPath, rel));
    return stat.isFile() && !stat.isSymbolicLink();
  } catch { return false; }
}
/** bind/record: a configured task must be resolved by resume after any configuration change. */
function taskContext(root, taskPath, workflow) {
  const task = taskAt(root, taskPath, workflow);
  if (!isConfiguredTask(root, taskPath, task)) return { task, tasksRoot: ctx.BOOTSTRAP_POLICY.tasksRoot };
  const { current, tasksRoot, latest } = verifyConfigured(root, taskPath, task);
  if (ctx.changedSources(latest.resolution, current.resolution).length) throw new Error(CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first');
  return { task, tasksRoot };
}

export function resumePortable(root, taskPath, workflow) {
  const task = taskAt(root, taskPath, workflow);
  const notes = task.launch_arguments ? [] : [NO_LAUNCH_ARGUMENTS];
  const profiles = () => ctx.installedProfiles(agentsDirectory());
  if (isConfiguredTask(root, taskPath, task)) {
    // R4: re-resolve; append only when the project file or the shared label changed.
    const { current, tasksRoot, latest } = verifyConfigured(root, taskPath, task);
    const changed = ctx.changedSources(latest.resolution, current.resolution);
    if (!changed.length) {
      return { ...task, configuration: ctx.summary({ status: 'unchanged', resolution: current.resolution, warnings: current.warnings, latest, notes, taskPath,
        record: 'records/' + String(latest.sequence).padStart(6, '0') + '.json', evidence: latest.event.resolution_path, installedProfiles: profiles() }) };
    }
    const appended = appendConfigResolution(root, taskPath, { phase: 'resume', resolution: current.resolution, warnings: current.warnings,
      changedSources: changed, note: CHANGED_NOTE, adoptLegacy: false, tasksRoot });
    return { ...task, configuration: ctx.summary({ status: 'appended', resolution: current.resolution, warnings: current.warnings, latest, notes: [CHANGED_NOTE, ...setAsideNote(appended), ...notes],
      taskPath, record: 'records/' + String(appended.record.sequence).padStart(6, '0') + '.json', evidence: appended.evidencePath ?? appended.record.event.resolution_path,
      changedSources: changed, installedProfiles: profiles() }) };
  }
  const detected = ctx.detectConfig(root);
  if (!detected.present) {
    // R5: unconfigured history stays as it is.
    readTaskRecords(root, taskPath);
    return { ...task, configuration: NOT_RECORDED };
  }
  // R6 (C2): adopt from this resume onward; the earlier period stays "configuration not recorded".
  ctx.requireCommitted(detected, 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const current = ctx.loadProject(root, { task: { path: taskPath, overrides: overridesFor(root, taskPath, task) } });
  if (!current.ok) throw ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current);
  const tasksRoot = current.config.tasks.root;
  readTaskRecords(root, taskPath, { tasksRoot });
  const adopted = appendConfigResolution(root, taskPath, { phase: 'resume', resolution: current.resolution, warnings: current.warnings,
    changedSources: [], note: ADOPTED_NOTE, adoptLegacy: true, tasksRoot });
  return { ...task, configuration: ctx.summary({ status: 'adopted', resolution: current.resolution, warnings: current.warnings, notes: [ADOPTED_NOTE, ...setAsideNote(adopted), ...notes], taskPath,
    record: 'records/' + String(adopted.record.sequence).padStart(6, '0') + '.json', evidence: adopted.evidencePath ?? adopted.record.event.resolution_path,
    installedProfiles: profiles() }) };
}

/** R2-1: unreferenced evidence left by an interrupted run is set aside (bytes kept) and always reported; SF-1: so is a stale lock takeover. */
const setAsideNote = appended => [
  ...(appended.staleLock ? [appended.staleLock] : []),
  ...(appended.setAside ? ['unreferenced configuration evidence from an interrupted run was set aside as ' + appended.setAside + ' (kept, not referenced)'] : [])
];

function existingStore() {
  const dir = userStoreDir();
  return dir && existsSync(dir) ? openStore(dir, { create: false }) : null;
}
export function bindPortable(root, taskPath, session, { store = existingStore() } = {}) {
  const { tasksRoot } = taskContext(root, taskPath);
  requireUnmigratedHooksAbsent(root);
  prepare(root);
  const previous = store?.sessionRecord(session);
  if (previous && pathKey(previous.worktree_root) !== pathKey(root)) throw new Error('Session belongs to a different worktree.');
  // Validate local binding before registering. No new store, service or telemetry settings are created.
  const binding = bindTask(root, taskPath, session, { tasksRoot, storeDir: projectStoreDir(root).dir });
  if (store) {
    store.registerProject(root);
    store.registerSession({ sessionId: session, worktreeRoot: root, source: 'bind' });
  }
  return { ...binding, token_capture: store ? 'registered; arrival not proven' : 'unavailable; no existing collector store' };
}
// Configured model provenance: the latest verified config-resolution record, or null. The hook never runs the loader.
function recordedProfile(root, taskPath, role) {
  try {
    const profile = latestConfigResolution(root, taskPath, { tasksRoot: parentOf(taskPath) })?.resolution?.configured_profiles?.[role];
    return { model: typeof profile?.model === 'string' ? profile.model : null, effort: typeof profile?.effort === 'string' ? profile.effort : null };
  } catch { return { model: null, effort: null }; }
}
/**
 * Hook mapping for a project agent type in a configured task (plan revision 2 section 3.4, M3): a specialist declared for exactly
 * one role in the latest resolution gets that role's recorded profile; any other type (several roles, undeclared) gets null, and
 * the report's hook-time configured values note applies. Reads the recorded resolution only (no loader on the hook path).
 */
function specialistProfile(root, taskPath, agentType) {
  try {
    const resolution = latestConfigResolution(root, taskPath, { tasksRoot: parentOf(taskPath) })?.resolution;
    const declared = (resolution?.effective?.agents?.specialists ?? []).find(item => item?.agent === agentType);
    const roleList = Array.isArray(declared?.roles) ? declared.roles.filter(role => roles.has(role)) : [];
    if (roleList.length !== 1 || declared.roles.length !== 1) return { model: null, effort: null };
    const profile = resolution.configured_profiles?.[roleList[0]];
    return { model: typeof profile?.model === 'string' ? profile.model : null, effort: typeof profile?.effort === 'string' ? profile.effort : null };
  } catch { return { model: null, effort: null }; }
}
/** Store failures that must propagate (nothing written) instead of falling back to the checkout store. */
const storeFailure = error => STORE_ERROR_CODES.includes(error?.code);
export function captureHook(payload, { cwd = process.cwd(), store, installedRoot = pluginRoot } = {}) {
  let root;
  try { root = rootAt(cwd); } catch { return false; }
  // One project store rule shared with bind; two stores (ERR_KORDRUN_STORE_CONFLICT) propagate and nothing is written.
  const { dir: storeDir } = projectStoreDir(root);
  // No global recording: a genuine task/session binding is the opt-in. Never infer attribution by time.
  const binding = readBindings(root, { storeDir }).find(item => item.session_id === payload?.session_id);
  if (!binding || hasLegacyHooks(root)) return false;
  if (!taskPattern.test(binding.task_path) && !genericTaskPath(binding.task_path)) throw new Error('Invalid task binding.');
  const metadata = smallJson(safe(root, binding.task_path + '/task.json'));
  if (metadata?.runtime !== RUNTIME) {
    // A genuine legacy task (no runtime marker) bound by its own workflow: captured exactly as the legacy hook wrote it,
    // with configured_* from .claude/agents/<type>.md (normalizeHook). Other runtimes are not ours to capture.
    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata) || Object.hasOwn(metadata, 'runtime')) return false;
    const event = normalizeHook(root, payload);
    if (!event) return false;
    deliverEvent(root, event, storeDir, store);
    return true;
  }
  const task = taskAt(root, binding.task_path);
  const event = normalizeHook(root, payload);
  if (!event) return false;
  if (event.agent_type?.startsWith('kordrun:')) {
    const role = event.agent_type.slice('kordrun:'.length);
    if (roles.has(role)) {
      let configured;
      try { configured = isConfiguredForHook(root, binding.task_path, task); } catch { configured = true; }
      if (configured) {
        const profile = recordedProfile(root, binding.task_path, role);
        event.configured_model = profile.model;
        event.configured_effort = profile.effort;
      } else {
        const source = readFileSync(join(installedRoot, 'agents', role + '.md'), 'utf8');
        event.configured_model = source.match(/^model: (.+)$/m)?.[1].trim() ?? null;
        event.configured_effort = source.match(/^effort: (.+)$/m)?.[1].trim() ?? null;
      }
    }
  } else if (typeof event.agent_type === 'string' && event.agent_type) {
    // A project agent type in a configured task: only a specialist declared for exactly one role maps to that role's recorded profile.
    let configured;
    try { configured = isConfiguredForHook(root, binding.task_path, task); } catch { configured = true; }
    if (configured) {
      const profile = specialistProfile(root, binding.task_path, event.agent_type);
      event.configured_model = profile.model;
      event.configured_effort = profile.effort;
    }
  }
  deliverEvent(root, event, storeDir, store);
  return true;
}
/** The registered user store when the project is known there, otherwise the checkout store (projectStoreDir). */
function deliverEvent(root, event, storeDir, store) {
  let target = store;
  if (target === undefined) {
    // Coded store/environment conflicts propagate; only uncoded open failures fall back to the checkout store.
    try { target = existingStore(); } catch (error) { if (storeFailure(error)) throw error; target = null; }
  }
  if (target?.projectFor(root)) {
    target.registerSession({ sessionId: event.session_id, worktreeRoot: root, source: 'hook' });
    target.writeEvent(event);
  } else writeEvent(root, event, { storeDir });
}
async function hookInput() {
  let size = 0; const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length; if (size > 1024 * 1024) throw new Error('Oversized hook payload.'); chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** report: in a configured repository the project must load and the task must be under tasks.root. */
function reportTasksRoot(root, taskPath) {
  if (!ctx.detectConfig(root).present) return ctx.BOOTSTRAP_POLICY.tasksRoot;
  const result = ctx.loadProject(root);
  if (!result.ok) throw ctx.diagnosticsError('kordrun.config.json is invalid; no report was written.', result);
  if (typeof taskPath !== 'string' || parentOf(taskPath) !== result.config.tasks.root) throw new Error(OUTSIDE_ROOT);
  return result.config.tasks.root;
}
/** fingerprint: configured repositories exclude exactly <tasks.root>/; otherwise docs/tasks. */
function fingerprintExclude(root) {
  if (!ctx.detectConfig(root).present) return ctx.BOOTSTRAP_POLICY.tasksRoot;
  const result = ctx.loadProject(root);
  if (!result.ok) throw ctx.diagnosticsError('kordrun.config.json is invalid; no fingerprint was computed.', result);
  return result.config.tasks.root;
}
// Step 5 consumers. Their modules (and through verification.mjs the loader) are imported only for their own commands,
// so the hook path loads none of them. Each main returns { output, exitCode }; F7 exit codes 0/1/2/3.
// dispatch-profile also receives the verified records, workerState, the running artifact's installed definitions and the environment.
/**
 * The injected dependencies of the step 5 consumers, verify run and ci wait (exported so tests can call verifyRunMain and
 * ciWaitMain with fakes for runLine/resolveShell, ghRead, now and sleep). File writes go through writeTaskFile/makeTaskDir.
 */
export function consumerDeps(root, cwd = root, command = null) {
  const deps = {
    root, cwd, taskConfiguration, listBranchTasks, git, gitBytes, preconditionError,
    readTaskRecords: (taskPath, options) => readTaskRecords(root, taskPath, options), workerState,
    ...(command === 'dispatch-profile' ? { installedProfiles: ctx.installedProfiles(agentsDirectory()), env: process.env } : {}),
    // Live project agent and skill checks (routing.mjs, detectConfig git pattern) for dispatch-profile --agent and runtime routing.
    ...(command === 'dispatch-profile' || command === 'routing' ? {
      inspectAgent: name => routing.inspectAgentDefinition(root, name, git),
      inspectSkill: name => routing.inspectSkill(root, name, git),
      scanSkills: () => routing.scanSkills(root, git),
    } : {}),
    readTaskFile: (taskPath, rel, options) => readTaskFile(root, taskPath, rel, options),
    taskFileExists: (taskPath, rel) => taskFileExists(root, taskPath, rel),
    writeTaskFile: (taskPath, rel, data, options) => writeTaskFile(root, taskPath, rel, data, options),
    // verify run admission lock (F001 F1).
    createTaskFile: (taskPath, rel, data) => createTaskFile(root, taskPath, rel, data),
    removeTaskFile: (taskPath, rel) => removeTaskFile(root, taskPath, rel),
    moveTaskFile: (taskPath, from, to) => moveTaskFile(root, taskPath, from, to),
    makeTaskDir: (taskPath, rel, options) => makeTaskDir(root, taskPath, rel, options),
    listTaskDir: (taskPath, rel) => listTaskDir(root, taskPath, rel),
    // A bounded regular input file named relative to the working directory (ci wait --gates).
    readInputFile: (file, { maxBytes = 1024 * 1024 } = {}) => {
      const path = resolve(cwd, file), stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw Object.assign(new Error('not a regular file'), { code: 'not-regular-file' });
      if (stat.size > maxBytes) throw Object.assign(new Error('too large'), { code: 'too-large' });
      return readFileSync(path);
    },
    manifest: ({ exclude } = {}) => manifestOf(root, { exclude: exclude ?? fingerprintExclude(root) }),
    compareManifests, validateManifest, changedSources: (previous, next) => ctx.changedSources(previous, next),
    checkVerification: async (taskPath, rel, options) => (await import('./verification.mjs')).checkEvidence(taskPath, rel, deps, options),
  };
  return deps;
}
/**
 * TEST-ONLY verify run admission hold (F001 F1 race regression); undefined, and so inert, unless the environment variable
 * KORDRUN_TEST_VERIFY_ADMISSION_HOLD names a file path (relative paths resolve against the working directory). When set,
 * verify run writes `<path>.<pid>.reached` (UTF-8, its decimal PID) inside admission and then polls about every 50 ms until
 * `<path>` exists, for at most 60 s, and continues either way. KORDRUN_TEST_VERIFY_PUBLISH_HOLD (F002 regression) works the
 * same way at the publication boundary: after the last command, before the evidence is published.
 */
function testAdmissionHold(cwd, variable = 'KORDRUN_TEST_VERIFY_ADMISSION_HOLD') {
  const value = process.env[variable];
  if (!value) return undefined;
  const release = resolve(cwd, value);
  return async () => {
    writeFileSync(release + '.' + process.pid + '.reached', String(process.pid), 'utf8');
    const deadline = Date.now() + 60_000;
    while (!existsSync(release) && Date.now() < deadline) await new Promise(done => setTimeout(done, 50));
  };
}
async function consumer(command, args, root, cwd) {
  const deps = consumerDeps(root, cwd, command);
  try {
    let result;
    // verify run and ci wait are the only commands that start processes, through process-runner.mjs (imported only here).
    if (command === 'verify' && args[0] === 'run') {
      const runner = await import('./process-runner.mjs');
      result = await (await import('./verify-run.mjs')).verifyRunMain(args.slice(1), { ...deps, runLine: runner.runLine, resolveShell: shell => runner.resolveShell(shell),
        processAlive: (pid, options) => runner.processAlive(pid, options), admissionHold: testAdmissionHold(cwd),
        publishHold: testAdmissionHold(cwd, 'KORDRUN_TEST_VERIFY_PUBLISH_HOLD') });
    } else if (command === 'ci') {
      if (args[0] !== 'wait') result = { output: { kind: 'kordrun-diagnostics', diagnostics: [{ code: 'usage', pointer: '', message: 'usage: ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes <n>] [--interval-seconds <n>] [--settle-minutes <n>] [--once]' }] }, exitCode: 2 };
      else {
        const runner = await import('./process-runner.mjs');
        result = await (await import('./ci-wait.mjs')).ciWaitMain(args.slice(1), { ...deps, ghRead: (kind, params) => runner.ghRead(kind, params, { cwd: root }), ghParameterProblems: runner.ghParameterProblems });
      }
    } else if (command === 'verify') result = await (await import('./verification.mjs')).verifyMain(args, deps);
    else if (command === 'dispatch-profile') result = await (await import('./dispatch-profile.mjs')).dispatchProfileMain(args, deps);
    else if (command === 'routing') result = await routing.routingMain(args, deps);
    else if (command === 'delivery-context') result = await (await import('./delivery.mjs')).deliveryContextMain(args, deps);
    else result = await (await import('./ci-readiness.mjs')).ciReadinessMain(args, deps);
    console.log(JSON.stringify(result.output, null, 2));
    return result.exitCode;
  } catch (error) {
    if (error?.code !== PRECONDITION) throw error;
    console.log(JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
    return 3;
  }
}
const MANAGED_EVIDENCE = rel => rel === 'task.json' || rel === 'status.md' || rel === 'agents/execution.md' || rel === 'records' || rel.startsWith('records/');
/**
 * runtime override <task-dir> --input <file>: record one explicit user instruction as a task-override record plus a
 * config-resolution (phase override). Input { pointer, value, evidence_path, quote }; the quote must occur verbatim in the
 * evidence file (task-relative, CRLF normalized). Exit 0 recorded, 1 loader rejection, 2 invalid input, 3 precondition.
 */
async function overrideCommand(args, root, cwd) {
  const print = (fields, exitCode) => {
    console.log(JSON.stringify({ kind: 'kordrun-override', schema_version: 1, ok: false, override_id: null, record: null, resolution_record: null,
      applied_overrides: [], superseded_overrides: [], blocked_roles: [], diagnostics: [], ...fields }, null, 2));
    return exitCode;
  };
  const invalid = (code, message, pointer = '') => print({ diagnostics: [{ code, pointer, message }] }, 2);
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: { input: { type: 'string' } } }); } catch { parsed = null; }
  if (!parsed || parsed.positionals.length !== 1 || !parsed.values.input) return invalid('usage', 'Usage: override <task-dir> --input <file>');
  const taskPath = parsed.positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  let input;
  try {
    const source = resolve(cwd, parsed.values.input), stat = lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw new Error('not a bounded regular file');
    input = JSON.parse(readFileSync(source, 'utf8').replace(/^﻿/, ''));
  } catch { return invalid('override-input', 'the input must be a bounded regular JSON file {pointer, value, evidence_path, quote}'); }
  const fields = ['pointer', 'value', 'evidence_path', 'quote'];
  if (input === null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !fields.includes(key)) ||
      fields.some(key => !Object.hasOwn(input, key)) || typeof input.pointer !== 'string' || !input.pointer || typeof input.evidence_path !== 'string' ||
      typeof input.quote !== 'string' || input.quote.length < 1 || input.quote.length > 2000 || !input.quote.trim()) {
    return invalid('override-input', 'the input must be exactly {pointer, value, evidence_path, quote} with a quote of 1 to 2000 characters');
  }
  try {
    const configuration = taskConfiguration(root, taskPath);
    if (!configuration.configured) {
      throw preconditionError('not-configured', 'overrides are recorded only for configured tasks (a committed kordrun.config.json resolved at start or adopted at resume)');
    }
    if (configuration.state === 'changed-unresolved') {
      throw preconditionError('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first', { changed_sources: [...configuration.changed_sources] });
    }
    let rel = input.evidence_path.replaceAll('\\', '/');
    if (rel.startsWith(taskPath + '/')) rel = rel.slice(taskPath.length + 1);
    const evidenceProblem = () => invalid('override-evidence-path', 'evidence_path must name an existing UTF-8 instruction file inside the task directory (for example prompts/001.md); ' +
      'task.json, status.md, agents/execution.md and records/ are not evidence', '/evidence_path');
    if (!taskRelativePath(rel) || MANAGED_EVIDENCE(rel)) return evidenceProblem();
    let content;
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(readTaskFile(root, taskPath, rel, { maxBytes: 1024 * 1024 })); } catch { return evidenceProblem(); }
    if (!content.replaceAll('\r\n', '\n').includes(input.quote.replaceAll('\r\n', '\n'))) {
      return invalid('override-quote-not-found', 'the quote does not occur verbatim in ' + rel + ' (compared after CRLF to LF normalization)', '/quote');
    }
    // Dry run with every existing override plus the new one; nothing is written when the loader rejects it.
    const entry = { pointer: input.pointer, value: input.value, source: 'user-instruction', evidence: taskPath + '/' + rel };
    const result = ctx.loadProject(root, { task: { path: taskPath, overrides: [...overridesFor(root, taskPath, configuration.task), entry] } });
    if (!result.ok) return print({ diagnostics: result.diagnostics.map(item => ({ code: item.code, pointer: item.pointer ?? '', message: scrubRoot(root, item.message) })) }, 1);
    // The newest entry is always the last applied task-layer entry (the loader normalizes its pointer).
    const pointer = result.resolution.applied_overrides.filter(item => item.layer === 'task').at(-1)?.pointer ?? input.pointer;
    const appended = appendTaskOverride(root, taskPath, { override: { pointer, value: input.value, evidence_path: rel, quote: input.quote },
      resolution: result.resolution, warnings: result.warnings, tasksRoot: configuration.tasksRoot });
    const installed = ctx.installedProfiles(agentsDirectory());
    const view = ctx.summary({ resolution: result.resolution, warnings: result.warnings, installedProfiles: installed, status: 'override', taskPath });
    // Minor 5 / C3: a cap below the installed definition's maxTurns blocks that role (PR #9 rule, unchanged).
    const blocked = ctx.ROLES.filter(role => view.profiles[role].diagnostics.some(item => item.severity === 'error' && item.field === 'max_turns'))
      .map(role => ({ role, cap: result.resolution.effective.profiles?.effective?.[role]?.max_turns ?? null, installed_max_turns: installed[role]?.max_turns ?? null }));
    const name = sequence => taskPath + '/records/' + String(sequence).padStart(6, '0') + '.json';
    return print({ ok: true, override_id: appended.overrideRecord.event.override_id, record: name(appended.overrideRecord.sequence),
      resolution_record: name(appended.resolutionRecord.sequence), resolution_evidence: appended.evidencePath, set_aside_evidence: appended.setAside ?? null,
      stale_lock: appended.staleLock ?? null,
      supersedes: appended.overrideRecord.event.supersedes, applied_overrides: view.overrides.applied, superseded_overrides: view.overrides.superseded,
      blocked_roles: blocked, warnings: result.warnings.map(item => item.message) }, 0);
  } catch (error) {
    if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
    if (error?.code !== PRECONDITION) throw error;
    console.log(JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
    return 3;
  }
}
// Progress and stall detection (plan 005 section 5). progress.mjs is imported only here, never on the hook path. Nothing in
// this section stops, signals or starts any work; a probable stall is reported for the person running the task.
const COLLECTOR_HOOKS = new Set(['SubagentStart', 'SubagentStop', 'PostToolUse', 'PostToolUseFailure']);
const PROGRESS_TYPES = new Set(['progress', 'progress-state']);
const ISO_NOW = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
/**
 * Collector observations of the sessions bound to this task, read with the same stores `report` uses (the checkout store
 * and the user store from machine-local resolution, through audit-report collectSources). Positive activity only: api_request,
 * SubagentStart, SubagentStop and Agent/Task PostToolUse(Failure). Observations keep their timestamp source (hook times are
 * receipt times) and carry no session ID, agent ID or model. status: available | unbound | unavailable (never an error).
 */
async function collectorObservations(root, taskPath) {
  try {
    const checkoutStore = projectStoreDir(root).dir;
    const userDir = userStoreDir(process.env);
    const dataDir = userDir && existsSync(userDir) ? userDir : undefined;
    if (!existsSync(join(root, checkoutStore)) && dataDir === undefined) {
      return { status: 'unavailable', observations: [], warnings: ['no collector store was found; progress uses task records only (expected where no collector runs)'] };
    }
    const { collectSources } = await import('./audit-report.mjs');
    const { events, bindings } = collectSources(root, { dataDir, storeDir: checkoutStore });
    const sessions = new Set(bindings.filter(binding => binding.task_path === taskPath).map(binding => binding.session_id));
    if (!sessions.size) return { status: 'unbound', observations: [], warnings: [] };
    const observations = [];
    for (const event of events) {
      if (!sessions.has(event?.session_id) || !Number.isFinite(Date.parse(event.timestamp))) continue;
      const kind = event.kind === 'api_request' ? 'api_request' : event.kind === 'hook' && COLLECTOR_HOOKS.has(event.event) ? event.event : null;
      if (!kind) continue;
      observations.push({ at: new Date(Date.parse(event.timestamp)).toISOString(), source: 'collector', kind,
        timestamp_source: event.timestamp_source === 'event' ? 'event' : 'received', sequence: null });
    }
    return { status: 'available', observations, warnings: [] };
  } catch (error) {
    return { status: 'unavailable', observations: [], warnings: ['the collector could not be read (' + scrubRoot(root, firstLine(error?.message ?? error)) + '); progress uses task records only'] };
  }
}
/** Recorded configuration for progress: thresholds and command expectations from the latest resolution (version 2 only). */
function progressSettings(effective) {
  return { projectThresholds: effective?.progress?.thresholds ?? null, resolvedCommands: effective?.resolved_commands ?? null };
}
/** One evaluation at nowMs: the live classification, the measures and the progress-state events --record would append. */
function evaluateProgress(progress, records, settings, collector, nowMs, { recording = false } = {}) {
  const { thresholds, source } = progress.mergeThresholds(settings.projectThresholds);
  // Minor 4: the evaluation sees the task as of nowMs. Pending work, phase and the previous recorded state come from the
  // records recorded at or before it, so a --now before a later result or outcome record is not reported idle. Recording
  // (nowMs is the clock) plans from every verified record, because appended states must chain to the last stored one.
  const asOf = recording ? records : records.filter(item => Date.parse(item.recorded_at) <= nowMs);
  const observations = [...progress.observationsFromRecords(asOf), ...collector.observations];
  const waits = progress.waitsFromRecords(asOf, { resolvedCommands: settings.resolvedCommands });
  const context = progress.taskProgressContext(records.filter(item => Date.parse(item.recorded_at) <= nowMs));
  const now = new Date(nowMs).toISOString();
  const live = progress.classifyProgress({ now, observations, waits, pending: context.pending, thresholds, collector: collector.status });
  const events = progress.planProgressRecords({ records: asOf, observations, waits, thresholds, thresholdsSource: source, now, collector: collector.status });
  const measures = progress.progressMeasures({ start: context.start ?? now, end: now, observations, waits, quietMs: thresholds.quiet_minutes * 60000,
    graceMs: thresholds.usage_limit_grace_minutes * 60000 });
  const current = events.filter(event => !event.detected_after_fact).at(-1) ?? null;
  const previous = asOf.filter(item => item.event.type === 'progress-state').at(-1)?.event.state ?? null;
  return { now, live, events, measures, thresholds, source, context, current, previous };
}
const recordPaths = (taskPath, appended) => appended.map(item => taskPath + '/records/' + String(item.sequence).padStart(6, '0') + '.json');
/**
 * runtime progress <task-dir> [--record] [--now <iso>]. Without --record: the read-only live view (no lock, no writes).
 * --record appends progress-state records under the task write lock, only on change; --now is refused with it.
 * Exit 0 any state except probable-stall, 1 probable-stall, 2 invalid input, 3 precondition (task lock, unknown task).
 */
async function progressCommand(args, root) {
  const print = fields => console.log(JSON.stringify({ kind: 'kordrun-progress', schema_version: 1, ...fields }, null, 2));
  const invalid = message => { print({ ok: false, diagnostics: [{ code: 'usage', message }] }); return 2; };
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: { record: { type: 'boolean' }, now: { type: 'string' } } }); } catch { parsed = null; }
  if (!parsed || parsed.positionals.length !== 1) return invalid('Usage: progress <task-dir> [--record] [--now <iso>]');
  const recordMode = Boolean(parsed.values.record);
  if (recordMode && parsed.values.now !== undefined) return invalid('--now is refused together with --record; recorded states use the recording clock');
  let nowMs = null;
  if (parsed.values.now !== undefined) {
    if (!ISO_NOW.test(parsed.values.now) || !Number.isFinite(Date.parse(parsed.values.now))) return invalid('--now must be an ISO 8601 time with a time zone, for example 2026-12-08T20:00:00Z');
    nowMs = Date.parse(parsed.values.now);
  }
  const taskPath = parsed.positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  try {
    const configuration = taskConfiguration(root, taskPath);
    if (recordMode && configuration.configured && configuration.state === 'changed-unresolved') {
      throw preconditionError('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first', { changed_sources: [...configuration.changed_sources] });
    }
    const settings = progressSettings(configuration.configured ? configuration.latest.resolution.effective : null);
    const progress = await import('./progress.mjs');
    const collector = await collectorObservations(root, taskPath);
    let result, appended = [], staleLock = null;
    if (!recordMode) result = evaluateProgress(progress, readTaskRecords(root, taskPath, { tasksRoot: configuration.tasksRoot }), settings, collector, nowMs ?? Date.now());
    else {
      const written = appendProgressStates(root, taskPath, records => {
        result = evaluateProgress(progress, records, settings, collector, Date.now(), { recording: true });
        return result.events;
      }, { tasksRoot: configuration.tasksRoot });
      appended = written.appended; staleLock = written.staleLock ?? null;
    }
    const { live, current } = result;
    print({ ok: true, evaluated_at: result.now, state: live.state, previous_recorded_state: result.previous,
      reason_code: current && current.state === live.state ? current.reason_code : live.reason_code, reason: current && current.state === live.state ? current.reason : live.reason,
      recovery_action: live.recovery_action, phase: result.context.phase, open_wait: live.open_wait, last_progress: live.last_progress,
      collector: collector.status, thresholds: result.thresholds, thresholds_source: result.source, measures: result.measures,
      recorded: recordPaths(taskPath, appended), ...(recordMode ? {} : { would_record: result.events.length }),
      ...(staleLock ? { stale_lock: staleLock } : {}),
      warnings: collector.warnings, notes: ['Kordrun does not stop processes. Collector absence is never evidence of a stall; hook times are receipt times.'] });
    return live.state === 'probable-stall' ? 1 : 0;
  } catch (error) {
    if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
    if (error?.code !== PRECONDITION) throw error;
    console.log(JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
    return 3;
  }
}
/**
 * Resume integration (decision C6): only tasks that already contain progress or progress-state records get gaps detected
 * after the fact and the current state appended, so historical tasks and their resume output are untouched. Returns null
 * when the task has no progress records; a held lock is reported as { recorded: false, reason: 'task-locked' } and never
 * fails the resume.
 */
async function resumeProgress(root, taskPath) {
  const tasksRoot = parentOf(taskPath);
  let records;
  try { records = readTaskRecords(root, taskPath, { tasksRoot }); } catch { return null; }
  if (!records.some(item => PROGRESS_TYPES.has(item.event.type))) return null;
  try {
    const settings = progressSettings(latestConfigResolution(root, taskPath, { tasksRoot })?.resolution?.effective ?? null);
    const progress = await import('./progress.mjs');
    const collector = await collectorObservations(root, taskPath);
    let result;
    const written = appendProgressStates(root, taskPath, locked => {
      result = evaluateProgress(progress, locked, settings, collector, Date.now(), { recording: true });
      return result.events;
    }, { tasksRoot });
    const appended = written.appended;
    return { recorded: appended.length > 0, ...(appended.length ? {} : { reason: 'unchanged' }), state: result.live.state,
      reason_code: result.current && result.current.state === result.live.state ? result.current.reason_code : result.live.reason_code,
      records: recordPaths(taskPath, appended), collector: collector.status, ...(written.staleLock ? { stale_lock: written.staleLock } : {}),
      note: 'Recorded at resume; run runtime progress ' + taskPath + ' for the live view.' };
  } catch (error) {
    if (error?.code === TASK_LOCKED) return { recorded: false, reason: 'task-locked' };
    return { recorded: false, reason: 'error', message: scrubRoot(root, firstLine(error?.message ?? error)) };
  }
}

/** SF-1: another Kordrun command holds the task's write lock; nothing was changed (JSON, exit 3). */
function lockedPrecondition(root, error) {
  console.log(JSON.stringify({ kind: 'kordrun-precondition', code: 'task-locked', message: scrubRoot(root, error.message), details: {} }, null, 2));
  return 3;
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const [command, ...args] = argv;
  if (command === 'hook') {
    try {
      const payload = await hookInput();
      // Hook cwd is the consuming project. Use the payload cwd only when supplied by Claude.
      captureHook(payload, { cwd: typeof payload.cwd === 'string' && isAbsolute(payload.cwd) ? payload.cwd : cwd });
    } catch { process.stderr.write('Kordrun audit: metadata was not captured; inspect coverage.\n'); }
    return;
  }
  if (!command || ['help', '--help'].includes(command)) {
    console.log('Kordrun runtime: prepare | start <slug> --prompt-file <file> [--workflow feature|bug] [--branch <name>] [--base <ref>]');
    console.log('resume <task-dir> [--workflow feature|bug] | bind <task-dir> --session <actual-id> | record <task-dir> --input <event.json> | report <task-dir> | fingerprint [--manifest]');
    console.log('verify context <task-dir> | verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] | verify check <task-dir> --evidence <file>');
    console.log('verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] [--annotations <file>] [--timeout-minutes <n>] [--rerun]');
    console.log('  (version 2 configurations: select, execute the run lines, capture scrubbed output, write schema 3 evidence and check it;');
    console.log('  JSON on stdout; exit 0 current and passed, 1 not passed, 2 invalid input, 3 precondition)');
    console.log('ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes 30] [--interval-seconds 60] [--settle-minutes 5] [--once]');
    console.log('  (read-only gh polling of the exact head with saved evidence and a final head recheck; never marks ready or merges;');
    console.log('  JSON on stdout; exit 0 ready at ready_observed_at, 1 not ready, 2 invalid input, 3 precondition)');
    console.log('progress <task-dir> [--record] [--now <iso>]   (read-only live view without --record; --record appends progress-state records on change;');
    console.log('  JSON on stdout; exit 0 any state except probable-stall, 1 probable-stall, 2 invalid input, 3 precondition. Kordrun never stops processes)');
    console.log('delivery-context <task-dir> | ci-readiness <task-dir> --input <bundle>   (JSON on stdout; exit 0 ok, 1 stale/not ready/problems, 2 invalid input, 3 precondition)');
    console.log('dispatch-profile <task-dir> --role <role> --worker <worker-id> [--agent <project-agent>|kordrun:<role>]   (before every Agent call or SendMessage resume:');
    console.log('  Agent parameters, profile_evidence and the decision dispatch|resume|replacement-required|blocked; --agent names a project specialist declared');
    console.log('  for the role, or kordrun:<role> for the built-in agent; without it a worker keeps its recorded agent; an --agent that differs from an anchored');
    console.log('  worker\'s agent gives replacement-required with a generated reason; exit 0 decided, 1 blocked, 2 invalid input, 3 precondition)');
    console.log('routing <task-dir> [--role <role>] [--tags <t1,t2>]   (read-only: eligible project skills, specialist candidates for a role, recorded selections;');
    console.log('  JSON on stdout; exit 0 ok, 2 invalid input, 3 precondition)');
    console.log('override <task-dir> --input <file>   (configured tasks: record one explicit user instruction {pointer, value, evidence_path, quote};');
    console.log('  JSON on stdout; exit 0 recorded, 1 rejected by the loader, 2 invalid input, 3 precondition)');
    console.log('<task-dir> is docs/tasks/<task-id>, or <tasks.root>/<task-id> in a repository with a committed kordrun.config.json.');
    console.log('Only verify run executes configured commands: the run lines of committed version 2 configuration, inside that one runtime call');
    console.log('(not checked one by one against Claude permission rules). verify select only renders lines for your permission-checked shell tool.');
    return;
  }
  const root = rootAt(cwd);
  if (command === 'prepare') { if (args.length) throw new Error('prepare takes no arguments.'); console.log(JSON.stringify(prepare(root), null, 2)); return; }
  if (command === 'record') {
    const { task, tasksRoot } = taskContext(root, args[0]);
    // The running artifact's own agent definitions: the recorder recomputes configured-task profile_evidence from them.
    // The task's workflow (task.json) drives the lightweight-route dispatch rules (P2); a held task lock is exit 3 (P1).
    try {
      // Live project agent and skill checks for new and replacement dispatches (routing.mjs, detectConfig git pattern).
      return await record(args, root, { tasksRoot, installedProfiles: ctx.installedProfiles(agentsDirectory()), workflow: task.workflow,
        repository: routing.repositoryDeps(root, git) });
    } catch (error) {
      if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
      throw error;
    }
  }
  if (command === 'report') {
    if (!taskPattern.test(args[0] ?? '') && !genericTaskPath(args[0])) throw new Error('Supply one task directory: docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
    const tasksRoot = reportTasksRoot(root, args[0]); taskAt(root, args[0]); return report(args, root, { tasksRoot }); }
  if (command === 'fingerprint') return fingerprint(args, root, { exclude: fingerprintExclude(root) });
  if (command === 'override') return overrideCommand(args, root, cwd);
  if (command === 'progress') return progressCommand(args, root);
  if (['verify', 'ci', 'delivery-context', 'ci-readiness', 'dispatch-profile', 'routing'].includes(command)) return consumer(command, args, root, cwd);
  if (command === 'start') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      'prompt-file': { type: 'string' }, workflow: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' } } });
    if (positionals.length !== 1 || !values['prompt-file']) throw new Error('start needs one slug and --prompt-file.');
    const prompt = readFileSync(resolve(cwd, values['prompt-file']), 'utf8').replace(/^\uFEFF/, '');
    console.log(JSON.stringify(startPortable({ cwd: root, slug: positionals[0], prompt, workflow: values.workflow, branch: values.branch, base: values.base }), null, 2));
    return;
  }
  if (['resume', 'bind'].includes(command)) {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: command === 'bind'
      ? { session: { type: 'string' } } : { workflow: { type: 'string' } } });
    if (positionals.length !== 1) throw new Error('Supply one task directory.');
    if (command === 'bind') console.log(JSON.stringify(bindPortable(root, positionals[0], values.session)));
    else {
      let resumed;
      try { resumed = resumePortable(root, positionals[0], values.workflow); } catch (error) {
        // A changed instruction file of a recorded override is the override-evidence-changed precondition (JSON, exit 3);
        // a held task write lock is the task-locked precondition; every other resume failure keeps its stderr message and exit 1.
        if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
        if (error?.code !== OVERRIDE_EVIDENCE_CHANGED && error?.precondition !== 'override-evidence-changed') throw error;
        console.log(JSON.stringify({ kind: 'kordrun-precondition', code: 'override-evidence-changed', message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
        return 3;
      }
      // C6: only tasks that already have progress records; otherwise the resume output is unchanged.
      const progress = await resumeProgress(root, positionals[0].replaceAll('\\', '/').replace(/\/+$/, ''));
      if (progress) resumed.progress = progress;
      console.log(JSON.stringify(resumed, null, 2));
    }
    return;
  }
  throw new Error('Unknown bootstrap command.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code ?? 0; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
