// Fixtures for the verification-reuse and stall-detection tests (plan revision 005; tests/verification-route.test.mjs,
// device-scope.test.mjs, progress-*.test.mjs, verification-dayflow-shape.test.mjs).
//
// Sections: (1) synthetic content manifests, (2) a version 2 configuration and isolated configured projects driven through the
// runtime CLI, (3) version 2 evidence built from `verify select` output, (4) device section fixtures, (5) progress fixtures with a
// fixed clock. Nothing here executes a configured command, reads a real checkout other than this repository's own sources, uses the
// network, a real service or the wall clock for decisions: every time is derived from BASE_MS.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { defaultConfig, mergeConfig, createProject } from './runtime-fixtures.mjs';
import { writeScratch, parsed, saveManifest, writeTaskFile, readTaskFile, idOf, GUIDE, sha256, FIXTURE_FILES } from './verification-fixtures.mjs';

export const HOST = process.platform === 'win32' ? 'windows' : 'linux';
export const SHELL = process.platform === 'win32' ? 'powershell' : 'posix';
export const hex = char => char.repeat(64);

// ---------------------------------------------------------------------------------------------------------------
// (1) Synthetic content manifests (the byte sequence of tools/workflow/fingerprint.mjs hashFiles, re-implemented independently)

/**
 * A valid content manifest. `files` maps a path to a string (a regular file), `{ content, mode }` (mode 0 or 0o111), or
 * `{ link: '<target>' }`. Paths are sorted as the real manifest sorts them.
 */
export function manifestOf(files) {
  const list = Object.keys(files).sort().map(path => {
    const spec = files[path];
    if (typeof spec === 'object' && spec.link !== undefined) return { path, type: 'link', target: spec.link };
    const content = typeof spec === 'string' ? spec : spec.content;
    const mode = typeof spec === 'string' ? 0 : (spec.mode ?? 0);
    return { path, type: 'file', mode, sha256: sha256(content) };
  });
  const hash = createHash('sha256');
  for (const file of list) {
    hash.update(file.path + '\0');
    if (file.type === 'link') hash.update('link\0' + file.target + '\0');
    else { hash.update('file\0' + file.mode + '\0'); hash.update(Buffer.from(file.sha256, 'hex')); }
  }
  return { schema_version: 1, fingerprint: hash.digest('hex'), files: list };
}
/** A copy of `files` with `patch` applied; a `null` value removes the path. */
export function withFiles(files, patch) {
  const out = { ...files };
  for (const [path, value] of Object.entries(patch)) { if (value === null) delete out[path]; else out[path] = value; }
  return out;
}

/** The base repository content of the route tests, as a file map. */
export const BASE_FILES = {
  'README.md': '# Readme\n', 'CLAUDE.md': 'instructions\n', 'AGENTS.md': 'agents\n', 'NOTES.txt': 'notes\n', 'kordrun.config.json': '{}\n',
  'src/app.kt': 'fun main() {}\n', 'docs/GUIDE.md': '# Guide\n', 'docs/PROCEDURE.md': '# Procedure\n', 'docs/notes/a.md': 'a\n', 'docs/notes/b.txt': 'b\n',
  'docs/AGENTS.md': 'nested instructions\n', 'assets/logo.bin': 'logo\n', '.github/workflows/ci.yml': 'name: ci\n', 'shared/core.kt': 'core\n'
};
export const NEUTRAL_PATHS = [
  { path: 'docs', kind: 'directory', extensions: ['.md'] }, { path: 'NOTES.txt', kind: 'file' }, { path: 'assets', kind: 'directory' }
];
export const PROCEDURES = ['docs/PROCEDURE.md'];

// ---------------------------------------------------------------------------------------------------------------
// (2) A version 2 configuration and configured projects

