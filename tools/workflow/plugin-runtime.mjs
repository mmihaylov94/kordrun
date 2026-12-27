#!/usr/bin/env node
// Explicit project boundary for the user-level plugin. Unconfigured repositories keep the bootstrap behaviour;
// a committed kordrun.config.json is resolved through project-context.mjs (the only loader caller).
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { git, gitBytes, planTask, applyTask, writeTask, taskMetadata } from './start-task.mjs';
import { bindTask, readBindings, normalizeHook, writeEvent, userStoreDir, projectStoreDir, LEGACY_PROJECT_STORE, PROJECT_STORE } from './agent-audit.mjs';
import { openStore, pathKey } from './audit-store.mjs';
import { STORE_ERROR_CODES } from './machine-local.mjs';
import {
  main as record, bindCodexSession, codexCaller, withEvidenceLock, readTaskRecords, outstandingReviewAreas, initializeTask, appendConfigResolution, appendTaskOverride, appendProgressStates, readTaskHistory, latestConfigResolution, openItems,
  workerState, OVERRIDE_EVIDENCE_CHANGED, TASK_LOCKED,
} from './task-record.mjs';
import { main as report } from './audit-report.mjs';
import { main as fingerprint, manifest as manifestOf, checkoutSnapshot, historicalLinkIssue, compareManifests, validateManifest } from './fingerprint.mjs';
import { repositoryTaskFiles, safe, genericTaskPath, validTaskPath, taskRelativePath } from './task-files.mjs';
import { sha256Raw } from './audit-hash.mjs';
import * as auditSync from './audit-sync.mjs';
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

// Configured tasks live at <tasks.root>/<id> (task-files.mjs genericTaskPath); the loader enforces the dated ID and root membership.
const parentOf = taskPath => taskPath.split('/').slice(0, -1).join('/');

