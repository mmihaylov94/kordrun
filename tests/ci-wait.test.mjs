// `ci wait` (task 2026-12-09-lightweight-default-batched-bookkeeping, plan revision 2, acceptance criteria 26 to 29): one call polls the
// exact pull request head with read-only gh calls, saves every changed observation set as task evidence, evaluates it with
// ci-readiness over the saved bundle and stops on a terminal outcome. The tests run the real runtime CLI in isolated temporary
// repositories. `gh` never runs: a test-only `node --import` preload (tests/bookkeeping-replay-fixtures.mjs) answers every `gh` call
// from a scenario file and logs its arguments, and replaces the clock and the sleep, so a 60 second poll interval costs no time.
// Nothing reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProject } from './runtime-fixtures.mjs';
import { isolate } from './step5-fixtures.mjs';
import {
  LINUX, WINDOWS, WORKFLOW_FILE, DERIVED_WORKFLOW_YAML, SAMPLES, RULES_FORBIDDEN_STDERR, checkRun, successChecks, prView, runEntry, rulesWith, checkRunsFromRollup
} from './ci-fixtures.mjs';
import { verificationConfig, verificationProject, decisionsFor, selectBuildCheck, parsed } from './verification-fixtures.mjs';
import { installFakeGh, inTask, readTaskJson, scratch } from './bookkeeping-replay-fixtures.mjs';

const CLOCK = '2026-12-09T10:00:00Z';
const START_MS = Date.parse(CLOCK);
const at = seconds => new Date(START_MS + seconds * 1000).toISOString();
const OTHER_HEAD = 'a'.repeat(40);
const FORBIDDEN_ARGUMENTS = ['-X', '--method', '-f', '-F', '--input', '--field', '--raw-field', 'ready', 'merge', 'edit', 'close', 'comment', 'review', 'create'];
const RUNTIME_ROOT = new URL('../tools/workflow/', import.meta.url);

// ---------------------------------------------------------------------------------------------------------------
// Environments and scenarios

/** A configured project (default branch main, `LINUX` declared) with a current, passing verification evidence. */
async function configuredEnv(t, { slug = 'wait-configured' } = {}) {
  const config = verificationConfig({ repository: { default_branch: 'main' }, ci: { required_checks: [LINUX] } });
  const env = verificationProject(t, { config, slug, defaultBranch: 'main', files: { [WORKFLOW_FILE]: DERIVED_WORKFLOW_YAML } });
  env.head = env.p.git('rev-parse', 'HEAD');
  const built = await selectBuildCheck(env.p, env.taskPath, decisionsFor(['code']), { name: '005-verification.json' });
  assert.equal(built.check.status, 0, built.check.raw);
  env.verification = 'evidence/005-verification.json';
  env.configured = true;
  return env;
}

/** An unconfigured (bootstrap) project whose fetch URL names a GitHub repository, so the slug is derived and the api reads are made. */
function bootstrapEnv(t, { slug = 'wait-bootstrap' } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  p.write(WORKFLOW_FILE, DERIVED_WORKFLOW_YAML);
  p.commitAll('Add the workflow');
  p.git('push', '-q', 'origin', 'main');
  const started = p.start(slug);
  p.git('remote', 'set-url', 'origin', 'https://github.com/owner/ci-demo.git');
  return { p, taskPath: started.taskPath, head: p.git('rev-parse', 'HEAD'), verification: null, configured: false };
}

/** One observation of the pull request: pending (one required check in progress), failed, missing (one check absent) or success. */
function snapshot(head, kind, { prHead = head, state = 'OPEN' } = {}) {
  const checks = kind === 'pending' ? [checkRun(LINUX), checkRun(WINDOWS, { status: 'IN_PROGRESS' })]
    : kind === 'failed' ? [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'FAILURE' })]
    : kind === 'missing' ? [checkRun(LINUX)]
    : successChecks();
  const pr = prView({ head: prHead, checks, state });
  const runs = [runEntry({ head, status: kind === 'pending' ? 'in_progress' : 'completed', conclusion: kind === 'failed' ? 'failure' : 'success' })];
  return { pr, runs, checkRuns: [checkRunsFromRollup(pr, head)] };
}

/** The gh responses for the sequence of observations `steps` (the last one repeats). `prFail` makes that poll's pr view fail. */
function scenarioFor(head, steps, { rulesets = rulesWith(), recheck = [{ headRefOid: head }] } = {}) {
  const entry = value => ({ stdout: value });
  return { responses: {
    pr_view: steps.map(step => (step.prFail ? { stdout: '', stderr: step.prFail, status: 1 } : entry(step.pr))),
    run_list: steps.map(step => entry(step.runs)),
    check_runs: steps.map(step => entry(step.checkRuns)),
    rulesets: [rulesets?.__failed ? { stdout: '', stderr: rulesets.stderr, status: 1 } : entry(rulesets)],
    branch: [entry(SAMPLES.branch)],
    head_recheck: recheck.map(entry)
  } };
}
const failedStep = (head, stderr = 'gh: Bad credentials (HTTP 401)\n') => ({ ...snapshot(head, 'pending'), prFail: stderr });

const gatesFor = (env, patch = {}) => ({
  schema_version: 1, decisions: [], exclusions: [], manual_acceptance: [], carried_gates: [],
  verification: env.verification ? { evidence_path: env.verification } : null, ...patch
});

