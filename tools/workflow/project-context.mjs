// Project configuration context for the plugin runtime. The only runtime caller of loadConfig.
// Machine-local inputs (flag, environment, machine-local file, default) are passed through machine-local.mjs (A-03); the
// loader records their source labels with <redacted> values, so evidence never holds machine values.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { git } from './start-task.mjs';
import { PROJECT_CONFIG_FILE, loadConfig, platformFromNode, sourceHash } from './config-loader.mjs';
import { evaluateProfile, evaluateCodex } from './dispatch-profile.mjs';
import { parseFrontmatter, maxTurnsOf } from './frontmatter.mjs';
import { readTaskRecords, appliedTaskOverrides } from './task-record.mjs';
import { machineDefaults, resolveMachineLocal } from './machine-local.mjs';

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

/** Machine-local resolution for this process (values stay in memory; only labels reach the loader's evidence). */
export function machineLocal(root, { env = process.env } = {}) {
  const home = homedir();
  return resolveMachineLocal({ platform: process.platform, env, home, repositoryRoot: root, defaults: machineDefaults({ platform: process.platform, env, home }) });
}

const MACHINE_FILE_LABEL = 'the machine-local file (KORDRUN_MACHINE_FILE or its default location)';
/** Human names of the machine-local sources behind these diagnostics (variable names, flags, the machine file); never values. */
export function machineLocalSources(diagnostics) {
  const names = [];
  for (const item of diagnostics ?? []) {
    const source = String(item.source ?? '');
    const name = source.startsWith('env:') ? 'environment variable ' + source.slice(4)
      : source.startsWith('flag:') ? 'flag ' + source.slice(5)
        : source === 'default' ? 'the default machine-local location' : MACHINE_FILE_LABEL;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}
/** Headline for machine-local resolver failures: names the sources, never kordrun.config.json, never a value. */
export function machineLocalHeadline(diagnostics, tail = 'nothing was changed.') {
  return 'Machine-local configuration is invalid (' + machineLocalSources(diagnostics).join(', ') + ')' + (tail ? '; ' + tail : '.');
}

export function loadProject(root, { task, env = process.env } = {}) {
  const machine = machineLocal(root, { env });
  // A broken machine-local file or conflicting variables stop the command (labels and messages only, never values),
  // with their own headline (diagnosticsError) rather than the project file's.
  // Resolver warnings (labels only, for example both default collector directories exist) reach the user with the result.
  const machineWarnings = (machine.warnings ?? []).map(message => ({ code: 'machine.warning', severity: 'warning', layer: 'machine-local', message: String(message) }));
  if (machine.diagnostics.length) return { ok: false, config: null, resolution: null, diagnostics: [...machine.diagnostics], warnings: machineWarnings, machineLocal: true };
  const result = loadConfig({ repositoryRoot: root, platform: platform(), machineLocal: machine.loaderInput, ...(task ? { task } : {}) });
  return machineWarnings.length ? { ...result, warnings: [...(result.warnings ?? []), ...machineWarnings] } : result;
}

const parentOf = taskPath => taskPath.split('/').slice(0, -1).join('/');
/** Recorded user-instruction overrides as loader entries (record order; the loader applies supersession). */
export function persistedOverrides(taskPath, records) {
  return appliedTaskOverrides(records).map(record => ({ pointer: record.event.pointer, value: structuredClone(record.event.value), source: 'user-instruction',
    evidence: taskPath + '/' + record.event.evidence_path }));
}
/**
 * Every override that applies to a task: the launch arguments from task.json, then the recorded task-override records in
 * record order. Reading the records verifies their evidence; a changed instruction file throws ERR_KORDRUN_OVERRIDE_EVIDENCE_CHANGED.
 */
export function taskOverrides(root, taskPath, task, { records } = {}) {
  const list = records ?? readTaskRecords(root, taskPath, { tasksRoot: parentOf(taskPath) });
  return [...launchOverrides(taskPath, task?.launch_arguments), ...persistedOverrides(taskPath, list)];
}

/** Printable diagnostics: every message, then the warnings. Nothing is written by the caller on failure. */
export function diagnosticLines(result) {
  return [...(result?.diagnostics ?? []).map(item => item.message), ...(result?.warnings ?? []).map(item => 'warning: ' + item.message)];
}
export function diagnosticsError(headline, result) {
  // A machine-local failure keeps the caller's consequence ("nothing was changed.") under its own headline.
  if (result?.machineLocal) headline = machineLocalHeadline(result.diagnostics, headline.includes(';') ? headline.slice(headline.indexOf(';') + 1).trim() : 'nothing was changed.');
  return Object.assign(new Error([headline, ...diagnosticLines(result)].join('\n')), { diagnostics: result?.diagnostics ?? [], machineLocal: Boolean(result?.machineLocal) });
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
    // Version 3 only, so version 1 and 2 policies keep their exact shape.
    ...(result.config.audit ? { audit: { storage: result.config.audit.storage, summary: result.config.audit.summary } } : {}),
  });
}