// safe() (task-files.mjs) validates every existing path component before reading/writing and rejects dangling links too.
function smallJson(file, limit = 65536) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('Invalid workflow metadata.');
  return JSON.parse(readFileSync(file, 'utf8'));
}
/** Task metadata checks without the branch comparison. Task files come from `files` (the repository or a central tree). */
function readTask(root, taskPath, workflow, files = filesFor(root)) {
  const bootstrapPath = taskPattern.test(taskPath ?? '');
  if (!bootstrapPath && !genericTaskPath(taskPath)) throw new Error('Use docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
  const directory = files.path(taskPath);
  if (!existsSync(directory)) {
    if (files.central) auditSync.requireLocalTask(files, taskPath);
    throw new Error('Task directory ' + taskPath + ' does not exist.');
  }
  const metadata = files.path(taskPath, 'task.json');
  if (!existsSync(metadata)) throw new Error('Task directory ' + taskPath + ' exists without task.json (incomplete initialization); remove it before starting again.');
  const task = smallJson(metadata);
  if (task.runtime !== RUNTIME || task.id !== taskPath.split('/').at(-1)) throw new Error('Not a Kordrun bootstrap task.');
  if (!bootstrapPath && task.configuration?.mode !== 'configured') throw new Error('Use docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
  if (!['feature', 'bug'].includes(task.workflow) || (workflow && task.workflow !== workflow)) throw new Error('Task workflow does not match this entrypoint.');
  return task;
}
const BRANCH_MISMATCH = 'Task branch differs from this checkout; resume on its recorded branch.';
function taskAt(root, taskPath, workflow, files = filesFor(root)) {
  const task = readTask(root, taskPath, workflow, files);
  if (git(root, 'branch', '--show-current') !== task.branch) throw new Error(BRANCH_MISMATCH);
  return task;
}
/** F7 precondition failure: the verify, delivery-context and ci-readiness commands print it as JSON and exit 3. */
export function preconditionError(code, message, details = {}) {
  return Object.assign(new Error(message), { code: 'ERR_KORDRUN_PRECONDITION', precondition: code, details });
}
// Classification only (R3); integrity is verified by the recorder afterwards. Anything unreadable counts as
// configured, so a configured task never degrades silently to the unconfigured path.
function hasConfigEvidence(files, taskPath) {
  const folder = files.path(taskPath, 'config');
  if (!existsSync(folder)) return false;
  try { return readdirSync(folder).some(name => /^[0-9]{3}-resolution\.json$/.test(name)); } catch { return true; }
}
function hasConfigRecords(files, taskPath) {
  const folder = files.path(taskPath, 'records');
  if (!existsSync(folder)) return false;
  for (const name of readdirSync(folder)) {
    if (!/^[0-9]{6}\.json$/.test(name)) continue;
    let stored = null;
    try { stored = smallJson(join(folder, name), 2 * 1024 * 1024); } catch { return true; }
    if (stored?.event?.type === 'config-resolution') return true;
  }
  return false;
}
const isConfiguredTask = (files, taskPath, task) =>
  task.configuration?.mode === 'configured' || hasConfigEvidence(files, taskPath) || hasConfigRecords(files, taskPath);
// Hook path: no record scan. Resolution evidence files exist for every configured or adopted task.
const isConfiguredForHook = (files, taskPath, task) => task.configuration?.mode === 'configured' || hasConfigEvidence(files, taskPath);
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
  if (!detected.present) return { detected, policy: ctx.BOOTSTRAP_POLICY, files: null };
  ctx.requireCommitted(detected, 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const result = ctx.loadProject(root);
  if (!result.ok) throw ctx.diagnosticsError('kordrun.config.json is invalid; nothing was changed.', result);
  // Only this private startup phase can construct the store from an adjacent, validated project load.
  return { detected, policy: ctx.policyFrom(result), files: ctx.auditCentral(result) ? centralFiles(root, result.config) : null };
}

// Task-file root (plan revision 3 section 5.1). Projects that keep their audit in the repository get repositoryTaskFiles(root)
// after one raw read of kordrun.config.json (no loader, no sync store); an opted-in project (version 3, audit.storage
// central) is validated afresh. Identical project bytes do not imply the same index, ignore rules or machine settings.
export function filesFor(root, { create = true } = {}) {
  return resolveFiles(root, auditSync.centralOptInBytes(root), create);
}
function resolveFiles(root, optInBytes, create = true) {
  if (!optInBytes) return repositoryTaskFiles(root);
  const detected = ctx.detectConfig(root);
  if (!detected.tracked || detected.modified) throw preconditionError('config-uncommitted', 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const result = ctx.loadProject(root);
  if (!result.ok) {
    throw Object.assign(ctx.diagnosticsError('kordrun.config.json is invalid; nothing was changed.', result),
      { code: 'ERR_KORDRUN_PRECONDITION', precondition: result.machineLocal ? 'machine-local-invalid' : 'config-invalid', details: { diagnostics: ctx.diagnosticLines(result) } });
  }
  return centralFiles(root, result.config, create);
}
function centralFiles(root, config, create = true) {
  return auditSync.centralTaskFiles(root, { id: config.project.id, tasksRoot: config.tasks.root, repositorySlug: config.repository.slug,
    summary: config.audit?.summary === true }, { create });
}

// Pin follow-on sync/progress to the task store used by this command, not a cached config result.
// The opt-in recheck preserves full validation on changed bytes, including a different fetched
// target. S7 and S9 separately validate the target and real checkout. Sync reads its own settings.
function filesAfterWrite(root, files, initialBytes) {
  const bytes = auditSync.centralOptInBytes(root);
  return bytes && files?.central && initialBytes?.equals(bytes) ? files : resolveFiles(root, bytes);
}
/** Loader task option: the task path, its overrides and, for a central tree, the task-file root. */
const loaderTask = (files, taskPath, overrides) => ({ path: taskPath, overrides, ...(files.central ? { root: files.auditRoot } : {}) });

export function prepare(root) {
  return prepareCheckout(root, projectContext(root));
}
function prepareCheckout(root, { policy, files }) {
  // Opted-in projects (central audit): no scratch folder and no project store in the checkout; scratch lives in the sync store.
  if (files) {
    excludeStores(root);
    return { configured: true, scratch_dir: files.store.scratch, store_dir: null, audit: { storage: 'central' } };
  }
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
function excludeStores(root) {
  const exclude = git(root, 'rev-parse', '--git-path', 'info/exclude');
  const destination = resolve(root, exclude);
  if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) throw new Error('Git exclude file cannot be a link.');
  mkdirSync(dirname(destination), { recursive: true });
  for (const pattern of ['/.kordrun/', '/.dayflow/']) {
    let ignored = false;
    try { git(root, 'check-ignore', '--no-index', pattern.slice(1) + 'kordrun-probe'); ignored = true; } catch (error) { if (error.status !== 1) throw error; }
    if (!ignored) appendFileSync(destination, '\n# Kordrun bootstrap local scratch\n' + pattern + '\n');
  }
}

export function startPortable(options) {
  return startWithFiles(options).started;
}
function startWithFiles({ cwd = process.cwd(), ...options }) {
  const provider = checkProvider(options.provider);
  if (provider === 'codex') codexCaller();
  // S0-S1: read-only checks of the checkout and its configuration.
  const root = rootAt(cwd);
  if (provider === 'claude') requireUnmigratedHooksAbsent(root);
  const context = projectContext(root);
  const { policy, files } = context;
  const initialBytes = files && auditSync.centralOptInBytes(root);
  const artifactFile = join(pluginRoot, 'kordrun-install.json');
  const artifact = existsSync(artifactFile) ? smallJson(artifactFile) : null;
  const launchArguments = { slug: options.slug ?? null, workflow: options.workflow ?? null, branch: options.branch ?? null, base: options.base ?? null };
  // S2-S5: plan (read-only apart from the fetch and remote HEAD update, as before).
  const plan = planTask({
    ...options, cwd: root, launch: false, fetch: false, requiredEntrypoints: [], runtime: RUNTIME,
    runtimeArtifact: artifact ? { version: artifact.version, source_hash: artifact.source_hash } : null,
    policy: policy.configured ? policy : undefined, launchArguments, writeOrder: 'task-json-last', ...(files ? { files } : {}),
    beforeResolve() {
      prepareCheckout(root, context);
      git(root, 'fetch', '--prune', policy.remote);
      git(root, 'remote', 'set-head', policy.remote, '--auto');
      if (policy.configured) return { defaultBase: policy.newTaskBase };
      const defaultBranch = git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD').replace(/^refs\/remotes\/origin\//, '');
      return { defaultBase: 'origin/' + defaultBranch };
    },
  });
  // S6: the target tree decides the mode; a presence difference stops before any worktree or switch.
  if (options.provider) plan.provider = provider;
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
    return { started: { ...result, configuration: NOT_RECORDED } };
  }
  let initialized;
  try {
    // A central task gets its index entry (audit ID) before any task file, and the worktree registration for hooks.
    if (files) { auditSync.ensureTaskIndex(files, plan.taskPath); auditSync.registerWorktree(files); }
    initialized = initializeTask(files ? files.auditRoot : root, plan.taskPath, { taskBytes, prompt: plan.prompt, resolution: target.resolution, warnings: target.warnings, tasksRoot: policy.tasksRoot });
  } catch (error) { throw stopped('writing the task record failed (' + firstLine(error.message) + ')'); }
  // S11: safe summary from resolution.effective; no absolute root.
  const started = { ...result, configuration: ctx.summary({
    status: 'recorded', resolution: target.resolution, warnings: target.warnings, taskPath: plan.taskPath,
    record: initialized.recordPath ?? 'records/' + String(initialized.record.sequence).padStart(6, '0') + '.json',
    evidence: initialized.evidencePath ?? initialized.record.event.resolution_path,
    installedProfiles: providerProfiles(provider),
  }), ...(files ? { audit: auditSync.auditView(files, plan.taskPath) } : {}) };
  return { started, files, initialBytes };
}
function enforcedDifferences(checkout, target) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const fields = [['repository.remote', 'remote'], ['repository.default_branch', 'defaultBranch'], ['repository.protected_branches', 'protectedBranches'],
    ['tasks.new_task.base', 'newTaskBase'], ['tasks.branch_prefixes', 'prefixes'], ['tasks.root', 'tasksRoot'], ['tasks.scratch_dir', 'scratchDir'], ['project.id', 'projectId']];
  return fields.filter(([, key]) => !same(checkout[key], target[key])).map(([label]) => label);
}

/** Overrides for re-resolution; a changed instruction file of a recorded override is the override-evidence-changed precondition. */
function overridesFor(root, taskPath, task, files = filesFor(root)) {
  try { return ctx.taskOverrides(files.auditRoot, taskPath, task); } catch (error) {
    if (error?.code === OVERRIDE_EVIDENCE_CHANGED) throw preconditionError('override-evidence-changed', scrubRoot(root, error.message));
    throw error;
  }
}

/** R4 steps 1-4 for a configured task: committed, valid configuration and immutable task identity. */
// Failures are precondition errors (same messages as before) so the step 5 consumers can map them to exit 3.
function verifyConfigured(root, taskPath, task, { checkRoot = false, files = filesFor(root) } = {}) {
  const detected = ctx.detectConfig(root);
  if (!detected.present) {
    throw preconditionError('config-missing', 'task was initialized with configuration; ' + ctx.CONFIG_FILE + ' is missing on ' + task.branch + '; restore the committed file. A configured task never resumes unconfigured.');
  }
  if (!detected.tracked || detected.modified) throw preconditionError('config-uncommitted', 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  // Launch arguments plus every recorded user-instruction override, in record order (their instruction files are verified).
  const current = ctx.loadProject(root, { task: loaderTask(files, taskPath, overridesFor(root, taskPath, task, files)) });
  if (!current.ok) {
    // A machine-local resolver failure (environment variables, flags, the machine file) is its own precondition code.
    throw Object.assign(ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current),
      { code: 'ERR_KORDRUN_PRECONDITION', precondition: current.machineLocal ? 'machine-local-invalid' : 'config-invalid', details: { diagnostics: ctx.diagnosticLines(current) } });
  }
  const tasksRoot = current.config.tasks.root;
  if (checkRoot && parentOf(taskPath) !== tasksRoot) throw preconditionError('outside-tasks-root', OUTSIDE_ROOT);
  // The earlier override scan precedes task-aware resolution. Read again at the resolved root,
  // once for both the records and their history. The recorder still validates afresh under its lock.
  const { records, history } = readTaskHistory(files.auditRoot, taskPath, { tasksRoot });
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
export function taskConfiguration(root, taskPath, { allowBranchMismatch = false, files = filesFor(root) } = {}) {
  let task;
  try { task = readTask(root, taskPath, undefined, files); } catch (error) {
    if (error.code === PRECONDITION) throw error;
    throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message)));
  }
  const current_branch = tryGit(root, 'branch', '--show-current') || null;
  const branch_matches = current_branch === task.branch;
  if (!branch_matches && !allowBranchMismatch) {
    throw preconditionError('task-branch-mismatch', BRANCH_MISMATCH, { recorded_branch: task.branch, current_branch });
  }
  const base = { task, taskPath, current_branch, branch_matches };
  let configured;
  try { configured = isConfiguredTask(files, taskPath, task); } catch (error) { throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message))); }
  if (!configured) {
    if (ctx.detectConfig(root).present) throw preconditionError('config-not-adopted', 'configuration not adopted for this task; run runtime resume ' + taskPath + ' first');
    return { configured: false, state: 'bootstrap', ...base, tasksRoot: ctx.BOOTSTRAP_POLICY.tasksRoot, policy: ctx.BOOTSTRAP_POLICY };
  }
  let verified;
  try { verified = verifyConfigured(root, taskPath, task, { checkRoot: true, files }); } catch (error) {
    if (error.code === PRECONDITION) throw error;
    throw preconditionError('task-invalid', scrubRoot(root, firstLine(error.message)));
  }
  const { current, tasksRoot, history: resolutions, records } = verified;
  const history = resolutions.map(entry => ({ sequence: entry.sequence, resolution_path: entry.event.resolution_path,
    evidence_sha256: records[entry.sequence - 1].evidence.sha256, resolution: entry.resolution }));
  const latest = history.at(-1);
  const changed = ctx.changedSources(latest.resolution, current.resolution);
  const readyEvidence = records.filter(({ event }) => event.type === 'delivery' && event.state === 'ready' && event.verification_sha256)
    .map(({ event }) => ({ sha: event.verification_sha256, head: event.head_sha }));
  return { configured: true, state: changed.length ? 'changed-unresolved' : 'current', changed_sources: changed, ...base, tasksRoot,
    ...(readyEvidence.length ? { readyEvidence } : {}),
    platform: ctx.platform(), config: current.config, resolution: current.resolution, warnings: current.warnings, policy: ctx.policyFrom(current), latest, history };
}