/** Install a fake gh for `steps` and run `ci wait`; returns { fake, result (parsed CLI result) }. */
function waitIn(env, steps, { args = [], gates = gatesFor(env), scenario = scenarioFor(env.head, steps), clock = CLOCK, pr = '7', missing = false, name = 'gh' } = {}) {
  const fake = installFakeGh(join(env.p.dir, 'fake-' + name), scenario, { clock, missing });
  const file = scratch(env.p, 'gates.json', gates);
  const result = parsed(env.p.run(['ci', 'wait', env.taskPath, '--pr', pr, '--gates', file, ...args], fake.options()));
  return { fake, result };
}

// ---------------------------------------------------------------------------------------------------------------
// Observations of what a wait left behind

const taskDirectory = env => join(env.p.root, ...env.taskPath.split('/'));
const evidenceRoot = env => join(taskDirectory(env), 'evidence', 'ci');
const evidenceNumbers = env => (existsSync(evidenceRoot(env)) ? readdirSync(evidenceRoot(env)).filter(name => /^\d{3,6}$/.test(name)).sort() : []);
const waitFile = (env, out) => readTaskJson(env.p, env.taskPath, out.wait_path);
const taskJson = (env, path) => readTaskJson(env.p, env.taskPath, path);
const files = directory => readdirSync(directory, { withFileTypes: true })
  .flatMap(item => (item.isDirectory() ? files(join(directory, item.name)) : [join(directory, item.name)]));
function treeHash(directory) {
  const hash = createHash('sha256');
  for (const file of files(directory).sort()) hash.update(file.slice(directory.length) + '\0').update(readFileSync(file)).update('\0');
  return hash.digest('hex');
}
/** A poll's directory as the wait file names it, resolved against the evidence directory when it is not task-relative. */
const pollPath = (out, dir, name) => (dir.startsWith('evidence/') || dir.includes('/evidence/') ? dir : out.evidence_dir + '/' + dir) + '/' + name;
const kindCounts = fake => fake.kinds().reduce((counts, kind) => ({ ...counts, [kind]: (counts[kind] ?? 0) + 1 }), {});

function assertReadOnly(fake) {
  const calls = fake.calls();
  for (const call of calls) {
    assert.ok(['pr', 'run', 'api'].includes(call.args[0]), 'only pr, run and api reads: gh ' + call.args.join(' '));
    if (call.args[0] === 'pr') assert.equal(call.args[1], 'view', 'gh ' + call.args.join(' '));
    if (call.args[0] === 'run') assert.equal(call.args[1], 'list', 'gh ' + call.args.join(' '));
    for (const forbidden of FORBIDDEN_ARGUMENTS) assert.ok(!call.args.includes(forbidden), `gh ${call.args.join(' ')} carries ${forbidden}`);
    assert.notEqual(call.kind, 'pr_ready');
    assert.notEqual(call.kind, 'unknown', 'a gh call outside the closed read list: gh ' + call.args.join(' '));
  }
  return calls;
}
const expectExit = (result, status, kind = 'kordrun-ci-wait') => {
  assert.equal(result.status, status, result.raw);
  assert.equal(result.out?.kind, kind, result.raw);
  return result.out;
};

// ---------------------------------------------------------------------------------------------------------------
// Criteria 27 and 28: the polling loop, the evidence it writes, the final full evaluation