/** True for a successful version 3 configuration that keeps the task audit in the central sync store. */
export function auditCentral(result) {
  return Boolean(result?.ok && result.config?.audit?.storage === 'central');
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
 * Cleanup removes only what this call created: its own worktree (git worktree remove --force), and in the
 * fallback its own worktree directory and its single verified administrative entry. There is no
 * repository-wide prune. The temporary path is scrubbed from the validation outcome. If cleanup leaves
 * anything behind, a cleanup error is thrown before any switch or write; that error is the one exception
 * that prints the exact temporary paths, together with narrowly scoped recovery commands.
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
  let outcome;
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
    if (result.ok) outcome = { result };
    else {
      const clean = item => ({ ...item, message: scrub(item.message) });
      outcome = { result: { ok: false, config: null, resolution: null, diagnostics: result.diagnostics.map(clean), warnings: result.warnings.map(clean),
        ...(result.machineLocal ? { machineLocal: true } : {}) } };
    }
  } catch (error) {
    outcome = { error: Object.assign(new Error(scrub(error.message)), { code: error.code }) };
  }
  const cleanup = cleanUpValidation({ root, created, parent, worktree, attempted, writtenFile, madeDirectories });
  if (cleanup.leftovers.length) throw cleanupError(cleanup, outcome);
  if (outcome.error) throw outcome.error;
  return outcome.result;
}