/** Commands used by the route tests. `build` covers `unit` and `lint-check` (not `assemble`); `validate` reads neutral files. */
export const routeCommands = () => ({
  build: { description: 'Build (also runs unit tests and lint)', argv: ['node', 'build.mjs'], exclusive_group: 'gradle', covers: ['unit', 'lint-check'] },
  unit: { description: 'Unit tests', argv: ['node', '--test'], exclusive_group: 'gradle', extra_args: true },
  'lint-check': { description: 'Lint', argv: ['node', 'lint.mjs'], exclusive_group: 'gradle' },
  assemble: { description: 'Assemble the debug build', argv: ['node', 'assemble.mjs'], exclusive_group: 'gradle', expected_minutes: 20 },
  validate: { description: 'Validate documents', argv: ['node', 'validate.mjs'], reads_neutral_paths: true },
  'build-all': { description: 'Builds and tests everything (declares no covers)', argv: ['node', 'build-all.mjs'] }
});

/** A version 2 project configuration for createProject (task root work/audit, scratch .scratch). */
export function routeConfig(patch = {}) {
  return mergeConfig(mergeConfig(defaultConfig(), {
    schema_version: 2,
    commands: routeCommands(),
    verification: {
      rules: [
        { id: 'code', applies_when: 'code changes', commands: ['build', 'unit', 'lint-check', 'assemble'] },
        { id: 'checks', applies_when: 'unit and lint only', commands: ['unit', 'lint-check'] },
        { id: 'all', applies_when: 'everything', commands: ['build-all', 'unit'] },
        { id: 'documents', applies_when: 'document changes', commands: ['validate'] },
        { id: 'prose', applies_when: 'prose only', commands: [] }
      ],
      neutral_paths: NEUTRAL_PATHS
    },
    ci: { required_checks: ['Build (Linux)'] },
    docs: [{ path: 'README.md', when: 'always' }, { path: GUIDE, when: 'user-facing changes' }],
    manual_acceptance: [{ id: 'ui', applies_when: 'UI changes', requirement: 'The owner confirms the UI', procedure: 'docs/PROCEDURE.md' }],
    // No shared paths by default: with them declared, decision C12 makes even `device: null` subject to the expansion rules, so the first
    // evidence of a chain (no prior) would need a reviewed baseline. Tests of the device rules use sharedPathsConfig().
    device_acceptance: { environment_retry_limit: 2 }
  }), patch);
}
/** routeConfig with device_acceptance.shared_paths declared (the `shared` directory). */
export const SHARED_DEVICE_PATHS = [{ path: 'shared', kind: 'directory' }];
export const sharedPathsConfig = (patch = {}) => routeConfig({ device_acceptance: { shared_paths: SHARED_DEVICE_PATHS }, ...patch });

/** Files committed in a route project (everything the configuration refers to plus the BASE_FILES that are not the config). */
export const routeProjectFiles = () => {
  const files = { ...FIXTURE_FILES };
  for (const [path, content] of Object.entries(BASE_FILES)) if (path !== 'kordrun.config.json' && path !== 'README.md') files[path] = content;
  return files;
};

/** A configured, pushed project and one started task. */
export function routeProject(t, { config = routeConfig(), files = routeProjectFiles(), slug = 'route-demo', remoteName = 'upstream', defaultBranch = 'trunk' } = {}) {
  const p = createProject(t, { config, remoteName, defaultBranch, initialFiles: files });
  const started = p.start(slug);
  return { p, taskPath: started.taskPath, id: idOf(started.taskPath) };
}

/** Decisions version 2 applying exactly the named rules; every list is present; manual acceptance and conditional docs not applicable. */
export function decisionsV2(applying, patch = {}) {
  const rules = ['code', 'checks', 'all', 'documents', 'prose'];
  return {
    schema_version: 2,
    rules: rules.map(id => ({ id, applies: applying.includes(id), reason: applying.includes(id) ? id + ' applies' : id + ' does not apply' })),
    manual_acceptance: [{ id: 'ui', applies: false, reason: 'no UI change' }],
    docs: [{ path: GUIDE, applies: false, reason: 'not user-facing' }],
    additional_commands: [], extra_args: {}, reuse_reviews: [],
    ...patch
  };
}
export const review = (command_id, rationale = 'The change cannot affect this command: it is documentation only.') =>
  ({ command_id, reviewer: 'Fixture Reviewer', rationale });