test('ci wait: polls until CI succeeds, writes a poll directory only when the outputs changed and fetches the once-only reads once (criteria 27, 28)', async t => {
  const env = await configuredEnv(t);
  const { p, taskPath, head } = env;
  const recordsBefore = p.records(taskPath).length;
  const headBefore = p.git('rev-parse', 'HEAD');
  const { fake, result } = waitIn(env, [snapshot(head, 'pending'), snapshot(head, 'pending'), snapshot(head, 'success')], { args: ['--interval-seconds', '60'] });
  const out = expectExit(result, 0);
  assert.equal(out.outcome, 'ci-terminal');
  assert.equal(out.decision, 'ready');
  assert.equal(out.ci_state, 'success');
  assert.equal(out.ready, true);
  assert.equal(out.intended_head, head);
  assert.equal(out.pr_url, 'https://github.com/example/repo/pull/7');
  assert.match(out.next_action, /ci wait --once/, 'the next action points at the check immediately before gh pr ready');

  // The fake clock moved only by the two 60 second sleeps; ready is a point-in-time statement.
  assert.equal(out.elapsed_ms, 120000);
  assert.equal(out.ready_observed_at, at(120));

  // gh: reads only, the closed list; rulesets and branch once per wait; one head recheck, after the last observation.
  const calls = assertReadOnly(fake);
  const counts = kindCounts(fake);
  assert.equal(counts.rulesets, 1, 'rulesets are fetched once per wait');
  assert.equal(counts.branch, 1, 'the branch is fetched once per wait');
  assert.ok((counts.branch_protection ?? 0) <= 1);
  assert.equal(counts.head_recheck, 1, 'one head recheck, for the final full evaluation');
  assert.equal(counts.pr_view, 3);
  assert.equal(counts.run_list, 3);
  assert.equal(counts.check_runs, 3);
  const order = calls.map(call => call.kind);
  assert.ok(order.lastIndexOf('head_recheck') > order.lastIndexOf('pr_view'), 'the head recheck is taken after the last observation');
  assert.equal(counts.pr_ready ?? 0, 0, 'ci wait never marks a pull request ready');

  // No records, no commits: the wait only writes evidence.
  assert.equal(p.records(taskPath).length, recordsBefore, 'ci wait writes no task records');
  assert.equal(p.git('rev-parse', 'HEAD'), headBefore, 'ci wait commits nothing');

  // wait.json: every poll is either a written directory or a reference to an earlier one.
  const wait = waitFile(env, out);
  assert.equal(wait.outcome, out.outcome);
  assert.equal(wait.polls.length, out.polls);
  const written = wait.polls.filter(poll => poll.poll_dir);
  const same = wait.polls.filter(poll => poll.same_as);
  assert.equal(written.length, out.written_polls);
  assert.equal(written.length + same.length, wait.polls.length);
  assert.ok(same.length >= 1, 'the second, identical observation is not written again');
  for (const poll of same) {
    const index = wait.polls.indexOf(poll);
    assert.ok(wait.polls.slice(0, index).some(earlier => earlier.poll_dir === poll.same_as), 'same_as names an earlier written poll: ' + JSON.stringify(poll));
    assert.ok(!poll.poll_dir);
  }
  assert.ok(out.written_polls < out.polls);
  const onDisk = readdirSync(join(taskDirectory(env), ...inTask(taskPath, out.evidence_dir).split('/'))).filter(name => name.startsWith('poll-')).sort();
  assert.equal(onDisk.length, out.written_polls, 'a poll directory exists exactly for each written poll');
  assert.deepEqual(written.map(poll => poll.poll_dir.split('/').at(-1)).sort(), onDisk);
  for (const poll of written) {
    for (const name of ['bundle.json', 'readiness.json']) assert.ok(existsSync(join(taskDirectory(env), ...inTask(taskPath, pollPath(out, poll.poll_dir, name)).split('/'))), poll.poll_dir + '/' + name);
  }
  assert.equal(wait.polls[0].ci_state, 'pending');
  assert.equal(wait.polls.at(-1).ci_state, 'success');
  assert.equal(wait.polls.at(-1).decision, 'ready');

  // The final evaluation is full: it carries the head recheck and the verification check; the intermediate poll does not run it.
  assert.equal(wait.final_bundle, out.bundle_path);
  assert.equal(wait.final_readiness, out.readiness_path);
  const finalBundle = taskJson(env, out.bundle_path);
  assert.ok(finalBundle.head_recheck, 'the final bundle holds the head recheck');
  assert.equal(finalBundle.intended_head, head);
  assert.deepEqual(finalBundle.verification, { evidence_path: env.verification });
  const finalReadiness = taskJson(env, out.readiness_path);
  assert.equal(finalReadiness.decision, 'ready');
  assert.equal(finalReadiness.verification.status, 'current');
  assert.equal(finalReadiness.verification.verdict, 'passed');
  const firstReadiness = taskJson(env, pollPath(out, written[0].poll_dir, 'readiness.json'));
  assert.equal(firstReadiness.ci_state, 'pending');
  assert.notEqual(firstReadiness.verification?.status, 'current', 'an intermediate poll does not run the verification check');
  assert.equal(taskJson(env, pollPath(out, written[0].poll_dir, 'bundle.json')).head_recheck ?? null, null, 'no head recheck before the final evaluation');

  // wait.json is written last.
  const evidenceFiles = files(join(taskDirectory(env), ...inTask(taskPath, out.evidence_dir).split('/')));
  const waitMtime = statSync(join(taskDirectory(env), ...inTask(taskPath, out.wait_path).split('/'))).mtimeMs;
  for (const file of evidenceFiles) assert.ok(statSync(file).mtimeMs <= waitMtime, file + ' was written after wait.json');
});

test('ci wait --once: exactly one full evaluation with the head recheck, a new evidence number and a point-in-time ready (criterion 28)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-once' });
  const { head } = env;
  const first = waitIn(env, [snapshot(head, 'success')], { args: ['--once', '--head', head], name: 'once-1' });
  const out = expectExit(first.result, 0);
  assert.equal(out.outcome, 'ci-terminal');
  assert.equal(out.ready, true);
  assert.equal(out.ready_observed_at, at(0), 'no sleep: the observation time is the clock at the check');
  assert.equal(out.elapsed_ms, 0);
  assert.equal(out.polls, 1);
  assert.equal(out.written_polls, 1);
  assertReadOnly(first.fake);
  assert.deepEqual(kindCounts(first.fake), { pr_view: 1, run_list: 1, check_runs: 1, rulesets: 1, branch: 1, head_recheck: 1 }, 'one full evaluation: one of each read');
  const order = first.fake.kinds();
  assert.ok(order.lastIndexOf('head_recheck') > order.lastIndexOf('pr_view'), 'the recheck follows the observation');
  const bundle = taskJson(env, out.bundle_path);
  assert.ok(bundle.head_recheck && bundle.pr_view && bundle.run_list && bundle.rulesets, 'the single bundle is complete');
  assert.equal(taskJson(env, out.readiness_path).verification.status, 'current', 'a --once evaluation includes the verification check');
  assert.equal(waitFile(env, out).ready_observed_at, out.ready_observed_at);

  // A second wait never reuses or overwrites the first evidence directory.
  const hashBefore = treeHash(join(evidenceRoot(env), evidenceNumbers(env)[0]));
  const second = waitIn(env, [snapshot(head, 'success')], { args: ['--once'], name: 'once-2', clock: '2026-12-09T11:30:00Z' });
  const again = expectExit(second.result, 0);
  assert.deepEqual(evidenceNumbers(env), ['001', '002']);
  assert.notEqual(again.evidence_dir, out.evidence_dir);
  assert.equal(treeHash(join(evidenceRoot(env), '001')), hashBefore, 'the earlier evidence is untouched');
  assert.equal(again.ready_observed_at, '2026-12-09T11:30:00.000Z', 'ready is valid only at the time it was observed');
});