/**
 * Earlier tasks recorded on the same branch with their latest open items (carried gates). Scans <tasksRoot>/* and
 * docs/tasks. A task.json that cannot be parsed, or a task directory that is a link, cannot be attributed to a branch
 * and is returned as { task, unreadable: true, error } whatever its branch; an earlier same-branch audit that cannot be
 * read is returned the same way. Either must still be settled.
 */
export function listBranchTasks(root, { branch, tasksRoot = 'docs/tasks', exclude = null, files = filesFor(root) } = {}) {
  const found = [];
  for (const parent of new Set([tasksRoot, 'docs/tasks'])) {
    let folder;
    try { folder = safe(files.auditRoot, parent); if (!existsSync(folder) || !lstatSync(folder).isDirectory()) continue; } catch { continue; }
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
        const items = openItems(files.auditRoot, taskPath, { tasksRoot: parent });
        found.push({ task: taskPath, open_items: items.items, reconciled: items.reconciled, source: items.source, sequence: items.sequence, unreadable: false });
      } catch (error) {
        found.push({ task: taskPath, unreadable: true, error: scrubRoot(root, firstLine(error.message)) });
      }
    }
  }
  return found;
}

// Task-file helpers (task-files.mjs), bound to this checkout's task-file root: the repository, or the central tree of an
// opted-in project. Kept as exports with their previous (root, taskPath, …) signatures.
/** Bytes of one regular file inside the task directory; links, junctions and paths leaving the task are refused. */
export const readTaskFile = (root, taskPath, rel, options) => filesFor(root).read(taskPath, rel, options);
function mutateTaskFile(files, taskPath, operation, ...args) {
  return withEvidenceLock(files.auditRoot, taskPath, parentOf(taskPath), () => files[operation](taskPath, ...args));
}
/** Write one file inside the task directory (temporary sibling, then link or rename into place). */
export const writeTaskFile = (root, taskPath, rel, data, options) => mutateTaskFile(filesFor(root), taskPath, 'write', rel, data, options);
/** Exclusive creation of one file inside the task directory (verify run admission lock). */
export const createTaskFile = (root, taskPath, rel, data) => mutateTaskFile(filesFor(root), taskPath, 'create', rel, data);
/** Remove one regular file inside the task directory; false when it does not exist. */
export const removeTaskFile = (root, taskPath, rel) => mutateTaskFile(filesFor(root), taskPath, 'remove', rel);
/** Rename one regular file inside the task directory. */
export const moveTaskFile = (root, taskPath, from, to) => mutateTaskFile(filesFor(root), taskPath, 'move', from, to);
/** Create one directory inside the task directory (parents created as needed). */
export const makeTaskDir = (root, taskPath, rel, options) => mutateTaskFile(filesFor(root), taskPath, 'mkdir', rel, options);
/** Entry names of one directory inside the task directory ([] when it does not exist). */
export const listTaskDir = (root, taskPath, rel) => filesFor(root).list(taskPath, rel);
/** True only for an existing regular file inside the task directory. */
export const taskFileExists = (root, taskPath, rel) => filesFor(root).exists(taskPath, rel);
/** bind/record: a configured task must be resolved by resume after any configuration change. */
function taskContext(root, taskPath, workflow, files = filesFor(root)) {
  const task = taskAt(root, taskPath, workflow, files);
  if (!isConfiguredTask(files, taskPath, task)) return { task, tasksRoot: ctx.BOOTSTRAP_POLICY.tasksRoot };
  const { current, tasksRoot, latest } = verifyConfigured(root, taskPath, task, { files });
  if (ctx.changedSources(latest.resolution, current.resolution).length) throw new Error(CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first');
  return { task, tasksRoot };
}

export function resumePortable(root, taskPath, workflow, files = filesFor(root), provider = 'claude') {
  const task = taskAt(root, taskPath, workflow, files);
  const notes = task.launch_arguments ? [] : [NO_LAUNCH_ARGUMENTS];
  const profiles = () => providerProfiles(provider);
  if (isConfiguredTask(files, taskPath, task)) {
    // R4: re-resolve; append only when the project file or the shared label changed.
    const { current, tasksRoot, latest, records } = verifyConfigured(root, taskPath, task, { files });
    requireProvider(task, files, taskPath, provider, records);
    // A pre-provider task keeps its original task.json even after explicit adoption.
    const resolution = provider === 'codex' && !current.resolution.explicit_profiles
      ? { ...current.resolution, explicit_profiles: ctx.projectProfiles(root, current.resolution) } : current.resolution;
    const changed = ctx.changedSources(latest.resolution, current.resolution);
    if (!changed.length) {
      return { ...task, configuration: ctx.summary({ status: 'unchanged', resolution, warnings: current.warnings, latest, notes, taskPath,
        record: 'records/' + String(latest.sequence).padStart(6, '0') + '.json', evidence: latest.event.resolution_path, installedProfiles: profiles() }) };
    }
    const appended = appendConfigResolution(files.auditRoot, taskPath, { phase: 'resume', resolution, warnings: current.warnings,
      changedSources: changed, note: CHANGED_NOTE, adoptLegacy: false, tasksRoot });
    return { ...task, configuration: ctx.summary({ status: 'appended', resolution, warnings: current.warnings, latest, notes: [CHANGED_NOTE, ...setAsideNote(appended), ...notes],
      taskPath, record: 'records/' + String(appended.record.sequence).padStart(6, '0') + '.json', evidence: appended.evidencePath ?? appended.record.event.resolution_path,
      changedSources: changed, installedProfiles: profiles() }) };
  }
  requireProvider(task, files, taskPath, provider);
  const detected = ctx.detectConfig(root);
  if (!detected.present) {
    // R5: unconfigured history stays as it is.
    readTaskRecords(files.auditRoot, taskPath);
    return { ...task, configuration: NOT_RECORDED };
  }
  // R6 (C2): adopt from this resume onward; the earlier period stays "configuration not recorded".
  ctx.requireCommitted(detected, 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const current = ctx.loadProject(root, { task: loaderTask(files, taskPath, overridesFor(root, taskPath, task, files)) });
  if (!current.ok) throw ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current);
  const tasksRoot = current.config.tasks.root;
  readTaskRecords(files.auditRoot, taskPath, { tasksRoot });
  const adopted = appendConfigResolution(files.auditRoot, taskPath, { phase: 'resume', resolution: current.resolution, warnings: current.warnings,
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

function checkProvider(name = 'claude') {
  if (name !== 'codex' && name !== 'claude') throw new Error('Unsupported provider. Choose codex or claude explicitly.');
  return name;
}
const providerProfiles = provider => provider === 'codex' ? { provider } : ctx.installedProfiles(agentsDirectory());
function currentSession(files, taskPath, records = readTaskRecords(files.auditRoot, taskPath, { tasksRoot: parentOf(taskPath) })) {
  return records.findLast(r => r.event.type === 'provider-session')?.event.session_id ?? null;
}
function requireProvider(task, files, taskPath, provider, records) {
  const recorded = task.provider ?? (currentSession(files, taskPath, records) ? 'codex' : 'claude');
  if (checkProvider(provider) !== recorded) throw new Error('Provider mismatch. This task requires ' + recorded + '.');
}
function codexSession(files, taskPath) {
  const session = currentSession(files, taskPath);
  const task = readTask(files.repoRoot, taskPath, undefined, files);
  checkProvider(task.provider);
  if (!session && task.provider !== 'codex') return null;
  if (session !== codexCaller()) {
    throw new Error('Bind the current Codex session before dispatch.');
  }
  return session;
}
function bindCodex(root, taskPath, actual, adopt, files) {
  const task = taskAt(root, taskPath, undefined, files);
  // A fresh thread must be able to bind before resume can append changed configuration.
  const tasksRoot = isConfiguredTask(files, taskPath, task)
    ? verifyConfigured(root, taskPath, task, { files, checkRoot: true }).tasksRoot : ctx.BOOTSTRAP_POLICY.tasksRoot;
  const session = codexCaller();
  if (!actual || session !== 'codex.' + actual) throw new Error('Supply the actual Codex thread ID.');
  const storeDir = files.central ? null : projectStoreDir(root).dir;
  const binding = bindCodexSession(files.auditRoot, taskPath, { tasksRoot, workflow: task.workflow, session, adopt,
    bind(records, previous) {
      if (adopt && !previous) {
        const bindings = files.central ? auditSync.bindingsFor(files, taskPath)
          : readBindings(root, { storeDir }).filter(b => b.task_path === taskPath).map(b => b.session_id);
        if (task.provider || task.session_id || bindings.some(id => id !== session) ||
            records.some(r => ['dispatch', 'delivery', 'follow-up'].includes(r.event.type))) {
          throw new Error('Cannot adopt a task that already has a provider, binding or worker history.');
        }
      } else requireProvider(task, files, taskPath, 'codex', records);
      // Do not open or register a session in the Claude collector. Retrying completes an interrupted bind.
      return files.central ? auditSync.bindCentral(files, taskPath, session) : bindTask(root, taskPath, session, { tasksRoot, storeDir });
    } });
  return { ...binding, provider: 'codex', token_capture: 'unknown' };
}
function existingStore() {
  const dir = userStoreDir();
  return dir && existsSync(dir) ? openStore(dir, { create: false }) : null;
}
export function bindPortable(root, taskPath, session, { store = existingStore(), files = filesFor(root) } = {}) {
  const { tasksRoot, task } = taskContext(root, taskPath, undefined, files);
  requireProvider(task, files, taskPath, 'claude');
  if (session?.startsWith('codex.')) throw new Error('Reserved Codex session namespace.');
  // An unassigned bootstrap can be adopted between taskContext and local binding.
  return withEvidenceLock(files.auditRoot, taskPath, tasksRoot, codex => {
    if (codex) throw new Error('Provider mismatch. This task requires codex.');
    return bindClaude(root, taskPath, session, tasksRoot, store, files);
  });
}
function bindClaude(root, taskPath, session, tasksRoot, store, files) {
  requireUnmigratedHooksAbsent(root);
  prepare(root);
  const previous = store?.sessionRecord(session);
  if (previous && pathKey(previous.worktree_root) !== pathKey(root)) throw new Error('Session belongs to a different worktree.');
  // Validate local binding before registering. No new store, service or telemetry settings are created. An opted-in project
  // binds in the sync store (bindings/ and the worktree registration); the checkout gets nothing.
  const binding = files.central ? auditSync.bindCentral(files, taskPath, session) : bindTask(root, taskPath, session, { tasksRoot, storeDir: projectStoreDir(root).dir });
  if (store) {
    store.registerProject(root);
    store.registerSession({ sessionId: session, worktreeRoot: root, source: 'bind' });
  }
  return { ...binding, token_capture: store ? 'registered; arrival not proven' : 'unavailable; no existing collector store' };
}
// Configured model provenance: the latest verified config-resolution record, or null. The hook never runs the loader.
function recordedProfile(files, taskPath, role) {
  try {
    const profile = latestConfigResolution(files.auditRoot, taskPath, { tasksRoot: parentOf(taskPath) })?.resolution?.configured_profiles?.[role];
    return { model: typeof profile?.model === 'string' ? profile.model : null, effort: typeof profile?.effort === 'string' ? profile.effort : null };
  } catch { return { model: null, effort: null }; }
}
/**
 * Hook mapping for a project agent type in a configured task (plan revision 2 section 3.4, M3): a specialist declared for exactly
 * one role in the latest resolution gets that role's recorded profile; any other type (several roles, undeclared) gets null, and
 * the report's hook-time configured values note applies. Reads the recorded resolution only (no loader on the hook path).
 */
function specialistProfile(files, taskPath, agentType) {
  try {
    const resolution = latestConfigResolution(files.auditRoot, taskPath, { tasksRoot: parentOf(taskPath) })?.resolution;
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
  if (typeof payload?.session_id === 'string' && payload.session_id.startsWith('codex.')) return false;
  let binding = readBindings(root, { storeDir }).find(item => item.session_id === payload?.session_id);
  let files = repositoryTaskFiles(root);
  if (!binding) {
    // Opted-in projects bind in the sync store: the worktree registration and the session binding, no configuration load.
    // A checkout that did not opt in (raw committed configuration check) stays silent and cheap, exactly as before: central
    // settings are never resolved for it, so their errors cannot reach it.
    if (!auditSync.centralOptInBytes(root)) return false;
    const central = auditSync.centralBindingFor(root, payload?.session_id);
    if (!central) return false;
    ({ files, binding } = central);
  }
  if (hasLegacyHooks(root)) return false;
  if (!validTaskPath(binding.task_path)) throw new Error('Invalid task binding.');
  const metadata = smallJson(files.path(binding.task_path, 'task.json'));
  if (metadata?.runtime !== RUNTIME) {
    // A genuine legacy task (no runtime marker) bound by its own workflow: captured exactly as the legacy hook wrote it,
    // with configured_* from .claude/agents/<type>.md (normalizeHook). Other runtimes are not ours to capture.
    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata) || Object.hasOwn(metadata, 'runtime')) return false;
    const event = normalizeHook(root, payload);
    if (!event) return false;
    deliverEvent(root, event, storeDir, store, files);
    return true;
  }
  const task = taskAt(root, binding.task_path, undefined, files);
  const event = normalizeHook(root, payload);
  if (!event) return false;
  if (event.agent_type?.startsWith('kordrun:')) {
    const role = event.agent_type.slice('kordrun:'.length);
    if (roles.has(role)) {
      let configured;
      try { configured = isConfiguredForHook(files, binding.task_path, task); } catch { configured = true; }
      if (configured) {
        const profile = recordedProfile(files, binding.task_path, role);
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
    try { configured = isConfiguredForHook(files, binding.task_path, task); } catch { configured = true; }
    if (configured) {
      const profile = specialistProfile(files, binding.task_path, event.agent_type);
      event.configured_model = profile.model;
      event.configured_effort = profile.effort;
    }
  }
  deliverEvent(root, event, storeDir, store, files);
  return true;
}
/**
 * The registered user store when the project is known there, otherwise the checkout store (projectStoreDir); a central
 * (opted-in) task without a registered user store appends to the sync store's capture/ instead of the checkout.
 */
function deliverEvent(root, event, storeDir, store, files = null) {
  let target = store;
  if (target === undefined) {
    // Coded store/environment conflicts propagate; only uncoded open failures fall back to the checkout store.
    try { target = existingStore(); } catch (error) { if (storeFailure(error)) throw error; target = null; }
  }
  if (target?.projectFor(root)) {
    target.registerSession({ sessionId: event.session_id, worktreeRoot: root, source: 'hook' });
    target.writeEvent(event);
  } else if (files?.central) auditSync.appendCapture(files, event);
  else writeEvent(root, event, { storeDir });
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
// Called only inside the recorder's task lock. Use the same non-audit content
// manifest as verification plus Git executable bits, which can differ from
// filesystem modes when core.filemode is false.
function codexReview(root, taskPath, tasksRoot, checkEvidenceSync) {
  return {
    reviewFingerprint(readyHeads = []) {
      const { manifest, executable } = checkoutSnapshot(root, { exclude: tasksRoot });
      for (const head of readyHeads) {
        const issue = historicalLinkIssue(root, head, manifest);
        if (issue) throw new Error('Ready requires independent Codex review of the final content. ' + issue);
      }
      return sha256Raw(Buffer.from(JSON.stringify([manifest.fingerprint, executable])));
    },
    checkReady(event) {
      const configuration = taskConfiguration(root, taskPath);
      if (configuration.state === 'changed-unresolved') throw new Error('Resume before verifying the reviewed delivery.');
      let verified = null;
      if (configuration.config?.verification?.rules?.length || configuration.config?.manual_acceptance?.length || event.verification_path) {
        if (!event.verification_path) throw new Error('Ready requires verification_path for the reviewed content.');
        const { exitCode, output } = checkEvidenceSync(taskPath, event.verification_path, consumerDeps(root), { configuration });
        if (exitCode !== 0 || output.status !== 'current' || output.pending.manual.length || output.pending.review_only.length) {
          throw new Error('Ready requires current successful verification with no pending acceptance. Run verify check.');
        }
        verified = output.evidence_sha256;
      }
      if (git(root, 'rev-parse', 'HEAD') !== event.head_sha ||
          git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':(exclude,literal)' + tasksRoot)) {
        throw new Error('Ready requires a matching local HEAD and clean reviewed content outside the audit directory.');
      }
      return verified;
    },
  };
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
export function consumerDeps(root, cwd = root, command = null, files = filesFor(root)) {
  // deps.root stays the repository (Git, command working directory, manifests); task files use the task-file root.
  const deps = {
    root, cwd, git, gitBytes, preconditionError, files,
    taskConfiguration: (repoRoot, taskPath, options = {}) => taskConfiguration(repoRoot, taskPath, { ...options, files }),
    listBranchTasks: (repoRoot, options = {}) => listBranchTasks(repoRoot, { ...options, files }),
    readTaskRecords: (taskPath, options) => readTaskRecords(files.auditRoot, taskPath, options), workerState,
    // Follow-up F001 RF3: the recorder's review coverage rule (the ready gate and status.md), for verify stats.
    reviewOutstanding: records => outstandingReviewAreas(records),
    ...(command === 'dispatch-profile' ? { installedProfiles: ctx.installedProfiles(agentsDirectory()), env: process.env } : {}),
    // Live project agent and skill checks (routing.mjs, detectConfig git pattern) for dispatch-profile --agent and runtime routing.
    ...(command === 'dispatch-profile' || command === 'routing' ? {
      codexSession: taskPath => codexSession(files, taskPath), explicitProfiles: resolution => ctx.projectProfiles(root, resolution),
      inspectAgent: name => routing.inspectAgentDefinition(root, name, git),
      inspectSkill: name => routing.inspectSkill(root, name, git),
      scanSkills: () => routing.scanSkills(root, git),
    } : {}),
    readTaskFile: (taskPath, rel, options) => files.read(taskPath, rel, options),
    taskFileExists: (taskPath, rel) => files.exists(taskPath, rel),
    writeTaskFile: (taskPath, rel, data, options) => mutateTaskFile(files, taskPath, 'write', rel, data, options),
    // Admission markers only. The runner must still release its lock after a rebind.
    createTaskFile: (taskPath, rel, data) => files.create(taskPath, rel, data),
    removeTaskFile: (taskPath, rel) => files.remove(taskPath, rel),
    moveTaskFile: (taskPath, from, to) => files.move(taskPath, from, to),
    makeTaskDir: (taskPath, rel, options) => mutateTaskFile(files, taskPath, 'mkdir', rel, options),
    listTaskDir: (taskPath, rel) => files.list(taskPath, rel),
    // A bounded regular input file named relative to the working directory (ci wait --gates).
    readInputFile: (file, { maxBytes = 1024 * 1024 } = {}) => {
      const path = resolve(cwd, file), stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw Object.assign(new Error('not a regular file'), { code: 'not-regular-file' });
      if (stat.size > maxBytes) throw Object.assign(new Error('too large'), { code: 'too-large' });
      return readFileSync(path);
    },
    manifest: ({ exclude } = {}) => manifestOf(root, { exclude: exclude ?? fingerprintExclude(root) }),
    historicalLinkIssue: (head, manifest) => historicalLinkIssue(root, head, manifest),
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
/**
 * exclusive_group resource locks (issue #22): <git-dir of this worktree>/kordrun/resource-locks. Linked worktrees have their
 * own git directory, so their locks are independent; tasks that share one checkout share its locks. null outside Git.
 */
function resourceLockDir(root) {
  try { return join(git(root, 'rev-parse', '--absolute-git-dir'), 'kordrun', 'resource-locks'); } catch { return null; }
}
/**
 * The recorder's verify-run liveness view (issue #22 writer gate): task-relative list/read through the task-file root and
 * process-runner's processAlive. The recorder refuses a writer dispatch while a verify run of the task is active.
 */
async function verifyLiveness(files, taskPath) {
  const runner = await import('./process-runner.mjs');
  return {
    list: rel => files.list(taskPath, rel),
    read: rel => files.read(taskPath, rel, { maxBytes: 256 * 1024 }),
    alive: (pid, options) => runner.processAlive(pid, options),
  };
}
/**
 * The recorder's writer-dispatch admission (follow-up F001 RF2): the verify run admission lock of the task, taken through the
 * task-file root (repository or central audit tree) for a new writer dispatch. A live holder beyond the short wait refuses
 * with verify-run-admission (exit 1, nothing written); a dead holder is recovered like verify run recovers it.
 */
async function writerAdmission(files, taskPath) {
  const [runner, verifyRun] = await Promise.all([import('./process-runner.mjs'), import('./verify-run.mjs')]);
  const deps = {
    createTaskFile: (tp, rel, data) => files.create(tp, rel, data), removeTaskFile: (tp, rel) => files.remove(tp, rel),
    moveTaskFile: (tp, from, to) => files.move(tp, from, to), makeTaskDir: (tp, rel, options) => files.mkdir(tp, rel, options),
    taskFileExists: (tp, rel) => files.exists(tp, rel), readTaskFile: (tp, rel, options) => files.read(tp, rel, options),
    processAlive: (pid, options) => runner.processAlive(pid, options),
  };
  return {
    acquire() {
      const result = verifyRun.acquireAdmissionSync(deps, taskPath, process.pid);
      if (result.token) return result.token;
      throw new Error('verify-run-admission: a verify run of this task (process ' + (result.refused.holder_pid ?? 'unknown') +
        ') is being admitted; record writer dispatches after it publishes its evidence, or dispatch READ ONLY. Nothing was written.');
    },
    owns: token => verifyRun.ownsAdmission(deps, taskPath, token),
    release: token => verifyRun.releaseAdmission(deps, taskPath, token),
  };
}
/**
 * TEST-ONLY recorder hold (follow-up F001 RF2 regression); undefined, and so inert, unless KORDRUN_TEST_RECORD_HOLD names a
 * file path (relative paths resolve against the working directory). When set, record writes `<path>.<pid>.reached` after every
 * check and the writer-dispatch admission, immediately before the first record file is written, then polls (synchronously)
 * about every 50 ms until `<path>` exists, for at most 60 s, and continues either way.
 */
function testRecordHold(cwd) {
  const value = process.env.KORDRUN_TEST_RECORD_HOLD;
  if (!value) return undefined;
  const release = resolve(cwd, value);
  return () => {
    writeFileSync(release + '.' + process.pid + '.reached', String(process.pid), 'utf8');
    const deadline = Date.now() + 60_000;
    while (!existsSync(release) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  };
}
async function consumer(command, args, root, cwd) {
  try {
    const verifying = command === 'verify' && args[0] === 'run';
    function dependencies() {
      const deps = consumerDeps(root, cwd, command, filesFor(root, { create: !verifying }));
      if (verifying || (command === 'verify' && args[0] === 'focused') || (command === 'ci' && args[0] === 'wait')) {
        // Check before starting a process, then recheck under lock at each evidence write.
        const configure = deps.taskConfiguration;
        deps.taskConfiguration = (repo, taskPath, options) => {
          const result = configure(repo, taskPath, options);
          codexSession(deps.files, taskPath);
          return result;
        };
      }
      return deps;
    }
    // Parse verify run options before resolving the project or opening any store.
    const deps = verifying ? null : dependencies();
    let result;
    // verify run and ci wait are the only commands that start processes, through process-runner.mjs (imported only here).
    if (verifying) {
      const runner = await import('./process-runner.mjs');
      let files;
      result = await (await import('./verify-run.mjs')).verifyRunMain(args.slice(1), () => {
        const runDeps = dependencies();
        files = runDeps.files;
        return { ...runDeps, runLine: runner.runLine, resolveShell: shell => runner.resolveShell(shell),
          processAlive: (pid, options) => runner.processAlive(pid, options), admissionHold: testAdmissionHold(cwd),
          publishHold: testAdmissionHold(cwd, 'KORDRUN_TEST_VERIFY_PUBLISH_HOLD'), resourceLockDir: resourceLockDir(root) };
      });
      if (result.sync) {
        const sync = await autoSyncFor(files, result.sync);
        if (sync) result.output = { ...result.output, audit_sync: sync };
      }
    } else if (command === 'verify' && args[0] === 'focused') {
      // verify focused (issue #22): one configured command under its exclusive_group lock; never evidence, never a gate.
      const runner = await import('./process-runner.mjs');
      const { makeScrubber, scrubStream } = await import('./verify-run.mjs');
      result = await (await import('./verify-coordination.mjs')).verifyFocusedMain(args.slice(1), { ...deps, runLine: runner.runLine, resolveShell: shell => runner.resolveShell(shell),
        processAlive: (pid, options) => runner.processAlive(pid, options), resourceLockDir: resourceLockDir(root), makeScrubber, scrubStream });
    } else if (command === 'verify' && args[0] === 'stats') {
      result = await (await import('./verify-coordination.mjs')).verifyStatsMain(args.slice(1), deps);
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
    const files = filesFor(root);
    const configuration = taskConfiguration(root, taskPath, { files });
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
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(files.read(taskPath, rel, { maxBytes: 1024 * 1024 })); } catch { return evidenceProblem(); }
    if (!content.replaceAll('\r\n', '\n').includes(input.quote.replaceAll('\r\n', '\n'))) {
      return invalid('override-quote-not-found', 'the quote does not occur verbatim in ' + rel + ' (compared after CRLF to LF normalization)', '/quote');
    }
    // Dry run with every existing override plus the new one; nothing is written when the loader rejects it.
    const entry = { pointer: input.pointer, value: input.value, source: 'user-instruction', evidence: taskPath + '/' + rel };
    const result = ctx.loadProject(root, { task: loaderTask(files, taskPath, [...overridesFor(root, taskPath, configuration.task, files), entry]) });
    if (!result.ok) return print({ diagnostics: result.diagnostics.map(item => ({ code: item.code, pointer: item.pointer ?? '', message: scrubRoot(root, item.message) })) }, 1);
    // The newest entry is always the last applied task-layer entry (the loader normalizes its pointer).
    const pointer = result.resolution.applied_overrides.filter(item => item.layer === 'task').at(-1)?.pointer ?? input.pointer;
    const installed = providerProfiles(configuration.task.provider ?? (currentSession(files, taskPath) ? 'codex' : 'claude'));
    const resolution = installed.provider === 'codex' && !result.resolution.explicit_profiles
      ? { ...result.resolution, explicit_profiles: ctx.projectProfiles(root, result.resolution) } : result.resolution;
    const appended = appendTaskOverride(files.auditRoot, taskPath, { override: { pointer, value: input.value, evidence_path: rel, quote: input.quote },
      resolution, warnings: result.warnings, tasksRoot: configuration.tasksRoot });
    const view = ctx.summary({ resolution, warnings: result.warnings, installedProfiles: installed, status: 'override', taskPath });
    // Minor 5 / C3: a cap below the installed definition's maxTurns blocks that role (PR #9 rule, unchanged).
    const blocked = ctx.ROLES.filter(role => view.profiles[role].diagnostics.some(item => item.severity === 'error' && item.field === 'max_turns'))
      .map(role => ({ role, cap: result.resolution.effective.profiles?.effective?.[role]?.max_turns ?? null, installed_max_turns: installed[role]?.max_turns ?? null }));
    const name = sequence => taskPath + '/records/' + String(sequence).padStart(6, '0') + '.json';
    const auditSyncField = await autoSyncFor(files, taskPath);
    return print({ ...(auditSyncField ? { audit_sync: auditSyncField } : {}), ok: true, override_id: appended.overrideRecord.event.override_id, record: name(appended.overrideRecord.sequence),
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
async function collectorObservations(root, taskPath, files = repositoryTaskFiles(root)) {
  try {
    if (readTask(root, taskPath, undefined, files).provider === 'codex' || currentSession(files, taskPath)) {
      return { status: 'unavailable', observations: [], warnings: ['Codex telemetry is unknown. Progress uses task records only.'] };
    }
    if (files.central) return centralObservations(files, taskPath);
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
/** Observations of a central task: its bound sessions in the sync store, events from the user store and capture/. */
function centralObservations(files, taskPath) {
  const { events, bindings } = auditSync.centralSources(files, taskPath);
  if (!bindings.length) return { status: 'unbound', observations: [], warnings: [] };
  const sessions = new Set(bindings.map(binding => binding.session_id));
  const observations = [];
  for (const event of events) {
    if (!sessions.has(event?.session_id) || !Number.isFinite(Date.parse(event.timestamp))) continue;
    const kind = event.kind === 'api_request' ? 'api_request' : event.kind === 'hook' && COLLECTOR_HOOKS.has(event.event) ? event.event : null;
    if (!kind) continue;
    observations.push({ at: new Date(Date.parse(event.timestamp)).toISOString(), source: 'collector', kind,
      timestamp_source: event.timestamp_source === 'event' ? 'event' : 'received', sequence: null });
  }
  return { status: 'available', observations, warnings: [] };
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
    const files = filesFor(root);
    const configuration = taskConfiguration(root, taskPath, { files });
    if (recordMode && configuration.configured && configuration.state === 'changed-unresolved') {
      throw preconditionError('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first', { changed_sources: [...configuration.changed_sources] });
    }
    const settings = progressSettings(configuration.configured ? configuration.latest.resolution.effective : null);
    const progress = await import('./progress.mjs');
    const collector = await collectorObservations(root, taskPath, files);
    let result, appended = [], staleLock = null;
    if (!recordMode) result = evaluateProgress(progress, readTaskRecords(files.auditRoot, taskPath, { tasksRoot: configuration.tasksRoot }), settings, collector, nowMs ?? Date.now());
    else {
      const written = appendProgressStates(files.auditRoot, taskPath, records => {
        result = evaluateProgress(progress, records, settings, collector, Date.now(), { recording: true });
        return result.events;
      }, { tasksRoot: configuration.tasksRoot });
      appended = written.appended; staleLock = written.staleLock ?? null;
    }
    const { live, current } = result;
    const auditSyncField = recordMode ? await autoSyncFor(files, taskPath) : null;
    print({ ...(auditSyncField ? { audit_sync: auditSyncField } : {}), ok: true, evaluated_at: result.now, state: live.state, previous_recorded_state: result.previous,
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
async function resumeProgress(root, taskPath, files = filesFor(root)) {
  const tasksRoot = parentOf(taskPath);
  let records;
  try { records = readTaskRecords(files.auditRoot, taskPath, { tasksRoot }); } catch { return null; }
  if (!records.some(item => PROGRESS_TYPES.has(item.event.type))) return null;
  try {
    const settings = progressSettings(latestConfigResolution(files.auditRoot, taskPath, { tasksRoot })?.resolution?.effective ?? null);
    const progress = await import('./progress.mjs');
    const collector = await collectorObservations(root, taskPath, files);
    let result;
    const written = appendProgressStates(files.auditRoot, taskPath, locked => {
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

/**
 * Bounded automatic sync after a write of an opted-in task (2 s connect, 10 s total, backoff respected). Never throws and never
 * changes the exit code; null for projects that keep their audit in the repository.
 */
async function autoSyncFor(files, taskPath) {
  if (!files?.central || typeof taskPath !== 'string') return null;
  return auditSync.autoSync(files, taskPath.replaceAll('\\', '/').replace(/\/+$/, ''));
}
const AUDIT_PRECONDITIONS = new Set([auditSync.TASK_NOT_LOCAL, auditSync.SYNC_UNAVAILABLE, auditSync.CENTRAL_INVALID]);
/** The stderr line `record` prints for an opted-in task after its automatic sync (stdout stays unchanged). */
function syncLine(sync) {
  const pending = sync.pending ? ' (pending: ' + sync.pending.documents + ' documents, ' + sync.pending.requests + ' requests, ' + sync.pending.outbox + ' batches)' : '';
  return 'Kordrun audit sync: ' + sync.status + pending + '\n';
}
/** record for an opted-in task: the automatic sync (stderr line) and, after outcome records with audit.summary, the summary. */
async function afterCentralRecord(files, taskPath, before) {
  if (files.project.summary) {
    try {
      const records = readTaskRecords(files.auditRoot, taskPath, { tasksRoot: parentOf(taskPath) });
      if (records.slice(before).some(record => record.event.type === 'outcome')) auditSync.writeSummary(files, taskPath);
    } catch { /* the summary never fails the record */ }
  }
  const sync = await autoSyncFor(files, taskPath);
  if (sync) process.stderr.write(syncLine(sync));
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
    console.log('start, resume and bind accept --provider claude|codex (legacy default claude). Codex requires explicit selection and a real thread ID at bind.');
    console.log('bind --provider codex --adopt-codex is only for an unassigned bootstrap task with no prior binding or dispatch.');
    console.log('resume <task-dir> [--workflow feature|bug] | bind <task-dir> --session <actual-id> | record <task-dir> --input <event.json> | report <task-dir> | fingerprint [--manifest]');
    console.log('usage <task-dir> [--capture | --reconcile] (Codex central audit only, default reads saved status)');
    console.log('verify context <task-dir> | verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] | verify check <task-dir> --evidence <file>');
    console.log('verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] [--annotations <file>] [--timeout-minutes <n>] [--wait-minutes <n>] [--rerun --reason <text>]');
    console.log('verify focused <task-dir> --command <id> [--arg <a>]... --shell powershell|posix [--wait-minutes <n>]   (one configured command; no evidence, no gate)');
    console.log('verify stats <task-dir>   (read-only coordination counts: executions, duplicates, joins, queues, reruns, repair rounds, review coverage)');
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
    console.log('sync <task-dir> | sync --all | sync status | sync verify <task-dir> | summary <task-dir> [--write]   (projects with config version 3');
    console.log('  audit.storage central: upload the local audit store, show pending items and locks, compare with the service, render the task summary;');
    console.log('  sync <task-dir> and sync --all accept --deadline-seconds N (1-3600, one overall deadline; tasks not reached are listed);');
    console.log('  sync unlock <task-dir> --lock sync|journal (--token <t>|--identity <id>) removes exactly that lock instance unless its owner is');
    console.log('  live; exit 0 removed, 1 refused or not found, 2 usage)');
    console.log('<task-dir> is docs/tasks/<task-id>, or <tasks.root>/<task-id> in a repository with a committed kordrun.config.json.');
    console.log('Only verify run executes configured commands: the run lines of committed version 2 configuration, inside that one runtime call');
    console.log('(not checked one by one against Claude permission rules). verify select only renders lines for your permission-checked shell tool.');
    return;
  }
  const root = rootAt(cwd);
  try { return await run(command, args, root, cwd); } catch (error) {
    // Central audit preconditions (task not in the local store, no sync store, invalid central settings): JSON, exit 3.
    if (error?.code !== PRECONDITION || !AUDIT_PRECONDITIONS.has(error.precondition)) throw error;
    console.log(JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
    return 3;
  }
}
async function run(command, args, root, cwd) {
  if (command === 'prepare') { if (args.length) throw new Error('prepare takes no arguments.'); console.log(JSON.stringify(prepare(root), null, 2)); return; }
  if (command === 'record') {
    const files = filesFor(root);
    const { task, tasksRoot } = taskContext(root, args[0], undefined, files);
    const taskPath = typeof args[0] === 'string' ? args[0].replaceAll('\\', '/').replace(/\/+$/, '') : args[0];
    let before = 0;
    if (files.central && files.project.summary) {
      try { before = readTaskRecords(files.auditRoot, taskPath, { tasksRoot }).length; } catch { before = 0; }
    }
    // The running artifact's own agent definitions: the recorder recomputes configured-task profile_evidence from them.
    // The task's workflow (task.json) drives the lightweight-route dispatch rules (P2); a held task lock is exit 3 (P1).
    let code;
    try {
      // Live project agent and skill checks for new and replacement dispatches (routing.mjs, detectConfig git pattern).
      code = await record(args, root, { tasksRoot, installedProfiles: ctx.installedProfiles(agentsDirectory()), workflow: task.workflow,
        repository: { ...routing.repositoryDeps(root, git), codexSession: () => codexSession(files, taskPath),
          ...codexReview(root, taskPath, tasksRoot, (await import('./verification.mjs')).checkEvidenceSync),
          explicitProfiles: resolution => ctx.projectProfiles(root, resolution) }, files,
        ...(typeof taskPath === 'string' ? { verifyLiveness: await verifyLiveness(files, taskPath), writerAdmission: await writerAdmission(files, taskPath) } : {}),
        ...(testRecordHold(cwd) ? { recordHold: testRecordHold(cwd) } : {}) });
    } catch (error) {
      if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
      throw error;
    }
    if (files.central) await afterCentralRecord(files, taskPath, before);
    return code;
  }
  if (command === 'usage') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      capture: { type: 'boolean' }, reconcile: { type: 'boolean' },
    } });
    const [task] = positionals;
    if (positionals.length !== 1 || !validTaskPath(task) || (values.capture && values.reconcile)) {
      throw new Error('Use usage <task-dir> [--capture | --reconcile].');
    }
    const files = filesFor(root);
    if (!files.central) throw new Error('Codex usage requires a private central audit store.');
    const { tasksRoot } = taskContext(root, task, undefined, files);
    const { codexUsage } = await import('./codex-usage.mjs');
    const action = values.capture ? 'capture' : values.reconcile ? 'reconcile' : null;
    const usage = withEvidenceLock(files.auditRoot, task, tasksRoot, codex => {
      const session = codex && codexSession(files, task);
      const link = session && auditSync.centralBindingFor(root, session);
      const index = auditSync.taskIndex(files, task);
      if (!link || link.files.project.id !== files.project.id || link.binding.task_path !== task ||
          index?.task_path !== task || !index.audit_id) throw new Error('Require the current bound Codex task and worktree.');
      const records = readTaskRecords(files.auditRoot, task, { tasksRoot });
      return codexUsage({ files, task, auditId: index.audit_id, records, session, action });
    });
    console.log(JSON.stringify({ codex_usage: usage, ...(action ? { audit_sync: await autoSyncFor(files, task) } : {}) }, null, 2));
    return;
  }
  if (command === 'report') {
    if (!taskPattern.test(args[0] ?? '') && !genericTaskPath(args[0])) throw new Error('Supply one task directory: docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
    const tasksRoot = reportTasksRoot(root, args[0]);
    const files = filesFor(root);
    const task = taskAt(root, args[0], undefined, files);
    if (task.provider === 'codex' || currentSession(files, args[0])) {
      const { codexUsage } = await import('./codex-usage.mjs');
      const usage = files.central ? (records, followUp) => codexUsage({ files, task: args[0],
        auditId: auditSync.taskIndex(files, args[0])?.audit_id, records, followUp }) : null;
      return report(args, root, { tasksRoot, taskRoot: files.auditRoot, sources: { provider: 'codex', usage } });
    }
    // An opted-in task's report goes into the store (metrics/ under its tree folder) with its central telemetry sources.
    return report(args, root, { tasksRoot, ...(files.central ? { taskRoot: files.auditRoot, sources: auditSync.centralSources(files, args[0]) } : {}) }); }
  if (command === 'fingerprint') return fingerprint(args, root, { exclude: fingerprintExclude(root) });
  if (command === 'override') return overrideCommand(args, root, cwd);
  if (command === 'progress') return progressCommand(args, root);
  if (['verify', 'ci', 'delivery-context', 'ci-readiness', 'dispatch-profile', 'routing'].includes(command)) return consumer(command, args, root, cwd);
  if (command === 'sync' || command === 'summary') {
    let files = null;
    try { files = filesFor(root); } catch (error) {
      if (error?.code !== PRECONDITION) throw error;
      console.log(JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
      return 3;
    }
    const requireTask = taskPath => {
      if (!validTaskPath(taskPath) || parentOf(taskPath) !== files.project?.tasksRoot) throw preconditionError('task-invalid', OUTSIDE_ROOT);
      auditSync.requireLocalTask(files, taskPath);
    };
    let result;
    try { result = await auditSync.syncMain(command, args, { files, requireTask }); } catch (error) {
      if (error?.code !== PRECONDITION) throw error;
      result = { output: { kind: 'kordrun-precondition', code: error.precondition, message: scrubRoot(root, error.message), details: error.details ?? {} }, exitCode: 3 };
    }
    if (result.sync) {
      const sync = await autoSyncFor(files, result.sync);
      if (sync) result.output = { ...result.output, audit_sync: sync };
    }
    console.log(JSON.stringify(result.output, null, 2));
    return result.exitCode;
  }
  if (command === 'start') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      'prompt-file': { type: 'string' }, provider: { type: 'string' }, workflow: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' } } });
    if (positionals.length !== 1 || !values['prompt-file']) throw new Error('start needs one slug and --prompt-file.');
    const prompt = readFileSync(resolve(cwd, values['prompt-file']), 'utf8').replace(/^\uFEFF/, '');
    const { started, files, initialBytes } = startWithFiles({ cwd: root, slug: positionals[0], prompt, provider: values.provider, workflow: values.workflow, branch: values.branch, base: values.base });
    if (values.provider) started.provider = values.provider;
    if (started.audit) {
      const sync = await autoSyncFor(filesAfterWrite(root, files, initialBytes), started.taskPath);
      if (sync) started.audit_sync = sync;
    }
    console.log(JSON.stringify(started, null, 2));
    return;
  }
  if (['resume', 'bind'].includes(command)) {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: command === 'bind'
      ? { session: { type: 'string' }, provider: { type: 'string' }, 'adopt-codex': { type: 'boolean' } }
      : { workflow: { type: 'string' }, provider: { type: 'string' } } });
    if (positionals.length !== 1) throw new Error('Supply one task directory.');
    const provider = checkProvider(values.provider);
    if (command === 'bind' && provider === 'codex') {
      const initialBytes = auditSync.centralOptInBytes(root);
      const original = resolveFiles(root, initialBytes);
      const binding = bindCodex(root, positionals[0], values.session, values['adopt-codex'], original);
      const files = filesAfterWrite(root, original, initialBytes);
      if (files.central) binding.audit_sync = await autoSyncFor(files, positionals[0]);
      console.log(JSON.stringify(binding));
    } else if (command === 'bind') {
      if (values['adopt-codex']) throw new Error('Use --provider codex for adoption.');
      console.log(JSON.stringify(bindPortable(root, positionals[0], values.session)));
    }
    else {
      const initialBytes = auditSync.centralOptInBytes(root);
      const original = resolveFiles(root, initialBytes);
      let resumed;
      try { resumed = resumePortable(root, positionals[0], values.workflow, original, provider); } catch (error) {
        // A changed instruction file of a recorded override is the override-evidence-changed precondition (JSON, exit 3);
        // a held task write lock is the task-locked precondition; every other resume failure keeps its stderr message and exit 1.
        if (error?.code === TASK_LOCKED) return lockedPrecondition(root, error);
        if (error?.code !== OVERRIDE_EVIDENCE_CHANGED && error?.precondition !== 'override-evidence-changed') throw error;
        console.log(JSON.stringify({ kind: 'kordrun-precondition', code: 'override-evidence-changed', message: scrubRoot(root, error.message), details: error.details ?? {} }, null, 2));
        return 3;
      }
      // C6: only tasks that already have progress records; otherwise the resume output is unchanged.
      const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
      if (provider === 'codex') resumed.provider = provider;
      const files = filesAfterWrite(root, original, initialBytes);
      // Inspection before explicit binding has no progress or sync side effects.
      const owner = provider !== 'codex' || (process.env.CODEX_THREAD_ID && currentSession(files, taskPath) === codexCaller());
      const progress = owner ? await resumeProgress(root, taskPath, files) : null;
      if (progress) resumed.progress = progress;
      // Opted-in projects: the audit store location for the coordinator, then a bounded automatic sync.
      if (files.central) {
        resumed.audit = auditSync.auditView(files, taskPath);
        const sync = owner ? await autoSyncFor(files, taskPath) : null;
        if (sync) resumed.audit_sync = sync;
      }
      console.log(JSON.stringify(resumed, null, 2));
    }
    return;
  }
  throw new Error('Unknown bootstrap command.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code ?? 0; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
