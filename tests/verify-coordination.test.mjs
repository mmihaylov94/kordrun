// Verification coordination (issue #22, plan revision 2): request keys, join, rerun accounting, early stop, resource locks, gates, stats and
// extra arguments. Cases run the real runtime CLI against fake node commands that count their executions, or the frozen pure helpers of
// tools/workflow/verify-coordination.mjs. Nothing here uses a real build tool, the network or a service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RUNTIME, createProject } from './runtime-fixtures.mjs';
import { parsed } from './verification-fixtures.mjs';
import { decisionsV2, selectV2, checkV2, routeConfig, routeProject, routeProjectFiles, routeById, diagnosticCodes, SHELL } from './verification-v2-fixtures.mjs';
import { control, releaseChecks, scratch } from './bookkeeping-replay-fixtures.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Shared fixture block (copied into each verification-coordination test file; the test files do not import each other).
// The configured commands are `node coord-check.mjs <id>`: a fake check that appends start and end lines (with PID and time) to
// .scratch/exec/log.jsonl (or $COORD_LOG) and obeys control files .scratch/exec/<name>-<id>:
//   block (wait for .scratch/exec/release), sleep (milliseconds), fail (exit 3), touch (append to the named file during the run),
//   print (stdout text), rendezvous (wait until that many starts of this id are in the log).

const CHECK = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
const [id, ...rest] = process.argv.slice(2);
const dir = '.scratch/exec';
mkdirSync(dir, { recursive: true });
const ctl = name => (existsSync(dir + '/' + name + '-' + id) ? readFileSync(dir + '/' + name + '-' + id, 'utf8') : null);
const logFile = process.env.COORD_LOG || dir + '/log.jsonl';
const note = phase => appendFileSync(logFile, JSON.stringify({ id, phase, at: Date.now(), pid: process.pid, argc: rest.length, label: process.env.COORD_LABEL || null }) + '\\n');
const printed = ctl('print');
const text = printed !== null ? printed : 'ran ' + id + '\\n';
await new Promise(done => process.stdout.write(text, () => done()));
note('start');
const touched = ctl('touch');
if (touched !== null) appendFileSync(touched.trim(), 'changed during the run\\n');
const need = ctl('rendezvous');
if (need !== null) {
  const deadline = Date.now() + 20000;
  const seen = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line)).filter(e => e.phase === 'start' && e.id === id).length : 0);
  while (seen() < Number(need) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
}
const sleepMs = ctl('sleep');
if (sleepMs !== null) await new Promise(resolve => setTimeout(resolve, Number(sleepMs)));
if (ctl('block') !== null) {
  const deadline = Date.now() + 40000;
  while (!existsSync(dir + '/release') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
}
note('end');
if (ctl('fail') !== null) { process.stderr.write('failure marker\\n'); process.exit(3); }
`;
const IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
const config = () => routeConfig({ commands: Object.fromEntries(IDS.map(id => [id, { argv: ['node', 'coord-check.mjs', id] }])) });
const fixture = (t, slug = 'coord') => routeProject(t, { config: config(), files: { ...routeProjectFiles(), 'coord-check.mjs': CHECK }, slug });

/** Processes started by a test: released and killed when the test ends. */
function tracker(t, p) {
  const children = [];
  t.after(async () => {
    try { releaseChecks(p.root); } catch { /* the project directory is gone */ }
    for (const run of children) { try { run.child.kill('SIGKILL'); } catch { /* already gone */ } }
    await Promise.race([Promise.all(children.map(run => run.done)), delay(8000, undefined, { ref: false })]);
  });
  return children;
}
/** The real runtime CLI as a separate process; `done` resolves when it has closed; `out` is its parsed JSON output. */
function start(p, children, args, { cwd = p.root, env = {} } = {}) {
  const child = spawn(process.execPath, [RUNTIME, ...args], { cwd, env: { ...p.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const run = { child, pid: child.pid, stdout: '', stderr: '', t0: Date.now(), code: null, signal: null, out: null, closed: false };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { run.stderr += chunk; });
  run.done = new Promise(resolve => child.on('close', (code, signal) => {
    run.code = code; run.signal = signal; run.ms = Date.now() - run.t0; run.closed = true;
    try { run.out = JSON.parse(run.stdout); } catch { run.out = null; }
    resolve(run);
  }));
  children.push(run);
  return run;
}
const startRun = (p, children, taskPath, file, extra = [], options) => start(p, children, ['verify', 'run', taskPath, '--decisions', file, '--shell', SHELL, ...extra], options);
/** A synchronous `verify run` (nothing else running); returns { status, out, raw }. */
const runSync = (p, taskPath, file, extra = [], options) => parsed(p.run(['verify', 'run', taskPath, '--decisions', file, '--shell', SHELL, ...extra], options));
const shown = run => `exit ${run.code ?? run.status}${run.signal ? ' signal ' + run.signal : ''}\nstdout: ${String(run.stdout ?? run.raw ?? '').slice(0, 1800)}\nstderr: ${String(run.stderr ?? '').slice(0, 600)}`;
async function waitFor(condition, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (condition()) return true; await delay(25); }
  return Boolean(condition());
}

const entries = (root, file) => { const f = file ?? join(root, '.scratch', 'exec', 'log.jsonl'); return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; };
const startedIds = (root, file) => entries(root, file).filter(entry => entry.phase === 'start').map(entry => entry.id);
/** One interval per command execution (start and end times), keyed by PID and command. */
function intervals(list) {
  const map = new Map();
  for (const entry of list) { const key = entry.pid + ':' + entry.id; const item = map.get(key) ?? { id: entry.id, pid: entry.pid, label: entry.label }; item[entry.phase] = entry.at; map.set(key, item); }
  return [...map.values()];
}
const overlapping = list => list.flatMap((a, index) => list.slice(index + 1).filter(b => a.start < b.end && b.start < a.end).map(b => [a, b]));

const taskDir = (p, taskPath) => join(p.root, ...taskPath.split('/'));
const readJ = (p, taskPath, rel) => JSON.parse(readFileSync(join(taskDir(p, taskPath), ...rel.split('/')), 'utf8'));
const listT = (p, taskPath, rel) => { const dir = join(taskDir(p, taskPath), ...rel.split('/')); return existsSync(dir) ? readdirSync(dir).sort() : []; };
const requests = (p, taskPath) => listT(p, taskPath, 'evidence/requests').filter(name => /^[0-9]{6}\.json$/.test(name)).map(name => readJ(p, taskPath, 'evidence/requests/' + name));
const coordinationOf = (p, taskPath, evidencePath) => readJ(p, taskPath, evidencePath.replace(/-verification\.json$/, '-coordination.json'));
const planIds = (p, taskPath, applying, patch) => selectV2(p, taskPath, decisionsV2(applying, patch)).out.run.map(item => item.command_id);
/** The same decisions with other reason and rationale texts (the request key must ignore them). */
const reworded = (d, tag) => ({ ...d, rules: d.rules.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })),
  manual_acceptance: d.manual_acceptance.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })), docs: d.docs.map(r => ({ ...r, reason: r.reason + ' (' + tag + ')' })) });
const HEX64 = /^[0-9a-f]{64}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');
/** The runtime's record command (--input), for events that a configured task accepts without profile evidence. */
let eventCounter = 0;
const recordCli = (p, taskPath, event) => { const file = '.scratch/event-' + (++eventCounter) + '.json'; p.write(file, JSON.stringify(event)); return p.run(['record', taskPath, '--input', file]); };
/** Record a full route (an escalation may be the first route) so that any role is accepted. */
function fullRoute(p, taskPath) {
  p.write(taskPath + '/decisions/001-escalation.md', 'The fixture needs the full route.\n');
  const result = recordCli(p, taskPath, { type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
  assert.equal(result.status, 0, result.out);
}
function dispatchCli(p, taskPath, id, worker, extra = {}) {
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt ' + id + '\n');
  return recordCli(p, taskPath, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role: 'fixture-writer', prompt_path: `agents/${id}-prompt.md`, ...extra });
}
function resultCli(p, taskPath, id, outcome = 'completed') {
  p.write(`${taskPath}/agents/${id}-result.md`, 'Result ' + id + '\n');
  return recordCli(p, taskPath, { type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md` });
}
// ---------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers of tools/workflow/verify-coordination.mjs (frozen signatures of plan revision 2). Imported inside each test so that
// a tree without the module fails each test on its own assertion.

