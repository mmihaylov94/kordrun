// Shared helpers for the step 5 generalization closeout tests (legacy-cli, validator-profiles, override-runtime,
// ci-inventory, machine-local, rename-compat, legacy-capture, dayflow-equality, dayflow-live).
// Like config-fixtures.mjs and runtime-fixtures.mjs this module imports nothing from tools/workflow, so a missing or
// broken module fails only the test files that need it. Everything runs in temporary directories; machine values and
// credentials used as canaries are built from parts at run time and never appear as literals in the repository.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, tempDir, isolatedGitEnv } from './config-fixtures.mjs';
import { createProject } from './runtime-fixtures.mjs';

export const START_TASK = join(REPO, 'tools/workflow/start-task.mjs');
export const VALIDATE = join(REPO, 'tools/workflow/validate.mjs');
export const sha256Hex = value => createHash('sha256').update(value).digest('hex');
export const LOCAL_COMMIT_NOTE = 'committed locally; CI not run; not ready';

/** Environment names that could redirect a machine-local value; every subprocess starts without them. */
export const MACHINE_VARIABLES = [
  'KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME', 'KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME', 'KORDRUN_CLAUDE_EXECUTABLE',
  'DAYFLOW_CLAUDE_BIN', 'KORDRUN_MACHINE_FILE'
];

/**
 * Isolate a createProject() project: both test guards on, both audit homes at one temporary directory that is deliberately
 * not created (so no user store exists), no machine file, and the platform's home, data and config locations inside the
 * project's temporary directory. Mutates `p.env` (the runtime helper spreads it into every subprocess).
 */
export function isolate(p) {
  const home = join(p.dir, 'home');
  mkdirSync(home, { recursive: true });
  for (const name of MACHINE_VARIABLES) delete p.env[name];
  const audit = join(p.dir, 'audit');
  Object.assign(p.env, {
    KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: audit, DAYFLOW_AUDIT_HOME: audit,
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_DATA_HOME: join(home, '.local', 'share'), XDG_CONFIG_HOME: join(home, '.config')
  });
  return { audit, home };
}

/** A machine-local value built from parts at run time: an absolute path inside a fresh temporary directory. */
export function canaryPath(owner, label = 'm') {
  const base = tempDir(owner, 'kordrun-canary-');
  return join(base, ['canary', label, ['x', '7', 'q', '2'].join('')].join('-'), 'store');
}
/** A machine-local canary that is not a path (it must not appear in any diagnostic either way). */
export const canaryText = (label = 'm') => ['kord', 'run-canary-', label, '-', 'z9w4k1'].join('');

/** Every code a thrown error or a returned result carries: error.code, diagnostics[].code, result.error. */
export function codesOf(subject) {
  const codes = [];
  if (subject === null || subject === undefined) return codes;
  if (typeof subject.code === 'string') codes.push(subject.code);
  if (typeof subject.error === 'string') codes.push(subject.error);
  for (const list of [subject.diagnostics, subject.warnings]) for (const item of list ?? []) if (typeof item?.code === 'string') codes.push(item.code);
  return codes;
}
/** Run `fn`; returns { value } or { error }. */
export function attempt(fn) {
  try { return { value: fn() }; } catch (error) { return { error }; }
}
export async function attemptAsync(fn) {
  try { return { value: await fn() }; } catch (error) { return { error }; }
}
/** Text that may carry values: messages, diagnostics, warnings, stdout and stderr, joined. */
export const textOf = subject => (typeof subject === 'string' ? subject : JSON.stringify(subject, (key, value) => (value instanceof Error ? { message: value.message, code: value.code, diagnostics: value.diagnostics } : value)));

/** The checkout named by KORDRUN_DAYFLOW_CHECKOUT, or null. Must be absolute and an existing directory; it is only ever read. */
export function dayflowCheckout() {
  const value = process.env.KORDRUN_DAYFLOW_CHECKOUT;
  if (!value) return null;
  assert.ok(isAbsolute(value), 'KORDRUN_DAYFLOW_CHECKOUT must be an absolute path');
  assert.ok(existsSync(value), 'KORDRUN_DAYFLOW_CHECKOUT does not exist');
  return resolve(value);
}
export const SKIP_DAYFLOW = 'set KORDRUN_DAYFLOW_CHECKOUT to an absolute path of a Dayflow checkout to run this opt-in (read-only) test';

/** Every JSON file below <root>/<store>/<category>, parsed and sorted by name. */
export function storeFiles(root, store, category) {
  const folder = join(root, ...store.split('/'), category);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => name.endsWith('.json')).sort().map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')));
}
/** A hook event without the per-call identity and clock fields. */
export function withoutVolatile(event) {
  const { event_id, recorded_at, timestamp, ...rest } = event;
  return rest;
}

export const agentDefinition = (name, { model, effort, maxTurns }) =>
  `---\nname: ${name}\ndescription: Fixture definition.\ntools: Read, Glob, Grep\nmodel: ${model}\neffort: ${effort}\nmaxTurns: ${maxTurns}\n---\n\nFixture body.\n`;