test('ci wait --once: pending CI, a moved head and a failed check are not ready and carry no observation time (criterion 28)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-once-states' });
  const { head } = env;
  const pending = waitIn(env, [snapshot(head, 'pending')], { args: ['--once'], name: 'p' });
  const pendingOut = expectExit(pending.result, 1);
  assert.equal(pendingOut.ready, false);
  assert.equal(pendingOut.ready_observed_at, null);
  assert.notEqual(pendingOut.outcome, 'ci-terminal');
  assert.equal(pendingOut.elapsed_ms, 0, '--once never sleeps');
  assert.equal(kindCounts(pending.fake).pr_view, 1);

  const moved = waitIn(env, [snapshot(head, 'success')], { args: ['--once'], scenario: scenarioFor(head, [snapshot(head, 'success')], { recheck: [{ headRefOid: OTHER_HEAD }] }), name: 'm' });
  const movedOut = expectExit(moved.result, 1);
  assert.equal(movedOut.ready, false, 'a head that moved between the observation and the recheck is never ready');
  assert.equal(movedOut.ready_observed_at, null);
  assert.notEqual(movedOut.decision, 'ready');
  assert.ok(movedOut.reasons.some(reason => /head/.test(reason.code)), JSON.stringify(movedOut.reasons));

  const failed = waitIn(env, [snapshot(head, 'failed')], { args: ['--once'], name: 'f' });
  const failedOut = expectExit(failed.result, 1);
  assert.equal(failedOut.ready, false);
  assert.equal(failedOut.ci_state, 'blocked');
  assert.equal(failedOut.outcome, 'ci-failed');
});

test('ci wait: a head recheck that moved after the last poll is not ready (criteria 27, 28)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-recheck' });
  const { head } = env;
  const { fake, result } = waitIn(env, [snapshot(head, 'pending'), snapshot(head, 'success')], {
    scenario: scenarioFor(head, [snapshot(head, 'pending'), snapshot(head, 'success')], { recheck: [{ headRefOid: OTHER_HEAD }] }), args: ['--interval-seconds', '30']
  });
  const out = expectExit(result, 1);
  assert.equal(out.ready, false);
  assert.equal(out.ready_observed_at, null);
  assert.notEqual(out.decision, 'ready');
  assert.equal(out.outcome, 'head-drift');
  assert.equal(kindCounts(fake).head_recheck, 1);
  assertReadOnly(fake);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 27: the stop outcomes