const coordination = () => import('../tools/workflow/verify-coordination.mjs');
const { canonicalJson } = await import('../tools/workflow/verify-run.mjs');

const keyInput = (patch = {}) => ({
  decisions: decisionsV2(['checks'], { reuse_reviews: [{ command_id: 'build', reviewer: 'Reviewer A', rationale: 'A documentation edit cannot affect the build.' }] }),
  fingerprint: 'a'.repeat(64), configuration: { record_sequence: 1, resolution_sha256: 'b'.repeat(64) },
  shell: 'powershell', shellExecutable: 'powershell.exe', platform: 'windows', prior: null, context: { tools: { node: '26' } }, annotations: {},
  commands: [{ command_id: 'unit', argv_sha256: 'c'.repeat(64) }, { command_id: 'lint-check', argv_sha256: 'd'.repeat(64) }], ...patch
});
const withDecisions = patch => keyInput({ decisions: { ...keyInput().decisions, ...patch } });

test('AC2: the request key is the sha256 of the canonical material, ignores every reason and rationale text and nothing else', async () => {
  const { requestKey, requestKeyMaterial } = await coordination();
  const base = keyInput();
  const key = requestKey(base);
  assert.match(key, HEX64);
  assert.equal(key, sha256(canonicalJson(requestKeyMaterial(base))), 'key = sha256 of the canonical JSON of the material');
  assert.equal(requestKey(keyInput()), key, 'deterministic');
  assert.ok(!JSON.stringify(requestKeyMaterial(base)).includes('checks applies'), 'no reason text in the material');
  assert.ok(!JSON.stringify(requestKeyMaterial(base)).includes('documentation edit'), 'no rationale text in the material');

  const decisions = base.decisions;
  const same = {
    'other rule reasons': { rules: decisions.rules.map(r => ({ ...r, reason: 'worker two says: ' + r.reason })) },
    'other manual acceptance reason': { manual_acceptance: decisions.manual_acceptance.map(r => ({ ...r, reason: 'another wording' })) },
    'other docs reason': { docs: decisions.docs.map(r => ({ ...r, reason: 'another wording' })) },
    'other reuse review rationale': { reuse_reviews: decisions.reuse_reviews.map(r => ({ ...r, rationale: 'A completely different rationale text.' })) }
  };
  for (const [name, patch] of Object.entries(same)) assert.equal(requestKey(withDecisions(patch)), key, name + ' must not change the key');

  const different = {
    'a rule flips applies': withDecisions({ rules: decisions.rules.map(r => (r.id === 'code' ? { ...r, applies: true } : r)) }),
    'manual acceptance flips applies': withDecisions({ manual_acceptance: decisions.manual_acceptance.map(r => ({ ...r, applies: true })) }),
    'a doc flips applies': withDecisions({ docs: decisions.docs.map(r => ({ ...r, applies: true })) }),
    'extra arguments': withDecisions({ extra_args: { unit: ['alpha'] } }),
    'additional commands': withDecisions({ additional_commands: [{ command_id: 'assemble', reason: 'extra' }] }),
    'the reuse review reviewer': withDecisions({ reuse_reviews: decisions.reuse_reviews.map(r => ({ ...r, reviewer: 'Reviewer B' })) }),
    'the decisions schema_version': withDecisions({ schema_version: 3 }),
    'the shell label': keyInput({ shell: 'posix', shellExecutable: 'bash' }),
    'the shell executable label alone': keyInput({ shellExecutable: 'pwsh.exe' }),
    'the fingerprint': keyInput({ fingerprint: 'e'.repeat(64) }),
    'the configuration resolution': keyInput({ configuration: { record_sequence: 1, resolution_sha256: 'f'.repeat(64) } }),
    'the platform': keyInput({ platform: 'linux' }),
    'the context': keyInput({ context: { tools: { node: '27' } } }),
    'the annotations': keyInput({ annotations: { manual: [] } }),
    'the prior': keyInput({ prior: { evidence_path: 'evidence/001-verification.json', sha256: '1'.repeat(64) } }),
    'a command argv hash': keyInput({ commands: [{ command_id: 'unit', argv_sha256: '9'.repeat(64) }, { command_id: 'lint-check', argv_sha256: 'd'.repeat(64) }] }),
    'the run order': keyInput({ commands: [...keyInput().commands].reverse() })
  };
  for (const [name, input] of Object.entries(different)) assert.notEqual(requestKey(input), key, name + ' must change the key');
});

test('AC2: a second request with other reason texts, called after publication, is already-verified and executes nothing; the timeout does not matter', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const a = scratch(p, 'a.json', decisionsV2(['checks']));
  const b = scratch(p, 'b.json', reworded(decisionsV2(['checks']), 'worker two'));
  const first = runSync(p, taskPath, a);
  assert.equal(first.status, 0, first.raw);
  assert.equal(first.out.status, 'recorded');
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);
  for (const [name, file, extra] of [['other reasons', b, []], ['a different --timeout-minutes', a, ['--timeout-minutes', '30']], ['both', b, ['--timeout-minutes', '45']]]) {
    const again = runSync(p, taskPath, file, extra);
    assert.equal(again.status, 0, name + '\n' + again.raw);
    assert.equal(again.out.status, 'already-verified', name + ': ' + again.raw.slice(0, 600));
    assert.equal(again.out.evidence_path, first.out.evidence_path, name);
  }
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check'], 'nothing executed again');
  const log = requests(p, taskPath);
  assert.equal(log.length, 4, 'one request entry per call');
  assert.equal(new Set(log.map(entry => entry.request_key)).size, 1, 'one request key for all four calls');
  assert.deepEqual(log.map(entry => entry.status), ['recorded', 'already-verified', 'already-verified', 'already-verified']);
  assert.ok(log.every(entry => entry.kind === 'kordrun-verify-request' && entry.request_type === 'run' && entry.schema_version === 1));
  assert.notEqual(log[0].decisions_sha256, log[1].decisions_sha256, 'the decisions hash still differs: only the key ignores the wording');
});

