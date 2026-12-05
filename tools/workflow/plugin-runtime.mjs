#!/usr/bin/env node
// Explicit project boundary for the user-level plugin. Unconfigured repositories keep the bootstrap behaviour;
// a committed kordrun.config.json is resolved through project-context.mjs (the only loader caller).
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, appendFileSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { git, planTask, applyTask, writeTask, taskMetadata } from './start-task.mjs';
import { bindTask, readBindings, normalizeHook, writeEvent, userStoreDir } from './agent-audit.mjs';
import { openStore, pathKey } from './audit-store.mjs';
import {
  main as record, readTaskRecords, initializeTask, appendConfigResolution, configResolutions, latestConfigResolution,
} from './task-record.mjs';
import { main as report } from './audit-report.mjs';
import { main as fingerprint } from './fingerprint.mjs';
// The hook never resolves configuration: hook processes do not load project-context.mjs or the loader.
const hookEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === 'hook';
const ctx = hookEntry ? null : await import('./project-context.mjs');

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
function taskAt(root, taskPath, workflow) {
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
  if (git(root, 'branch', '--show-current') !== task.branch) throw new Error('Task branch differs from this checkout; resume on its recorded branch.');
  return task;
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
  for (const path of [policy.tasksRoot, scratch, '.dayflow/agent-audit']) safe(root, path);
  const exclude = git(root, 'rev-parse', '--git-path', 'info/exclude');
  const destination = resolve(root, exclude);
  // Git owns the location (including linked worktree common dirs). Never follow an exclude-file link.
  if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) throw new Error('Git exclude file cannot be a link.');
  mkdirSync(dirname(destination), { recursive: true });
  // A configured scratch_dir must already be ignored (the loader checks it); only the fallback is excluded here.
  for (const pattern of policy.scratchDir ? ['/.dayflow/'] : ['/.kordrun/', '/.dayflow/']) {
    let ignored = false;
    try { git(root, 'check-ignore', '--no-index', pattern.slice(1) + 'kordrun-probe'); ignored = true; } catch (error) { if (error.status !== 1) throw error; }
    if (!ignored) appendFileSync(destination, '\n# Kordrun bootstrap local scratch\n' + pattern + '\n');
  }
  mkdirSync(safe(root, scratch), { recursive: true });
  return { configured: policy.configured, scratch_dir: scratch, store_dir: '.dayflow/agent-audit' };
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
    if (ctx.changedSources(target.resolution, post.resolution).length) throw stopped('the configuration in the switched checkout differs from the validated target');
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

/** R4 steps 1-4 for a configured task: committed, valid configuration and immutable task identity. */
function verifyConfigured(root, taskPath, task) {
  const detected = ctx.detectConfig(root);
  if (!detected.present) {
    throw new Error('task was initialized with configuration; ' + ctx.CONFIG_FILE + ' is missing on ' + task.branch + '; restore the committed file. A configured task never resumes unconfigured.');
  }
  ctx.requireCommitted(detected, 'commit or restore kordrun.config.json; resolutions record committed configuration only');
  const current = ctx.loadProject(root, { task: { path: taskPath, overrides: ctx.launchOverrides(taskPath, task.launch_arguments) } });
  if (!current.ok) throw ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current);
  const tasksRoot = current.config.tasks.root;
  readTaskRecords(root, taskPath, { tasksRoot });
  const history = configResolutions(root, taskPath, { tasksRoot });
  if (!history.length) throw new Error('initialization incomplete: task.json declares configuration but no config-resolution record exists; inspect and remove the incomplete task directory, then start again.');
  const first = history[0], latest = history.at(-1);
  const fixed = ['workflow', 'branch', 'base', 'branch_mode'];
  if (ctx.taskSource(first.resolution, taskPath)?.sha256 !== ctx.taskSource(current.resolution, taskPath)?.sha256 ||
      fixed.some(key => first.resolution.effective?.task?.[key] !== current.resolution.effective?.task?.[key])) {
    throw new Error('task.json is immutable; restore it from git');
  }
  const projectId = current.resolution.project_id;
  if ((task.configuration?.project_id !== undefined && task.configuration.project_id !== projectId) || latest.event.project_id !== projectId) {
    throw new Error('task identity (project.id, task ID) is fixed; restore project.id or start a new task');
  }
  return { current, tasksRoot, latest };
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
    return { ...task, configuration: ctx.summary({ status: 'appended', resolution: current.resolution, warnings: current.warnings, latest, notes: [CHANGED_NOTE, ...notes],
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
  const current = ctx.loadProject(root, { task: { path: taskPath, overrides: task.launch_arguments ? ctx.launchOverrides(taskPath, task.launch_arguments) : [] } });
  if (!current.ok) throw ctx.diagnosticsError('The configuration does not resolve for this task; nothing was recorded.', current);
  const tasksRoot = current.config.tasks.root;
  readTaskRecords(root, taskPath, { tasksRoot });
  const adopted = appendConfigResolution(root, taskPath, { phase: 'resume', resolution: current.resolution, warnings: current.warnings,
    changedSources: [], note: ADOPTED_NOTE, adoptLegacy: true, tasksRoot });
  return { ...task, configuration: ctx.summary({ status: 'adopted', resolution: current.resolution, warnings: current.warnings, notes: [ADOPTED_NOTE, ...notes], taskPath,
    record: 'records/' + String(adopted.record.sequence).padStart(6, '0') + '.json', evidence: adopted.evidencePath ?? adopted.record.event.resolution_path,
    installedProfiles: profiles() }) };
}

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
  const binding = bindTask(root, taskPath, session, { tasksRoot });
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
export function captureHook(payload, { cwd = process.cwd(), store, installedRoot = pluginRoot } = {}) {
  let root;
  try { root = rootAt(cwd); } catch { return false; }
  // No global recording: a genuine task/session binding is the opt-in. Never infer attribution by time.
  const binding = readBindings(root).find(item => item.session_id === payload?.session_id);
  if (!binding || hasLegacyHooks(root)) return false;
  if (!taskPattern.test(binding.task_path) && !genericTaskPath(binding.task_path)) throw new Error('Invalid task binding.');
  if (smallJson(safe(root, binding.task_path + '/task.json')).runtime !== RUNTIME) return false;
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
  }
  let target = store;
  if (target === undefined) { try { target = existingStore(); } catch { target = null; } }
  if (target?.projectFor(root)) {
    target.registerSession({ sessionId: event.session_id, worktreeRoot: root, source: 'hook' });
    target.writeEvent(event);
  } else writeEvent(root, event);
  return true;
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
    console.log('<task-dir> is docs/tasks/<task-id>, or <tasks.root>/<task-id> in a repository with a committed kordrun.config.json.');
    return;
  }
  const root = rootAt(cwd);
  if (command === 'prepare') { if (args.length) throw new Error('prepare takes no arguments.'); console.log(JSON.stringify(prepare(root), null, 2)); return; }
  if (command === 'record') { const { tasksRoot } = taskContext(root, args[0]); return record(args, root, { tasksRoot }); }
  if (command === 'report') {
    if (!taskPattern.test(args[0] ?? '') && !genericTaskPath(args[0])) throw new Error('Supply one task directory: docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).');
    const tasksRoot = reportTasksRoot(root, args[0]); taskAt(root, args[0]); return report(args, root, { tasksRoot }); }
  if (command === 'fingerprint') return fingerprint(args, root, { exclude: fingerprintExclude(root) });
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
    else console.log(JSON.stringify(resumePortable(root, positionals[0], values.workflow), null, 2));
    return;
  }
  throw new Error('Unknown bootstrap command.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code ?? 0; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