test('ci wait: stop outcomes (criterion 27)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-stops' });
  const { head } = env;
  let sequence = 0;
  const run = (steps, options = {}) => waitIn(env, steps, { ...options, name: 'stop-' + (sequence += 1) });

  await t.test('a failed required check stops at once as ci-failed with the run links', () => {
    const { fake, result } = run([snapshot(head, 'failed')]);
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'ci-failed');
    assert.equal(out.ci_state, 'blocked');
    assert.equal(out.ready, false);
    assert.equal(out.elapsed_ms, 0, 'no sleeping once a check failed');
    assert.equal(kindCounts(fake).pr_view, 1);
    assert.ok(out.run_links.includes('https://github.com/example/repo/actions/runs/1'), JSON.stringify(out.run_links));
    assert.ok(out.reasons.length > 0);
    assertReadOnly(fake);
  });

  await t.test('a pull request that is not open stops as pr-state', () => {
    const { fake, result } = run([snapshot(head, 'success', { state: 'CLOSED' })]);
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'pr-state');
    assert.equal(out.ready, false);
    assert.equal(out.elapsed_ms, 0);
    assert.ok(out.reasons.some(reason => reason.code === 'pr-not-open'), JSON.stringify(out.reasons));
    assertReadOnly(fake);
  });

  await t.test('a different pull request head stops as head-drift and nothing already saved is overwritten', () => {
    const good = run([snapshot(head, 'success')]);
    expectExit(good.result, 0);
    const before = treeHash(join(evidenceRoot(env), evidenceNumbers(env).at(-1)));
    const numbersBefore = evidenceNumbers(env);
    const { fake, result } = run([snapshot(head, 'success', { prHead: OTHER_HEAD })]);
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'head-drift');
    assert.equal(out.ready, false);
    assert.equal(out.ready_observed_at, null);
    assert.ok(out.reasons.some(reason => reason.code === 'pr-head-differs'), JSON.stringify(out.reasons));
    assert.equal(evidenceNumbers(env).length, numbersBefore.length + 1, 'the drift wait gets a new evidence number');
    assert.equal(treeHash(join(evidenceRoot(env), numbersBefore.at(-1))), before, 'the earlier wait evidence is byte-identical');
    assert.equal(kindCounts(fake).pr_ready ?? 0, 0);
  });

  await t.test('a check missing on the head keeps polling for the settle time, then stops as unverified', () => {
    const { fake, result } = run([snapshot(head, 'missing')], { args: ['--settle-minutes', '1', '--interval-seconds', '15'] });
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'unverified');
    assert.equal(out.ready, false);
    assert.ok(out.elapsed_ms >= 60000 && out.elapsed_ms < 5 * 60000, 'waited the settle time on the fake clock: ' + out.elapsed_ms);
    assert.ok(kindCounts(fake).pr_view >= 4, 'polled while settling');
    assert.equal(kindCounts(fake).rulesets, 1);
    assert.equal(out.written_polls <= 2, true, 'identical observations are not written again: ' + out.written_polls);
  });

  await t.test('an unreadable required-check set is unverified immediately, without settling', () => {
    const { fake, result } = run([snapshot(head, 'success')], { scenario: scenarioFor(head, [snapshot(head, 'success')], { rulesets: { __failed: true, stderr: RULES_FORBIDDEN_STDERR } }) });
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'unverified');
    assert.equal(out.elapsed_ms, 0, 'a reason other than a missing check does not wait');
    assert.equal(out.ready, false);
    assertReadOnly(fake);
  });

  await t.test('CI still pending at the time limit stops as timeout, writing one poll for identical observations', () => {
    const { fake, result } = run([snapshot(head, 'pending')], { args: ['--timeout-minutes', '1', '--interval-seconds', '15'] });
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'timeout');
    assert.equal(out.ci_state, 'pending', 'the stop rule is about CI: still pending at the limit');
    assert.equal(out.ready, false);
    assert.equal(out.ready_observed_at, null);
    assert.ok(out.elapsed_ms >= 60000 && out.elapsed_ms < 2 * 60000, String(out.elapsed_ms));
    assert.ok(out.polls >= 4, String(out.polls));
    assert.equal(out.written_polls, 1, 'unchanged outputs are written once');
    assert.equal(kindCounts(fake).pr_view, out.polls);
    assert.equal(kindCounts(fake).rulesets, 1);
    assert.equal(kindCounts(fake).branch, 1);
    assert.equal(waitFile(env, out).outcome, 'timeout');
  });

  await t.test('three consecutive pr view failures stop as observation-failed', () => {
    const { fake, result } = run([failedStep(head)], { args: ['--interval-seconds', '15'] });
    const out = expectExit(result, 1);
    assert.equal(out.outcome, 'observation-failed');
    assert.equal(out.ready, false);
    assert.equal(kindCounts(fake).pr_view, 3, 'exactly three attempts');
    assert.equal(waitFile(env, out).outcome, 'observation-failed');
  });

  await t.test('a failed observation followed by good ones does not stop the wait', () => {
    const { result } = run([failedStep(head), failedStep(head), snapshot(head, 'success')], { args: ['--interval-seconds', '15'] });
    const out = expectExit(result, 0);
    assert.equal(out.outcome, 'ci-terminal', 'the failure count resets after a good observation: ' + JSON.stringify(out.reasons));
    assert.equal(out.ready, true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 29: the further cases

test('ci wait: a local-commit task stops with outcome local-commit and makes no gh call (criterion 29)', t => {
  const p = createProject(t);
  isolate(p);
  const instruction = 'Deliver as a local commit only; do not push or open a pull request.';
  const promptFile = join(p.dir, 'instruction.md');
  writeFileSync(promptFile, instruction + '\n');
  const started = p.start('wait-local', [], { prompt: promptFile });
  p.write('.scratch/override.json', JSON.stringify({ pointer: '/task/delivery_mode', value: 'local-commit', evidence_path: 'prompts/001.md', quote: instruction }));
  p.ok(['override', started.taskPath, '--input', '.scratch/override.json']);
  const env = { p, taskPath: started.taskPath, head: p.git('rev-parse', 'HEAD'), verification: null };
  const { fake, result } = waitIn(env, [snapshot(env.head, 'success')]);
  const out = expectExit(result, 1);
  assert.equal(out.outcome, 'local-commit');
  assert.equal(out.ready, false);
  assert.equal(out.ready_observed_at, null);
  assert.equal(out.polls, 0);
  assert.deepEqual(fake.calls(), [], 'a local-commit task has no pull request: gh is never called');
  assert.equal(existsSync(evidenceRoot(env)), false, 'no CI evidence is written');
  assert.ok(out.reasons.some(reason => reason.code === 'local-commit'), JSON.stringify(out.reasons));
});

test('ci wait: an unconfigured task is supported with verification null (criterion 29)', t => {
  const env = bootstrapEnv(t);
  const { p, taskPath, head } = env;
  const recordsBefore = p.records(taskPath).length;
  const { fake, result } = waitIn(env, [snapshot(head, 'pending'), snapshot(head, 'success')], { args: ['--interval-seconds', '20'] });
  const out = expectExit(result, 0);
  assert.equal(out.outcome, 'ci-terminal');
  assert.equal(out.decision, 'ready');
  assert.equal(out.ready, true);
  assert.equal(out.ready_observed_at, at(20));
  assert.equal(taskJson(env, out.bundle_path).verification, null, 'the unconfigured bundle carries verification null');
  assert.equal(taskJson(env, out.readiness_path).verification, null);
  assert.ok(taskJson(env, out.readiness_path).notes.some(note => /not checked/.test(note)), 'the local verification is governed by project guidance');
  assert.equal(p.records(taskPath).length, recordsBefore);
  const calls = assertReadOnly(fake);
  assert.ok(calls.every(call => call.args.includes('owner/ci-demo') || call.args.some(argument => argument.startsWith('repos/owner/ci-demo/'))),
    'every call names the repository derived from the remote');
});

test('ci wait: gh that cannot be started is a precondition (exit 3) and leaves no half-written wait (criteria 27, 29)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-no-gh' });
  const { result } = waitIn(env, [snapshot(env.head, 'success')], { missing: true });
  assert.equal(result.status, 3, result.raw);
  assert.equal(result.out.kind, 'kordrun-precondition');
  assert.equal(result.out.code, 'gh-unavailable');
  // Whatever evidence exists is complete: a wait file, if one was written, says why the wait ended.
  for (const number of evidenceNumbers(env)) {
    const file = join(evidenceRoot(env), number, 'wait.json');
    if (existsSync(file)) assert.equal(JSON.parse(readFileSync(file, 'utf8')).outcome, 'gh-unavailable');
  }
});