// ---------------------------------------------------------------------------------------------------------------
// (3) Version 2 evidence through the runtime CLI

/** `verify select` for a version 2 project. `prior` is a task-relative evidence path; `context` is `{ tool: version }` or null. */
export function selectV2(p, taskPath, decisions, { shell = SHELL, prior = null, tools = null, contextFile = null, extra = [] } = {}) {
  const file = writeScratch(p, 'decisions.json', decisions);
  const args = ['verify', 'select', taskPath, '--decisions', file, '--shell', shell];
  if (prior) args.push('--prior', prior);
  const context = contextFile ?? (tools ? writeScratch(p, 'context.json', { tools }) : null);
  if (context) args.push('--context', context);
  return parsed(p.run([...args, ...extra]));
}
export const checkV2 = (p, taskPath, rel) => parsed(p.run(['verify', 'check', taskPath, '--evidence', `${taskPath}/${rel}`]));
export const routeOf = selected => selected.out.evidence_template.route;
export const routeById = (selected, id) => routeOf(selected).find(entry => entry.command_id === id);
export const actionsOf = selected => Object.fromEntries(routeOf(selected).map(entry => [entry.command_id, entry.action]));
export const countActions = route => ({
  run: route.filter(entry => entry.action === 'run').length, covered: route.filter(entry => entry.action === 'covered').length,
  reused: route.filter(entry => entry.action === 'reused').length
});

/**
 * Build the evidence for a `verify select` result as a runner would: every `run` entry passed (outcomes may be overridden per
 * command ID), the manifest of the current tree saved under the task, review-only rules reviewed. Writes the file; returns
 * { rel, evidence, saved }.
 */
export function recordEvidence(p, taskPath, selected, { name, manifestName, outcomes = {}, mutate = null, device = undefined } = {}) {
  const manifestFile = manifestName ?? name.replace(/\.json$/, '') + '-content.json';
  const saved = saveManifest(p, taskPath, manifestFile);
  const evidence = structuredClone(selected.out.evidence_template);
  evidence.content = { manifest_path: saved.manifest_path, fingerprint: saved.fingerprint, after_manifest_path: null };
  evidence.shell_detail = 'fixture shell';
  evidence.results = selected.out.run.map(item => {
    const failed = outcomes[item.command_id] === 'failed';
    return { command_id: item.command_id, sequence: item.sequence, exit_status: failed ? 1 : 0, outcome: failed ? 'failed' : 'passed', summary: failed ? 'failed' : 'passed', counts: null };
  });
  evidence.review_only_results = evidence.review_only_results.map(item => ({ ...item, outcome: 'reviewed', reviewer: 'Fixture Reviewer', note: 'reviewed' }));
  if (device !== undefined) evidence.device = device;
  if (mutate) mutate(evidence);
  const rel = 'evidence/' + name;
  writeTaskFile(p, taskPath, rel, evidence);
  return { rel, evidence, saved };
}
export const readEvidence = (p, taskPath, rel) => readTaskFile(p, taskPath, rel);
/** The hash `prior.sha256` and `ran_in_sha256` use: sha256-utf8-lf-v1 of the evidence file. */
export function evidenceHash(p, taskPath, rel) {
  const text = readFileSync(join(p.root, ...taskPath.split('/'), ...rel.split('/')), 'utf8');
  return sha256(text.replaceAll('\r\n', '\n'));
}
/** Rewrite an evidence file in place with `edit(evidence)` (used to forge). Returns the new object. */
export function editEvidence(p, taskPath, rel, edit) {
  const evidence = readTaskFile(p, taskPath, rel);
  edit(evidence);
  writeTaskFile(p, taskPath, rel, evidence);
  return evidence;
}
export function writeSource(p, rel, content) { return p.write(rel, content); }
export function removeFile(p, rel) { return p.gitRaw('rm', '-q', '-f', rel); }
export const putFile = (p, rel, content) => { const target = join(p.root, ...rel.split('/')); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); };

