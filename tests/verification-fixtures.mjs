// Fixtures for the verification, delivery and CI-readiness integration tests. Like runtime-fixtures.mjs this module
// imports nothing from tools/workflow; every behaviour is driven through the runtime CLI. All repositories are isolated
// temporary repositories with a bare remote. Nothing here executes a configured command.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { json } from './config-fixtures.mjs';
import { execFile } from 'node:child_process';
import { defaultConfig, mergeConfig, createProject, RUNTIME } from './runtime-fixtures.mjs';

export const GUIDE = 'docs/GUIDE.md';
export const idOf = taskPath => taskPath.split('/').at(-1);
export const sha256 = value => createHash('sha256').update(value).digest('hex');
/** The documented argv hash: sha256 of the JSON array of the resolved argv followed by the extra arguments. */
export const argvSha = (argv, extra = []) => sha256(JSON.stringify([...argv, ...extra]));
export const hasWindowsHost = process.platform === 'win32';

/** A configured project with commands, rules (including a review-only rule), docs, manual acceptance and CI checks. */
export function verificationConfig(patch = {}) {
  return mergeConfig(mergeConfig(defaultConfig(), {
    commands: {
      lint: { description: 'Lint the sources', argv: ['node', 'lint.mjs'] },
      'unit-tests': { description: 'Unit tests', argv: ['node', '--test'], cwd: 'tools', extra_args: true, exclusive_group: 'build' },
      build: { description: 'Build the bundle', argv: ['node', 'build.mjs'], cwd: 'app', exclusive_group: 'build' },
      quirky: { description: 'Literal arguments', argv: ['node', '-e', "it's", 'app.dayflow.task.* extra', '$HOME'] },
      wrapper: {
        description: 'Platform wrapper (never run)',
        platforms: { windows: { argv: ['./wrapper.bat'] }, linux: { argv: ['./wrapper.sh'] } },
        extra_args: true
      }
    },
    verification: {
      rules: [
        { id: 'code', applies_when: 'source changes', commands: ['lint', 'unit-tests'] },
        { id: 'bundle', applies_when: 'build changes', commands: ['build', 'lint'] },
        { id: 'prose', applies_when: 'prose-only changes', commands: [] }
      ]
    },
    ci: { required_checks: ['Build (Linux)'] },
    docs: [{ path: 'README.md', when: 'always' }, { path: GUIDE, when: 'user-facing changes' }],
    manual_acceptance: [{ id: 'ui', applies_when: 'UI changes', requirement: 'The owner confirms the UI', procedure: GUIDE }]
  }), patch);
}

/** Files the configuration above refers to. */
export const FIXTURE_FILES = { [GUIDE]: '# Guide\n', 'tools/placeholder.txt': 'tools\n', 'app/placeholder.txt': 'app\n', 'src/code.txt': 'code\n' };

/**
 * A configured project with the referenced files committed and pushed, and one started feature task.
 * Options: config, slug, files (extra files to commit before the start), start (false: no task).
 */
export function verificationProject(t, { config = verificationConfig(), slug = 'verify-demo', files = {}, start = true, remoteName = 'upstream', defaultBranch = 'trunk' } = {}) {
  const p = createProject(t, { config, remoteName, defaultBranch });
  for (const [rel, content] of Object.entries({ ...FIXTURE_FILES, ...files })) p.write(rel, content);
  p.commitAll('Fixture files');
  p.git('push', '-q', remoteName, p.defaultBranch);
  if (!start) return { p, taskPath: null, id: null, branch: null };
  const started = p.start(slug);
  return { p, taskPath: started.taskPath, id: idOf(started.taskPath), branch: started.branch };
}

/** An unconfigured (bootstrap) project with one started task. */
export function bootstrapProject(t, { slug = 'bootstrap-demo', files = {} } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  for (const [rel, content] of Object.entries(files)) p.write(rel, content);
  if (Object.keys(files).length) { p.commitAll('Fixture files'); p.git('push', '-q', 'origin', p.defaultBranch); }
  const started = p.start(slug);
  return { p, taskPath: started.taskPath, id: idOf(started.taskPath), branch: started.branch };
}

// ---------------------------------------------------------------------------------------------------------------
// Decisions

export const standardDecisions = (patch = {}) => ({
  schema_version: 1,
  rules: [
    { id: 'code', applies: true, reason: 'source changed' },
    { id: 'bundle', applies: false, reason: 'no build change' },
    { id: 'prose', applies: false, reason: 'code changed' }
  ],
  manual_acceptance: [{ id: 'ui', applies: false, reason: 'no UI change' }],
  docs: [{ path: GUIDE, applies: false, reason: 'not user-facing' }],
  additional_commands: [],
  extra_args: {},
  ...patch
});