/**
 * An unconfigured project (remote origin, default branch main) holding one in-flight legacy `/dayflow-*` task: a task.json in
 * the historical shape (no runtime marker) on its task branch, the legacy agent definitions, and a legacy binding written in
 * the exact format of the legacy agent-audit.mjs bind into .dayflow/agent-audit/bindings (independent of any new code).
 */
export function legacyProject(t, { session = 'legacy-session', store = '.dayflow/agent-audit', bound = true } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  isolate(p);
  for (const [role, model, effort, maxTurns] of [['planner', 'opus', 'high', 30], ['test-writer', 'sonnet', 'high', 60]]) {
    p.write(`.claude/agents/dayflow-${role}.md`, agentDefinition('dayflow-' + role, { model, effort, maxTurns }));
  }
  p.commitAll('Legacy workflow definitions');
  p.git('push', '-q', 'origin', 'main');
  const id = '2026-12-01-legacy-fixture';
  const branch = 'feat/' + id;
  const taskPath = 'docs/tasks/' + id;
  const base = p.git('rev-parse', 'HEAD');
  p.git('switch', '-q', '-c', branch);
  p.write(taskPath + '/task.json', JSON.stringify({
    id, created_at: '2026-12-01T10:00:00.000Z', workflow: 'feature', branch, branch_mode: 'new', base_ref: 'origin/main', base_commit: base,
    session_id: null, delivery: 'pull-request', initial_state: 'initialized'
  }, null, 2) + '\n');
  p.write(taskPath + '/prompts/001.md', 'Legacy request.\n');
  p.write(taskPath + '/status.md', '# Task status\n\nInitialized.\n');
  p.commitAll('Legacy task');
  const fixture = { p, id, branch, taskPath, session, store, base };
  if (bound) legacyBind(fixture);
  return fixture;
}
/** Write a binding exactly as the legacy `agent-audit.mjs bind` does (sha256 of the session ID names the file). */
export function legacyBind({ p, taskPath, branch, session, store }, { to = store } = {}) {
  const dir = join(p.root, ...to.split('/'), 'bindings');
  mkdirSync(dir, { recursive: true });
  const binding = { schema_version: 1, session_id: session, task_path: taskPath, branch, bound_at: '2026-12-01T10:05:00.000Z' };
  const file = join(dir, sha256Hex(session) + '.json');
  mkdirSync(dir, { recursive: true });
  assert.ok(!existsSync(file), 'binding already written');
  p.write(`${to}/bindings/${sha256Hex(session)}.json`, JSON.stringify(binding) + '\n');
  return binding;
}

/**
 * A scratch copy of this repository's tooling (tools, templates, docs without task audits, root files) so that a CLI that
 * resolves its repository root from its own location (validate.mjs) can be run against a different configuration.
 */
export function copyToolRoot(owner) {
  const dir = tempDir(owner, 'kordrun-toolroot-');
  const keep = source => !/[\\/](?:node_modules|\.git)$/.test(source);
  for (const entry of ['tools', 'templates', '.github', 'AGENTS.md', 'CLAUDE.md', 'README.md', 'package.json']) {
    cpSync(join(REPO, entry), join(dir, entry), { recursive: true, filter: keep });
  }
  mkdirSync(join(dir, 'docs'));
  for (const name of readdirSync(join(REPO, 'docs'))) {
    if (name === 'tasks') continue;
    cpSync(join(REPO, 'docs', name), join(dir, 'docs', name), { recursive: true, filter: keep });
  }
  mkdirSync(join(dir, 'docs', 'tasks'), { recursive: true });
  const env = isolatedGitEnv(tempDir(owner, 'kordrun-gitenv-'));
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' }).status, 0, 'git ' + args.join(' '));
  git('init', '-q', '--initial-branch=main');
  return dir;
}

/** The checked-in text of the single Kordrun workflow, the two Dayflow workflows (copied verbatim, see ci-inventory.test.mjs). */
export const readIfPresent = path => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/**
 * Exact tokens of a documentation or workflow text: split at white space, quotes, backticks, brackets, commas, semicolons and
 * pipes; a trailing sentence period is also accepted. A command token is traced only if it equals one of these tokens
 * (never if it is merely a substring of the joined text, so a truncated token such as `gradle` does not trace to `gradlew`).
 */