test('AC1: an identical request with other reason texts joins the running owner: one execution of each command, joined status, join and coordination files', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  const ids = planIds(p, taskPath, ['checks']);
  assert.deepEqual(ids, ['unit', 'lint-check']);
  control(p.root, 'block', ids[0]);
  const a = startRun(p, children, taskPath, scratch(p, 'a.json', decisionsV2(['checks'])), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length >= 1), 'the owner started its first command\n' + shown(a));
  const b = startRun(p, children, taskPath, scratch(p, 'b.json', reworded(decisionsV2(['checks']), 'worker two')), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => listT(p, taskPath, 'evidence/001-run/joins').length >= 1), 'the joiner wrote its join file\n' + shown(b));
  assert.equal(b.closed, false, 'the joiner waits while the owner runs');
  releaseChecks(p.root);
  await Promise.all([a.done, b.done]);

  assert.equal(a.code, 0, shown(a));
  assert.equal(a.out.status, 'recorded');
  assert.equal(b.code, 0, shown(b));
  assert.equal(b.out.status, 'joined', shown(b));
  assert.equal(b.out.evidence_path, a.out.evidence_path);
  assert.equal(b.out.check.verdict, 'passed', 'the joiner gets the owner verdict');
  assert.deepEqual(startedIds(p.root), ids, 'each command executed exactly once');

  const file = coordinationOf(p, taskPath, a.out.evidence_path);
  assert.equal(file.kind, 'kordrun-verify-coordination');
  assert.equal(file.schema_version, 1);
  assert.equal(file.evidence_path, a.out.evidence_path);
  assert.match(file.request_key, HEX64);
  assert.equal(file.joined_requests.length, 1, 'one joined request');
  assert.equal(file.joined_requests[0].pid, b.pid, 'the join file names the joiner process');
  assert.equal(file.joined_requests[0].request_key, file.request_key);
  assert.equal(file.joined_requests[0].abandoned ?? false, false);
  assert.equal(file.writer_dispatch_during_run, false);
  assert.equal(b.out.coordination?.request_key, file.request_key, 'every output carries the additive coordination field');
  assert.equal(a.out.coordination?.request_key, file.request_key);

  const log = requests(p, taskPath);
  assert.deepEqual(log.map(entry => entry.status).sort(), ['joined', 'recorded']);
  const joined = log.find(entry => entry.status === 'joined');
  assert.equal(joined.request_key, file.request_key);
  assert.equal(joined.evidence_path, a.out.evidence_path);
  assert.equal(joined.exit_code, 0);
  assert.ok(joined.waited_ms > 0, 'the joiner waited: ' + joined.waited_ms);
  assert.notEqual(joined.decisions_sha256, log.find(entry => entry.status === 'recorded').decisions_sha256);

  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.status, 0, stats.raw);
  assert.equal(stats.out.duplicate_executions, 0);
  assert.equal(stats.out.joined, 1);
  assert.equal(stats.out.executions.total, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// AC9: rerun accounting

test('AC9: --rerun needs --reason and --reason needs --rerun; the first explicit rerun after a failure executes, the second with the same key is refused', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const file = scratch(p, 'a.json', decisionsV2(['checks']));
  control(p.root, 'fail', 'unit');
  const first = runSync(p, taskPath, file);
  assert.equal(first.status, 1, first.raw);
  assert.equal(first.out.status, 'recorded');
  assert.equal(first.out.check.verdict, 'failed');
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);

  const noReason = runSync(p, taskPath, file, ['--rerun']);
  assert.equal(noReason.status, 2, 'a bare --rerun is a usage error\n' + noReason.raw);
  assert.equal(noReason.out.kind, 'kordrun-diagnostics');
  assert.match(JSON.stringify(noReason.out.diagnostics), /reason/);
  const noRerun = runSync(p, taskPath, file, ['--reason', 'flaky']);
  assert.equal(noRerun.status, 2, 'a --reason without --rerun is a usage error\n' + noRerun.raw);
  const plain = runSync(p, taskPath, file);
  assert.equal(plain.status, 3, plain.raw);
  assert.equal(plain.out.code, 'failed-evidence-exists');
  assert.equal(startedIds(p.root).length, 2, 'none of the refusals executed anything');

  const second = runSync(p, taskPath, file, ['--rerun', '--reason', 'the disk was full']);
  assert.equal(second.status, 1, second.raw);
  assert.equal(second.out.status, 'recorded');
  assert.equal(second.out.evidence_path, 'evidence/002-verification.json');
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'unit', 'lint-check'], 'the explicit rerun executed');
  const file2 = coordinationOf(p, taskPath, second.out.evidence_path);
  assert.deepEqual(file2.reruns.map(item => item.command_id).sort(), ['lint-check', 'unit']);
  assert.ok(file2.reruns.every(item => item.code === 'explicit' && item.reason === 'the disk was full'), JSON.stringify(file2.reruns));
  assert.equal(requests(p, taskPath).at(-1).rerun_reason, 'the disk was full');

  const third = runSync(p, taskPath, file, ['--rerun', '--reason', 'try once more']);
  assert.equal(third.status, 3, third.raw);
  assert.equal(third.out.kind, 'kordrun-precondition');
  assert.equal(third.out.code, 'rerun-without-new-evidence');
  assert.equal(third.out.details.request_key, file2.request_key);
  assert.equal(third.out.details.previous_rerun_evidence, 'evidence/002-verification.json');
  assert.match(third.out.message, /checkpoint/i, 'the message says a checkpoint is required');
  assert.equal(startedIds(p.root).length, 4, 'the refused rerun executed nothing');
});

test('AC9: an explicit rerun that passes is recorded as explicit; on passed evidence with the same key a rerun stays already-verified', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const file = scratch(p, 'a.json', decisionsV2(['checks']));
  control(p.root, 'fail', 'unit');
  assert.equal(runSync(p, taskPath, file).status, 1);
  rmSync(join(p.root, '.scratch', 'exec', 'fail-unit'));
  const fixed = runSync(p, taskPath, file, ['--rerun', '--reason', 'the cause is fixed']);
  assert.equal(fixed.status, 0, fixed.raw);
  assert.equal(fixed.out.status, 'recorded');
  assert.equal(fixed.out.check.verdict, 'passed');
  assert.ok(coordinationOf(p, taskPath, fixed.out.evidence_path).reruns.every(item => item.code === 'explicit' && item.reason === 'the cause is fixed'));
  const executed = startedIds(p.root).length;
  const again = runSync(p, taskPath, file, ['--rerun', '--reason', 'once more for good measure']);
  assert.equal(again.status, 0, again.raw);
  assert.equal(again.out.status, 'already-verified', 'a rerun never forces a rerun of a passed result');
  assert.equal(again.out.evidence_path, fixed.out.evidence_path);
  assert.equal(startedIds(p.root).length, executed);
});

