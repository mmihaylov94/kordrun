// Safe structured failure diagnostics of `verify run` (issue #22, repair round 4, slice R1): when the leak check withholds a stream, a
// separate streaming digest of the command output still records validated, non-free-form failure metadata (counts, categories and
// repository-relative locations). The digest is advisory: it never decides pass or fail and never stores titles, messages, stack text,
// values, absolute paths or environment values.
//
// Interface under test (tools/workflow/output-diagnostics.mjs): createOutputDiagnostics({ root, scrub, residual, leaks, isRepoFile,
// extractors }) -> { push(stream, chunk), finish() }; runLine's onOutput(stream, chunk); and the verify run evidence (the per-command
// entry `diagnostics`, `results[].counts`, and the printed `commands[].diagnostics`). The runtime CLI runs against fake node commands
// in isolated temporary repositories; the unit cases use real temporary directories for the repository files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { RUNTIME } from './runtime-fixtures.mjs';
import { parsed } from './verification-fixtures.mjs';
import { decisionsV2, selectV2, checkV2, copyEvidence, routeConfig, routeProject, routeProjectFiles, SHELL } from './verification-v2-fixtures.mjs';
import { control, releaseChecks, scratch, taskFile, inTask } from './bookkeeping-replay-fixtures.mjs';
import { resolveShell, runLine } from '../tools/workflow/process-runner.mjs';
import { WITHHELD_TEXT, makeScrubber, verifyRunMain } from '../tools/workflow/verify-run.mjs';
import { leakPointers } from '../tools/workflow/verification.mjs';
import { consumerDeps } from '../tools/workflow/plugin-runtime.mjs';

// The module under test may not exist yet (fail first): load it lazily so that every test reports its own failure.
let api = null, loadError = null;
try { api = await import('../tools/workflow/output-diagnostics.mjs'); } catch (error) { loadError = error; }
const diagnosticsApi = () => {
  if (!api) assert.fail('tools/workflow/output-diagnostics.mjs cannot be loaded: ' + String(loadError?.message ?? loadError).split('\n')[0]);
  return api;
};

// ---------------------------------------------------------------------------------------------------------------
// Fixtures

const SECRET = 'hunter2-diag-secret-value';
const USER = 'alice-diag', HOST = 'build-host-diag';
const TITLE = 'recovers the lock after an unexpected restart';
const MESSAGE = 'lock owner mismatch sentinel';
const MACHINE = { user: USER, host: HOST, env: { KORDRUN_DIAG_TOKEN: SECRET } };
const EMPTY = Object.freeze({ schema: 1, formats: [], counts: null, duration_ms: null, summaries: 0, summaries_truncated: false, failures: [], failures_truncated: false, lines_skipped: 0 });

const REPO_FILES = ['tests/helper.mjs', 'tests/real.test.mjs', 'tests/other.test.mjs', 'tests/test_models.py', 'tests/test_views.py', 'src/app.py',
  'tests/' + SECRET + '.test.mjs', 'tests/' + USER + '.test.mjs', 'tests/' + HOST + '.test.mjs'];
/** A temporary repository directory (real path) with the files above. */
function makeRepo(t, name = 'repo') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kordrun-diag-' + name + '-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const rel of REPO_FILES) { mkdirSync(join(root, dirname(rel)), { recursive: true }); writeFileSync(join(root, rel), '// fixture\n'); }
  return root;
}
/** A regular file whose real path is inside the root. */
const isRepoFileIn = root => rel => {
  try {
    const real = realpathSync(join(root, ...rel.split('/')));
    const inside = relative(realpathSync(root), real);
    return statSync(real).isFile() && inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
  } catch { return false; }
};
/** A digest wired the way verify run wires it: the run's scrubber, leakPointers and a real-file check. */
function digestFor(root, { extractors, machine = MACHINE, isRepoFile = isRepoFileIn(root) } = {}) {
  const scrubber = makeScrubber(root, machine);
  return diagnosticsApi().createOutputDiagnostics({
    root, scrub: text => scrubber.scrub(text), residual: text => scrubber.residual(text), leaks: text => leakPointers(text, root).length > 0, isRepoFile,
    ...(extractors ? { extractors } : {})
  });
}
function digestOf(root, text, options) {
  const digest = digestFor(root, options);
  digest.push('stdout', Buffer.from(text, 'utf8'));
  return digest.finish();
}
const fileUrl = (root, rel) => pathToFileURL(root).href + '/' + rel;

/** node:test spec output: the summary block, then the failing tests. */
const SUMMARY = ({ tests = 7, suites = 1, pass = 5, fail = 1, cancelled = 0, skipped = 1, todo = 0, duration = '1234.4' } = {}) =>
  `ℹ tests ${tests}\nℹ suites ${suites}\nℹ pass ${pass}\nℹ fail ${fail}\nℹ cancelled ${cancelled}\nℹ skipped ${skipped}\nℹ todo ${todo}\nℹ duration_ms ${duration}\n`;
/** One failure block: `test at <at>`, the title, the error and its stack frames, the node failureType object. */
function failureBlock({ at = 'tests/helper.mjs:11:3', title = TITLE, type = 'testCodeFailure', assertion = true, frames = [] } = {}) {
  return [
    'test at ' + at, '✖ ' + title + ' (1.2ms)',
    assertion ? '  AssertionError [ERR_ASSERTION]: ' + MESSAGE : '  Error: ' + MESSAGE,
    ...frames.map(frame => '      at ' + frame),
    '  {', `    failureType: '${type}',`, ...(assertion ? ["    code: 'ERR_ASSERTION',", '    actual: 1,', '    expected: 2,'] : []), "    cause: 'x'", '  }', ''
  ].join('\n');
}
const failing = (...blocks) => '✖ failing tests:\n\n' + blocks.join('\n') + '\n';

// ---------------------------------------------------------------------------------------------------------------
// The runtime fixture: a fake check that prints a control file, can block on a release file and exits with a chosen status.