export function tokenSet(text) {
  const tokens = new Set();
  for (const raw of String(text).split(/[\s`'"(),;|<>[\]{}]+/)) {
    if (!raw) continue;
    tokens.add(raw);
    if (raw.length > 1 && raw.endsWith('.') && !raw.endsWith('..')) tokens.add(raw.slice(0, -1));
  }
  return tokens;
}
/** The tokens of one argv array that are neither an exact documentation token nor an existing path (`pathExists(token)`). */
export const untracedTokens = (argv, known, pathExists = () => false) => argv.filter(token => !known.has(token) && !pathExists(token));

// ---------------------------------------------------------------------------------------------------------------
// The unconfigured legacy launcher scenario (LC-01b). The same scenario runs against any start-task.mjs, so a golden output
// captured once from the 1a044c8 runtime (tests/fixtures/legacy-cli/golden-1a044c8.json) can be compared with the candidate
// in hosted CI, where that commit is not available.

/** The files the legacy (unconfigured) launcher requires on the selected base (start-task.mjs planTask). */
export const LEGACY_ENTRYPOINTS = [
  '.claude/skills/dayflow-task/SKILL.md', '.claude/skills/dayflow-bug/SKILL.md', '.claude/agents/dayflow-planner.md',
  '.claude/agents/dayflow-bug-investigator.md', 'tools/workflow/start-task.mjs', 'docs/CLAUDE_WORKFLOW.md', 'docs/WORKFLOW_EXECUTION.md'
];
/** An unconfigured project (remote origin, default branch main) holding the entry points the legacy launcher requires. */
export function unconfiguredLegacyProject(owner) {
  const p = createProject(owner, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  isolate(p);
  for (const path of LEGACY_ENTRYPOINTS) p.write(path, 'fixture\n');
  p.commitAll('Legacy workflow files');
  p.git('push', '-q', 'origin', 'main');
  return p;
}
/**
 * Run the fixed legacy-launcher scenario with `runtime` (a start-task.mjs path) and return everything observable with machine
 * values replaced: today's date by <DATE>, the project path by <ROOT>, commit hashes by <COMMIT>, timestamps removed.
 * The scenario: a feature start, a bug start (after committing and switching back), three refusals (bad slug, bad workflow,
 * dirty tree).
 */
export function legacyCliScenario(owner, runtime) {
  const p = unconfiguredLegacyProject(owner);
  const date = new Date().toISOString().slice(0, 10);
  const backslash = String.fromCharCode(92);
  const roots = [p.root, p.root.replaceAll(backslash, '/'), p.root.replaceAll('/', backslash)];
  const scrub = text => {
    let out = String(text);
    for (const root of roots) out = out.replaceAll(root, '<ROOT>');
    return out.replaceAll(date, '<DATE>').replace(/\b[0-9a-f]{40}\b/g, '<COMMIT>');
  };
  const scrubDeep = value => JSON.parse(scrub(JSON.stringify(value)));
  const run = args => { const result = p.run(args, { runtime }); return { args: scrubDeep(args), status: result.status, stdout: scrub(result.stdout), stderr: scrub(result.stderr) }; };
  const taskState = id => {
    const task = p.taskJson('docs/tasks/' + id);
    delete task.created_at;
    return { task_keys: Object.keys(task), task: scrubDeep(task), status_md: p.read(`docs/tasks/${id}/status.md`), prompt: p.read(`docs/tasks/${id}/prompts/001.md`) };
  };
  p.write('.scratch/prompt.md', 'Build a small feature.\n');
  const observed = {};
  observed.feature = { ...run(['parity', '--prompt-file', '.scratch/prompt.md', '--no-launch']), ...taskState(date + '-parity') };
  observed.feature_branch = p.git('branch', '--show-current').replaceAll(date, '<DATE>');
  p.commitAll('Finish the first task');
  p.git('switch', '-q', 'main');
  observed.bug = { ...run(['parity-bug', '--prompt', 'It crashes.', '--workflow', 'bug', '--no-launch', '--base', 'origin/main']), ...taskState(date + '-parity-bug') };
  observed.bug_branch = p.git('branch', '--show-current').replaceAll(date, '<DATE>');
  observed.refusals = {
    bad_slug: run(['Bad_Slug', '--prompt', 'x', '--no-launch']),
    bad_workflow: run(['other-slug', '--prompt', 'x', '--workflow', 'chore', '--no-launch'])
  };
  p.write('dirty.txt', 'untracked\n');
  observed.refusals.dirty_tree = run(['dirty-slug', '--prompt', 'x', '--no-launch']);
  observed.git_status = scrub(p.gitRaw('status', '--porcelain=v1', '-uall'));
  return observed;
}

// ---------------------------------------------------------------------------------------------------------------
// Historical configured task (R2-11)

/**
 * The standard configured project (createProject defaults: remote `upstream`, default branch `trunk`, tasks.root work/audit)
 * whose single commit is re-created with fixed author, committer and dates, so its hash is the same on every machine. The
 * fixture task under tests/fixtures/historical-resume records that base commit.
 */
export function deterministicConfiguredProject(owner) {
  const p = createProject(owner);
  isolate(p);
  const stamp = '2026-12-01T09:00:00Z';
  Object.assign(p.env, { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp });
  p.git('commit', '-q', '--amend', '--no-edit', '--reset-author');
  p.git('push', '-q', '--force', 'upstream', 'trunk');
  delete p.env.GIT_AUTHOR_DATE;
  delete p.env.GIT_COMMITTER_DATE;
  return p;
}