test('AC7: a real input change between calls reruns every command with the code inputs-changed and reuses nothing', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const file = scratch(p, 'a.json', decisionsV2(['checks']));
  const first = runSync(p, taskPath, file);
  assert.equal(first.status, 0, first.raw);
  assert.deepEqual(coordinationOf(p, taskPath, first.out.evidence_path).reruns, [], 'a first run has no reruns');
  p.write('src/code.txt', 'changed code\n');
  const second = runSync(p, taskPath, file);
  assert.equal(second.status, 0, second.raw);
  assert.equal(second.out.status, 'recorded', 'not already-verified: the inputs changed');
  assert.notEqual(second.out.evidence_path, first.out.evidence_path);
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'unit', 'lint-check']);
  const file2 = coordinationOf(p, taskPath, second.out.evidence_path);
  assert.deepEqual(file2.reruns.map(item => item.command_id).sort(), ['lint-check', 'unit']);
  assert.ok(file2.reruns.every(item => item.code === 'inputs-changed' && item.reason === null), JSON.stringify(file2.reruns));
  assert.notEqual(file2.request_key, coordinationOf(p, taskPath, first.out.evidence_path).request_key);
});

function listAll(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1)).flatMap(entry => (entry.isDirectory()
    ? listAll(join(dir, entry.name), prefix + entry.name + '/') : [[prefix + entry.name, sha256(readFileSync(join(dir, entry.name)))]]));
}

test('AC16: rerun code request-changed, duplicate executions and the stats fields match the counter file; verify stats writes nothing', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const checks = scratch(p, 'checks.json', decisionsV2(['checks']));
  const checksReworded = scratch(p, 'checks2.json', reworded(decisionsV2(['checks']), 'x'));
  const all = scratch(p, 'all.json', decisionsV2(['all']));
  const documents = scratch(p, 'documents.json', decisionsV2(['documents']));
  const snapshot = () => JSON.stringify(listAll(taskDir(p, taskPath)));
  assert.equal(runSync(p, taskPath, checks).out.status, 'recorded');
  assert.equal(runSync(p, taskPath, checksReworded).out.status, 'already-verified');
  const third = runSync(p, taskPath, all);
  assert.equal(third.status, 0, third.raw);
  assert.equal(third.out.status, 'recorded');
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'build-all', 'unit']);
  const reruns = coordinationOf(p, taskPath, third.out.evidence_path).reruns;
  assert.deepEqual(reruns.map(item => [item.command_id, item.code]), [['unit', 'request-changed']], 'only unit ran before for this fingerprint, under another key');
  control(p.root, 'fail', 'validate');
  const failed = runSync(p, taskPath, documents);
  assert.equal(failed.status, 1, failed.raw);
  const refused = runSync(p, taskPath, documents);
  assert.equal(refused.status, 3, refused.raw);
  assert.equal(refused.out.code, 'failed-evidence-exists');

  const before = snapshot();
  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.status, 0, stats.raw);
  assert.equal(snapshot(), before, 'verify stats is read-only');
  const out = stats.out;
  assert.equal(out.kind, 'kordrun-verification-stats');
  assert.equal(out.executions.total, startedIds(p.root).length, 'executions match the counter file');
  assert.deepEqual(out.executions.by_command, { unit: 2, 'lint-check': 1, 'build-all': 1, validate: 1 });
  assert.equal(out.runs, 3, 'three runs executed commands');
  assert.equal(out.duplicate_executions, 1, 'unit ran twice for one fingerprint and the same argv');
  assert.equal(out.joined, 0);
  assert.equal(out.already_verified, 1);
  assert.deepEqual(out.refusals.by_code, { 'failed-evidence-exists': 1 });
  assert.deepEqual(out.reruns.by_code, { 'request-changed': 1 });
  assert.equal(typeof out.queue_ms.total, 'number');
  assert.equal(typeof out.queue_ms.max, 'number');
  assert.equal(typeof out.admission_wait_ms, 'number');
  assert.deepEqual(out.invalidated_runs.by_cause, {});
  assert.deepEqual(out.repair_rounds.by_scope, {});
  assert.equal([].concat(out.review_coverage.outstanding).length, 0);
});

test('AC16: verify stats of an unconfigured task exits 3', { timeout: 120000 }, t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const { taskPath } = p.start('plain');
  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.status, 3, stats.raw);
});

// ---------------------------------------------------------------------------------------------------------------
// AC6: early stop

test('AC6: a tracked document edit during command 1 of 3 stops the run: commands 2 and 3 never run, the evidence covers only command 1 and never passes', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const ids = planIds(p, taskPath, ['checks', 'documents']);
  assert.equal(ids.length, 3, ids.join());
  control(p.root, 'touch', ids[0], 'README.md');
  const file = scratch(p, 'a.json', decisionsV2(['checks', 'documents']));
  const run = runSync(p, taskPath, file);
  assert.equal(run.status, 1, run.raw);
  assert.equal(run.out.status, 'changed-during-run');
  assert.deepEqual(startedIds(p.root), [ids[0]], 'the remaining commands did not run');
  assert.deepEqual(run.out.check.diagnostics.map(item => item.code), ['evidence.changed-during-run']);
  const evidence = readJ(p, taskPath, run.out.evidence_path);
  assert.deepEqual(evidence.results.map(item => item.command_id), [ids[0]], 'results cover only the commands that ran');
  assert.deepEqual(evidence.execution.commands.map(item => item.command_id), [ids[0]]);
  assert.equal(evidence.content.after_manifest_path, 'evidence/001-after-content.json');
  assert.ok(existsSync(join(taskDir(p, taskPath), 'evidence', '001-after-content.json')));
  const checked = checkV2(p, taskPath, run.out.evidence_path);
  assert.notEqual(checked.status, 0, 'verify check rejects the evidence');
  assert.deepEqual(diagnosticCodes(checked), ['evidence.changed-during-run'], checked.raw);
  const file1 = coordinationOf(p, taskPath, run.out.evidence_path);
  assert.equal(file1.invalidation.cause, 'content-changed');
  assert.equal(file1.invalidation.after_manifest_path, 'evidence/001-after-content.json');
  assert.ok(file1.invalidation.changed_paths_count >= 1);
  const stopped = file1.invalidation.stopped_before.map(String);
  assert.ok(JSON.stringify(stopped) === JSON.stringify(ids.slice(1)) || JSON.stringify(stopped) === JSON.stringify(['2', '3']),
    'stopped_before names the two commands that did not run (as IDs or sequence numbers): ' + JSON.stringify(file1.invalidation.stopped_before));
  const stats = parsed(p.run(['verify', 'stats', taskPath]));
  assert.equal(stats.out.invalidated_runs.by_cause['content-changed'], 1);
});