/** Decisions applying exactly the named rules (all others decided as not applicable). */
export const decisionsFor = (applying, patch = {}) => standardDecisions({
  rules: ['code', 'bundle', 'prose'].map(id => ({ id, applies: applying.includes(id), reason: applying.includes(id) ? id + ' applies' : id + ' does not apply' })),
  ...patch
});

let counter = 0;
export function writeScratch(p, name, value) {
  counter += 1;
  const rel = `.scratch/${counter}-${name}`;
  p.write(rel, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return rel;
}

/** `verify select`; returns { status, out (parsed or null), raw }. */
export function selectCli(p, taskPath, decisions, { shell = 'powershell', options } = {}) {
  const file = writeScratch(p, 'decisions.json', decisions);
  return parsed(p.run(['verify', 'select', taskPath, '--decisions', file, '--shell', shell], options));
}

export function parsed(result) {
  let out = null;
  try { out = JSON.parse(result.stdout); } catch { /* the caller's assertions report it */ }
  return { status: result.status, out, raw: result.out, stdout: result.stdout };
}

export const contextCli = (p, taskPath, options) => parsed(p.run(['verify', 'context', taskPath], options));

// ---------------------------------------------------------------------------------------------------------------
// Evidence

/** The configuration reference of the latest config-resolution record, read from the audit files themselves. */
export function configurationReference(p, taskPath) {
  const record = p.configRecords(taskPath).at(-1);
  const evidence = p.evidence(taskPath, record);
  return {
    record_sequence: record.sequence,
    resolution_path: record.event.resolution_path,
    resolution_sha256: record.evidence.sha256,
    project_sha256: evidence.resolution.sources.find(source => source.label === 'kordrun.config.json').sha256,
    shared_label: evidence.resolution.shared_defaults.label,
    shared_sha256: evidence.resolution.shared_defaults.sha256,
    platform: evidence.resolution.platform
  };
}

export const resolvedArgv = (p, taskPath, commandId) =>
  p.evidence(taskPath, p.configRecords(taskPath).at(-1)).resolution.effective.resolved_commands[commandId].argv;

export function writeTaskFile(p, taskPath, rel, value) {
  const target = join(p.root, ...taskPath.split('/'), ...rel.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, typeof value === 'string' || Buffer.isBuffer(value) ? value : json(value));
  return rel;
}
export const readTaskFile = (p, taskPath, rel) => JSON.parse(readFileSync(join(p.root, ...taskPath.split('/'), ...rel.split('/')), 'utf8'));
export const taskFileExists = (p, taskPath, rel) => existsSync(join(p.root, ...taskPath.split('/'), ...rel.split('/')));

/** Save the current content manifest as task evidence; returns its reference. */
export function saveManifest(p, taskPath, name = '004-content.json', options) {
  const manifest = JSON.parse(p.ok(['fingerprint', '--manifest'], options).stdout);
  writeTaskFile(p, taskPath, 'evidence/' + name, manifest);
  return { manifest, manifest_path: 'evidence/' + name, fingerprint: manifest.fingerprint };
}

/**
 * Build a complete, valid verification evidence object from a `verify select` output.
 * `overrides` may replace any top-level member; `mutate(evidence)` edits the finished object.
 */
export function buildEvidence(p, taskPath, selected, decisions, { shell = 'powershell', manifestName = '004-content.json', overrides = {}, mutate, options, saved: given } = {}) {
  const saved = given ?? saveManifest(p, taskPath, manifestName, options);
  const selection = structuredClone(selected.out.selection);
  decisions = structuredClone(decisions);
  const results = selection.commands.map((command, index) => ({
    command_id: command.command_id, sequence: index + 1, exit_status: 0, outcome: 'passed', summary: 'passed', counts: null
  }));
  const evidence = {
    schema_version: 1,
    kind: 'kordrun-verification',
    task_id: idOf(taskPath),
    project_id: 'rt-demo',
    configuration: configurationReference(p, taskPath),
    content: { manifest_path: saved.manifest_path, fingerprint: saved.fingerprint, after_manifest_path: null },
    shell,
    shell_detail: 'fixture shell',
    decisions,
    selection,
    results,
    review_only_results: selection.review_only.map(rule => ({ rule_id: rule, outcome: 'reviewed', reviewer: 'fixture reviewer', note: 'reviewed' })),
    manual: decisions.manual_acceptance.map(item => ({ id: item.id, status: item.applies ? 'pending' : 'not-applicable', evidence_path: null })),
    additional_checks: [],
    reuse: null,
    ...overrides
  };
  if (mutate) mutate(evidence);
  return { evidence, manifest: saved.manifest, saved };
}

/** Write an evidence object under the task's evidence directory; returns the task-relative path. */
export function saveEvidence(p, taskPath, evidence, name = '005-verification.json') {
  return writeTaskFile(p, taskPath, 'evidence/' + name, evidence);
}

/** The CLI argument naming an evidence file (a repository-relative path). */
export const evidenceArg = (taskPath, rel) => `${taskPath}/${rel}`;

export function checkCli(p, taskPath, rel, options) {
  return parsed(p.run(['verify', 'check', taskPath, '--evidence', evidenceArg(taskPath, rel)], options));
}

/**
 * select + build + save + check in one call. Returns everything; `check` is the parsed `verify check` result.
 */
export function selectBuildCheckCli(p, taskPath, decisions, options = {}) {
  const selected = selectCli(p, taskPath, decisions, { shell: options.shell ?? 'powershell', options: options.run });
  if (selected.status !== 0) throw new Error('verify select failed:\n' + selected.raw);
  const built = buildEvidence(p, taskPath, selected, decisions, options);
  const rel = saveEvidence(p, taskPath, built.evidence, options.name ?? '005-verification.json');
  return { selected, ...built, rel, check: checkCli(p, taskPath, rel, options.run) };
}

// ---------------------------------------------------------------------------------------------------------------
// Searching JSON output without depending on its exact nesting

export function findAll(value, predicate, out = []) {
  if (Array.isArray(value)) value.forEach(item => findAll(item, predicate, out));
  else if (value && typeof value === 'object') {
    if (predicate(value)) out.push(value);
    Object.values(value).forEach(item => findAll(item, predicate, out));
  }
  return out;
}
export const findById = (value, id) => findAll(value, item => item.id === id)[0];

/** Every spelling of an absolute location that must never reach audit-safe output: native, `/`, doubled `\`, MSYS `/c/...`. */
export function absoluteForms(...paths) {
  const forms = new Set();
  for (const raw of paths) {
    for (const value of [raw, raw.replaceAll('\\', '/'), raw.replaceAll('/', '\\')]) {
      forms.add(value);
      forms.add(value.replaceAll('\\', '\\\\'));
      const drive = /^([A-Za-z]):[\\/]/.exec(value);
      if (drive) {
        const rest = value.slice(3).replaceAll('\\', '/');
        forms.add(`/${drive[1].toLowerCase()}/${rest}`);
        forms.add(`/${drive[1].toUpperCase()}/${rest}`);
        forms.add(drive[1].toLowerCase() + value.slice(1));
        forms.add(drive[1].toUpperCase() + value.slice(1));
      }
    }
  }
  return [...forms].filter(Boolean);
}

/**
 * Run `verify check` for several evidence files concurrently (the command is read-only). Resolves to parsed results in order:
 * { status, out, raw, stdout }. Used to keep the many-variant tests fast.
 */
export async function checkManyCli(p, taskPath, rels, { runtime = RUNTIME, concurrency = 8 } = {}) {
  const results = new Array(rels.length);
  let next = 0;
  const worker = async () => {
    while (next < rels.length) {
      const index = next++;
      results[index] = await new Promise(resolve => {
        execFile(process.execPath, [runtime, 'verify', 'check', taskPath, '--evidence', evidenceArg(taskPath, rels[index])],
          { cwd: p.root, env: p.env, encoding: 'utf8', timeout: 120000 }, (error, stdout, stderr) => {
            resolve(parsed({ status: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout, stderr, out: `${stdout}\n${stderr}` }));
          });
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, rels.length) }, worker));
  return results;
}

/**
 * Give an earlier task an audit in the older delivery format (D011 item 3): a checkpoint listing `items`, then a delivery
 * record that was written before `open_items` was explicit. New records must carry open_items, so the field is removed
 * from the stored record afterwards, exactly as the historical schema-1 records look. Returns the rewritten record file.
 */
export function recordLegacyDelivery(p, taskPath, { items, adoptLegacy = false }) {
  const flags = adoptLegacy ? ['--adopt-legacy'] : [];
  p.write('.scratch/legacy-checkpoint.json', JSON.stringify({ type: 'checkpoint', stage: 'Earlier work', next_action: 'Deliver', open_items: items }));
  p.ok(['record', taskPath, '--input', '.scratch/legacy-checkpoint.json', ...flags]);
  writeTaskFile(p, taskPath, 'evidence/legacy-delivery.md', '# Delivered locally\n');
  p.write('.scratch/legacy-delivery.json', JSON.stringify({ type: 'delivery', state: 'local-complete', evidence_path: 'evidence/legacy-delivery.md', open_items: [] }));
  p.ok(['record', taskPath, '--input', '.scratch/legacy-delivery.json', ...flags]);
  const directory = join(p.root, ...taskPath.split('/'), 'records');
  const last = readdirSync(directory).filter(name => /^\d+\.json$/.test(name)).sort().at(-1);
  const file = join(directory, last);
  const record = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(record.event.type, 'delivery');
  delete record.event.open_items;
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  return { file, sequence: record.sequence };
}

/**
 * Make the latest config-resolution look as if it had been recorded on the other platform (M-1): the platform field and the
 * resolved argv of platform-specific commands are rewritten and the record's evidence hash is refreshed, so the task still
 * reads as verified. Nothing else changes (same sources, so resume sees no configuration change). Returns the other platform.
 */
export function forgeOtherPlatformResolution(p, taskPath) {
  const record = p.configRecords(taskPath).at(-1);
  const taskDirectory = join(p.root, ...taskPath.split('/'));
  const file = join(taskDirectory, ...record.event.resolution_path.split('/'));
  const document = JSON.parse(readFileSync(file, 'utf8'));
  const resolution = document.resolution;
  const other = resolution.platform === 'windows' ? 'linux' : 'windows';
  resolution.platform = other;
  const wrapper = resolution.effective.resolved_commands.wrapper;
  if (wrapper) wrapper.argv = [other === 'windows' ? './wrapper.bat' : './wrapper.sh'];
  const text = JSON.stringify(document, null, 2) + '\n';
  writeFileSync(file, text);
  const recordFile = join(taskDirectory, 'records', String(record.sequence).padStart(6, '0') + '.json');
  const stored = JSON.parse(readFileSync(recordFile, 'utf8'));
  stored.evidence.sha256 = sha256(text.replaceAll('\r\n', '\n'));
  writeFileSync(recordFile, JSON.stringify(stored, null, 2) + '\n');
  invalidate(p);
  return other;
}

// ---------------------------------------------------------------------------------------------------------------
// In-process runtime (K-7). The consumers (verify, delivery-context, ci-readiness) run through the very `main` functions the
// CLI calls, with the same dependency object, but without a node start-up per call and with the task configuration (which costs
// several git processes) resolved once until the repository changes. Decision tables and repeated variants use these;
// every command keeps real CLI cases (selectCli, checkCli, contextCli, p.run) and the installed artifact runs only as a CLI.

const states = new WeakMap();
const READ_ONLY_GIT = new Set(['rev-parse', 'status', 'ls-tree', 'show', 'log', 'diff', 'cat-file', 'for-each-ref', 'ls-files']);
/** The per-project cache; any call that can change the configuration, the records or the checkout empties it. */
function stateOf(p) {
  if (states.has(p)) return states.get(p);
  const state = { configurations: new Map() };
  states.set(p, state);
  const wrap = (name, changes) => {
    const original = p[name];
    if (typeof original !== 'function') return;
    p[name] = (...args) => { if (changes(args)) state.configurations.clear(); return original.apply(p, args); };
  };
  wrap('run', args => ['resume', 'record', 'start', 'bind', 'report'].includes(args[0]?.[0]));
  wrap('commitConfig', () => true);
  wrap('commitAll', () => true);
  wrap('write', args => /(^|[\\/])kordrun\.config\.json$/.test(String(args[0])));
  wrap('git', args => !READ_ONLY_GIT.has(args[0]) && !(args[0] === 'branch' && args[1] === '--show-current'));
  return state;
}
/** Forget the cached task configuration (after changes made behind the project's back). */
export const invalidate = p => stateOf(p).configurations.clear();

let modules = null;
async function load() {
  modules ??= {
    runtime: await import('../tools/workflow/plugin-runtime.mjs'),
    startTask: await import('../tools/workflow/start-task.mjs'),
    fingerprint: await import('../tools/workflow/fingerprint.mjs'),
    context: await import('../tools/workflow/project-context.mjs'),
    verification: await import('../tools/workflow/verification.mjs'),
    delivery: await import('../tools/workflow/delivery.mjs'),
    ci: await import('../tools/workflow/ci-readiness.mjs')
  };
  return modules;
}
async function withEnvironment(p, fn) {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, p.env);
  try { return await fn(); } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}