test('ci wait: an intended head that is not available locally is a precondition (exit 3), never a pass (criterion 29)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-head' });
  const { result } = waitIn(env, [snapshot(env.head, 'success')], { args: ['--head', OTHER_HEAD, '--once'] });
  assert.equal(result.status, 3, result.raw);
  assert.notEqual(result.out.ready, true);
  // The precondition code is saved with the evaluation (ci-readiness's own precondition output).
  const saved = taskJson(env, result.out.readiness_path);
  assert.equal(saved.kind, 'kordrun-precondition');
  assert.equal(saved.code, 'head-unavailable');
});

test('ci wait: invalid options and gates are refused with exit 2 before any gh call (criterion 27)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-invalid' });
  const { head } = env;
  const cases = [
    ['--interval-seconds below 15', { args: ['--interval-seconds', '14'] }],
    ['--timeout-minutes above 120', { args: ['--timeout-minutes', '121'] }],
    ['--timeout-minutes zero', { args: ['--timeout-minutes', '0'] }],
    ['--timeout-minutes not a number', { args: ['--timeout-minutes', 'soon'] }],
    ['--head not a full sha', { args: ['--head', head.slice(0, 12)] }],
    ['--pr zero', { pr: '0' }],
    ['--pr not a number', { pr: '7; rm -rf /' }],
    ['an unknown option', { args: ['--merge'] }],
    ['a gates file with a missing key', { gates: { schema_version: 1, decisions: [], exclusions: [], manual_acceptance: [], carried_gates: [] } }],
    ['a gates file carrying an observation source', { gates: gatesFor(env, { pr_view: { path: 'evidence/x.json', exit_status: 0, stderr_path: null } }) }],
    ['a gates file with an unsafe verification path', { gates: gatesFor(env, { verification: { evidence_path: '../outside.json' } }) }],
    ['a gates file that is not JSON', { gates: '{ not json' }]
  ];
  let n = 0;
  for (const [label, options] of cases) {
    const { fake, result } = waitIn(env, [snapshot(head, 'success')], { ...options, name: 'invalid-' + (n += 1) });
    assert.equal(result.status, 2, `${label}:\n${result.raw}`);
    assert.equal(result.out?.kind, 'kordrun-diagnostics', label);
    assert.deepEqual(fake.calls(), [], label + ': no gh call');
  }
  assert.deepEqual(evidenceNumbers(env), [], 'refused input writes no evidence');
  // Missing required options.
  const fake = installFakeGh(join(env.p.dir, 'fake-usage'), scenarioFor(head, [snapshot(head, 'success')]), { clock: CLOCK });
  for (const args of [['ci', 'wait', env.taskPath], ['ci', 'wait', env.taskPath, '--pr', '7'], ['ci', 'wait', env.taskPath, '--gates', scratch(env.p, 'g.json', gatesFor(env))]]) {
    const refused = parsed(env.p.run(args, fake.options()));
    assert.equal(refused.status, 2, args.join(' ') + '\n' + refused.raw);
  }
  assert.deepEqual(fake.calls(), []);
});

// ---------------------------------------------------------------------------------------------------------------
// Repair round 1 (M2, m3)

test('ci wait: a repository slug the gh templates refuse is a precondition (exit 3 gh-parameter-invalid) before any gh call (repair M2)', t => {
  // The configuration loader accepts the slug pattern, which allows a dot-only segment; the closed gh templates do not.
  const config = verificationConfig({ repository: { slug: 'owner/..', default_branch: 'main' }, ci: { required_checks: [LINUX] } });
  const env = verificationProject(t, { config, slug: 'wait-bad-slug', defaultBranch: 'main', files: { [WORKFLOW_FILE]: DERIVED_WORKFLOW_YAML } });
  env.head = env.p.git('rev-parse', 'HEAD');
  env.verification = null;
  const { fake, result } = waitIn(env, [snapshot(env.head, 'success')]);
  assert.equal(result.status, 3, result.raw);
  assert.equal(result.out?.kind, 'kordrun-precondition', result.raw);
  assert.equal(result.out.code, 'gh-parameter-invalid');
  assert.deepEqual(fake.calls(), [], 'no gh call was made with the refused parameter');
  assert.doesNotMatch(result.raw, /\bat .*\.mjs:\d+/, 'a precondition, not a stack trace');
  // Whatever evidence directory was allocated is complete: a wait file says why the wait ended.
  for (const number of evidenceNumbers(env)) assert.ok(existsSync(join(evidenceRoot(env), number, 'wait.json')), number + '/wait.json');
});