test('AC6/AC10: writes inside the task directory and the ignored scratch directory during the run never stop it; every command runs and the evidence passes', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const ids = planIds(p, taskPath, ['checks', 'documents']);
  control(p.root, 'touch', ids[0], taskPath + '/notes.md');
  control(p.root, 'touch', ids[1], '.scratch/draft.md');
  const run = runSync(p, taskPath, scratch(p, 'a.json', decisionsV2(['checks', 'documents'])));
  assert.equal(run.status, 0, run.raw);
  assert.equal(run.out.status, 'recorded');
  assert.deepEqual(startedIds(p.root), ids);
  assert.equal(readJ(p, taskPath, run.out.evidence_path).content.after_manifest_path, null);
  assert.equal(coordinationOf(p, taskPath, run.out.evidence_path).invalidation, null);
});

// ---------------------------------------------------------------------------------------------------------------
// AC5: resource locks

const lockFile = p => join(p.root, '.git', 'kordrun', 'resource-locks', 'gradle.lock');
function plantForeignLock(p, holderPid) {
  mkdirSync(join(p.root, '.git', 'kordrun', 'resource-locks'), { recursive: true });
  writeFileSync(lockFile(p), JSON.stringify({ kind: 'kordrun-resource-lock', pid: holderPid, token: 'planted-token', group: 'gradle', command_id: 'unit',
    platform: process.platform, host_hash: 'f'.repeat(64), acquired_ms: Date.now() }));
}
async function deadPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise(resolve => child.on('exit', resolve));
  return child.pid;
}

test('AC5: a lock held by another host counts as live: resource-busy at once with --wait-minutes 0, the completed prefix stays resumable', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const ids = planIds(p, taskPath, ['all']);
  assert.deepEqual(ids, ['build-all', 'unit'], 'build-all has no group, unit is in gradle');
  const holder = await deadPid();
  plantForeignLock(p, holder);
  const file = scratch(p, 'all.json', decisionsV2(['all']));
  const busy = runSync(p, taskPath, file, ['--wait-minutes', '0']);
  assert.equal(busy.status, 3, busy.raw);
  assert.equal(busy.out.kind, 'kordrun-precondition');
  assert.equal(busy.out.code, 'resource-busy', busy.raw);
  assert.equal(busy.out.details.group, 'gradle');
  assert.equal(busy.out.details.holder_pid, holder);
  assert.equal(typeof busy.out.details.waited_ms, 'number');
  assert.deepEqual(startedIds(p.root), ['build-all'], 'the ungrouped command ran, the grouped one did not');
  assert.deepEqual(listT(p, taskPath, 'evidence').filter(name => name.endsWith('-verification.json')), [], 'no evidence was published');
  assert.ok(existsSync(lockFile(p)), 'a lock of another host is never removed');

  rmSync(lockFile(p));
  const resumed = runSync(p, taskPath, file, ['--wait-minutes', '0']);
  assert.equal(resumed.status, 0, resumed.raw);
  assert.equal(resumed.out.status, 'resumed', 'the completed prefix is resumed');
  assert.deepEqual(startedIds(p.root), ['build-all', 'unit'], 'only the unfinished command ran');
  assert.ok(!existsSync(lockFile(p)), 'the lock is released after the command');
});

test('AC5: a waiting call shows phase queued, starts when the lock is released and records the group wait', { timeout: 240000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  plantForeignLock(p, await deadPid());
  const run = startRun(p, children, taskPath, scratch(p, 'checks.json', decisionsV2(['checks'])), ['--wait-minutes', '2']);
  const state = () => { try { return readJ(p, taskPath, 'evidence/001-run/state.json'); } catch { return null; } };
  assert.ok(await waitFor(() => state()?.active?.phase === 'queued'), 'state.json shows active.phase queued\n' + JSON.stringify(state()) + '\n' + shown(run));
  assert.deepEqual(startedIds(p.root), [], 'nothing started while the lock is held');
  await delay(400);
  rmSync(lockFile(p));
  await run.done;
  assert.equal(run.code, 0, shown(run));
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check']);
  const waits = coordinationOf(p, taskPath, run.out.evidence_path).group_waits;
  assert.ok(waits.length >= 1, JSON.stringify(waits));
  assert.equal(waits[0].group, 'gradle');
  assert.equal(waits[0].command_id, 'unit');
  assert.ok(waits[0].queued_ms >= 300, 'queued ' + waits[0].queued_ms + ' ms');
});

test('AC5: acquireResource and releaseResource: free, held, stale holder, own predecessor, other host, wait then success', { timeout: 120000 }, async t => {
  const { acquireResource, releaseResource } = await coordination();
  const dir = join(createProject(t, { config: null }).dir, 'locks');
  const common = { dir, group: 'gradle', commandId: 'unit', platform: 'linux', hostHash: 'h'.repeat(64), pollMs: 20 };
  const live = () => true, dead = () => false;

  const free = await acquireResource({ ...common, pid: 1001, alive: live, waitMs: 0 });
  assert.ok(free.token && typeof free.queued_ms === 'number', JSON.stringify(free));
  const lock = JSON.parse(readFileSync(join(dir, 'gradle.lock'), 'utf8'));
  assert.deepEqual([lock.kind, lock.pid, lock.group, lock.command_id, lock.token], ['kordrun-resource-lock', 1001, 'gradle', 'unit', free.token]);

  const held = await acquireResource({ ...common, pid: 1002, alive: live, waitMs: 0 });
  assert.equal(held.token, undefined);
  assert.equal(held.busy.group, 'gradle');
  assert.equal(held.busy.holder_pid, 1001);
  assert.equal(held.busy.holder_unverifiable, false);
  assert.equal(typeof held.busy.waited_ms, 'number');
  releaseResource({ dir, group: 'gradle', token: 'someone-elses-token' });
  assert.ok(existsSync(join(dir, 'gradle.lock')), 'a release with another token removes nothing');

  const stale = await acquireResource({ ...common, pid: 1003, alive: dead, waitMs: 0 });
  assert.ok(stale.token, 'a lock whose holder is dead on the same host is recovered: ' + JSON.stringify(stale));
  assert.equal(JSON.parse(readFileSync(join(dir, 'gradle.lock'), 'utf8')).pid, 1003);
  const predecessor = await acquireResource({ ...common, pid: 1003, alive: live, waitMs: 0 });
  assert.ok(predecessor.token, 'a lock held by our own PID is a predecessor: stale');
  releaseResource({ dir, group: 'gradle', token: predecessor.token });
  assert.ok(!existsSync(join(dir, 'gradle.lock')), 'release removes its own lock');

  const foreign = await acquireResource({ ...common, pid: 1004, alive: live, waitMs: 0, hostHash: 'x'.repeat(64) });
  assert.ok(foreign.token);
  const other = await acquireResource({ ...common, pid: 1005, alive: dead, waitMs: 250 });
  assert.equal(other.token, undefined, 'another host counts as live even when the PID looks dead here');
  assert.equal(other.busy.holder_pid, 1004);
  assert.equal(other.busy.holder_unverifiable, true);
  assert.ok(other.busy.waited_ms >= 200, 'it waited out the limit: ' + other.busy.waited_ms);
  releaseResource({ dir, group: 'gradle', token: foreign.token });

  const first = await acquireResource({ ...common, pid: 1006, alive: live, waitMs: 0 });
  setTimeout(() => releaseResource({ dir, group: 'gradle', token: first.token }), 300);
  const waited = await acquireResource({ ...common, pid: 1007, alive: live, waitMs: 5000 });
  assert.ok(waited.token, 'acquired after the holder released: ' + JSON.stringify(waited));
  assert.ok(waited.queued_ms >= 200, 'queued_ms ' + waited.queued_ms);
  releaseResource({ dir, group: 'gradle', token: waited.token });
});

