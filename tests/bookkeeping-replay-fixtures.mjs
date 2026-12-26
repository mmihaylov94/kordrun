// Shared fixtures for the lightweight-route and batched-bookkeeping tests (tests/verify-run.test.mjs, tests/ci-wait.test.mjs,
// tests/bookkeeping-replay.test.mjs). Like the other fixture modules this one imports nothing from tools/workflow, so a missing
// implementation module fails only the test files that need it. Every repository is an isolated temporary repository; nothing
// here uses the network, a real `gh`, a real token or a real service.
//
// Sections: (1) the fake project check, (2) a fake `gh` and clock installed into the runtime CLI through a --import preload,
// (3) shell discovery, (4) the Dayflow-shaped configured repository used by the proof, (5) small helpers.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { defaultConfig, mergeConfig } from './runtime-fixtures.mjs';
import { writeScratch } from './verification-fixtures.mjs';
import { DERIVED_WORKFLOW_YAML, WORKFLOW_FILE, LINUX, WINDOWS } from './ci-fixtures.mjs';

export const sha256 = value => createHash('sha256').update(value).digest('hex');
/** Canonical JSON with sorted keys, independently written (the batch hash in task-record.mjs is specified to use the same form). */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------------------------------------------
// (1) The fake project check. Configured commands are `node fake-check.mjs <id> [args]`; it appends one JSON line per execution to
// .scratch/exec/log.jsonl (the scratch directory is ignored by the fixture repository, so the content manifest does not change)
// and reacts to control files in .scratch/exec/ named after the command ID:
//   fail-<id>   exit 3 and print its text on stderr
//   hang-<id>   start a grandchild process that would write .scratch/exec/grandchild-<id> after 5 s, then wait for 60 s
//   touch-<id>  append a line to the tracked file named in the control file (the content changes during the run)
//   print-<id>  print the control file's text on stdout
//   args-<id>   record the received arguments as .scratch/exec/args-<id>.json
//   stdin-<id>  record what the check can read from its standard input as .scratch/exec/stdin-<id>.txt
//   block-<id>  announce the start, then wait until .scratch/exec/release exists (an interrupted run in a test)
export const FAKE_CHECK = `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const [id, ...rest] = process.argv.slice(2);
const dir = '.scratch/exec';
mkdirSync(dir, { recursive: true });
const control = name => (existsSync(dir + '/' + name + '-' + id) ? readFileSync(dir + '/' + name + '-' + id, 'utf8') : null);
appendFileSync(dir + '/log.jsonl', JSON.stringify({ id, argc: rest.length }) + '\\n');
if (control('args') !== null) writeFileSync(dir + '/args-' + id + '.json', JSON.stringify(rest));
const printed = control('print');
if (printed !== null) process.stdout.write(printed);
const touched = control('touch');
if (touched !== null) appendFileSync(touched.trim(), 'changed during the run\\n');
if (control('stdin') !== null) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { data += chunk; });
  await new Promise(resolve => { process.stdin.on('end', resolve); process.stdin.on('error', resolve); setTimeout(resolve, 3000); });
  writeFileSync(dir + '/stdin-' + id + '.txt', data);
  process.stdin.pause();
}
const failed = control('fail');
if (failed !== null) { process.stderr.write(failed); process.exit(3); }
if (control('hang') !== null) {
  spawn(process.execPath, ['-e', "setTimeout(() => require('node:fs').writeFileSync('" + dir + "/grandchild-" + id + "', 'survived'), 5000)"], { stdio: 'ignore' });
  await new Promise(resolve => setTimeout(resolve, 60000));
}
if (control('block') !== null) {
  const deadline = Date.now() + 30000;
  while (!existsSync(dir + '/release') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
}
`;