// Separator-, trailing-slash- and (on Windows) case-insensitive path comparison.
const worktreeKey = path => {
  const value = String(path).replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? value.toLowerCase() : value;
};
const exists = path => { try { lstatSync(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
function pathKeys(...paths) {
  const keys = new Set();
  for (const path of paths) {
    keys.add(worktreeKey(path));
    try { keys.add(worktreeKey(realpathSync.native(path))); } catch { /* removed or not created */ }
  }
  return keys;
}
/** True when `git worktree list --porcelain` registers our exact worktree path; throws when it cannot be read. */
function registered(root, keys) {
  return git(root, 'worktree', 'list', '--porcelain').split(/\r?\n/)
    .filter(line => line.startsWith('worktree ')).some(line => keys.has(worktreeKey(line.slice('worktree '.length))));
}
function gitdirTarget(file, base) {
  const text = readFileSync(file, 'utf8').trim();
  const value = text.startsWith('gitdir:') ? text.slice('gitdir:'.length).trim() : text;
  return isAbsolute(value) ? resolve(value) : resolve(base, value);
}

/**
 * Identify this invocation's administrative entry (from <worktree>/.git, else from an exact listing match whose
 * gitdir file points back to our worktree) and prove ownership: a direct child of <common dir>/worktrees, its
 * gitdir resolves to <our worktree>/.git, and our worktree is inside our own mkdtemp parent. Read-only.
 */
function ownedAdminEntry(root, created, parent, worktree) {
  const reported = git(root, 'rev-parse', '--git-common-dir');
  const worktreesDir = join(isAbsolute(reported) ? reported : join(root, reported), 'worktrees');
  const dotGit = pathKeys(join(worktree, '.git'), join(created, 'w', '.git'));
  // Our worktree must be our own mkdtemp parent's child, lexically and (when present) by real path.
  if (worktreeKey(dirname(worktree)) !== worktreeKey(parent) ||
      (exists(worktree) && !inside(samePathKey(parent), samePathKey(realpathSync.native(worktree))))) return { entry: null, proven: false, dotGit };
  let candidates = [];
  const marker = join(worktree, '.git');
  if (exists(marker) && lstatSync(marker).isFile()) candidates = [gitdirTarget(marker, worktree)];
  else if (registered(root, pathKeys(worktree, join(created, 'w'))) && exists(worktreesDir)) {
    candidates = readdirSync(worktreesDir).map(name => join(worktreesDir, name));
  }
  const worktreesKeys = pathKeys(worktreesDir);
  for (const entry of candidates) {
    let stat;
    try { stat = lstatSync(entry); } catch { continue; }
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    let real;
    try { real = realpathSync.native(entry); } catch { continue; }
    if (![...pathKeys(dirname(real))].some(key => worktreesKeys.has(key))) continue; // a direct child of <common dir>/worktrees
    let target;
    try { target = gitdirTarget(join(entry, 'gitdir'), entry); } catch { continue; }
    if ([...pathKeys(target)].some(key => dotGit.has(key))) return { entry, proven: true, dotGit };
  }
  // An unproven candidate is never returned, so it is never removed or named.
  return { entry: null, proven: false, dotGit };
}

/** True when <parent>/w is absent, or is a real directory (not a link or junction) whose real path is inside parent. */
function ourWorktreeDirectory(parent, worktree) {
  if (!exists(worktree)) return true;
  const stat = lstatSync(worktree);
  if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
  return inside(samePathKey(parent), samePathKey(realpathSync.native(worktree)));
}
/** Re-read the entry's gitdir file immediately before deletion; delete only while it still points to our .git. */
function stillOurs(admin) {
  try {
    const stat = lstatSync(admin.entry);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    return [...pathKeys(gitdirTarget(join(admin.entry, 'gitdir'), admin.entry))].some(key => admin.dotGit.has(key));
  } catch { return false; }
}

function cleanUpValidation({ root, created, parent, worktree, attempted, writtenFile, madeDirectories }) {
  try { if (writtenFile) rmSync(writtenFile, { force: true }); } catch { /* git worktree remove --force covers it */ }
  for (const directory of [...madeDirectories].reverse()) { try { rmdirSync(directory); } catch { /* covered below */ } }
  // Path guard: never run a destructive step on <parent>/w unless it is our own real directory.
  let guarded;
  try { guarded = ourWorktreeDirectory(parent, worktree); } catch { guarded = false; }
  let admin = { entry: null, proven: false, dotGit: new Set() };
  let ownershipError = null;
  let removed = true;
  if (attempted && guarded) {
    try { admin = ownedAdminEntry(root, created, parent, worktree); } catch (error) { ownershipError = 'ownership check failed (' + error.message.split(/\r?\n/)[0] + ')'; }
    removed = false;
    try { git(root, 'worktree', 'remove', '--force', worktree); removed = true; } catch { /* fallback below */ }
    if (!removed) {
      let directoryGone = false;
      try {
        if (ourWorktreeDirectory(parent, worktree)) rmSync(worktree, { recursive: true, force: true });
        directoryGone = !exists(worktree);
      } catch { /* reported below */ }
      // Only our single verified entry, only once its worktree directory is gone, and only if it still points to us.
      if (directoryGone && admin.proven && stillOurs(admin)) { try { rmSync(admin.entry, { recursive: true, force: true }); } catch { /* reported below */ } }
    }
  }
  // With a link at <parent>/w the parent is left alone rather than relying on how a recursive removal treats links.
  if (guarded) {
    try { rmSync(parent, { recursive: true, force: true }); } catch { /* reported below */ }
    if (created !== parent) { try { rmSync(created, { recursive: true, force: true }); } catch { /* reported below */ } }
  }
  const leftovers = [];
  const check = (label, path, test) => {
    try { if (test()) leftovers.push({ label, path }); } catch (error) { leftovers.push({ label: label + ' (could not be checked: ' + error.message.split(/\r?\n/)[0] + ')', path }); }
  };
  if (!guarded) leftovers.push({ label: 'temporary worktree path is not our directory (link or moved); not removed', path: worktree });
  check('temporary directory', parent, () => exists(parent));
  if (guarded) check('temporary worktree', worktree, () => exists(worktree));
  if (attempted) {
    check('worktree registration', worktree, () => registered(root, pathKeys(worktree, join(created, 'w'))));
    if (admin.entry) check('administrative entry', admin.entry, () => exists(admin.entry));
  }
  // A failed ownership check matters only when the fallback was needed or something of ours remains.
  if (ownershipError && (!removed || leftovers.length)) leftovers.push({ label: ownershipError, path: worktree });
  return { leftovers, parent, worktree, admin, guarded };
}

function cleanupError({ leftovers, parent, worktree, admin, guarded = true }, outcome) {
  const lines = ['Could not clean up the temporary validation worktree; startup stopped before switching. Nothing was checked out or recorded.'];
  if (outcome.error) lines.push('Validation outcome: ' + outcome.error.message);
  else if (outcome.result?.ok) lines.push('Validation outcome: the target configuration validated successfully.');
  else lines.push('Validation outcome: the configuration at the selected base/branch rejects this task.', ...diagnosticLines(outcome.result));
  lines.push('Still remains (exact local paths are shown only here, for recovery):');
  for (const item of leftovers) lines.push('  ' + item.label + ': ' + item.path);
  if (!guarded) lines.push('Warning: "' + worktree + '" is a link or is not inside "' + parent + '"; inspect it before running any command below and never delete its target.');
  lines.push('Recover manually, touching only these paths (do not run a repository-wide prune):');
  const entry = admin?.entry ?? '<common git dir>/worktrees/<entry whose gitdir file points to ' + join(worktree, '.git') + '>';
  const entryLine = 'check that "' + join(entry, 'gitdir') + '" points to "' + join(worktree, '.git') + '", then delete only the directory "' + entry + '"';
  if (guarded) {
    lines.push('  git worktree remove --force "' + worktree + '"   (only while git worktree list still shows it)');
    lines.push('  if git still lists that worktree: ' + entryLine);
    lines.push('  finally delete the directory "' + parent + '"');
  } else {
    // <w> may be a link or junction to another worktree: remove only the link, never its target, before git sees the path.
    // PowerShell's rmdir is the Remove-Item alias, which can recurse into a junction target; cmd's rmdir removes only the link.
    const windows = process.platform === 'win32';
    const unlink = windows ? 'cmd /c rmdir "' + worktree + '"' : 'rm "' + worktree + '"   (no -r)';
    lines.push('  1. first check that "' + worktree + '" is a link or junction; if it is a real directory not inside "' + parent + '", do not delete it, inspect it instead');
    lines.push('     if it is a link, remove only the link itself, never its target: ' + unlink);
    if (windows) lines.push('     do not use Remove-Item, rmdir -Recurse or rmdir /s for this step: they can delete the link target\'s contents');
    lines.push('  2. only after the link is gone, while git worktree list still shows it: git worktree remove --force "' + worktree + '"   (the path is then missing, so git removes only that registration)');
    lines.push('  3. if git still lists that worktree: ' + entryLine);
    lines.push('     then delete the now-empty directory "' + parent + '"');
  }
  return new Error(lines.join('\n'));
}

const sourceOf = (resolution, layer) => resolution?.sources?.find(item => item.layer === layer) ?? null;
// Bootstrap adoption only. The older resolution merged Claude defaults. Read only the
// field names from its exact validated source and take values from the redacted record.
export function projectProfiles(root, resolution) {
  const bytes = readFileSync(join(root, CONFIG_FILE));
  if (sourceHash(bytes) !== sourceOf(resolution, 'project')?.sha256) throw new Error('Project profile source changed. Resume before dispatch.');
  const profiles = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')).agents?.profiles ?? {};
  return Object.fromEntries(ROLES.filter(role => Object.hasOwn(profiles, role)).map(role => [role,
    Object.fromEntries(['model', 'effort', 'max_turns'].filter(key => Object.hasOwn(profiles[role], key))
      .map(key => [key, resolution.configured_profiles[role][key]]))]));
}
export function taskSource(resolution, taskPath) {
  return resolution?.sources?.find(item => item.layer === 'task' && item.label === taskPath + '/task.json') ?? null;
}

const canonicalJson = value => (Array.isArray(value) ? '[' + value.map(canonicalJson).join(',') + ']'
  : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}' : JSON.stringify(value));
const overrideSet = resolution => canonicalJson({ applied: (resolution?.applied_overrides ?? []).filter(entry => entry.layer === 'task'),
  superseded: (resolution?.superseded_overrides ?? []).filter(entry => entry.layer === 'task') });
/**
 * Changed sources that justify an append: the project file hash, the shared defaults hash (or a shared source missing
 * on one side) and (unless overrides is false) the applied or superseded task overrides. The shared label
 * (`shared:<package version>`) is information only: a label-only difference, such as a package version bump with
 * identical defaults, is not a change (decision 006). Machine-local labels and task-layer source hashes never count.
 */
export function changedSources(previous, next, { overrides = true } = {}) {
  const changed = [];
  if (sourceOf(previous, 'project')?.sha256 !== sourceOf(next, 'project')?.sha256) changed.push(CONFIG_FILE);
  const a = sourceOf(previous, 'shared'), b = sourceOf(next, 'shared');
  if ((a || b) && (!a || !b || a.sha256 !== b.sha256)) changed.push('shared');
  if (overrides && overrideSet(previous) !== overrideSet(next)) changed.push('task-overrides');
  return changed;
}

/**
 * Installed agent definitions, read from the frontmatter block only (model, effort, maxTurns) through the shared parser
 * (frontmatter.mjs); missing files, an unclosed block or missing keys give nulls.
 * max_turns is a positive integer only when the raw value matches ^[1-9]\d*$, else null; max_turns_raw keeps the raw text.
 */
export function installedProfiles(agentsDirectory) {
  const profiles = {};
  for (const role of ROLES) {
    let values = null;
    try {
      const parsed = parseFrontmatter(readFileSync(join(agentsDirectory, role + '.md'), 'utf8'));
      values = parsed.ok ? parsed.values : null;
    } catch { /* not installed */ }
    const { max_turns, max_turns_raw } = maxTurnsOf(values);
    profiles[role] = { model: values?.model ?? null, effort: values?.effort ?? null, max_turns, max_turns_raw };
  }
  return profiles;
}

export const UNMIGRATED = Object.freeze([
  'existing audit stores are used in place: a legacy .dayflow/agent-audit or Dayflow user store is not migrated before roadmap step 9',
  'the running collector, its service identity and scheduled task keep their installed names; installation and live upgrades stay in roadmap steps 8-9',
  'events of a legacy /dayflow-* session before runtime bind are not captured',
]);

export const OVERRIDE_NOTE = 'record each explicit user instruction that narrows this task (local-commit delivery, lower caps, model or effort, extra verification) with runtime override <task-dir> --input <file>, quoting prompts/001.md or a clarification file';
/** Applied and superseded user-instruction overrides of a resolution (launch arguments are task identity, not listed). */
export function overridesSummary(resolution) {
  const pick = entry => ({ pointer: entry.pointer, value: structuredClone(entry.value), evidence: entry.evidence });
  return { applied: (resolution?.applied_overrides ?? []).filter(entry => entry.layer === 'task' && entry.source === 'user-instruction').map(pick),
    superseded: (resolution?.superseded_overrides ?? []).filter(entry => entry.layer === 'task' && entry.source === 'user-instruction').map(pick) };
}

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
  if (status === 'recorded') allNotes.push(OVERRIDE_NOTE);
  const prefix = path => (path && taskPath && !path.startsWith(taskPath + '/') ? taskPath + '/' + path : path);
  // Fresh evaluation per role (no worker): what a new dispatch would send or take from the installed definition file.
  const profiles = {}, blockedRoles = [];
  for (const role of ROLES) {
    const evaluated = installed?.provider === 'codex'
      ? evaluateCodex({ role, resolution, session: null, preview: true, installed: null, anchor: null, reuseContext: {} })
      : evaluateProfile({ role, configured: resolution.configured_profiles?.[role] ?? null, effective: effective.profiles?.effective?.[role] ?? {},
      installed: installed?.[role] ?? null, anchor: null, reuseContext: {} });
    const fields = {};
    for (const row of evaluated.fields ?? []) fields[row.field] = { configured: row.configured, installed: row.installed, value: row.value, via: row.via, status: row.status };
    if (installed?.provider === 'codex') fields.requested = evaluated.agent_parameters;
    profiles[role] = { decision: evaluated.decision, fields, diagnostics: evaluated.diagnostics };
    if (evaluated.decision === 'blocked') blockedRoles.push(role);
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
    blocked_roles: blockedRoles,
    overrides: overridesSummary(resolution),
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