// ---------------------------------------------------------------------------------------------------------------
// AC10: writer gate (runtime) and recorder gate (injected liveness)

test('AC10: verify run is refused while a writer dispatch has no result; READ ONLY dispatches never block; already-verified comes first', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  fullRoute(p, taskPath);
  const checks = scratch(p, 'checks.json', decisionsV2(['checks']));
  const documents = scratch(p, 'documents.json', decisionsV2(['documents']));
  const readOnly = dispatchCli(p, taskPath, 'D001', 'W-review', { role: 'fixture-reviewer', ownership: ['READ ONLY'] });
  assert.equal(readOnly.status, 0, readOnly.out);
  const first = runSync(p, taskPath, checks);
  assert.equal(first.status, 0, 'a READ ONLY dispatch does not block\n' + first.raw);
  assert.equal(resultCli(p, taskPath, 'D001').status, 0);

  const writer = dispatchCli(p, taskPath, 'D002', 'W-writer', { ownership: ['src/a'] });
  assert.equal(writer.status, 0, writer.out);
  const refused = runSync(p, taskPath, documents);
  assert.equal(refused.status, 3, refused.raw);
  assert.equal(refused.out.code, 'writer-dispatch-active');
  assert.deepEqual(refused.out.details.dispatch_ids, ['D002']);
  assert.match(refused.out.message, /cancelled/);
  assert.match(refused.out.message, /failed/);
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check'], 'the refused call executed nothing');
  const reused = runSync(p, taskPath, checks);
  assert.equal(reused.out.status, 'already-verified', 'existing evidence is answered before the gate: ' + reused.raw.slice(0, 500));

  assert.equal(resultCli(p, taskPath, 'D002', 'cancelled').status, 0);
  const allowed = runSync(p, taskPath, documents);
  assert.equal(allowed.status, 0, allowed.raw);
  assert.deepEqual(startedIds(p.root), ['unit', 'lint-check', 'validate']);
});

test('AC10: activeWriterDispatches lists the dispatches without a result whose ownership is not exactly READ ONLY, and never throws on historical shapes', async () => {
  const { activeWriterDispatches } = await coordination();
  const dispatch = (sequence, id, worker, ownership, role = 'kordrun:implementer') => ({ sequence, event: { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, ownership } });
  const result = (sequence, id) => ({ sequence, event: { type: 'result', dispatch_id: id, outcome: 'completed' } });
  const records = [dispatch(1, 'D001', 'W-a', ['src/a']), dispatch(2, 'D002', 'W-b', ['READ ONLY'], 'kordrun:code-reviewer'), dispatch(3, 'D003', 'W-c', []),
    dispatch(4, 'D004', 'W-d', ['READ ONLY', 'src/x']), result(5, 'D001'), dispatch(6, 'D005', 'W-e', ['src/e'])];
  assert.deepEqual(activeWriterDispatches(records).map(item => item.dispatch_id), ['D003', 'D004', 'D005']);
  assert.deepEqual(activeWriterDispatches(records)[0], { dispatch_id: 'D003', worker_id: 'W-c', role: 'kordrun:implementer', ownership: [] });
  assert.deepEqual(activeWriterDispatches([]), []);
  const historical = [null, {}, { event: null }, { event: { type: 'dispatch' } }, { event: { type: 'dispatch', dispatch_id: 'D9', worker_id: 'W', role: 'r' } },
    { event: { type: 'result' } }, { event: { type: 'checkpoint', stage: 's', next_action: 'n', open_items: [] } }, 'garbage', 7];
  assert.doesNotThrow(() => activeWriterDispatches(historical));
  assert.ok(Array.isArray(activeWriterDispatches(historical)));
});