/** Undo ordinary file edits within one table row. These fixtures never stage changes or edit links or modes. */
export function fixtureEdits(p) {
  const originals = new Map();
  function remember(rel) {
    if (originals.has(rel)) return;
    try { originals.set(rel, readFileSync(join(p.root, rel))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      originals.set(rel, null);
    }
  }
  return {
    touched: () => [...originals.keys()],
    edit(rel, content) { remember(rel); putFile(p, rel, content); },
    remove(rel) { remember(rel); unlinkSync(join(p.root, rel)); },
    restore() {
      for (const [rel, bytes] of originals) {
        if (bytes === null) rmSync(join(p.root, rel), { force: true });
        else putFile(p, rel, bytes);
      }
      originals.clear();
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------
// (4) Device section fixtures (plan section 4)

export const FP = hex('a');
export const stats = (tests = 1, failures = 0, errors = 0, skipped = 0) => ({ tests, failures, errors, skipped });
export const caseResult = (case_id, outcome = 'passed', extra = {}) => ({ case_id, outcome, environment_issue: null, counts: stats(), evidence_path: null, ...extra });
export const deviceRun = (run_id, results, extra = {}) => ({
  run_id, device_label: 'emulator-34', fingerprint: FP, retry_of: null, status: 'completed', environment_issue: null, note: null, results, ...extra
});
export const deviceCase = (id, purpose = 'changed-behavior') => ({ id, purpose });
/** A valid targeted device section with one passing reproduction case. */
export const targetedDevice = (patch = {}) => ({
  scope: 'targeted', reason_codes: ['reproduces-issue'], reason: 'The reported crash reproduces on a device.', policy_note: null,
  cases: [deviceCase('ReproTest.crashOnRotate', 'reproduction')], reused_cases: [],
  runs: [deviceRun('R001', [caseResult('ReproTest.crashOnRotate')])], ...patch
});
export const noneDevice = () => ({ scope: 'none', reason_codes: ['no-device-impact'], reason: 'Pure shared logic with host tests only.', policy_note: null, cases: [], reused_cases: [], runs: [] });
export const reusedCase = (id, from, extra = {}) => ({ id, from, basis: 'automatic', delta: { neutral: ['docs/GUIDE.md'], affecting: [] }, reviewer: null, rationale: null, ...extra });
export const reviewedCase = (id, from = 'evidence/001-verification.json') => reusedCase(id, from, {
  basis: 'reviewed', delta: null, reviewer: 'Fixture Reviewer', rationale: 'Only the swipe gesture handler changed; this class does not use it.'
});
/** Evidence stand-in for a version 2 `from`: a passing last outcome for each listed case. */
export const fromEvidence = (cases, outcome = 'passed') => ({
  schema_version: 2, device: { scope: 'targeted', runs: [deviceRun('R001', cases.map(id => caseResult(id, outcome)))] }
});

/** Task Flows F001 as recorded: R001 completed with 962 non-acceptance tests passed and 17 acceptance cases invalid (display-state); R002 invalid (system-dialog) retrying R001; R003 completed with one intermittent case. */
export function taskFlowsF001() {
  const acceptance = Array.from({ length: 17 }, (_, index) => 'acceptance-' + String(index + 1).padStart(2, '0'));
  const suite = 'non-acceptance-suite';
  return {
    acceptance,
    device: {
      scope: 'expanded', reason_codes: ['shared-behavior-changed', 'project-policy'], reason: 'The change touches paths declared shared; the full acceptance set is rerun.',
      policy_note: 'Run the full suite when shared code changes', cases: [deviceCase(suite, 'regression'), ...acceptance.map(id => deviceCase(id, 'changed-behavior'))], reused_cases: [],
      runs: [
        deviceRun('R001', [caseResult(suite, 'passed', { counts: stats(962) }), ...acceptance.map(id => caseResult(id, 'invalid', { environment_issue: 'display-state', counts: null }))]),
        deviceRun('R002', acceptance.map(id => caseResult(id, 'invalid', { environment_issue: 'system-dialog', counts: null })),
          { status: 'invalid', environment_issue: 'system-dialog', retry_of: 'R001' }),
        deviceRun('R003', acceptance.map((id, index) => caseResult(id, index === 16 ? 'intermittent' : 'passed')), { retry_of: 'R002' })
      ]
    }
  };
}
/** Task Flows F002: a targeted run with a reproduction case. */
export const taskFlowsF002 = () => targetedDevice({ cases: [deviceCase('FlowsRepro.dragReorder', 'reproduction')], runs: [deviceRun('R001', [caseResult('FlowsRepro.dragReorder')])] });
/** Planner Shortcuts F002: the gesture classes were rerun, the other classes are reviewed reuse. */
export const plannerShortcutsF002 = () => ({
  scope: 'targeted', reason_codes: ['covers-changed-behavior'], reason: 'The gesture handling changed; only the gesture classes need a device run.', policy_note: null,
  cases: [deviceCase('GestureSwipe', 'changed-behavior'), deviceCase('GestureLongPress', 'changed-behavior')],
  reused_cases: [reviewedCase('ListRendering'), reviewedCase('SettingsScreen')],
  runs: [deviceRun('R001', [caseResult('GestureSwipe'), caseResult('GestureLongPress')])]
});

// ---------------------------------------------------------------------------------------------------------------
// (5) Progress fixtures with a fixed clock

export const BASE_MS = Date.parse('2026-03-02T09:00:00.000Z');
/** The ISO time `minutes` after the fixed base (fractions allowed). */
export const T = minutes => new Date(BASE_MS + Math.round(minutes * 60000)).toISOString();
export const MIN = 60000;

/** A stored record as readTaskRecords returns it (without the evidence member, which the pure functions do not read). */
export const rec = (sequence, minutes, event) => ({ schema_version: 1, sequence, recorded_at: T(minutes), event });
export const dispatchEvent = (id = 'D001', worker = 'W-impl') => ({
  type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role: 'kordrun:implementer', runtime_id: null, prompt_path: `agents/${id}-prompt.md`
});
export const resultEvent = (id = 'D001', outcome = 'completed') => ({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md` });
export const checkpointEvent = (stage = 'work') => ({ type: 'checkpoint', stage, next_action: 'continue', open_items: [] });
export const waitSpec = (kind, action, extra = {}) => ({
  kind, action, ref: null, expected_minutes: null, resets_at: null, declared_after_fact: false, started_at: null, ...extra
});
/** A `progress` event as `runtime record --input` accepts it (every member present). */
export const progressEvent = (phase, wait = null, extra = {}) => ({ type: 'progress', phase, step: null, counter: null, wait, note: null, ...extra });
/** An observation as observationsFromRecords produces for a collector event. */
export const collectorObservation = (minutes, kind = 'api_request') => ({ at: T(minutes), source: 'collector', kind, timestamp_source: 'received' });
export const recordObservation = (minutes, kind = 'checkpoint') => ({ at: T(minutes), source: 'record', kind, timestamp_source: 'recorded' });

/** The thresholds of plan section 5.3 as plain numbers, with optional overrides. */
export const thresholdsWith = (defaults, over = {}) => ({ ...defaults, ...over });

/**
 * An unconfigured in-process task directory like tests/outcome-record.test.mjs (no Git needed). `record(event, minutes)` appends
 * through the real recorder with the recorder's test-only clock; every stored time is therefore deterministic.
 */
export function plainTask(root, tasksRoot = 'docs/tasks', id = '2026-12-05-progress') {
  const task = tasksRoot + '/' + id;
  const put = (path, content) => { const full = join(root, task, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, content); };
  put('task.json', JSON.stringify({ id }));
  return { root, task, tasksRoot, id, put, read: path => readFileSync(join(root, task, path), 'utf8') };
}

/** Copy an evidence file to another name and edit the copy; the original stays valid. Returns the edited object. */
export function copyEvidence(p, taskPath, from, to, edit) {
  const directory = join(p.root, ...taskPath.split('/'));
  const target = join(directory, ...to.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, readFileSync(join(directory, ...from.split('/'))));
  return editEvidence(p, taskPath, to, edit);
}
/** The diagnostic codes of a `kordrun-diagnostics` output. */
export const diagnosticCodes = result => (result.out?.diagnostics ?? []).map(item => item.code);