const DIAG_CHECK = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
const id = process.argv[2];
const dir = '.scratch/exec';
mkdirSync(dir, { recursive: true });
const ctl = name => (existsSync(dir + '/' + name + '-' + id) ? readFileSync(dir + '/' + name + '-' + id, 'utf8') : null);
const printed = ctl('print');
if (printed !== null) await new Promise(done => process.stdout.write(printed, () => done()));
appendFileSync(dir + '/log.jsonl', JSON.stringify({ id }) + '\\n');
if (ctl('block') !== null) {
  const deadline = Date.now() + 40000;
  while (!existsSync(dir + '/release') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
}
const code = ctl('exit');
if (code !== null) process.exit(Number(code));
`;
const IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
const diagConfig = () => routeConfig({ commands: Object.fromEntries(IDS.map(id => [id, { argv: ['node', 'diag-check.mjs', id] }])) });
function project(t, slug) {
  return routeProject(t, {
    config: diagConfig(), slug,
    files: { ...routeProjectFiles(), 'diag-check.mjs': DIAG_CHECK, 'tests/helper.mjs': '// helper\n', 'tests/real.test.mjs': '// real\n' }
  });
}
const planOf = (env, applying) => selectV2(env.p, env.taskPath, decisionsV2(applying)).out.run.map(item => item.command_id);
function runCli(env, applying, { extra = [], run } = {}) {
  const file = scratch(env.p, 'decisions.json', decisionsV2(applying));
  return parsed(env.p.run(['verify', 'run', env.taskPath, '--decisions', file, '--shell', SHELL, ...extra], run));
}
const readJson = (env, rel) => JSON.parse(readFileSync(taskFile(env.p, env.taskPath, rel), 'utf8'));
/** The per-command entry file of a run: the stdout path with `.json` instead of `.stdout.txt`. */
const entryPathOf = (evidence, id) => evidence.execution.commands.find(item => item.command_id === id).stdout.path.replace(/\.stdout\.txt$/, '.json');
const sha256 = value => createHash('sha256').update(value).digest('hex');

/** Every spelling of a directory that must never appear in committed text. */
function directoryForms(dir) {
  const real = realpathSync.native(dir), slashes = value => value.replaceAll('\\', '/'), doubled = value => value.replaceAll('\\', '\\\\');
  const forms = new Set([dir, real, slashes(dir), slashes(real), doubled(dir), doubled(real), pathToFileURL(real).href]);
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(real);
  if (drive) { forms.add('/' + drive[1].toLowerCase() + '/' + slashes(drive[2])); forms.add('/' + drive[1].toUpperCase() + '/' + slashes(drive[2])); }
  return [...forms];
}

// ---------------------------------------------------------------------------------------------------------------
// The user name as a leaked value

// A user name can be an ordinary word (the hosted Linux account is "runner"), and the evidence format's own vocabulary contains such words:
// the field names execution.runner, runner_pid and runner_alive, and the fixed value tools_source: "runner-reported". Only a leaked VALUE counts:
// the string values of JSON text (never its field names), or the whole of any other text, matched as a whole word, case-insensitively, after
// the documented fixed values below are removed.
const EVIDENCE_FIXED_VALUES = ['runner-reported'];
function leaksUserName(text, name) {
  const word = new RegExp('(?<![A-Za-z0-9_])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'i');
  const strip = value => EVIDENCE_FIXED_VALUES.reduce((left, fixed) => left.replaceAll(fixed, ''), value);
  const values = [];
  const walk = node => {
    if (typeof node === 'string') values.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') Object.values(node).forEach(walk);
  };
  try { walk(JSON.parse(text)); } catch { values.push(text); }
  return values.some(value => word.test(strip(value)));
}

test('the user name check finds a leaked value in a path or in text and ignores the evidence format\'s fixed vocabulary (positive controls)', () => {
  assert.equal(leaksUserName('{"path":"/home/runner/work/repo/x.mjs"}', 'runner'), true, 'a path segment in a value');
  assert.equal(leaksUserName('{"path":"C:\\\\Users\\\\Runner\\\\x"}', 'runner'), true, 'a Windows path, any case');
  assert.equal(leaksUserName('{"note":"built by runner today"}', 'runner'), true, 'a plain word in a value');
  assert.equal(leaksUserName('{"list":[{"deep":"runner"}]}', 'runner'), true, 'a nested value');
  assert.equal(leaksUserName('built by runner today\n', 'runner'), true, 'free text that is not JSON');
  assert.equal(leaksUserName('/home/runner/work', 'runner'), true, 'a path that is not JSON');
  const vocabulary = '{"execution":{"runner":"kordrun-verify-run","runner_pid":12},"runner_alive":true,"tools_source":"runner-reported"}';
  assert.equal(leaksUserName(vocabulary, 'runner'), false, 'field names and the fixed value are not leaked values');
  assert.equal(leaksUserName('{"a":"prerunner runners runner2"}', 'runner'), false, 'only a whole word counts');
  assert.equal(leaksUserName('{"a":"runner-reported and /home/runner/x"}', 'runner'), true, 'the fixed value does not hide a real leak next to it');
});

// ---------------------------------------------------------------------------------------------------------------
// a. Withheld but diagnosable (end to end)

test('verify run: a withheld stream still yields counts, a category and repository-relative locations, with nothing free-form (end to end)', t => {
  const env = project(t, 'diag-withheld');
  const { p } = env;
  const ids = planOf(env, ['checks']);
  assert.ok(ids.length >= 2, 'the plan has a passing and a failing command');
  const failedId = ids.at(-1);
  const frameUrl = fileUrl(realpathSync(p.root), 'tests/real.test.mjs');
  const output = [
    'spec output of a failing suite',
    // A drive path of some other machine: no scrub rule knows it, so the leak check withholds the stream.
    'built at Z:\\elsewhere\\build\\out.log',
    SUMMARY(),
    failing(failureBlock({
      frames: [
        'Object.<anonymous> (' + join(homedir(), '.cache', 'tool', 'lib.js') + ':3:4)',
        'node:internal/process/task_queues:95:5',
        'TestContext.<anonymous> (' + frameUrl + ':101:12)',
        'async Promise.all (index 0)'
      ]
    })).replace('  {\n', '  token: ' + SECRET + '\n  home: ' + homedir() + '\n  tmp: ' + p.tmp + '\n  {\n')
  ].join('\n');
  control(p.root, 'print', failedId, output);
  control(p.root, 'exit', failedId, '1');
  const result = runCli(env, ['checks'], { run: { env: { KORDRUN_DIAG_TOKEN: SECRET } } });
  assert.equal(result.status, 1, result.raw);
  assert.equal(result.out.check.verdict, 'failed');

  const evidencePath = inTask(env.taskPath, result.out.evidence_path);
  const evidence = readJson(env, evidencePath);
  const entryPath = entryPathOf(evidence, failedId);
  const entryText = readFileSync(taskFile(p, env.taskPath, entryPath), 'utf8');
  const entry = JSON.parse(entryText);
  // Withholding is preserved.
  assert.equal(readFileSync(taskFile(p, env.taskPath, entry.stdout.path), 'utf8'), WITHHELD_TEXT);
  assert.equal(entry.stdout.withheld, true);
  assert.equal(entry.exit_status, 1);
  assert.equal(entry.summary, null, 'the one-line summary stays null for a withheld stream');
  // The digest carries the structured metadata.
  const expected = {
    schema: 1, formats: ['node-test'], counts: { tests: 7, passed: 5, failed: 1, cancelled: 0, skipped: 1, todo: 0 }, duration_ms: 1234, summaries: 1, summaries_truncated: false,
    failures: [{ format: 'node-test', category: 'assertion', location: { file: 'tests/helper.mjs', line: 11, column: 3 }, frame: { file: 'tests/real.test.mjs', line: 101, column: 12 } }],
    failures_truncated: false, lines_skipped: 0
  };
  assert.deepEqual(entry.diagnostics, expected, entryText);
  // results[].counts is the digest's counts; commands without a recognizable format have null counts.
  const results = evidence.results;
  assert.deepEqual(results.find(item => item.command_id === failedId).counts, expected.counts);
  for (const item of results.filter(entry2 => entry2.command_id !== failedId)) assert.equal(item.counts, null, item.command_id + ' printed nothing recognizable');
  // The printed run output has a compact digest for the failing command.
  const printed = result.out.commands.find(item => item.command_id === failedId);
  assert.deepEqual(printed.diagnostics, { counts: expected.counts, duration_ms: expected.duration_ms, failures: expected.failures });
  // The evidence is still valid evidence.
  assert.deepEqual(result.out.check.diagnostics ?? [], [], 'the run\'s own check found no shape diagnostics');
  const checked = checkV2(p, env.taskPath, evidencePath);
  assert.equal(checked.out.verdict, 'failed', checked.raw);
  assert.deepEqual(checked.out.diagnostics ?? [], [], checked.raw);

  // Safety: nothing free-form, no machine value, no secret anywhere the run committed or printed.
  const texts = [result.raw, JSON.stringify(evidence), ...Object.values(p.taskFiles(env.taskPath)).map(bytes => bytes.toString('utf8'))];
  const everything = texts.join('\n');
  const needles = [...directoryForms(p.root), ...directoryForms(homedir()), ...directoryForms(p.tmp), hostname(), SECRET, TITLE, MESSAGE, 'AssertionError', 'ERR_ASSERTION', 'elsewhere']
    .filter(needle => needle.length >= 4);
  for (const needle of needles) {
    assert.ok(!entryText.includes(needle), `${needle.slice(0, 14)}... is not in the entry file`);
    assert.ok(!everything.includes(needle), `${needle.slice(0, 14)}... is not in any committed file or printed output`);
  }
  const user = userInfo().username;
  if (user.length >= 4) {
    assert.ok(!leaksUserName(entryText, user), 'the user name is not a value in the entry file');
    texts.forEach((text, index) => assert.ok(!leaksUserName(text, user), 'the user name is not a value in committed or printed text ' + index));
  }
});

// ---------------------------------------------------------------------------------------------------------------
// b. Path safety (unit)

test('path safety: locations and frames outside the repository, with .. segments, missing, secret-bearing, overlong or machine-named are null, never the text', t => {
  const root = makeRepo(t);
  const outside = makeRepo(t, 'outside');
  const real = join(root, 'tests', 'real.test.mjs');
  // Accepted controls, every spelling the output can use.
  for (const [name, frame] of [['plain', real + ':5:6'], ['file URL', fileUrl(root, 'tests/real.test.mjs') + ':5:6']]) {
    const good = digestOf(root, failing(failureBlock({ at: 'tests/helper.mjs:2:3', frames: ['x (' + frame + ')'] })));
    assert.deepEqual(good.failures[0].frame, { file: 'tests/real.test.mjs', line: 5, column: 6 }, name + ': ' + JSON.stringify(good.failures));
    assert.deepEqual(good.failures[0].location, { file: 'tests/helper.mjs', line: 2, column: 3 });
  }
  const bare = digestOf(root, failing(failureBlock({ frames: [fileUrl(root, 'tests/other.test.mjs') + ':8:9'] })));
  assert.deepEqual(bare.failures[0].frame, { file: 'tests/other.test.mjs', line: 8, column: 9 }, 'a frame without parentheses');
  const backslashed = digestOf(root, failing(failureBlock({ frames: ['x (' + root.replaceAll('/', '\\') + '\\tests\\real.test.mjs:5:6)'] })));
  assert.deepEqual(backslashed.failures[0].frame, { file: 'tests/real.test.mjs', line: 5, column: 6 }, 'backslashes are normalized');

  // `test at` locations that must be rejected (the file system check is the real one).
  const badLocations = {
    'absolute outside the repository': join(outside, 'tests', 'real.test.mjs') + ':3:4',
    'absolute POSIX path': '/etc/hosts:1:1',
    'a drive path': 'C:\\Windows\\System32\\x.mjs:1:1',
    'a UNC path': '\\\\server\\share\\x.mjs:1:1',
    'a .. segment': 'tests/../src/app.py:1:1',
    'a .. segment that stays inside': 'tests/sub/../real.test.mjs:1:1',
    'a missing file': 'tests/missing.test.mjs:1:1',
    'a directory': 'tests:1:1',
    'a path with the secret': 'tests/' + SECRET + '.test.mjs:1:1',
    'a path with the user name': 'tests/' + USER + '.test.mjs:1:1',
    'a path with the host name': 'tests/' + HOST + '.test.mjs:1:1',
    'the home directory': join(homedir(), 'x.mjs') + ':1:1',
    'an overlong path': 'tests/' + 'a'.repeat(250) + '.mjs:1:1',
    'a space and a quote': 'tests/re al".mjs:1:1'
  };
  const blocks = Object.values(badLocations).map(at => failureBlock({ at }));
  const result = digestOf(root, failing(...blocks));
  assert.equal(result.failures.length, blocks.length, 'every failure is still counted');
  Object.keys(badLocations).forEach((name, index) => assert.equal(result.failures[index].location, null, `${name}: location is null`));
  // The control inside the same output is kept.
  const mixed = digestOf(root, failing(failureBlock({ at: 'tests/helper.mjs:2:3' }), failureBlock({ at: 'tests/missing.test.mjs:1:1' })));
  assert.deepEqual(mixed.failures.map(item => item.location), [{ file: 'tests/helper.mjs', line: 2, column: 3 }, null]);

  // Frames inside the repository that fail the same rules are null as well, whatever the other frames say.
  const badFrames = {
    'a .. segment': fileUrl(root, 'tests/../src/app.py') + ':1:1',
    'a missing file': fileUrl(root, 'tests/missing.test.mjs') + ':1:1',
    'a path with the secret': fileUrl(root, 'tests/' + SECRET + '.test.mjs') + ':1:1',
    'a path with the user name': join(root, 'tests', USER + '.test.mjs') + ':1:1',
    'a path with the host name': join(root, 'tests', HOST + '.test.mjs') + ':1:1',
    'an overlong path': join(root, 'tests', 'a'.repeat(250) + '.mjs') + ':1:1',
    'a file outside the repository': join(outside, 'tests', 'real.test.mjs') + ':1:1'
  };
  const frameBlocks = Object.values(badFrames).map(frame => failureBlock({ at: 'tests/helper.mjs:2:3', frames: ['x (' + frame + ')'] }));
  const framed = digestOf(root, failing(...frameBlocks));
  Object.keys(badFrames).forEach((name, index) => {
    assert.equal(framed.failures[index].frame, null, `${name}: frame is null`);
    assert.deepEqual(framed.failures[index].location, { file: 'tests/helper.mjs', line: 2, column: 3 }, `${name}: the valid location is kept`);
  });

  // The length bound is on the path, 200 characters inclusive; with the file system check lifted only the syntax rules decide.
  const syntactic = { isRepoFile: () => true };
  const atLimit = 'tests/' + 'a'.repeat(194), overLimit = 'tests/' + 'a'.repeat(195);
  assert.equal(atLimit.length, 200);
  const limits = digestOf(root, failing(failureBlock({ at: atLimit + ':1:1' }), failureBlock({ at: overLimit + ':1:1' })), syntactic);
  assert.deepEqual(limits.failures.map(item => item.location?.file ?? null), [atLimit, null]);
  const dots = digestOf(root, failing(failureBlock({ at: 'tests/../src/app.py:1:1' }), failureBlock({ at: './tests/real.test.mjs:1:1' }), failureBlock({ at: '/outside/x.mjs:1:1' })), syntactic);
  assert.deepEqual(dots.failures.map(item => item.location), [null, null, null], 'syntax rules alone reject .., ./ and absolute paths');

  // None of the rejected text reaches the result.
  const text = JSON.stringify([result, framed, dots, limits]);
  for (const needle of [SECRET, USER, HOST, 'missing', '/etc', 'Windows', 'server', 'elsewhere', ...directoryForms(root), ...directoryForms(outside), ...directoryForms(homedir())]) {
    assert.ok(!text.includes(needle), needle + ' is not stored');
  }
});

test('path safety: verify run\'s repository file check rejects a link that leaves the repository and accepts a real file (in process)', async t => {
  const env = project(t, 'diag-link');
  const { p } = env;
  const outside = makeRepo(t, 'link-target');
  // A directory link (a junction on Windows, no privilege needed) to a real test file outside the repository.
  try { symlinkSync(join(outside, 'tests'), join(p.root, 'linked'), 'junction'); } catch (error) {
    if (error?.code === 'EPERM') { t.skip('creating a directory link is not permitted here (EPERM)'); return; }
    throw error;
  }
  const ids = planOf(env, ['checks']);
  const text = failing(failureBlock({ at: 'linked/real.test.mjs:1:1' }), failureBlock({ at: 'tests/real.test.mjs:2:3' })) + 'Z:\\elsewhere\\x\n';
  const result = await verifyRunInProcess(env, ['checks'], { runLine: fakeRunLine(text, ids.at(-1)) });
  assert.equal(result.output.kind, 'kordrun-verification-run', JSON.stringify(result.output).slice(0, 800));
  const evidence = readJson(env, result.output.evidence_path);
  const entry = readJson(env, entryPathOf(evidence, ids.at(-1)));
  assert.deepEqual(entry.diagnostics.failures.map(item => item.location), [null, { file: 'tests/real.test.mjs', line: 2, column: 3 }], JSON.stringify(entry.diagnostics));
});

// ---------------------------------------------------------------------------------------------------------------
// c. Categories

// [failureType, whether the error is an AssertionError, expected category]
const CATEGORIES = [
  ['testTimeoutFailure', false, 'timeout'], ['cancelledByParent', false, 'cancelled'], ['uncaughtException', false, 'uncaught-exception'],
  ['unhandledRejection', false, 'unhandled-rejection'], ['hookFailure', false, 'hook'], ['subtestsFailed', false, 'subtests'],
  ['testCodeFailure', true, 'assertion'], ['testCodeFailure', false, 'error'], ['somethingNodeAddedLater', false, 'unknown']
];
for (const [type, assertion, category] of CATEGORIES) {
  test(`categories: failureType ${type}${type === 'testCodeFailure' ? (assertion ? ' with an assertion' : ' without an assertion') : ''} is ${category}`, t => {
    const root = makeRepo(t);
    const result = digestOf(root, failing(failureBlock({ type, assertion })));
    assert.equal(result.failures.length, 1, JSON.stringify(result));
    assert.equal(result.failures[0].category, category);
    assert.equal(result.failures[0].format, 'node-test');
    assert.deepEqual(result.failures[0].location, { file: 'tests/helper.mjs', line: 11, column: 3 });
    assert.ok(!JSON.stringify(result).includes(MESSAGE) && !JSON.stringify(result).includes(TITLE), 'no free text');
  });
}

test('categories: a failure with no failureType but an AssertionError is an assertion, and one with neither is an error or unknown', t => {
  const root = makeRepo(t);
  const text = failing('test at tests/helper.mjs:1:1\n✖ t (1ms)\n  AssertionError [ERR_ASSERTION]: x\n', 'test at tests/helper.mjs:2:2\n✖ u (1ms)\n  Error: y\n');
  const result = digestOf(root, text);
  assert.equal(result.failures.length, 2);
  assert.equal(result.failures[0].category, 'assertion');
  assert.ok(['error', 'unknown'].includes(result.failures[1].category), result.failures[1].category);
});

// ---------------------------------------------------------------------------------------------------------------
// d. Formats

test('formats: TAP gives the counts and a not ok with the YAML location and failureType', t => {
  const root = makeRepo(t);
  const text = [
    'TAP version 13', '# Subtest: suite title', 'ok 1 - first title', 'not ok 2 - second title sentinel', '  ---', '  duration_ms: 0.5',
    `  location: '${join(root, 'tests', 'real.test.mjs')}:12:3'`, "  failureType: 'testCodeFailure'", "  error: 'tap message sentinel'", "  code: 'ERR_TEST_FAILURE'", '  ...',
    '1..2', '# tests 2', '# suites 1', '# pass 1', '# fail 1', '# cancelled 0', '# skipped 0', '# todo 0', '# duration_ms 12.3', ''
  ].join('\n');
  const result = digestOf(root, text);
  assert.deepEqual(result.formats, ['tap']);
  assert.deepEqual(result.counts, { tests: 2, passed: 1, failed: 1, cancelled: 0, skipped: 0, todo: 0 });
  assert.equal(result.duration_ms, 12);
  assert.equal(result.summaries, 1);
  assert.equal(result.failures.length, 1, JSON.stringify(result));
  assert.equal(result.failures[0].format, 'tap');
  assert.deepEqual(result.failures[0].location, { file: 'tests/real.test.mjs', line: 12, column: 3 });
  assert.equal(result.failures[0].category, 'error', 'testCodeFailure without an assertion marker');
  for (const sentinel of ['second title sentinel', 'tap message sentinel', 'suite title', 'first title']) assert.ok(!JSON.stringify(result).includes(sentinel), sentinel + ' is not stored');
});

test('formats: pytest gives the summary counts and only the file of each FAILED and ERROR line', t => {
  const root = makeRepo(t);
  const text = [
    '============================= test session starts =============================', 'collected 6 items', '',
    'tests/test_models.py .F.                                                  [ 50%]', '',
    '=========================== short test summary info ============================',
    'FAILED tests/test_models.py::TestUserSentinel::test_login_sentinel - AssertionError: pytest message sentinel',
    'ERROR tests/test_views.py::test_setup_sentinel - fixture \'db_sentinel\' not found',
    '======================= 2 failed, 3 passed, 1 skipped in 1.52s ======================='
  ].join('\n') + '\n';
  const result = digestOf(root, text);
  assert.deepEqual(result.formats, ['pytest']);
  assert.equal(result.counts.passed, 3);
  assert.equal(result.counts.failed, 2);
  assert.equal(result.counts.skipped, 1);
  assert.equal(result.duration_ms, 1520);
  assert.equal(result.summaries, 1);
  assert.deepEqual(result.failures.map(item => [item.format, item.location?.file ?? null, item.frame]), [['pytest', 'tests/test_models.py', null], ['pytest', 'tests/test_views.py', null]]);
  const stored = JSON.stringify(result);
  for (const sentinel of ['TestUserSentinel', 'test_login_sentinel', 'pytest message sentinel', 'test_setup_sentinel', 'db_sentinel', 'AssertionError']) assert.ok(!stored.includes(sentinel), sentinel + ' is not stored');
});

test('formats: Maven counts only the Results block and Gradle counts the tests completed line; neither stores a test name', t => {
  const root = makeRepo(t);
  const maven = [
    '[INFO] Running com.example.ClassSentinelTest', '[ERROR] Tests run: 5, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.1 s <<< FAILURE! - in com.example.ClassSentinelTest',
    '[ERROR] testSentinel(com.example.ClassSentinelTest)  Time elapsed: 0.05 s  <<< FAILURE!', '[INFO] ', '[INFO] Results:', '[INFO] ',
    '[ERROR] Failures: ', '[ERROR]   ClassSentinelTest.testSentinel:12 expected: <1> but was: <2>', '[INFO] ', '[ERROR] Tests run: 12, Failures: 2, Errors: 0, Skipped: 3', '[INFO] '
  ].join('\n') + '\n';
  const mavenResult = digestOf(root, maven);
  assert.deepEqual(mavenResult.formats, ['junit-summary']);
  assert.equal(mavenResult.counts.tests, 12, 'the per-class line before Results: is not counted');
  assert.equal(mavenResult.counts.failed, 2);
  assert.equal(mavenResult.counts.skipped, 3);
  assert.equal(mavenResult.summaries, 1);
  assert.deepEqual(mavenResult.failures, []);
  const gradle = '> Task :app:test FAILED\n\n12 tests completed, 2 failed, 3 skipped\n\nFAILURE: Build failed with an exception.\n';
  const gradleResult = digestOf(root, gradle);
  assert.deepEqual(gradleResult.formats, ['junit-summary']);
  assert.equal(gradleResult.counts.tests, 12);
  assert.equal(gradleResult.counts.failed, 2);
  assert.equal(gradleResult.counts.skipped, 3);
  assert.deepEqual(gradleResult.failures, []);
  for (const sentinel of ['Sentinel', 'expected:']) assert.ok(!JSON.stringify([mavenResult, gradleResult]).includes(sentinel), sentinel + ' is not stored');
});

test('formats: an extractor passed through extractors is used (the extension point), and it sees scrubbed lines only', t => {
  const root = makeRepo(t);
  const seen = [];
  const extractor = {
    id: 'custom-format',
    init: () => ({ passed: 0 }),
    line: (state, text) => { seen.push(text); const match = /^CUSTOM-PASS (\d+)$/.exec(text); if (match) state.passed += Number(match[1]); },
    // The partial of an extractor (see output-diagnostics.mjs): whether it matched, its summary blocks and its failures.
    result: state => ({ matched: state.passed > 0, blocks: [{ counts: { tests: state.passed, passed: state.passed, failed: 0, cancelled: 0, skipped: 0, todo: 0 } }], failures: [] })
  };
  const digest = digestFor(root, { extractors: [extractor] });
  digest.push('stdout', Buffer.from(`CUSTOM-PASS 3\nCUSTOM-PASS 4\nleaky ${join(root, 'tests', 'real.test.mjs')} ${SECRET} ${homedir()}\n` + SUMMARY()));
  const result = digest.finish();
  assert.deepEqual(result.formats, ['custom-format'], 'the default extractors are replaced, so node:test lines do not match');
  assert.equal(result.counts.tests, 7);
  assert.equal(result.counts.passed, 7);
  assert.ok(seen.length >= 3);
  const unscrubbed = seen.filter(line => line.includes(root) || line.includes(SECRET) || line.includes(homedir()));
  assert.deepEqual(unscrubbed, [], 'extractors only see scrubbed lines');
  assert.ok(seen.some(line => line.includes('<repo>')), 'the repository root is replaced by the scrubber');
});

test('formats: the default registry has the four extractors, each with the extractor shape', () => {
  const registry = diagnosticsApi().DEFAULT_EXTRACTORS;
  assert.deepEqual([...registry].map(item => item.id).sort(), ['junit-summary', 'node-test', 'pytest', 'tap']);
  for (const item of registry) for (const member of ['init', 'line', 'result']) assert.equal(typeof item[member], 'function', `${item.id}.${member}`);
});

// ---------------------------------------------------------------------------------------------------------------
// e. Robustness

test('robustness: a line longer than 8 KiB is skipped and counted, also across chunks, and the next lines still parse', t => {
  const root = makeRepo(t);
  const digest = digestFor(root);
  digest.push('stdout', Buffer.from('x'.repeat(5000)));
  digest.push('stdout', Buffer.from('y'.repeat(5000) + '\n' + SUMMARY({ tests: 3, pass: 3, fail: 0, skipped: 0 })));
  const result = digest.finish();
  assert.equal(result.lines_skipped, 1);
  assert.deepEqual(result.counts, { tests: 3, passed: 3, failed: 0, cancelled: 0, skipped: 0, todo: 0 });
  // A summary line made long enough is skipped, not parsed.
  const longSummary = digestOf(root, 'ℹ tests 9' + ' '.repeat(9000) + '\n');
  assert.equal(longSummary.lines_skipped, 1);
  assert.equal(longSummary.counts, null);
  // A line of exactly 8 KiB is still read; one byte more is skipped.
  assert.equal(digestOf(root, 'a'.repeat(8192) + '\n').lines_skipped, 0, 'the limit is on lines longer than 8 KiB');
  assert.equal(digestOf(root, 'a'.repeat(8193) + '\n').lines_skipped, 1);
  // Output of many megabytes without a newline stays a single skipped line.
  const big = digestFor(root);
  const chunk = Buffer.alloc(64 * 1024, 'z');
  for (let index = 0; index < 160; index++) big.push('stderr', chunk);
  big.push('stderr', Buffer.from('\n' + SUMMARY({ tests: 1, pass: 1, fail: 0, skipped: 0 })));
  const bigResult = big.finish();
  assert.equal(bigResult.lines_skipped, 1);
  assert.equal(bigResult.counts.tests, 1);
});

test('robustness: more than 50 failures keep 50 and set failures_truncated', t => {
  const root = makeRepo(t);
  const block = index => failureBlock({ at: `tests/real.test.mjs:${index + 1}:1`, title: 'title ' + index });
  const sixty = digestOf(root, failing(...Array.from({ length: 60 }, (_, index) => block(index))));
  assert.equal(sixty.failures.length, 50);
  assert.equal(sixty.failures_truncated, true);
  assert.deepEqual(sixty.failures.map(item => item.location.line), Array.from({ length: 50 }, (_, index) => index + 1), 'the first 50 are kept in order');
  const fifty = digestOf(root, failing(...Array.from({ length: 50 }, (_, index) => block(index))));
  assert.equal(fifty.failures.length, 50);
  assert.equal(fifty.failures_truncated, false, 'exactly 50 is not truncated');
});

test('robustness: chunks split mid-line and mid-UTF-8 character give the same result as one chunk, for both orders of summary and failures', t => {
  const root = makeRepo(t);
  const frame = 'x (' + fileUrl(root, 'tests/real.test.mjs') + ':101:12)';
  const body = failing(failureBlock({ frames: [frame] }));
  for (const [name, text] of [['summary then failures', SUMMARY() + body], ['failures then summary', body + SUMMARY()]]) {
    const whole = digestOf(root, text);
    assert.equal(whole.counts.tests, 7, name);
    assert.equal(whole.failures.length, 1, name);
    const bytes = Buffer.from(text, 'utf8');
    for (const size of [1, 2, 3, 7, 64]) {
      const digest = digestFor(root);
      for (let at = 0; at < bytes.length; at += size) digest.push('stdout', bytes.subarray(at, at + size));
      assert.deepEqual(digest.finish(), whole, `${name}: chunks of ${size} bytes`);
    }
  }
  // Each stream has its own line buffer: interleaved partial lines of the two streams do not mix.
  const digest = digestFor(root);
  digest.push('stdout', Buffer.from('ℹ te'));
  digest.push('stderr', Buffer.from('noise from stderr, no newline yet'));
  digest.push('stdout', Buffer.from('sts 3\nℹ suites 0\nℹ pass 3\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 1\n'));
  digest.push('stderr', Buffer.from(' still stderr\n'));
  assert.equal(digest.finish().counts.tests, 3);
});

test('robustness: CRLF line endings, ANSI colors and control characters give the same result as plain text', t => {
  const root = makeRepo(t);
  const plain = SUMMARY() + failing(failureBlock({ frames: ['x (' + fileUrl(root, 'tests/real.test.mjs') + ':101:12)'] }));
  const decorated = plain.split('\n').map(line => `\u001b[31m${line}\u001b[39m\u0007`).join('\r\n');
  const result = digestOf(root, decorated);
  assert.deepEqual(result, digestOf(root, plain));
  assert.equal(result.counts.tests, 7);
  assert.equal(result.failures.length, 1);
});

test('robustness: output with no recognizable format gives an empty digest, and so does no output', t => {
  const root = makeRepo(t);
  assert.deepEqual(digestOf(root, 'compiling...\nall good\nBUILD SUCCESSFUL in 3s\n'), EMPTY);
  assert.deepEqual(digestFor(root).finish(), EMPTY);
  assert.deepEqual(digestOf(root, '\u0000\u0001\ufffd binary \u001b[2J\n'), EMPTY);
});

test('robustness: counts are the sum of the complete summary blocks and summaries counts them', t => {
  const root = makeRepo(t);
  const result = digestOf(root, SUMMARY({ tests: 3, pass: 2, fail: 1, skipped: 0 }) + 'between\n' + SUMMARY({ tests: 4, pass: 4, fail: 0, skipped: 0, duration: '10' }));
  assert.equal(result.summaries, 2);
  assert.deepEqual(result.counts, { tests: 7, passed: 6, failed: 1, cancelled: 0, skipped: 0, todo: 0 });
});

// ---------------------------------------------------------------------------------------------------------------
// f. Backward compatibility

test('compatibility: a run whose output has no recognizable format publishes counts null and a digest-free-of-content entry, and verify check passes it', t => {
  const env = project(t, 'diag-plain');
  const result = runCli(env, ['checks']);
  assert.equal(result.status, 0, result.raw);
  const evidence = readJson(env, result.out.evidence_path);
  assert.ok(evidence.results.length >= 2);
  for (const item of evidence.results) assert.equal(item.counts, null);
  for (const item of evidence.execution.commands) assert.deepEqual(readJson(env, item.stdout.path.replace(/\.stdout\.txt$/, '.json')).diagnostics, EMPTY);
  const checked = checkV2(env.p, env.taskPath, inTask(env.taskPath, result.out.evidence_path));
  assert.equal(checked.status, 0, checked.raw);
  assert.equal(checked.out.verdict, 'passed');
});

/** The runtime CLI as a separate process (the runner of an interrupted run is hard-killed). */
function startRunner(env, args) {
  const child = spawn(process.execPath, [RUNTIME, ...args], { cwd: env.p.root, env: env.p.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.resume(); child.stderr.resume();
  return { child, done: new Promise(resolve => child.on('close', resolve)) };
}
async function waitFor(condition, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (condition()) return true; await delay(25); }
  return Boolean(condition());
}

test('compatibility: a resumed run whose completed entry has no diagnostics (an older run) publishes counts null for it and counts for the new entry', { timeout: 240000 }, async t => {
  const env = project(t, 'diag-resume');
  const { p } = env;
  const ids = planOf(env, ['checks', 'documents']);
  assert.equal(ids.length, 3);
  const logLines = () => { const file = join(p.root, '.scratch', 'exec', 'log.jsonl'); return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0; };
  const counts = { tests: 4, passed: 4, failed: 0, cancelled: 0, skipped: 0, todo: 0 };
  const summary = SUMMARY({ tests: 4, pass: 4, fail: 0, skipped: 0 });
  control(p.root, 'print', ids[0], summary);
  control(p.root, 'block', ids[1]);
  control(p.root, 'print', ids[2], summary);
  const file = scratch(p, 'decisions.json', decisionsV2(['checks', 'documents']));
  const args = ['verify', 'run', env.taskPath, '--decisions', file, '--shell', SHELL];
  const owner = startRunner(env, args);
  t.after(async () => {
    try { releaseChecks(p.root); }
    catch (error) {
      // The project's cleanup hook may already have removed the control directory.
      if (error.code !== 'ENOENT') throw error;
    } finally {
      try { owner.child.kill('SIGKILL'); } catch { /* gone */ }
      await Promise.race([owner.done, delay(8000, undefined, { ref: false })]);
    }
  });
  assert.ok(await waitFor(() => logLines() >= 2), 'the blocking second command started');
  owner.child.kill('SIGKILL');
  await owner.done;
  releaseChecks(p.root);

  // The first command completed under this runtime, so its entry has the digest; make it look like an older run's entry.
  const runDir = taskFile(p, env.taskPath, 'evidence/001-run');
  const names = readdirSync(runDir).filter(item => item.endsWith('-' + ids[0] + '.json'));
  assert.equal(names.length, 1, 'the first command wrote its entry: ' + readdirSync(runDir).join(', '));
  const entryFile = join(runDir, names[0]);
  const entry = JSON.parse(readFileSync(entryFile, 'utf8'));
  assert.deepEqual(entry.diagnostics?.counts, counts, 'the interrupted run recorded the digest of the completed command');
  delete entry.diagnostics;
  writeFileSync(entryFile, JSON.stringify(entry, null, 2) + '\n');

  const retry = parsed(p.run([...args, '--wait-minutes', '1']));
  assert.equal(retry.status, 0, retry.raw);
  assert.equal(retry.out.status, 'resumed', retry.raw.slice(0, 600));
  const evidencePath = inTask(env.taskPath, retry.out.evidence_path);
  const evidence = readJson(env, evidencePath);
  assert.equal(evidence.results.find(item => item.command_id === ids[0]).counts, null, 'the entry without diagnostics gives null');
  assert.deepEqual(evidence.results.find(item => item.command_id === ids[2]).counts, counts, 'a command run by the resume has counts');
  assert.equal(checkV2(p, env.taskPath, evidencePath).status, 0);
});

test('compatibility: evidence with results[].counts null (the shape of older runs) passes verify check, as does the same evidence with counts', t => {
  const env = project(t, 'diag-old-shape');
  const ids = planOf(env, ['checks']);
  control(env.p.root, 'print', ids[0], SUMMARY({ tests: 2, pass: 2, fail: 0, skipped: 0 }));
  const result = runCli(env, ['checks']);
  assert.equal(result.status, 0, result.raw);
  const evidencePath = inTask(env.taskPath, result.out.evidence_path);
  const withCounts = checkV2(env.p, env.taskPath, evidencePath);
  assert.equal(withCounts.status, 0, withCounts.raw);
  assert.equal(withCounts.out.verdict, 'passed');
  const older = copyEvidence(env.p, env.taskPath, evidencePath, 'evidence/910-older.json', evidence => { for (const item of evidence.results) item.counts = null; });
  assert.ok(older.results.every(item => item.counts === null));
  const checked = checkV2(env.p, env.taskPath, 'evidence/910-older.json');
  assert.equal(checked.status, 0, checked.raw);
  assert.equal(checked.out.verdict, 'passed');
});

// ---------------------------------------------------------------------------------------------------------------
// g. runLine onOutput

const OUTPUT_SCRIPT = `const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
process.stdout.write('out-1\\n'); await wait(60);
process.stderr.write('err-1\\n'); await wait(60);
process.stdout.write(Buffer.from('ℹ unicode ✖\\n', 'utf8')); await wait(60);
process.stderr.write('err-2\\n');
`;
test('runLine: onOutput receives every chunk of both streams and the capture is unchanged', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kordrun-diag-runline-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'out.mjs'), OUTPUT_SCRIPT);
  const shell = resolveShell(SHELL);
  assert.equal(shell.ok, true, JSON.stringify(shell));
  const base = { shell, line: 'node out.mjs', cwd: dir, timeoutMs: 60000 };
  const plain = await runLine(base);
  const seen = { stdout: [], stderr: [] };
  const observed = await runLine({ ...base, onOutput: (stream, chunk) => { seen[stream].push(chunk); } });
  const expectedOut = Buffer.from('out-1\nℹ unicode ✖\n', 'utf8'), expectedErr = Buffer.from('err-1\nerr-2\n', 'utf8');
  for (const [stream, expected] of [['stdout', expectedOut], ['stderr', expectedErr]]) {
    assert.ok(seen[stream].every(chunk => Buffer.isBuffer(chunk)), stream + ' chunks are Buffers');
    assert.equal(Buffer.concat(seen[stream]).toString('utf8'), expected.toString('utf8'), stream + ' is delivered completely and in order');
  }
  for (const result of [plain, observed]) {
    assert.equal(result.exit_status, 0);
    assert.equal(result.stdout.raw_sha256, sha256(expectedOut));
    assert.equal(result.stderr.raw_sha256, sha256(expectedErr));
    assert.equal(result.stdout.bytes, expectedOut.length);
    assert.equal(result.stderr.bytes, expectedErr.length);
    assert.equal(Buffer.from(result.stdout.tail).toString('utf8'), expectedOut.toString('utf8'));
    assert.equal(Buffer.from(result.stderr.tail).toString('utf8'), expectedErr.toString('utf8'));
  }
  // A callback that throws is ignored: the capture and the exit status are unchanged.
  const throwing = await runLine({ ...base, onOutput: () => { throw new Error('observer failure'); } });
  assert.equal(throwing.exit_status, 0);
  assert.equal(throwing.stdout.raw_sha256, sha256(expectedOut));
});

/** A fake runLine: the command whose id is `lastId` prints `text` (in uneven chunks through onOutput) and fails; every other command passes silently. */
function fakeRunLine(text, lastId, calls = []) {
  return async options => {
    calls.push(typeof options.onOutput);
    const failingCommand = new RegExp('diag-check\\.mjs\\W*' + lastId + '(\\W|$)').test(options.line);
    const bytes = Buffer.from(text, 'utf8');
    if (typeof options.onOutput === 'function' && failingCommand) {
      // Delivered in uneven chunks, some cut inside a multi-byte character.
      for (let at = 0; at < bytes.length; at += 37) options.onOutput('stdout', bytes.subarray(at, at + 37));
      options.onOutput('stderr', Buffer.from('boom\n'));
    }
    const capture = buffer => ({ raw_sha256: sha256(buffer), bytes: buffer.length, tail: buffer, truncated: false });
    options.onStart?.(process.pid);
    return { exit_status: failingCommand ? 1 : 0, timed_out: false, error: null, started_ms: Date.now(), finished_ms: Date.now() + 5,
      stdout: capture(failingCommand ? bytes : Buffer.alloc(0)), stderr: capture(Buffer.from(failingCommand ? 'boom\n' : '')) };
  };
}

/** verifyRunMain in this process with the fixture's environment; `overrides` replace deps (a fake runLine). */
async function verifyRunInProcess(env, applying, overrides) {
  const { p, taskPath } = env;
  const decisionsFile = scratch(p, 'decisions.json', decisionsV2(applying));
  const saved = process.env;
  process.env = { ...p.env };
  try {
    return await verifyRunMain([taskPath, '--decisions', decisionsFile, '--shell', SHELL], { ...consumerDeps(p.root, p.root, 'verify'), resolveShell: shell => resolveShell(shell), ...overrides });
  } finally { process.env = saved; }
}

test('verify run: the injected runLine receives onOutput and the chunks it feeds become the entry digest (in process, deterministic)', async t => {
  const env = project(t, 'diag-inprocess');
  const { p } = env;
  const ids = planOf(env, ['checks']);
  const lastId = ids.at(-1);
  const calls = [];
  const text = SUMMARY() + failing(failureBlock({ frames: ['x (' + fileUrl(realpathSync(p.root), 'tests/real.test.mjs') + ':101:12)'] })) + 'Z:\\elsewhere\\x\n';
  const runLineFake = fakeRunLine(text, lastId, calls);
  const result = await verifyRunInProcess(env, ['checks'], { runLine: runLineFake });
  assert.equal(result.output.kind, 'kordrun-verification-run', JSON.stringify(result.output).slice(0, 800));
  assert.ok(calls.length >= 2 && calls.every(kind => kind === 'function'), 'verify run passes onOutput on every call: ' + calls.join());
  const evidence = readJson(env, result.output.evidence_path);
  const entry = readJson(env, entryPathOf(evidence, lastId));
  assert.equal(entry.stdout.withheld, true);
  assert.deepEqual(entry.diagnostics.counts, { tests: 7, passed: 5, failed: 1, cancelled: 0, skipped: 1, todo: 0 });
  assert.equal(entry.diagnostics.failures[0].category, 'assertion');
  assert.deepEqual(entry.diagnostics.failures[0].frame, { file: 'tests/real.test.mjs', line: 101, column: 12 });
  assert.deepEqual(evidence.results.find(item => item.command_id === lastId).counts, entry.diagnostics.counts);
  const passed = readJson(env, entryPathOf(evidence, ids[0]));
  assert.deepEqual(passed.diagnostics, EMPTY);
  // The digest is advisory: the verdict still comes from the exit status only.
  assert.equal(result.output.check.verdict, 'failed');
});

// ---------------------------------------------------------------------------------------------------------------
// Round 4 corrections (review D028, decision D030; added by W-impl-runtime with the coordinator's authorization):
// N2 bounds the kept summary blocks, N4 counts only summary lines that start at column 0.

test('N2: 1001 complete summary blocks keep 1000, sum only the kept blocks and set summaries_truncated', t => {
  const root = makeRepo(t, 'n2');
  const block = ['ℹ tests 2', 'ℹ suites 0', 'ℹ pass 1', 'ℹ fail 1', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0', 'ℹ duration_ms 3'].join('\n') + '\n';
  const digest = digestFor(root);
  for (let index = 0; index < 1001; index++) digest.push('stdout', Buffer.from(block, 'utf8'));
  const result = digest.finish();
  assert.equal(result.summaries, 1000);
  assert.equal(result.summaries_truncated, true);
  assert.deepEqual(result.counts, { tests: 2000, passed: 1000, failed: 1000, cancelled: 0, skipped: 0, todo: 0 });
  assert.equal(result.duration_ms, 3000);
  const one = digestOf(root, block);
  assert.equal(one.summaries_truncated, false, 'a single block is not truncated');
});

test('N4: an indented summary line inside a failure block does not change the counts', t => {
  const root = makeRepo(t, 'n4');
  const text = ['ℹ tests 3', 'ℹ suites 0', 'ℹ pass 2', 'ℹ fail 1', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0', 'ℹ duration_ms 10',
    '✖ failing tests:', '', 'test at tests/real.test.mjs:5:1', '✖ ' + TITLE + ' (4ms)', '  AssertionError [ERR_ASSERTION]: ' + MESSAGE,
    '  ℹ tests 99', '  ℹ pass 99', '  ℹ fail 0', '  ℹ duration_ms 500', '  # tests 99', '  # duration_ms 500', ''].join('\n');
  const result = digestOf(root, text);
  assert.deepEqual(result.counts, { tests: 3, passed: 2, failed: 1, cancelled: 0, skipped: 0, todo: 0 });
  assert.equal(result.summaries, 1);
  assert.equal(result.duration_ms, 10);
  assert.equal(result.failures.length, 1);
  assert.deepEqual(result.failures[0].location, { file: 'tests/real.test.mjs', line: 5, column: 1 });
  assert.deepEqual(result.formats, ['node-test'], 'the indented TAP comments do not match the tap extractor either');
});