function scrub(root, text) {
  let value = String(text);
  for (const form of new Set([root, root.replaceAll('\\', '/')])) value = value.split(form).join('<repository>');
  return value;
}

/** Run `verify|delivery-context|ci-readiness` args in this process. Resolves like `parsed(p.run(...))`: { status, out, raw, stdout }. */
/** `transformCheck(result)` (optional) rewrites each `verify check` result the consumer reads (a stub for output no real check can print). */
export async function consumerIn(p, command, args, { transformCheck = null } = {}) {
  const { runtime, startTask, fingerprint, context, verification, delivery, ci } = await load();
  const state = stateOf(p);
  const root = realpathSync(p.root);
  const deps = {
    root, cwd: p.root, listBranchTasks: runtime.listBranchTasks, git: startTask.git, gitBytes: startTask.gitBytes, preconditionError: runtime.preconditionError,
    taskConfiguration: (at, taskPath, options = {}) => {
      const key = taskPath + '|' + JSON.stringify(options);
      if (!state.configurations.has(key)) state.configurations.set(key, runtime.taskConfiguration(at, taskPath, options));
      return state.configurations.get(key);
    },
    readTaskFile: (taskPath, rel, options) => runtime.readTaskFile(root, taskPath, rel, options),
    taskFileExists: (taskPath, rel) => runtime.taskFileExists(root, taskPath, rel),
    manifest: ({ exclude } = {}) => fingerprint.manifest(root, { exclude }),
    compareManifests: fingerprint.compareManifests, validateManifest: fingerprint.validateManifest,
    changedSources: (previous, next) => context.changedSources(previous, next),
    checkVerification: async (taskPath, rel, options) => {
      const result = await verification.checkEvidence(taskPath, rel, deps, options);
      return transformCheck ? transformCheck(result) : result;
    }
  };
  return withEnvironment(p, async () => {
    try {
      const main = command === 'verify' ? verification.verifyMain : command === 'delivery-context' ? delivery.deliveryContextMain : ci.ciReadinessMain;
      const result = await main(args, deps);
      const stdout = JSON.stringify(result.output, null, 2) + '\n';
      return parsed({ status: result.exitCode, stdout, stderr: '', out: stdout });
    } catch (error) {
      if (error?.code !== 'ERR_KORDRUN_PRECONDITION') throw error;
      const stdout = JSON.stringify({ kind: 'kordrun-precondition', code: error.precondition, message: scrub(root, error.message), details: error.details ?? {} }, null, 2) + '\n';
      return parsed({ status: 3, stdout, stderr: '', out: stdout });
    }
  });
}