/** The executions the fake check recorded (project-relative log), in order. */
export function executions(root) {
  const file = join(root, '.scratch', 'exec', 'log.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
}
export const executionIds = root => executions(root).map(item => item.id);
/** Write a control file for the fake check (see above). */
export function control(root, name, id, text = 'x') {
  const file = join(root, '.scratch', 'exec', name + '-' + id);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}
// control() creates the directory. A late teardown must never recreate a removed fixture.
export const releaseChecks = root => writeFileSync(join(root, '.scratch', 'exec', 'release'), 'go');

// ---------------------------------------------------------------------------------------------------------------
// (2) A fake `gh` and a fake clock for the runtime CLI. The runtime is started with `node --import <preload>`; the preload wraps
// child_process (execFile, execFileSync, spawn, spawnSync) so that a command named `gh` is answered from a scenario file and is
// never started. Other commands (git, the project checks) run for real. With KORDRUN_FAKE_CLOCK the preload also replaces Date,
// setTimeout and timers/promises, so a sleep advances a fake clock and returns at once; with KORDRUN_TIMER_SCALE a timer of one
// minute or more is shortened to 1.5 s (a timeout test) and every requested delay is logged. The same core answers the old-path
// coordinator's direct `gh` calls in the replay (node fake-gh.mjs <args>).
//
// Scenario (JSON): { responses: { <kind>: [ { stdout, stderr, status } ... ] } }. The n-th call of a kind gets the n-th entry (the
// last one repeats); `stdout` may be an object (JSON-encoded). A kind without an entry fails with HTTP 404 on stderr. Every call is
// appended to calls.jsonl as { kind, args }; call counts persist in counts.json so separate processes share them.
export const GH_KINDS = ['pr_view', 'head_recheck', 'run_list', 'rulesets', 'branch', 'branch_protection', 'check_runs', 'pr_ready', 'unknown'];

const GH_CORE = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function classify(args) {
  const [a, b] = args;
  if (a === 'pr' && b === 'view') {
    const json = args[args.indexOf('--json') + 1] ?? '';
    return json === 'headRefOid' ? 'head_recheck' : json.includes('statusCheckRollup') ? 'pr_view' : 'unknown';
  }
  if (a === 'pr' && b === 'ready') return 'pr_ready';
  if (a === 'run' && b === 'list') return 'run_list';
  if (a === 'api') {
    const path = String(args[1] ?? '');
    if (/\\/rules\\/branches\\//.test(path)) return 'rulesets';
    if (/\\/commits\\/[0-9a-f]{40}\\/check-runs$/.test(path)) return 'check_runs';
    if (/\\/branches\\/[^/]+\\/protection$/.test(path)) return 'branch_protection';
    if (/\\/branches\\/[^/]+$/.test(path)) return 'branch';
  }
  return 'unknown';
}
export function respond(args, dir) {
  const kind = classify(args);
  const scenario = JSON.parse(readFileSync(join(dir, 'scenario.json'), 'utf8'));
  const countsFile = join(dir, 'counts.json');
  const counts = existsSync(countsFile) ? JSON.parse(readFileSync(countsFile, 'utf8')) : {};
  const index = counts[kind] ?? 0;
  counts[kind] = index + 1;
  writeFileSync(countsFile, JSON.stringify(counts));
  appendFileSync(join(dir, 'calls.jsonl'), JSON.stringify({ kind, args }) + '\\n');
  const list = scenario.responses?.[kind];
  if (!Array.isArray(list) || list.length === 0) return { kind, stdout: '', stderr: kind === 'pr_ready' ? '' : 'gh: Not Found (HTTP 404)\\n', status: kind === 'pr_ready' ? 0 : 1 };
  const entry = list[Math.min(index, list.length - 1)];
  const stdout = typeof entry.stdout === 'string' ? entry.stdout : JSON.stringify(entry.stdout ?? '');
  return { kind, stdout, stderr: entry.stderr ?? '', status: entry.status ?? 0 };
}
`;

const GH_CLI = `import { respond } from './fake-gh-core.mjs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const result = respond(process.argv.slice(2), dirname(fileURLToPath(import.meta.url)));
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.status;
`;

const PRELOAD = `import childProcess from 'node:child_process';
import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
import { appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { respond } from './fake-gh-core.mjs';
const dir = dirname(fileURLToPath(import.meta.url));
const isGh = command => /(?:^|[\\\\/])gh(?:\\.exe)?$/i.test(String(command));
const shape = (value, options) => (options && (options.encoding === 'buffer' || options.encoding === null) ? Buffer.from(value) : value);
const fail = (result, args) => Object.assign(new Error('Command failed: gh ' + args.join(' ') + '\\n' + result.stderr), { code: result.status, killed: false, signal: null, cmd: 'gh ' + args.join(' ') });
const real = { execFile: childProcess.execFile, execFileSync: childProcess.execFileSync, spawn: childProcess.spawn, spawnSync: childProcess.spawnSync };
function normalize(args, options, callback) {
  if (typeof args === 'function') return { args: [], options: {}, callback: args };
  if (typeof options === 'function') return { args: args ?? [], options: {}, callback: options };
  return { args: Array.isArray(args) ? args : [], options: (Array.isArray(args) ? options : args) ?? {}, callback };
}
function execFile(file, ...rest) {
  if (!isGh(file)) return real.execFile.call(this, file, ...rest);
  const { args, options, callback } = normalize(...rest);
  if (process.env.KORDRUN_FAKE_GH_MISSING) {
    // gh is not installed: the call fails to start, as execFile reports a missing executable.
    const missing = new EventEmitter();
    Object.assign(missing, { pid: 0, kill() { return true; }, stdin: null, stdout: null, stderr: null });
    setImmediate(() => callback?.(Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT', errno: -4058, syscall: 'spawn gh', path: 'gh' }), '', ''));
    return missing;
  }
  const result = respond(args, dir);
  const child = new EventEmitter();
  Object.assign(child, { pid: 0, kill() { return true; }, stdin: null, stdout: null, stderr: null });
  setImmediate(() => {
    const out = shape(result.stdout, options), err = shape(result.stderr, options);
    if (result.status === 0) callback?.(null, out, err);
    else callback?.(Object.assign(fail(result, args), { stdout: out, stderr: err }), out, err);
    child.emit('close', result.status, null);
  });
  return child;
}
execFile[promisify.custom] = (file, ...rest) => new Promise((resolve, reject) => {
  execFile(file, ...rest, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr })));
});
function execFileSync(file, ...rest) {
  if (!isGh(file)) return real.execFileSync.call(this, file, ...rest);
  const { args, options } = normalize(...rest);
  const result = respond(args, dir);
  if (result.status !== 0) throw Object.assign(fail(result, args), { status: result.status, stdout: shape(result.stdout, options), stderr: shape(result.stderr, options) });
  return shape(result.stdout, options);
}
function spawnSync(file, ...rest) {
  if (!isGh(file)) return real.spawnSync.call(this, file, ...rest);
  const { args, options } = normalize(...rest);
  const result = respond(args, dir);
  const stdout = shape(result.stdout, options), stderr = shape(result.stderr, options);
  return { pid: 0, status: result.status, signal: null, stdout, stderr, output: [null, stdout, stderr], error: undefined };
}
function spawn(file, ...rest) {
  if (!isGh(file)) return real.spawn.call(this, file, ...rest);
  const { args } = normalize(...rest);
  const result = respond(args, dir);
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
  Object.assign(child, { pid: 0, kill() { return true; } });
  setImmediate(() => {
    child.stdout.end(result.stdout); child.stderr.end(result.stderr);
    setImmediate(() => { child.emit('exit', result.status, null); child.emit('close', result.status, null); });
  });
  return child;
}
Object.assign(childProcess, { execFile, execFileSync, spawn, spawnSync });

if (process.env.KORDRUN_FAKE_CLOCK) {
  let fake = Date.parse(process.env.KORDRUN_FAKE_CLOCK);
  const start = fake, RealDate = Date, realPerf = performance.now.bind(performance);
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(fake); else super(...args); }
    static now() { return fake; }
  }
  globalThis.Date = FakeDate;
  try { performance.now = () => realPerf() + (fake - start); } catch { /* read-only: elapsed times then come from Date */ }
  const advance = ms => { fake += Number(ms) || 0; };
  globalThis.setTimeout = (fn, ms, ...args) => { advance(ms); return setImmediate(fn, ...args); };
  globalThis.clearTimeout = handle => { try { clearImmediate(handle); } catch { /* not ours */ } };
  timers.setTimeout = (ms, value) => { advance(ms); return new Promise(resolve => setImmediate(() => resolve(value))); };
}
if (process.env.KORDRUN_TIMER_SCALE) {
  const realSetTimeout = globalThis.setTimeout;
  const log = process.env.KORDRUN_TIMER_LOG;
  // '1' shortens every timer of 60 s or more to a real 1.5 s; a larger number is the real target in milliseconds; 'log' only logs the
  // request and keeps the real delay (the limit then never fires inside a test that is not about timeouts).
  const mode = process.env.KORDRUN_TIMER_SCALE;
  const target = mode === 'log' ? null : (Number(mode) > 1 ? Number(mode) : 1500);
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (log && Number(ms) >= 60000) appendFileSync(log, JSON.stringify({ ms: Number(ms) }) + '\\n');
    return realSetTimeout(fn, target !== null && Number(ms) >= 60000 ? target : ms, ...args);
  };
}
syncBuiltinESMExports();
`;

/**
 * Install the fake gh into `dir`. `scenario` is { responses }. Returns the run options for p.run (nodeArgs, env), the helpers to read
 * the call log, and the argv of the standalone fake (for a coordinator that calls `gh` itself).
 * timerScale: true shortens every timer of 60 s or more to 1.5 s (a timeout test); 'log' logs the requested limits (timers()) and keeps
 * the real delay; a number > 1 is the real target in milliseconds.
 */
export function installFakeGh(dir, scenario, { clock = null, timerScale = false, missing = false } = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'fake-gh-core.mjs'), GH_CORE);
  writeFileSync(join(dir, 'fake-gh.mjs'), GH_CLI);
  writeFileSync(join(dir, 'preload.mjs'), PRELOAD);
  writeFileSync(join(dir, 'scenario.json'), JSON.stringify(scenario, null, 2));
  const timerLog = join(dir, 'timers.jsonl');
  const readLines = file => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []);
  const env = { ...(clock ? { KORDRUN_FAKE_CLOCK: clock } : {}), ...(timerScale ? { KORDRUN_TIMER_SCALE: timerScale === true ? '1' : String(timerScale), KORDRUN_TIMER_LOG: timerLog } : {}),
    ...(missing ? { KORDRUN_FAKE_GH_MISSING: '1' } : {}) };
  return {
    dir,
    nodeArgs: ['--import', pathToFileURL(join(dir, 'preload.mjs')).href],
    env,
    options: () => ({ nodeArgs: ['--import', pathToFileURL(join(dir, 'preload.mjs')).href], env: { ...env } }),
    calls: () => readLines(join(dir, 'calls.jsonl')),
    kinds: () => readLines(join(dir, 'calls.jsonl')).map(item => item.kind),
    timers: () => readLines(timerLog),
    /** One direct gh call as the old-path coordinator makes it (a separate process, counted by the caller). */
    gh: args => spawnSync(process.execPath, [join(dir, 'fake-gh.mjs'), ...args], { encoding: 'utf8', timeout: 60000 }),
    setScenario: next => writeFileSync(join(dir, 'scenario.json'), JSON.stringify(next, null, 2))
  };
}

/** The gh arguments an old-path coordinator uses (ci skill, HEAD:plugin/skills/ci/SKILL.md lines 28-35 and 97-99). */
export const ghArgs = {
  pr_view: (pr, slug) => ['pr', 'view', String(pr), '--repo', slug, '--json', 'headRefOid,baseRefName,isDraft,url,state,statusCheckRollup'],
  head_recheck: (pr, slug) => ['pr', 'view', String(pr), '--repo', slug, '--json', 'headRefOid'],
  run_list: (sha, slug) => ['run', 'list', '--repo', slug, '--commit', sha, '--json', 'databaseId,headSha,status,conclusion,workflowName,event,url'],
  rulesets: (slug, branch) => ['api', `repos/${slug}/rules/branches/${encodeURIComponent(branch)}`],
  branch: (slug, branch) => ['api', `repos/${slug}/branches/${encodeURIComponent(branch)}`],
  check_runs: (slug, sha) => ['api', `repos/${slug}/commits/${sha}/check-runs`, '--paginate', '--slurp'],
  pr_ready: (pr, slug) => ['pr', 'ready', String(pr), '--repo', slug]
};

// ---------------------------------------------------------------------------------------------------------------
// (3) Shell discovery: the shells verify run may use, found the way the runtime finds them (specified in plan revision 2, 2.6).

const probe = (command, args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 30000 }); return r.status === 0 ? command : null; };
const onPath = names => {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const name of names) if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  return null;
};
/** `posix` is usable on Linux (/bin/sh) and on Windows with a Git Bash that is not the WSL launcher in System32. */
export function posixShellAvailable() {
  if (process.platform !== 'win32') return existsSync('/bin/sh');
  const root = (process.env.SystemRoot ?? 'C:\\Windows').toLowerCase().replaceAll('\\', '/');
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = join(dir, 'bash.exe');
    if (dir && existsSync(candidate) && !candidate.toLowerCase().replaceAll('\\', '/').startsWith(root + '/system32')) return candidate;
  }
  return null;
}
/** `powershell` is usable with pwsh anywhere, and with powershell.exe on Windows. */
export function powershellAvailable() {
  if (probe('pwsh', ['-NoLogo', '-NoProfile', '-Command', 'exit 0'])) return 'pwsh';
  if (process.platform === 'win32' && onPath(['powershell.exe'])) return 'powershell.exe';
  return null;
}
/** Shells to exercise on this host. On the hosted CI systems a missing shell is a failure, not a skip (the callers assert it). */
export function usableShells() {
  const found = {};
  if (posixShellAvailable()) found.posix = posixShellAvailable();
  if (powershellAvailable()) found.powershell = powershellAvailable();
  return found;
}
export const onCi = Boolean(process.env.GITHUB_ACTIONS || process.env.CI);
/** Execute a rendered line the way an old-path coordinator's Bash tool does (posix shell, separate process). */
export function runLineLikeCoordinator(line) {
  const shell = posixShellAvailable();
  if (!shell) throw new Error('no posix shell is available for the old-path replay');
  return spawnSync(process.platform === 'win32' ? shell : '/bin/sh', ['-c', line], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
}

// ---------------------------------------------------------------------------------------------------------------
// (4) The Dayflow-shaped configured repository for the proof (the command IDs, rules, manual acceptance and shared paths of the
// recorded Dayflow tasks; every command is `node fake-check.mjs <id>`, so nothing needs Gradle, a device or the network).

const check = id => ({ argv: ['node', 'fake-check.mjs', id] });
export const DAYFLOW_RULES = ['shared-kotlin', 'storage', 'shared-ui', 'gradle-config', 'workflow-tooling', 'prose'];
export function dayflowShapedConfig(patch = {}) {
  return mergeConfig(mergeConfig(defaultConfig(), {
    schema_version: 2,
    repository: { default_branch: 'main' },
    commands: {
      'android-build': { description: 'Lint, release assemble, shared-code check and host tests.', ...check('android-build'), exclusive_group: 'gradle', covers: ['android-host-tests', 'android-shared-check'] },
      'android-host-tests': { description: 'Shared commonTest and database tests on the JVM host.', ...check('android-host-tests'), exclusive_group: 'gradle', extra_args: true },
      'android-shared-check': { description: 'Rejects Android-specific references in shared source sets.', ...check('android-shared-check'), exclusive_group: 'gradle' },
      'android-assemble-debug': { description: 'Builds the debug APK.', ...check('android-assemble-debug'), exclusive_group: 'gradle' },
      'android-install-debug': { description: 'Installs the debug APK on the selected device.', ...check('android-install-debug'), exclusive_group: 'gradle' },
      'workflow-tests': { description: 'Workflow tooling tests.', ...check('workflow-tests') },
      'workflow-validate': { description: 'Validates workflow definitions.', ...check('workflow-validate') }
    },
    verification: {
      rules: [
        { id: 'shared-kotlin', applies_when: 'Pure shared Kotlin behavior', commands: ['android-host-tests', 'android-shared-check'] },
        { id: 'storage', applies_when: 'Repository, schema or storage changes', commands: ['android-host-tests'] },
        { id: 'shared-ui', applies_when: 'Shared UI or state changes', commands: ['android-host-tests', 'android-assemble-debug'] },
        { id: 'gradle-config', applies_when: 'Gradle, dependency or source-set configuration changes', commands: ['android-build'] },
        { id: 'workflow-tooling', applies_when: 'Claude helper or workflow tooling changes', commands: ['workflow-tests', 'workflow-validate'] },
        { id: 'prose', applies_when: 'Prose-only changes', commands: [] }
      ],
      neutral_paths: [{ path: 'docs', kind: 'directory', extensions: ['.md'] }]
    },
    ci: { required_checks: [LINUX] },
    docs: [{ path: 'AGENTS.md', when: 'always' }, { path: 'README.md', when: 'always' }, { path: 'docs/DESIGN.md', when: 'Android UI/UX work only' }],
    manual_acceptance: [{ id: 'android-ui', applies_when: 'Android UI feature or UI bug', requirement: 'Exercise the affected flow on an emulator or authorized device.', procedure: 'docs/UI_REVIEW.md' }],
    device_acceptance: { shared_paths: [{ path: 'apps/mobile/shared', kind: 'directory' }], environment_retry_limit: 2 }
  }), patch);
}
export const DAYFLOW_FILES = {
  'AGENTS.md': 'agents\n', 'CLAUDE.md': 'claude\n', 'docs/DESIGN.md': '# Design\n', 'docs/NOTES.md': '# Notes\n', 'docs/UI_REVIEW.md': '# UI review\n',
  'apps/mobile/src/Feature.kt': 'class Feature\n', 'apps/mobile/shared/Core.kt': 'object Core\n',
  'fake-check.mjs': FAKE_CHECK, [WORKFLOW_FILE]: DERIVED_WORKFLOW_YAML
};
/** Decisions version 2 for the Dayflow-shaped configuration: a code change applies shared-kotlin, shared-ui and gradle-config. */
export function dayflowDecisions(applying = ['shared-kotlin', 'shared-ui', 'gradle-config'], patch = {}) {
  return {
    schema_version: 2,
    rules: DAYFLOW_RULES.map(id => ({ id, applies: applying.includes(id), reason: applying.includes(id) ? id + ' applies' : id + ' does not apply' })),
    manual_acceptance: [{ id: 'android-ui', applies: false, reason: 'no UI change in this fixture' }],
    docs: [{ path: 'docs/DESIGN.md', applies: false, reason: 'not UI work' }],
    additional_commands: [], extra_args: {}, reuse_reviews: [], ...patch
  };
}
/** A passing expanded device section for the Dayflow-shaped fixture (every case passed in one run on `fingerprint`). */
export function expandedPassingDevice(fingerprint) {
  const cases = [{ id: 'non-acceptance-suite', purpose: 'regression' }, ...Array.from({ length: 3 }, (_, index) => ({ id: 'acceptance-0' + (index + 1), purpose: 'changed-behavior' }))];
  return {
    scope: 'expanded', reason_codes: ['shared-behavior-changed', 'project-policy'], reason: 'The change touches paths declared shared; the acceptance set is rerun.',
    policy_note: 'Run the acceptance set when shared code changes', cases, reused_cases: [],
    runs: [{ run_id: 'R001', device_label: 'emulator-34', fingerprint, retry_of: null, status: 'completed', environment_issue: null, note: null,
      results: cases.map(item => ({ case_id: item.id, outcome: 'passed', environment_issue: null, counts: { tests: 1, failures: 0, errors: 0, skipped: 0 }, evidence_path: null })) }]
  };
}
/** The same cases declared but not run yet (device_status incomplete): what a first `verify run` step records for the device. */
export function expandedPlannedDevice() {
  const device = expandedPassingDevice('a'.repeat(64));
  device.runs = [];
  return device;
}

// ---------------------------------------------------------------------------------------------------------------
// (5) Helpers

/** A repository-relative or task-relative path as the task-relative path. */
export const inTask = (taskPath, path) => (path.startsWith(taskPath + '/') ? path.slice(taskPath.length + 1) : path);
export const taskFile = (p, taskPath, path) => join(p.root, ...taskPath.split('/'), ...inTask(taskPath, path).split('/'));
export const readTaskJson = (p, taskPath, path) => JSON.parse(readFileSync(taskFile(p, taskPath, path), 'utf8'));
/** Write `value` as JSON to a scratch file of the project and return its repository-relative path. */
export const scratch = (p, name, value) => writeScratch(p, name, value);
export const appendLine = (file, line) => appendFileSync(file, line + '\n');