test('AC10: activeRun reports a live runner or command, unknown when the status cannot be told, and ignores finished, own and abandoned runs', async () => {
  const { activeRun } = await coordination();
  const state = (active, abandoned = []) => JSON.stringify({ schema_version: 1, kind: 'kordrun-verification-run-state', identity: {}, started_at: new Date().toISOString(), abandoned, active });
  const active = { runner_pid: 4242, child_pid: 4243, command_id: 'unit', sequence: 1, started_at: new Date().toISOString() };
  const fake = files => ({
    list: rel => (rel === 'evidence' ? [...new Set(Object.keys(files).map(path => path.split('/')[1]))] : []),
    read: rel => { if (!(rel in files)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return files[rel]; }
  });
  const running = fake({ 'evidence/001-run/state.json': state(active), 'evidence/001-content.json': '{}' });
  assert.deepEqual(activeRun(running, pid => pid === 4242), { run_dir: 'evidence/001-run', command_id: 'unit', runner_alive: true, command_alive: false });
  assert.deepEqual(activeRun(running, pid => pid === 4243), { run_dir: 'evidence/001-run', command_id: 'unit', runner_alive: false, command_alive: true });
  assert.equal(activeRun(running, () => false), null, 'nothing alive: not active');
  assert.deepEqual(activeRun(running, pid => (pid === 4243 ? 'unknown' : false)), { unknown: true, run_dir: 'evidence/001-run', command_id: 'unit', runner_alive: false, command_status: 'unknown' });
  assert.equal(activeRun(running, pid => pid === 4242, { ownPid: 4242 }), null, 'our own runner PID is not another run');
  const published = fake({ 'evidence/001-run/state.json': state(active), 'evidence/001-verification.json': '{}' });
  assert.equal(activeRun(published, () => true), null, 'a run with its verification file is finished');
  const idle = fake({ 'evidence/001-run/state.json': state(null) });
  assert.equal(activeRun(idle, () => true), null, 'a published claim (active null) is not a run');
  const abandoned = fake({ 'evidence/001-run/state.json': state(active), 'evidence/002-run/state.json': state({ ...active, runner_pid: 1, child_pid: null }, ['evidence/001-run']) });
  assert.equal(activeRun(abandoned, pid => pid === 4242 || pid === 4243), null, 'a run listed as abandoned by another run is never watched again');
  assert.equal(activeRun(fake({}), () => true), null);
});

/** An unconfigured started task and the recorder through the library, as tests/route-record.test.mjs does. */
async function recorderEnvironment(t) {
  const { recordTask, readTaskRecords } = await import('../tools/workflow/task-record.mjs');
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const { taskPath } = p.start('liveness');
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  put('decisions/001-escalation.md', 'full route\n');
  const base = { tasksRoot: 'docs/tasks', adoptLegacy: true, workflow: 'feature' };
  const rec = (event, extra = {}) => recordTask(p.root, taskPath, event, { ...base, ...extra });
  rec({ type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
  let n = 0;
  const dispatch = (extra = {}, options = {}) => {
    const id = 'D' + String(++n).padStart(3, '0');
    put(`agents/${id}-prompt.md`, 'Prompt\n');
    return rec({ type: 'dispatch', dispatch_id: id, worker_id: 'W-' + id, mode: 'new', role: 'kordrun:implementer', prompt_path: `agents/${id}-prompt.md`, ...extra }, options);
  };
  const dir = join(p.root, ...taskPath.split('/'));
  const liveness = alive => ({
    list: rel => { const d = join(dir, ...rel.split('/')); return existsSync(d) ? readdirSync(d) : []; },
    read: rel => readFileSync(join(dir, ...rel.split('/')), 'utf8'),
    alive
  });
  return { p, taskPath, put, dispatch, liveness, count: () => readTaskRecords(p.root, taskPath, { tasksRoot: 'docs/tasks' }).length, dir };
}

test('AC10: the recorder refuses a writer dispatch with verify-run-active or verify-run-status-unknown and skips the check without liveness', async t => {
  const e = await recorderEnvironment(t);
  const active = { runner_pid: 4242, child_pid: 4243, command_id: 'unit', sequence: 1, started_at: new Date().toISOString() };
  e.put('evidence/001-content.json', '{}');
  e.put('evidence/001-run/state.json', JSON.stringify({ schema_version: 1, kind: 'kordrun-verification-run-state', identity: {}, started_at: active.started_at, abandoned: [], active }));
  const before = e.count();

  assert.throws(() => e.dispatch({}, { verifyLiveness: e.liveness(pid => pid === 4242) }), /verify-run-active:/);
  assert.throws(() => e.dispatch({}, { verifyLiveness: e.liveness(pid => pid === 4243) }), /verify-run-active:/);
  assert.throws(() => e.dispatch({}, { verifyLiveness: e.liveness(pid => (pid === 4243 ? 'unknown' : false)) }), /verify-run-status-unknown:/);
  assert.throws(() => e.dispatch({ ownership: ['src/a'] }, { verifyLiveness: e.liveness(() => true) }), /verify-run-active:/, 'a writer with an ownership list');
  assert.equal(e.count(), before, 'refused dispatches write nothing');

  e.dispatch({ ownership: ['READ ONLY'], role: 'kordrun:code-reviewer' }, { verifyLiveness: e.liveness(() => true) });
  assert.equal(e.count(), before + 1, 'a READ ONLY dispatch is allowed during a run');
  e.dispatch({}, { verifyLiveness: e.liveness(() => false) });
  assert.equal(e.count(), before + 2, 'nothing alive: not an active run');
  e.dispatch({});
  assert.equal(e.count(), before + 3, 'without an injected liveness the check is skipped (legacy CLI, direct calls)');
  e.put('evidence/001-verification.json', '{}');
  e.dispatch({}, { verifyLiveness: e.liveness(() => true) });
  assert.equal(e.count(), before + 4, 'a run that published its evidence is finished');
});

// ---------------------------------------------------------------------------------------------------------------
// AC17: extra arguments

test('AC17: evidence of a run with extra_args never answers or joins a request without them; --prior reuse is refused with argv-changed', { timeout: 300000 }, async t => {
  const { p, taskPath } = fixture(t);
  const children = tracker(t, p);
  const withArgs = decisionsV2(['checks'], { extra_args: { unit: ['alpha', 'beta'] } });
  const plain = decisionsV2(['checks']);
  const argcs = () => entries(p.root).filter(e => e.phase === 'start').map(e => [e.id, e.argc]);
  const first = runSync(p, taskPath, scratch(p, 'with.json', withArgs));
  assert.equal(first.status, 0, first.raw);
  assert.equal(first.out.status, 'recorded');
  assert.deepEqual(argcs(), [['unit', 2], ['lint-check', 0]]);

  const second = runSync(p, taskPath, scratch(p, 'plain.json', plain));
  assert.equal(second.status, 0, second.raw);
  assert.equal(second.out.status, 'recorded', 'not already-verified: the key differs by the extra arguments\n' + second.raw.slice(0, 500));
  assert.notEqual(second.out.evidence_path, first.out.evidence_path);
  assert.deepEqual(argcs().slice(2), [['unit', 0], ['lint-check', 0]]);
  assert.notEqual(coordinationOf(p, taskPath, second.out.evidence_path).request_key, coordinationOf(p, taskPath, first.out.evidence_path).request_key);

  const selected = selectV2(p, taskPath, decisionsV2(['checks']), { prior: first.out.evidence_path });
  assert.equal(selected.status, 0, selected.raw);
  const unit = routeById(selected, 'unit');
  assert.equal(unit.action, 'run', 'the prior with extra arguments cannot be reused');
  assert.ok(unit.reason_codes.includes('argv-changed'), JSON.stringify(unit));

  // A request without the arguments does not join a running owner that has them either.
  p.write('src/code.txt', 'another change\n');
  const before = startedIds(p.root).length;
  control(p.root, 'block', 'unit');
  const owner = startRun(p, children, taskPath, scratch(p, 'with2.json', withArgs), ['--wait-minutes', '1']);
  assert.ok(await waitFor(() => startedIds(p.root).length > before), shown(owner));
  const other = runSync(p, taskPath, scratch(p, 'plain2.json', plain), ['--wait-minutes', '0']);
  assert.equal(other.status, 3, other.raw);
  assert.equal(other.out.code, 'run-in-progress');
  assert.equal(other.out.details.same_request, false);
  assert.match(other.out.details.request_key, HEX64);
  releaseChecks(p.root);
  await owner.done;
  assert.equal(owner.code, 0, shown(owner));
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 (RF3): `verify stats` reports the same outstanding review areas as the recorder's ready gate, also across a follow-up.
// The areas of a delivery are those requested since its first publication (see tests/review-coverage.test.mjs for the identity rule).

const PR_ONE = 'https://github.com/example/repo/pull/1', PR_TWO = 'https://github.com/example/repo/pull/2';
function reviewTask(t, slug) {
  const { p, taskPath } = fixture(t, slug);
  fullRoute(p, taskPath);
  const ok = result => { assert.equal(result.status, 0, result.out); return result; };
  const api = {
    p, taskPath, ok,
    review(id, worker, areas) { ok(dispatchCli(p, taskPath, id, worker, { role: 'fixture-reviewer', ownership: ['READ ONLY'], review_areas: areas.map(name => ({ id: name, description: 'Review of ' + name })) })); },
    report(id, coverage) {
      p.write(`${taskPath}/agents/${id}-result.md`, 'Result ' + id + '\n');
      ok(recordCli(p, taskPath, { type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, review_coverage: coverage.map(([area, status]) => ({ area, status, note: status === 'covered' ? null : 'Not fully read.' })) }));
    },
    deliver(state, { pr = PR_ONE, head = 'a'.repeat(40) } = {}) {
      p.write(`${taskPath}/delivery/001.md`, 'Delivery.\n');
      return recordCli(p, taskPath, { type: 'delivery', state, evidence_path: 'delivery/001.md', head_sha: head, pr_url: pr, open_items: [] });
    },
    followUp() {
      p.write(`${taskPath}/follow-ups/F001/prompt.md`, 'Follow-up request.\n');
      ok(recordCli(p, taskPath, { type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-2', context_mode: 'reconstructed', prompt_path: 'follow-ups/F001/prompt.md' }));
      // The full route (an escalation) so that a review dispatch is accepted in the follow-up.
      ok(recordCli(p, taskPath, { type: 'route', scope: 'F001', route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'follow-ups/F001/prompt.md', quote: null }));
    },
    outstanding() { const stats = parsed(p.run(['verify', 'stats', taskPath])); assert.equal(stats.status, 0, stats.raw); return [].concat(stats.out.review_coverage.outstanding).sort(); },
    refusedReady(opts) { const result = api.deliver('ready', opts); assert.notEqual(result.status, 0, 'ready is refused\n' + result.out); assert.match(result.out, /review-coverage-outstanding:/); return result; }
  };
  return api;
}

test('RF3: verify stats lists the areas the ready gate refuses, across a follow-up, and shrinks only when a later review covers them', { timeout: 400000 }, t => {
  const r = reviewTask(t, 'stats-carry');
  r.review('D001', 'W-rev', ['area-a', 'area-b', 'area-c']);
  r.report('D001', [['area-a', 'not-covered'], ['area-b', 'partial'], ['area-c', 'covered']]);
  assert.deepEqual(r.outstanding(), ['area-a', 'area-b'], 'before any follow-up');
  r.ok(r.deliver('published'));
  r.refusedReady();
  // A follow-up that requests no review areas: the outstanding areas carry forward, in the gate and in the statistics.
  r.followUp();
  r.ok(r.deliver('published'));
  assert.deepEqual(r.outstanding(), ['area-a', 'area-b'], 'after a follow-up that requests no areas');
  assert.match(r.refusedReady().out, /area-a/);
  assert.match(r.refusedReady({ head: 'b'.repeat(40) }).out, /area-b/, 'a new head of the same PR is the same delivery');
  // A later explicit review of one area resolves it only.
  r.review('D002', 'W-rev-2', ['area-a']);
  r.report('D002', [['area-a', 'covered']]);
  r.ok(r.deliver('published'));
  assert.deepEqual(r.outstanding(), ['area-b']);
  const refused = r.refusedReady();
  assert.match(refused.out, /area-b/);
  assert.doesNotMatch(refused.out, /area-a/, 'the covered area is no longer listed by the gate');
  r.review('D003', 'W-rev-3', ['area-b']);
  r.report('D003', [['area-b', 'covered']]);
  r.ok(r.deliver('published'));
  assert.deepEqual(r.outstanding(), []);
  r.ok(r.deliver('ready'));
});

test('RF3: verify stats and the ready gate both ignore an area outstanding for a delivery of another PR', { timeout: 300000 }, t => {
  const r = reviewTask(t, 'stats-other-pr');
  r.review('D001', 'W-rev', ['first-pr-area']);
  r.report('D001', [['first-pr-area', 'not-covered']]);
  r.ok(r.deliver('published', { pr: PR_ONE }));
  assert.deepEqual(r.outstanding(), ['first-pr-area']);
  r.refusedReady({ pr: PR_ONE });
  r.followUp();
  r.ok(r.deliver('published', { pr: PR_TWO, head: 'b'.repeat(40) }));
  assert.deepEqual(r.outstanding(), [], 'the area belongs to the delivery of the first PR');
  r.ok(r.deliver('ready', { pr: PR_TWO, head: 'b'.repeat(40) }));
});

// Follow-up F001 (N1): when the task records cannot be read or replayed inside `verify stats`, it cannot tell which review areas are outstanding.
// It still exits 0 with every count it computes from the evidence, but reports the outstanding list as null (unknown), never as [] (none).
// Through the CLI a damaged record is refused earlier (taskConfiguration reads the records: task-invalid, exit 3), so the reader that fails inside
// the command is injected: verifyStatsMain in this process with the runtime's own deps and a readTaskRecords that throws.
test('N1: verify stats reports review_coverage.outstanding as null, not [], when the task records cannot be read, and keeps its other counts', { timeout: 400000 }, async t => {
  const { p, taskPath } = fixture(t, 'stats-unreadable');
  fullRoute(p, taskPath);
  const ok = result => { assert.equal(result.status, 0, result.out); return result; };
  ok(dispatchCli(p, taskPath, 'D001', 'W-rev', { role: 'fixture-reviewer', ownership: ['READ ONLY'], review_areas: [{ id: 'unread-area', description: 'Review of unread-area' }] }));
  p.write(`${taskPath}/agents/D001-result.md`, 'Result D001\n');
  ok(recordCli(p, taskPath, { type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md', review_coverage: [{ area: 'unread-area', status: 'not-covered', note: 'Not read.' }] }));
  // Some evidence, so that the other counts are not all zero.
  const run = runSync(p, taskPath, scratch(p, 'a.json', decisionsV2(['checks'])));
  assert.equal(run.status, 0, run.raw);

  const { verifyStatsMain } = await coordination();
  const { consumerDeps } = await import('../tools/workflow/plugin-runtime.mjs');
  const stats = async overrides => {
    const saved = process.env;
    process.env = { ...p.env };
    try { return await verifyStatsMain([taskPath], { ...consumerDeps(p.root, p.root, 'verify'), ...overrides }); } finally { process.env = saved; }
  };
  const withoutReview = out => ({ ...out, review_coverage: undefined });

  const healthy = await stats({});
  assert.equal(healthy.exitCode, 0);
  assert.deepEqual(healthy.output.review_coverage.outstanding, ['unread-area'], 'control: readable records list the outstanding area');
  assert.equal(healthy.output.runs, 1, 'control: the run is counted');
  assert.ok(healthy.output.executions.total >= 1);

  const unreadable = await stats({ readTaskRecords: () => { throw new Error('the records cannot be replayed'); } });
  assert.equal(unreadable.exitCode, 0, 'stats still succeeds');
  assert.equal(unreadable.output.kind, 'kordrun-verification-stats');
  assert.equal(unreadable.output.review_coverage.outstanding, null, 'the outstanding list is unknown (null), not empty');
  assert.deepEqual(withoutReview(unreadable.output), withoutReview(healthy.output), 'every other count is still computed from the evidence');
});