test('ci wait --once: a failed pr view or run list is observation-failed, never a pending state (repair m3)', async t => {
  const env = await configuredEnv(t, { slug: 'wait-once-failed' });
  const { head } = env;
  const prFailed = waitIn(env, [failedStep(head)], { args: ['--once'], name: 'pr' });
  const prOut = expectExit(prFailed.result, 1);
  assert.equal(prOut.outcome, 'observation-failed');
  assert.equal(prOut.ready, false);
  assert.equal(prOut.ready_observed_at, null);
  assert.equal(kindCounts(prFailed.fake).pr_view, 1, '--once makes one attempt');
  assertReadOnly(prFailed.fake);

  const scenario = scenarioFor(head, [snapshot(head, 'success')]);
  scenario.responses.run_list = [{ stdout: '', stderr: 'gh: Bad credentials (HTTP 401)\n', status: 1 }];
  const runsFailed = waitIn(env, [snapshot(head, 'success')], { args: ['--once'], scenario, name: 'runs' });
  const runsOut = expectExit(runsFailed.result, 1);
  assert.equal(runsOut.outcome, 'observation-failed');
  assert.equal(runsOut.ready, false);
  assert.equal(runsOut.ready_observed_at, null);
  assert.equal(kindCounts(runsFailed.fake).run_list, 1);
  assert.equal(waitFile(env, runsOut).outcome, 'observation-failed');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 26: gh is reached only through the closed read-only templates, and ci-wait.mjs cannot start a process

const toolPath = name => new URL(name, RUNTIME_ROOT);
const importsOf = source => {
  const found = [];
  for (const match of source.matchAll(/^\s*import\s[^;'"]*?['"]([^'"]+)['"]/gm)) found.push(match[1]);
  for (const match of source.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) found.push(match[1]);
  for (const match of source.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1]);
  return found;
};

test('ci-wait.mjs imports neither child_process nor the generic runner and never names a process-starting call (criterion 26)', () => {
  const source = readFileSync(toolPath('ci-wait.mjs'), 'utf8');
  const imports = importsOf(source);
  assert.ok(imports.length > 0, 'the import scan found the module imports');
  for (const specifier of imports) {
    assert.ok(!/child_process/.test(specifier), 'ci-wait.mjs imports ' + specifier);
    assert.ok(!/process-runner|verify-run/.test(specifier), 'ci-wait.mjs imports ' + specifier);
    assert.ok(!/^node:(worker_threads|cluster|net|http|https|dgram|dns|tls)$/.test(specifier), 'ci-wait.mjs imports ' + specifier);
  }
  assert.ok(!/\bprocess\.binding\b|\bprocess\.dlopen\b/.test(source));
  assert.ok(!/\b(?:exec|execFile|execSync|execFileSync|spawn|spawnSync|fork)\s*\(/.test(source), 'ci-wait.mjs starts no process');
});

/** Run ghRead for `attempts` in a separate process with the fake gh preload; returns { outcomes, calls }. */
function ghReadAttempts(t, attempts) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-ghread-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fake = installFakeGh(join(dir, 'fake'), { responses: Object.fromEntries(['pr_view', 'head_recheck', 'run_list', 'rulesets', 'branch', 'branch_protection', 'check_runs'].map(kind => [kind, [{ stdout: '[]' }]])) });
  const script = join(dir, 'attempts.mjs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(script, [
    `import { ghRead } from ${JSON.stringify(new URL('process-runner.mjs', RUNTIME_ROOT).href)};`,
    `const attempts = JSON.parse(process.env.KORDRUN_ATTEMPTS);`,
    `const outcomes = [];`,
    `for (const [kind, params] of attempts) {`,
    `  try { const result = await ghRead(kind, params); outcomes.push({ ok: true, exit_status: result?.exit_status ?? null }); }`,
    `  catch (error) { outcomes.push({ ok: false, name: error?.name ?? null }); }`,
    `}`,
    `console.log(JSON.stringify(outcomes));`
  ].join('\n') + '\n');
  const result = spawnSync(process.execPath, [...fake.nodeArgs, script], { encoding: 'utf8', timeout: 60000, env: { ...process.env, KORDRUN_ATTEMPTS: JSON.stringify(attempts) } });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return { outcomes: JSON.parse(result.stdout.trim().split('\n').at(-1)), calls: fake.calls() };
}

const SLUG = 'owner/repo';
const SHA = 'b'.repeat(40);

test('ghRead: every kind maps to its closed read-only template and nothing else is reachable (criterion 26)', t => {
  const good = [
    ['pr_view', { pr: '7', slug: SLUG }, ['pr', 'view', '7', '--repo', SLUG, '--json', 'headRefOid,baseRefName,isDraft,url,state,statusCheckRollup']],
    ['pr_view', { pr: '7', slug: null }, ['pr', 'view', '7', '--json', 'headRefOid,baseRefName,isDraft,url,state,statusCheckRollup']],
    ['head_recheck', { pr: '7', slug: SLUG }, ['pr', 'view', '7', '--repo', SLUG, '--json', 'headRefOid']],
    ['run_list', { sha: SHA, slug: SLUG }, ['run', 'list', '--repo', SLUG, '--commit', SHA, '--json', 'databaseId,headSha,status,conclusion,workflowName,event,url']],
    ['rulesets', { slug: SLUG, branch: 'feat/x' }, ['api', `repos/${SLUG}/rules/branches/feat%2Fx`]],
    ['branch', { slug: SLUG, branch: 'main' }, ['api', `repos/${SLUG}/branches/main`]],
    ['branch_protection', { slug: SLUG, branch: 'main' }, ['api', `repos/${SLUG}/branches/main/protection`]],
    ['check_runs', { slug: SLUG, sha: SHA }, ['api', `repos/${SLUG}/commits/${SHA}/check-runs`, '--paginate', '--slurp']],
    // Dots inside names stay valid.
    ['branch', { slug: 'my.org/repo.js', branch: 'release/1.2' }, ['api', 'repos/my.org/repo.js/branches/release%2F1.2']]
  ];
  const bad = [
    // Kinds outside the closed list, including every write verb and inherited property names.
    ['pr_ready', { pr: '7', slug: SLUG }], ['pr_merge', { pr: '7', slug: SLUG }], ['merge', { pr: '7', slug: SLUG }], ['api', {}], ['edit', {}], ['close', {}],
    ['__proto__', {}], ['constructor', {}], ['toString', {}], ['', {}], [null, {}],
    // Pull request numbers.
    ['pr_view', { pr: '7; rm -rf /', slug: SLUG }], ['pr_view', { pr: '0', slug: SLUG }], ['pr_view', { pr: '-1', slug: SLUG }], ['pr_view', { pr: '07', slug: SLUG }],
    ['pr_view', { pr: '12345678901', slug: SLUG }], ['pr_view', { pr: '', slug: SLUG }], ['pr_view', { pr: '7 --repo evil/x', slug: SLUG }], ['pr_view', { slug: SLUG }],
    // Repository slugs.
    ['pr_view', { pr: '7', slug: '-evil/x' }], ['pr_view', { pr: '7', slug: 'owner' }], ['pr_view', { pr: '7', slug: 'a/b/c' }], ['pr_view', { pr: '7', slug: 'owner/repo --x' }],
    ['rulesets', { slug: null, branch: 'main' }], ['check_runs', { slug: null, sha: SHA }],
    // Commit ids.
    ['run_list', { sha: 'abc', slug: SLUG }], ['run_list', { sha: 'B'.repeat(40), slug: SLUG }], ['run_list', { sha: SHA + '0', slug: SLUG }], ['check_runs', { slug: SLUG, sha: '--paginate' }],
    // Branch names.
    // Repair m2: a dot segment would let a path climb out of the repository in the REST path.
    ['pr_view', { pr: '7', slug: 'owner/..' }], ['pr_view', { pr: '7', slug: 'owner/.' }], ['pr_view', { pr: '7', slug: '../repo' }], ['pr_view', { pr: '7', slug: './repo' }],
    ['branch', { slug: 'owner/..', branch: 'main' }], ['branch', { slug: '../repo', branch: 'main' }], ['rulesets', { slug: SLUG, branch: '.' }], ['branch', { slug: SLUG, branch: 'a/./b' }],
    ['branch', { slug: SLUG, branch: 'a/..' }], ['branch_protection', { slug: SLUG, branch: '..' }], ['branch', { slug: SLUG, branch: '/a' }],
    ['rulesets', { slug: SLUG, branch: '../x' }], ['rulesets', { slug: SLUG, branch: '-x' }], ['branch', { slug: SLUG, branch: 'a b' }], ['branch', { slug: SLUG, branch: 'a;b' }],
    ['branch', { slug: SLUG, branch: 'x?y' }], ['branch_protection', { slug: SLUG, branch: '' }],
    // Anything beyond the template's own parameters.
    ['pr_view', { pr: '7', slug: SLUG, extra: ['--method', 'DELETE'] }], ['pr_view', { pr: '7', slug: SLUG, json: 'x' }], ['branch', { slug: SLUG, branch: 'main', sha: SHA }]
  ];
  const attempts = [...good.map(([kind, params]) => [kind, params]), ...bad];
  const { outcomes, calls } = ghReadAttempts(t, attempts);
  assert.equal(outcomes.length, attempts.length);
  assert.deepEqual(calls.map(call => call.args), good.map(([, , argv]) => argv), 'exactly the good templates reached gh, with their exact arguments');
  good.forEach((entry, index) => assert.equal(outcomes[index].ok, true, entry[0] + ' ' + JSON.stringify(outcomes[index])));
  for (const call of calls) for (const forbidden of FORBIDDEN_ARGUMENTS) assert.ok(!call.args.includes(forbidden), `gh ${call.args.join(' ')} carries ${forbidden}`);
  assert.deepEqual(calls.map(call => call.kind), ['pr_view', 'pr_view', 'head_recheck', 'run_list', 'rulesets', 'branch', 'branch_protection', 'check_runs', 'branch']);
  // A refused call neither reaches gh nor resolves as a successful read.
  bad.forEach((entry, index) => assert.ok(!(outcomes[good.length + index].ok && outcomes[good.length + index].exit_status === 0), 'a bad attempt looked like a successful read: ' + JSON.stringify(entry)));
});