export async function select(p, taskPath, decisions, { shell = 'powershell', options } = {}) {
  if (options) return selectCli(p, taskPath, decisions, { shell, options });
  const file = writeScratch(p, 'decisions.json', decisions);
  return consumerIn(p, 'verify', ['select', taskPath, '--decisions', file, '--shell', shell]);
}
export async function context(p, taskPath, options) {
  return options ? contextCli(p, taskPath, options) : consumerIn(p, 'verify', ['context', taskPath]);
}
export async function check(p, taskPath, rel, options) {
  return options ? checkCli(p, taskPath, rel, options) : consumerIn(p, 'verify', ['check', taskPath, '--evidence', evidenceArg(taskPath, rel)]);
}
/** In-process counterpart of the CLI check for many evidence files (sequential: the shared work is cached, not parallel). */
export async function checkMany(p, taskPath, rels) {
  const results = [];
  for (const rel of rels) results.push(await check(p, taskPath, rel));
  return results;
}
/** select + build + save + check, in process. */
export async function selectBuildCheck(p, taskPath, decisions, options = {}) {
  const selected = await select(p, taskPath, decisions, { shell: options.shell ?? 'powershell', options: options.run });
  if (selected.status !== 0) throw new Error('verify select failed:\n' + selected.raw);
  const built = buildEvidence(p, taskPath, selected, decisions, options);
  const rel = saveEvidence(p, taskPath, built.evidence, options.name ?? '005-verification.json');
  return { selected, ...built, rel, check: await check(p, taskPath, rel, options.run) };
}
export const deliverIn = (p, taskPath, extra = []) => consumerIn(p, 'delivery-context', [taskPath, ...extra]);
export const ciReadinessIn = (p, taskPath, input, options) => consumerIn(p, 'ci-readiness', [taskPath, '--input', input], options);
