// CI readiness (AT-10, Q-01 to Q-11, plan revision 3 R3.2, R3.6, R3.8): `ci-readiness <task-dir> --input <bundle>` over saved,
// gh-shaped observations (tests/ci-fixtures.mjs embeds the real samples). Every case runs the real runtime CLI in an isolated
// temporary repository; the bundle names the saved gh outputs inside the task directory. Nothing reaches the network.
// Exit codes: 0 ready, 1 not ready, 2 invalid bundle, 3 precondition.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { json } from './config-fixtures.mjs';
import { decodeText } from '../tools/workflow/ci-readiness.mjs';
import { createProject, mergeConfig, defaultConfig } from './runtime-fixtures.mjs';
import {
  LINUX, WINDOWS, WORKFLOW_FILE, WORKFLOW_NAME, SAMPLE_HEAD, PR_VIEW_6, RUN_LIST_6, RULES_BRANCHES_MAIN, BRANCH_MAIN, BRANCH_PROTECTION_MAIN_STDERR,
  BRANCH_NOT_FOUND_STDERR, PROTECTION_NOT_FOUND_STDERR, FORBIDDEN_STDERR, RULES_FORBIDDEN_STDERR,
  checkRun, externalCheckRun, statusContext, successChecks, prView, runEntry, rulesWith, unknownRule, legacyBranch, adminProtection, failed, raw, defaultWorkflows, writeGhCase,
  DERIVED_WORKFLOW_YAML, DECIDABLE_WORKFLOW_YAML, DECIDABLE_JOB, inventoryDecisions,
  SAMPLES, utf16le, utf16be, utf8bom, ps51Stderr,
  ACTIONS_APP_ID, OTHER_APP_ID, providerRun, checkRunsPage, checkRunsPages
} from './ci-fixtures.mjs';
import { routeProject, routeConfig, routeProjectFiles, decisionsV2, selectV2, checkV2, recordEvidence, targetedDevice, noneDevice, deviceRun, caseResult, deviceCase } from './verification-v2-fixtures.mjs';
import { verificationConfig, verificationProject, decisionsFor, standardDecisions, selectBuildCheck, ciReadinessIn, saveEvidence, writeTaskFile, recordLegacyDelivery, parsed, check as verifyCheck, idOf } from './verification-fixtures.mjs';

// The inventory is derived from the workflow files at the intended head (ci-inventory.mjs). The default workflow derives
// WORKFLOW_NAME, applicable, [LINUX, WINDOWS]; the decidable one needs audited decisions for its applicability and job.
const WORKFLOW_YAML = DERIVED_WORKFLOW_YAML;
const OTHER_HEAD = 'a'.repeat(40);

// ---------------------------------------------------------------------------------------------------------------
// Environments

/** decidable: commit DECIDABLE_WORKFLOW_YAML and default every case to the decisions equal to defaultWorkflows(). */
function bootstrapEnv(t, { workflow = true, slug = 'ci-demo', decidable = false } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  if (workflow) {
    p.write(WORKFLOW_FILE, decidable ? DECIDABLE_WORKFLOW_YAML : WORKFLOW_YAML);
    p.commitAll('Add the workflow');
    p.git('push', '-q', 'origin', 'main');
  }
  const started = p.start(slug);
  return { p, taskPath: started.taskPath, branch: started.branch, head: p.git('rev-parse', 'HEAD'), ...(decidable ? { decisions: inventoryDecisions() } : {}) };
}

/** A configured project (default branch main, declared checks `declared`) with a current, passing verification evidence (the `code` rule's commands ran). */
async function configuredEnv(t, { declared = [LINUX], decisions = decisionsFor(['code']), slug = 'ci-configured' } = {}) {
  const config = verificationConfig({ repository: { default_branch: 'main' }, ci: declared === null ? null : { required_checks: declared } });
  const env = verificationProject(t, { config, slug, defaultBranch: 'main', files: { [WORKFLOW_FILE]: WORKFLOW_YAML } });
  env.head = env.p.git('rev-parse', 'HEAD');
  const built = await selectBuildCheck(env.p, env.taskPath, decisions, { name: '005-verification.json' });
  assert.equal(built.check.status, 0, built.check.raw);
  env.verification = 'evidence/005-verification.json';
  return env;
}

async function evaluate(env, id, spec = {}) {
  const written = writeGhCase(env.p, env.taskPath, id, { head: env.head, ...(env.verification && !('verification' in spec) ? { verification: env.verification } : {}),
    ...(env.decisions && !('decisions' in spec) ? { decisions: env.decisions } : {}), ...spec });
  const result = await ciReadinessIn(env.p, env.taskPath, written.arg);
  return { ...result, written };
}
const expectDecision = (r, decision) => {
  assert.ok(r.out, 'no JSON output:\n' + r.raw);
  assert.equal(r.out.decision, decision, `expected ${decision}:\n${JSON.stringify({ decision: r.out.decision, reasons: r.out.reasons, checks: r.out.checks }, null, 1)}`);
  assert.equal(r.status, decision === 'ready' ? 0 : 1, r.raw);
  assert.equal(r.out.ready, decision === 'ready');
  assert.equal(r.out.kind, 'kordrun-ci-readiness');
  return r.out;
};
const expectInvalid = (r, code) => {
  assert.equal(r.status, 2, r.raw);
  assert.equal(r.out.kind, 'kordrun-diagnostics');
  if (code) assert.ok(r.out.diagnostics.some(item => item.code === code), `no diagnostic ${code}: ${JSON.stringify(r.out.diagnostics)}`);
  return r.out;
};
const checkOf = (out, name) => out.checks.find(item => item.name === name);
const reasonOf = (out, code, subject) => out.reasons.find(item => item.code === code && (subject === undefined || item.subject === subject));
const warningOf = (out, code, subject) => out.warnings.find(item => item.code === code && (subject === undefined || item.subject === subject));
const withoutWindows = () => [checkRun(LINUX)];

// ---------------------------------------------------------------------------------------------------------------

test('AT-10 decision table on an unconfigured (bootstrap) task: check states, required sets, heads, exclusions and gates', async t => {
  const env = bootstrapEnv(t);
  const { p } = env;
  const step = (title, fn) => t.test(title, fn);

  await step('Q-01 every applicable, required and observed check succeeds on the current head: ready', async () => {
    const r = (await evaluate(env, 'q01'));
    const out = expectDecision(r, 'ready');
    assert.equal(out.ci_state, 'success');
    assert.equal(out.head.matches, true);
    assert.deepEqual(out.head, { intended: env.head, pr: env.head, recheck: env.head, matches: true });
    assert.equal(out.required_set.readable, true);
    assert.deepEqual([...out.required_set.github_required].sort(), [LINUX, WINDOWS]);
    assert.equal(out.declared, null);
    for (const name of [LINUX, WINDOWS]) {
      assert.equal(checkOf(out, name).satisfied, true);
      assert.deepEqual([...checkOf(out, name).sources].sort(), ['actions', 'expected', 'required']);
    }
    assert.ok(out.notes.some(note => /verification/i.test(note)), 'a bootstrap task notes that local verification was not checked');
    assert.deepEqual(out.reasons, []);
  });

  await step('Q-01 the real gh samples (verbatim, with only the head replaced) are ready', async () => {
    const r = (await evaluate(env, 'real-samples', {
      pr: raw(PR_VIEW_6.replaceAll(SAMPLE_HEAD, env.head).replace('"isDraft":false', '"isDraft":true').replace('"state":"MERGED"', '"state":"OPEN"')),
      runs: raw(RUN_LIST_6.replaceAll(SAMPLE_HEAD, env.head)),
      rulesets: raw(RULES_BRANCHES_MAIN),
      branch: raw(BRANCH_MAIN),
      protection: failed(BRANCH_PROTECTION_MAIN_STDERR)
    }));
    const out = expectDecision(r, 'ready');
    assert.equal(out.required_set.sources.rulesets.readable, true);
    assert.deepEqual(out.required_set.sources.rulesets.ignored_rule_types.sort(), ['deletion', 'non_fast_forward', 'pull_request']);
    assert.equal(out.required_set.sources.legacy.readable, true, 'protected: true with enabled: false is a readable, empty legacy set');
  });

  await step('Q-02/Q-08 a check missing on the head, with its workflow run completed, is unverified (not ready)', async () => {
    const out = expectDecision((await evaluate(env, 'missing', { checks: withoutWindows() })), 'unverified');
    assert.equal(checkOf(out, WINDOWS).state, 'missing');
    assert.equal(checkOf(out, WINDOWS).satisfied, false);
    assert.ok(reasonOf(out, 'check-missing', WINDOWS));
  });

  await step('Q-02/Q-08 pending, queued, in-progress, waiting and requested checks are pending', async () => {
    for (const status of ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']) {
      const r = (await evaluate(env, 'pending-' + status.toLowerCase(), { checks: [checkRun(LINUX), checkRun(WINDOWS, { status })], runs: [runEntry({ head: env.head, status: 'in_progress' })] }));
      const out = expectDecision(r, 'pending');
      assert.equal(checkOf(out, WINDOWS).state, status.toLowerCase());
    }
  });

  await step('Q-02/Q-08 a check absent from the rollup while its workflow run is in progress is pending, not missing', async () => {
    const out = expectDecision((await evaluate(env, 'run-pending', { checks: withoutWindows(), runs: [runEntry({ head: env.head, status: 'in_progress' })] })), 'pending');
    assert.equal(checkOf(out, WINDOWS).state, 'pending');
    assert.ok(reasonOf(out, 'workflow-run-pending'));
  });

  await step('Q-02/Q-08 a missing check whose workflow run completed with a failure is blocked', async () => {
    const out = expectDecision((await evaluate(env, 'run-failed', { checks: withoutWindows(), runs: [runEntry({ head: env.head, conclusion: 'failure' })] })), 'blocked');
    assert.equal(checkOf(out, WINDOWS).state, 'failure');
  });

  await step('Q-02/Q-08 failure, cancelled, timed-out, action-required, startup-failure and stale conclusions block with their state name', async () => {
    for (const conclusion of ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']) {
      const out = expectDecision((await evaluate(env, 'fail-' + conclusion.toLowerCase(), { checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion })] })), 'blocked');
      assert.equal(checkOf(out, WINDOWS).state, conclusion.toLowerCase());
      assert.equal(checkOf(out, WINDOWS).satisfied, false);
      assert.ok(reasonOf(out, 'check-failing', WINDOWS), conclusion);
    }
  });

  await step('R3.6 an unrecognised conclusion or status is unverified, never success', async () => {
    expectDecision((await evaluate(env, 'odd-conclusion', { checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'MYSTERY' })] })), 'unverified');
    expectDecision((await evaluate(env, 'odd-status', { checks: [checkRun(LINUX), checkRun(WINDOWS, { status: 'MYSTERY' })] })), 'unverified');
  });

  await step('precedence blocked > unverified > pending > ready', async () => {
    const blockedAndMissing = (await evaluate(env, 'prec-1', { checks: [checkRun(LINUX, { conclusion: 'FAILURE' })] }));
    expectDecision(blockedAndMissing, 'blocked');
    const missingAndPending = (await evaluate(env, 'prec-2', { checks: [checkRun(LINUX, { status: 'IN_PROGRESS' })], runs: [runEntry({ head: env.head })] }));
    expectDecision(missingAndPending, 'unverified');
  });

  await step('Q-10 external commit statuses and external check runs are evaluated by name from the rollup', async () => {
    const extra = (entry) => [...successChecks(), entry];
    expectDecision((await evaluate(env, 'ext-ok', { checks: extra(statusContext('ci/external', 'SUCCESS')) })), 'ready');
    for (const state of ['FAILURE', 'ERROR']) {
      const out = expectDecision((await evaluate(env, 'ext-' + state.toLowerCase(), { checks: extra(statusContext('ci/external', state)) })), 'blocked');
      assert.deepEqual(checkOf(out, 'ci/external').sources, ['external']);
      assert.equal(checkOf(out, 'ci/external').state, state.toLowerCase());
    }
    for (const state of ['PENDING', 'EXPECTED']) expectDecision((await evaluate(env, 'ext-' + state.toLowerCase(), { checks: extra(statusContext('ci/external', state)) })), 'pending');
    expectDecision((await evaluate(env, 'ext-odd', { checks: extra(statusContext('ci/external', 'MYSTERY')) })), 'unverified');
    const failing = expectDecision((await evaluate(env, 'ext-run-failed', { checks: extra(externalCheckRun('Third-party scan', { conclusion: 'FAILURE' })) })), 'blocked');
    assert.deepEqual(checkOf(failing, 'Third-party scan').sources, ['external']);
    expectDecision((await evaluate(env, 'ext-run-pending', { checks: extra(externalCheckRun('Third-party scan', { status: 'IN_PROGRESS' })) })), 'pending');
  });

  await step('Q-08 an observed Actions check that is neither declared nor required still blocks when it fails', async () => {
    const out = expectDecision((await evaluate(env, 'extra-actions', { checks: [...successChecks(), checkRun('Extra lint', { conclusion: 'FAILURE' })] })), 'blocked');
    assert.deepEqual(checkOf(out, 'Extra lint').sources, ['actions']);
  });

  await step('R3.6 duplicate names must all succeed: a failing duplicate blocks, a pending duplicate is pending', async () => {
    expectDecision((await evaluate(env, 'dup-ok', { checks: [...successChecks(), checkRun(LINUX)] })), 'ready');
    expectDecision((await evaluate(env, 'dup-fail', { checks: [...successChecks(), checkRun(LINUX, { conclusion: 'FAILURE' })] })), 'blocked');
    expectDecision((await evaluate(env, 'dup-pending', { checks: [...successChecks(), checkRun(LINUX, { status: 'IN_PROGRESS' })] })), 'pending');
  });

  await step('Q-06 names are exact: case, spacing and an unexpanded matrix template never satisfy the real check', async () => {
    for (const [id, name] of [['case', 'workflow tooling checks (linux)'], ['space', 'Workflow tooling checks  (Linux)'], ['template', 'Workflow tooling checks (${{ matrix.name }})']]) {
      const out = expectDecision((await evaluate(env, 'name-' + id, { checks: [checkRun(name), checkRun(WINDOWS)] })), 'unverified');
      assert.equal(checkOf(out, LINUX).state, 'missing', id);
    }
  });

  await step('Q-06 results for an earlier SHA are ignored: runs of another head leave the checks missing', async () => {
    const out = expectDecision((await evaluate(env, 'old-sha', { checks: [], runs: [runEntry({ head: OTHER_HEAD })] })), 'unverified');
    assert.equal(checkOf(out, LINUX).state, 'missing');
    assert.ok(reasonOf(out, 'workflow-run-missing', WORKFLOW_FILE));
  });

  await step('AC12 an applicable workflow with no run on the head is unverified even when the rollup looks green', async () => {
    const out = expectDecision((await evaluate(env, 'no-run', { runs: [] })), 'unverified');
    assert.ok(reasonOf(out, 'workflow-run-missing', WORKFLOW_FILE));
  });

  await step('AC12 a PR head or base that differs from the intended values is blocked', async () => {
    const head = expectDecision((await evaluate(env, 'pr-head', { prHead: OTHER_HEAD })), 'blocked');
    assert.ok(reasonOf(head, 'pr-head-differs'));
    expectDecision((await evaluate(env, 'pr-base', { prBase: 'develop' })), 'blocked');
    expectDecision((await evaluate(env, 'bundle-base', { base: 'develop', prBase: 'develop' })), 'blocked');
  });

  await step('AC13 no head recheck, or a recheck naming another head, is pending; an unreadable recheck is unverified', async () => {
    const missing = expectDecision((await evaluate(env, 'recheck-none', { recheck: null })), 'pending');
    assert.ok(reasonOf(missing, 'head-recheck-missing'));
    const moved = expectDecision((await evaluate(env, 'recheck-moved', { recheck: OTHER_HEAD })), 'pending');
    assert.ok(reasonOf(moved, 'head-recheck-differs'));
    assert.equal(moved.head.matches, false);
    expectDecision((await evaluate(env, 'recheck-unreadable', { recheck: failed(FORBIDDEN_STDERR) })), 'unverified');
  });

  await step('Q-05 an unreadable GitHub required set is unverified even when every observed check passes', async () => {
    const cases = {
      'rulesets-not-observed': { rulesets: null },
      'rulesets-forbidden': { rulesets: failed(RULES_FORBIDDEN_STDERR) },
      'rulesets-workflows-rule': { rulesets: rulesWith({ extra: [unknownRule('workflows')] }) },
      'rulesets-code-scanning': { rulesets: rulesWith({ extra: [unknownRule('code_scanning')] }) },
      'rulesets-unknown-type': { rulesets: rulesWith({ extra: [unknownRule('brand_new_rule_type')] }) },
      'branch-not-observed': { branch: null },
      'branch-forbidden': { branch: failed(FORBIDDEN_STDERR) }
    };
    for (const [id, spec] of Object.entries(cases)) {
      const out = expectDecision((await evaluate(env, 'q05-' + id, spec)), 'unverified');
      assert.equal(out.required_set.readable, false, id);
      assert.notEqual(out.ci_state, 'success', id);
      assert.notEqual(out.ci_state, 'no-ci-configured', id);
    }
    const workflowsRule = (await evaluate(env, 'q05-warning', { rulesets: rulesWith({ extra: [unknownRule('workflows')] }) }));
    assert.ok(warningOf(workflowsRule.out, 'ruleset-rule-uninspectable') && JSON.stringify(workflowsRule.out.warnings).includes('workflows'), 'the warning names the rule type');
  });

  await step('R3.6 legacy protection: enabled checks join the required set; missing ones are unverified', async () => {
    const ok = expectDecision((await evaluate(env, 'legacy-ok', { branch: legacyBranch({ contexts: ['Legacy gate'] }), checks: [...successChecks(), checkRun('Legacy gate')] })), 'ready');
    assert.ok(ok.required_set.github_required.includes('Legacy gate'));
    const missing = expectDecision((await evaluate(env, 'legacy-missing', { branch: legacyBranch({ checks: ['Legacy gate'] }) })), 'unverified');
    assert.equal(checkOf(missing, 'Legacy gate').state, 'missing');
    const off = expectDecision((await evaluate(env, 'legacy-off', { branch: legacyBranch({ enforcement: 'off', contexts: ['Ignored gate'] }) })), 'ready');
    assert.ok(!off.required_set.github_required.includes('Ignored gate'));
  });

  await step('R3.6 legacy protection enabled without readable checks needs the admin endpoint; Not Found and 403 are unreadable', async () => {
    const noChecks = legacyBranch({ withChecks: false });
    expectDecision((await evaluate(env, 'admin-none', { branch: noChecks })), 'unverified');
    expectDecision((await evaluate(env, 'admin-notfound', { branch: noChecks, protection: failed(PROTECTION_NOT_FOUND_STDERR) })), 'unverified');
    expectDecision((await evaluate(env, 'admin-403', { branch: noChecks, protection: failed(FORBIDDEN_STDERR) })), 'unverified');
    expectDecision((await evaluate(env, 'admin-not-protected', { branch: noChecks, protection: failed(BRANCH_PROTECTION_MAIN_STDERR) })), 'ready');
    const withAdmin = expectDecision((await evaluate(env, 'admin-body', { branch: noChecks, protection: adminProtection({ contexts: ['Admin gate'] }), checks: [...successChecks(), checkRun('Admin gate')] })), 'ready');
    assert.ok(withAdmin.required_set.github_required.includes('Admin gate'));
    expectDecision((await evaluate(env, 'admin-body-missing', { branch: noChecks, protection: adminProtection({ contexts: ['Admin gate'] }) })), 'unverified');
  });

  await step('R3.6 a base branch GitHub reports as not found is blocked', async () => {
    const out = expectDecision((await evaluate(env, 'branch-gone', { branch: failed(BRANCH_NOT_FOUND_STDERR) })), 'blocked');
    assert.ok(reasonOf(out, 'base-branch-not-found'));
  });

  await step('AC12 an unreadable rollup, run list or pull request is unverified', async () => {
    expectDecision((await evaluate(env, 'pr-unreadable', { pr: failed(FORBIDDEN_STDERR) })), 'unverified');
    expectDecision((await evaluate(env, 'runs-unreadable', { runs: failed(FORBIDDEN_STDERR) })), 'unverified');
    expectDecision((await evaluate(env, 'no-rollup-field', { pr: { baseRefName: 'main', headRefOid: env.head, isDraft: true, state: 'OPEN', url: 'https://github.com/example/repo/pull/7' } })), 'unverified');
  });

  await step('Q-09/Q-11 skipped or neutral: accepted only with a recorded exclusion for a non-required check', async () => {
    for (const conclusion of ['SKIPPED', 'NEUTRAL']) {
      const checks = [...successChecks(), checkRun('Optional (Linux)', { conclusion })];
      const bare = expectDecision((await evaluate(env, 'skip-bare-' + conclusion.toLowerCase(), { checks })), 'unverified');
      assert.equal(checkOf(bare, 'Optional (Linux)').state, conclusion.toLowerCase());
      const excluded = expectDecision((await evaluate(env, 'skip-excluded-' + conclusion.toLowerCase(), { checks, exclusions: [{ check: 'Optional (Linux)', reason: 'only runs for Android changes' }] })), 'ready');
      assert.ok(checkOf(excluded, 'Optional (Linux)').reason.includes('only runs for Android changes'));
    }
  });

  await step('Q-11 a skipped or neutral result on a declared or GitHub-required check is blocked even with an exclusion', async () => {
    for (const conclusion of ['SKIPPED', 'NEUTRAL']) {
      const checks = [checkRun(LINUX), checkRun(WINDOWS, { conclusion })];
      const out = expectDecision((await evaluate(env, 'req-skip-' + conclusion.toLowerCase(), { checks, exclusions: [{ check: WINDOWS, reason: 'claimed not applicable' }] })), 'blocked');
      assert.ok(reasonOf(out, 'required-check-skipped', WINDOWS));
      expectDecision((await evaluate(env, 'req-skip-bare-' + conclusion.toLowerCase(), { checks })), 'blocked');
    }
  });

  await step('M8 an exclusion is invalid input unless it names an observed skipped or neutral check', async () => {
    expectInvalid((await evaluate(env, 'excl-failed', { checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'FAILURE' })], exclusions: [{ check: WINDOWS, reason: 'trying to waive a failure' }] })), 'exclusion-not-skipped');
    expectInvalid((await evaluate(env, 'excl-success', { exclusions: [{ check: LINUX, reason: 'it passed' }] })), 'exclusion-not-skipped');
    expectInvalid((await evaluate(env, 'excl-unobserved', { exclusions: [{ check: 'Never ran', reason: 'not applicable' }] })), 'exclusion-unobserved');
    expectInvalid((await evaluate(env, 'excl-missing', { checks: withoutWindows(), exclusions: [{ check: WINDOWS, reason: 'missing is not skipped' }] })), 'exclusion-unobserved');
    const skipped = [...successChecks(), checkRun('Optional (Linux)', { conclusion: 'SKIPPED' })];
    expectInvalid((await evaluate(env, 'excl-dup', { checks: skipped, exclusions: [{ check: 'Optional (Linux)', reason: 'a' }, { check: 'Optional (Linux)', reason: 'b' }] })), 'exclusion-duplicate');
    expectInvalid((await evaluate(env, 'excl-no-reason', { checks: skipped, exclusions: [{ check: 'Optional (Linux)', reason: ' ' }] })));
  });

  await step('Q-07 manual acceptance blocks readiness until evidence exists; hosted CI never satisfies it', async () => {
    const pending = expectDecision((await evaluate(env, 'manual-pending', { manual: [{ id: 'android-ui', status: 'pending', evidence_path: null, reason: 'UI changed' }] })), 'pending');
    assert.equal(pending.manual[0].satisfied, false);
    assert.ok(reasonOf(pending, 'manual-pending', 'android-ui'));
    writeTaskFile(p, env.taskPath, 'evidence/manual/android-ui.md', '# Owner accepted the UI\n');
    const done = expectDecision((await evaluate(env, 'manual-done', { manual: [{ id: 'android-ui', status: 'satisfied', evidence_path: 'evidence/manual/android-ui.md', reason: 'UI changed' }] })), 'ready');
    assert.equal(done.manual[0].satisfied, true);
    expectInvalid((await evaluate(env, 'manual-no-evidence', { manual: [{ id: 'android-ui', status: 'satisfied', evidence_path: null }] })), 'manual-evidence-missing');
    expectInvalid((await evaluate(env, 'manual-bad-path', { manual: [{ id: 'android-ui', status: 'satisfied', evidence_path: 'evidence/manual/missing.md' }] })), 'manual-evidence-missing');
    expectInvalid((await evaluate(env, 'manual-bad-status', { manual: [{ id: 'android-ui', status: 'done', evidence_path: null }] })));
    expectInvalid((await evaluate(env, 'manual-escape', { manual: [{ id: 'android-ui', status: 'satisfied', evidence_path: '../outside.md' }] })));
  });

  await step('AC11 the evaluation writes nothing and leaves git untouched', async () => {
    const before = p.snapshot();
    const filesBefore = Object.keys(p.taskFiles(env.taskPath)).sort();
    const written = writeGhCase(p, env.taskPath, 'readonly', { head: env.head });
    const withInputs = Object.keys(p.taskFiles(env.taskPath)).sort();
    const r = parsed(p.run(['ci-readiness', env.taskPath, '--input', written.arg]));
    expectDecision(r, 'ready');
    assert.deepEqual(Object.keys(p.taskFiles(env.taskPath)).sort(), withInputs);
    assert.ok(withInputs.length > filesBefore.length);
    const after = p.snapshot();
    assert.deepEqual({ ...after, tree: null, status: null }, { ...before, tree: null, status: null });
  });

  await step('F7 a wrong current branch is exit 3 task-branch-mismatch', async () => {
    const written = writeGhCase(p, env.taskPath, 'wrong-branch', { head: env.head });
    p.git('switch', '-q', '-c', 'elsewhere');
    try {
      const r = parsed(p.run(['ci-readiness', env.taskPath, '--input', written.arg]));
      assert.equal(r.status, 3, r.raw);
      assert.equal(r.out.kind, 'kordrun-precondition');
      assert.equal(r.out.code, 'task-branch-mismatch');
    } finally { p.git('switch', '-q', env.branch); }
  });

  await step('m6 the intended head must exist locally: otherwise exit 3 head-unavailable', async () => {
    const r = (await evaluate(env, 'head-unavailable', { head: 'f'.repeat(40), prHead: 'f'.repeat(40) }));
    assert.equal(r.status, 3, r.raw);
    assert.equal(r.out.code, 'head-unavailable');
  });

  await step('the workflow inventory is derived from the head: name, applicability and matrix check names, no decisions needed', async () => {
    const out = expectDecision(await evaluate(env, 'inv-derived'), 'ready');
    assert.deepEqual(out.inventory.workflows, [{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: true, expected_checks: [LINUX, WINDOWS], note: null }]);
    assert.deepEqual(out.inventory.unresolved, []);
    assert.deepEqual(out.inventory.decisions, []);
    assert.equal(out.inventory.derived.kind, 'kordrun-ci-inventory');
    assert.deepEqual(out.inventory.derived.workflows[0].jobs,[{ key: 'tooling', status: 'derived', check_names: [LINUX, WINDOWS], reason_code: 'matrix-literal' }]);
    assert.deepEqual(defaultWorkflows().map(({ note, ...rest }) => rest), out.inventory.workflows.map(({ note, ...rest }) => rest), 'equal to the old hand-written inventory');
  });

  await step('a bundle that still carries a hand-written inventory is exit 2 bundle-inventory-replaced', async () => {
    for (const key of ['workflow_inventory', 'inventory']) {
      const out = expectInvalid(await evaluate(env, 'inv-replaced-' + key, { bundle: bundle => { bundle[key] = { workflows: defaultWorkflows() }; } }), 'bundle-inventory-replaced');
      assert.ok(out.diagnostics.some(item => item.code === 'bundle-inventory-replaced' && item.pointer === '/' + key), JSON.stringify(out.diagnostics));
    }
  });

  await step('decisions only cover undeterminable facts of workflow files at the head: derived, unknown, duplicate and malformed are exit 2', async () => {
    const applicability = { file: WORKFLOW_FILE, fact: 'applicability', applicable: false, reason: 'not for this change' };
    expectInvalid(await evaluate(env, 'dec-derived-applicability', { decisions: [applicability] }), 'decision-for-derived-fact');
    expectInvalid(await evaluate(env, 'dec-derived-job', { decisions: [{ file: WORKFLOW_FILE, fact: 'job:tooling', expected_checks: [LINUX], reason: 'only Linux' }] }), 'decision-for-derived-fact');
    expectInvalid(await evaluate(env, 'dec-unknown-job', { decisions: [{ file: WORKFLOW_FILE, fact: 'job:nothing', expected_checks: [LINUX], reason: 'no such job' }] }), 'decision-unknown-fact');
    expectInvalid(await evaluate(env, 'dec-unknown-file', { decisions: [{ ...applicability, file: '.github/workflows/other.yml' }] }), 'decision-unknown-file');
    expectInvalid(await evaluate(env, 'dec-duplicate', { decisions: [applicability, applicability] }), 'decision-duplicate');
    expectInvalid(await evaluate(env, 'dec-bad-file', { decisions: [{ ...applicability, file: 'tooling.yml' }] }), 'bundle-decisions');
    expectInvalid(await evaluate(env, 'dec-shape', { bundle: bundle => { bundle.decisions = {}; } }), 'bundle-decisions');
  });

  await step('F001/m-1 every decision needs a non-empty reason: missing, null or empty is exit 2 bundle-decisions at its pointer', async () => {
    const base = { file: WORKFLOW_FILE, fact: 'applicability', applicable: false };
    for (const [id, decision] of [['missing', base], ['null', { ...base, reason: null }], ['empty', { ...base, reason: '' }]]) {
      const out = expectInvalid(await evaluate(env, 'm1-reason-' + id, { decisions: [decision], rulesets: rulesWith({ contexts: null }), runs: [] }), 'bundle-decisions');
      assert.ok(out.diagnostics.some(item => item.code === 'bundle-decisions' && item.pointer === '/decisions/0'), `${id}: ${JSON.stringify(out.diagnostics)}`);
    }
  });

  await step('Q-08 an expected workflow check that no ruleset requires still blocks (ci omitted)', async () => {
    const noRequired = { rulesets: rulesWith({ contexts: null }) };
    const missing = expectDecision((await evaluate(env, 'q08-missing', { ...noRequired, checks: withoutWindows() })), 'unverified');
    assert.deepEqual(checkOf(missing, WINDOWS).sources, ['expected']);
    expectDecision((await evaluate(env, 'q08-pending', { ...noRequired, checks: [checkRun(LINUX), checkRun(WINDOWS, { status: 'IN_PROGRESS' })], runs: [runEntry({ head: env.head, status: 'in_progress' })] })), 'pending');
    expectDecision((await evaluate(env, 'q08-failed', { ...noRequired, checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'CANCELLED' })] })), 'blocked');
  });

  await step('invalid bundles are exit 2 with diagnostics', async () => {
    const base = { head: env.head };
    const bundleCases = {
      'schema-version': bundle => { bundle.schema_version = 2; },
      'short-head': bundle => { bundle.intended_head = 'abc123'; },
      'upper-head': bundle => { bundle.intended_head = env.head.toUpperCase(); },
      'no-base': bundle => { delete bundle.base_branch; },
      'unknown-key': bundle => { bundle.surprise = true; },
      'no-pr-view': bundle => { bundle.pr_view = null; },
      'no-run-list': bundle => { delete bundle.run_list; },
      'path-escape': bundle => { bundle.pr_view.path = '../outside.json'; },
      'path-absolute': bundle => { bundle.pr_view.path = '/etc/hosts'; },
      'path-drive': bundle => { bundle.pr_view.path = 'C:/Windows/win.ini'; },
      'path-backslash': bundle => { bundle.pr_view.path = 'evidence\\ci\\x.json'; },
      'success-without-path': bundle => { bundle.pr_view.path = null; },
      'inventory-replaced': bundle => { bundle.workflow_inventory = []; },
      'decisions-entry': bundle => { bundle.decisions = ['applicability']; },
      'exit-status': bundle => { bundle.pr_view.exit_status = 'ok'; },
      'carried-shape': bundle => { bundle.carried_gates = [{ task: 't', item: 'i', disposition: 'maybe' }]; },
      'verification-path': bundle => { bundle.verification = { evidence_path: '../x.json' }; },
      'missing-file': bundle => { bundle.run_list.path = 'evidence/ci/does-not-exist.json'; }
    };
    for (const [id, mutate] of Object.entries(bundleCases)) {
      const r = (await evaluate(env, 'bad-' + id, { ...base, bundle: mutate }));
      assert.equal(r.status, 2, `${id}: ${r.raw}`);
      assert.equal(r.out.kind, 'kordrun-diagnostics', id);
    }
    // File contents that are not what gh prints.
    expectInvalid((await evaluate(env, 'bad-json', { pr: raw('not json at all') })), 'source-not-json');
    expectInvalid((await evaluate(env, 'bad-runs-shape', { runs: { not: 'an array' } })), 'source-shape');
    expectInvalid((await evaluate(env, 'bad-rules-shape', { rulesets: { not: 'an array' } })), 'source-shape');
    // The bundle itself.
    const bad = join(p.root, ...env.taskPath.split('/'), 'evidence/ci/not-a-bundle.json');
    mkdirSync(join(bad, '..'), { recursive: true });
    writeFileSync(bad, '{ nope');
    const unreadable = parsed(p.run(['ci-readiness', env.taskPath, '--input', `${env.taskPath}/evidence/ci/not-a-bundle.json`]));
    assert.equal(unreadable.status, 2, unreadable.raw);
    assert.equal(parsed(p.run(['ci-readiness', env.taskPath, '--input', `${env.taskPath}/evidence/ci/no-such-bundle.json`])).status, 2);
    assert.equal(parsed(p.run(['ci-readiness', env.taskPath, '--input', '../escape.json'])).status, 2);
    assert.equal(parsed(p.run(['ci-readiness', env.taskPath])).status, 2);
    assert.equal(parsed(p.run(['ci-readiness', env.taskPath, '--input', 'x.json', '--surprise'])).status, 2);
  });

  // Last: these change the repository.
  await step('R3.8 a local HEAD that differs from the intended head is blocked local-head-differs', async () => {
    const intended = env.head;
    p.write('src/new-commit.txt', 'a later commit\n');
    p.commitAll('A later local commit');
    try {
      const out = expectDecision((await evaluate(env, 'local-head', { head: intended })), 'blocked');
      assert.ok(reasonOf(out, 'local-head-differs'));
      assert.equal(out.local_head, p.git('rev-parse', 'HEAD'));
    } finally { env.head = p.git('rev-parse', 'HEAD'); }
  });

  await step('AT-10 CLI end to end: exit 0 ready, 1 not ready, 2 invalid input and 3 head unavailable', async () => {
    // The decision table runs in process through the same ciReadinessMain; this step spawns the runtime itself (K-7).
    const run = (id, spec) => {
      const written = writeGhCase(p, env.taskPath, id, { head: env.head, ...spec });
      return parsed(p.run(['ci-readiness', env.taskPath, '--input', written.arg]));
    };
    assert.equal(run('cli-ready', {}).status, 0);
    const notReady = run('cli-missing', { checks: withoutWindows() });
    assert.equal(notReady.status, 1, notReady.raw);
    assert.equal(notReady.out.decision, 'unverified');
    const invalidInput = run('cli-bad', { bundle: bundle => { bundle.schema_version = 9; } });
    assert.equal(invalidInput.status, 2, invalidInput.raw);
    const unavailable = run('cli-head', { head: 'b'.repeat(40) });
    assert.equal(unavailable.status, 3, unavailable.raw);
    assert.equal(unavailable.out.code, 'head-unavailable');
  });

  await step('m-4 a pull request that is not open is blocked pr-not-open; a missing state is unverified pr-state-unknown', async () => {
    const base = prView({ head: env.head });
    for (const state of ['MERGED', 'CLOSED', 'merged']) {
      const out = expectDecision((await evaluate(env, 'pr-' + state.toLowerCase(), { pr: { ...base, state } })), 'blocked');
      assert.ok(reasonOf(out, 'pr-not-open'), JSON.stringify(out.reasons));
    }
    const { state: omitted, ...withoutState } = base;
    assert.equal(omitted, 'OPEN');
    const unknown = expectDecision((await evaluate(env, 'pr-no-state', { pr: withoutState })), 'unverified');
    assert.ok(reasonOf(unknown, 'pr-state-unknown'), JSON.stringify(unknown.reasons));
    // The verbatim sample is a merged pull request: it is blocked, never ready.
    const sample = expectDecision((await evaluate(env, 'pr-sample-merged', { pr: raw(PR_VIEW_6.replaceAll(SAMPLE_HEAD, env.head)) })), 'blocked');
    assert.ok(reasonOf(sample, 'pr-not-open'));
    expectDecision((await evaluate(env, 'pr-open-again', { pr: { ...base, state: 'OPEN' } })), 'ready');
  });

  await step('M-2 decodeText reads UTF-16LE, UTF-16BE, UTF-8 with a BOM and plain UTF-8', async () => {
    const text = '{"name":"Workflow tooling checks (Linux)","note":"café ✓"}\r\n';
    for (const [label, bytes] of Object.entries({ utf16le: utf16le(text), utf16be: utf16be(text), utf8bom: utf8bom(text), utf8: Buffer.from(text, 'utf8') })) {
      assert.equal(decodeText(bytes), text, label);
    }
    assert.equal(decodeText(Buffer.alloc(0)), '');
  });

  await step('M-2 every input may be UTF-16LE, UTF-16BE or UTF-8 with a BOM (Windows PowerShell 5.1 redirection)', async () => {
    const encoded = {
      pr: raw(utf16le(JSON.stringify(prView({ head: env.head })))),
      recheck: raw(utf8bom(JSON.stringify({ headRefOid: env.head }))),
      runs: raw(utf16le(JSON.stringify([runEntry({ head: env.head })]))),
      rulesets: raw(utf16be(JSON.stringify(rulesWith()))),
      branch: raw(utf16le(JSON.stringify(SAMPLES.branch))),
      // The ruleset binds both checks to GitHub Actions, so the check_runs observation is needed as well (F001/R-1), here as UTF-8 with a BOM.
      checkRuns: raw(utf8bom(JSON.stringify(checkRunsPage([providerRun(LINUX, { head: env.head }), providerRun(WINDOWS, { head: env.head })]))))
    };
    const out = expectDecision((await evaluate(env, 'enc-sources', encoded)), 'ready');
    assert.equal(out.required_set.readable, true);
    for (const encoding of ['utf16le', 'utf16be', 'utf8bom']) {
      expectDecision((await evaluate(env, 'enc-bundle-' + encoding, { bundleEncoding: encoding })), 'ready');
    }
    // An encoded file that is not JSON is still a diagnostic, never a crash or a pass.
    const garbage = (await evaluate(env, 'enc-garbage', { pr: raw(utf16le('not json at all')) }));
    assert.notEqual(garbage.status, 0, garbage.raw);
  });

  await step('M-2 the Windows PowerShell 5.1 stderr wrapper "gh : gh: ... (HTTP 404)" with CategoryInfo lines is recognised', async () => {
    const noChecks = legacyBranch({ withChecks: false });
    // Admin endpoint: "Branch not protected" means no legacy protection, so nothing more is required.
    expectDecision((await evaluate(env, 'ps51-not-protected', { branch: noChecks, protection: failed(ps51Stderr(BRANCH_PROTECTION_MAIN_STDERR)) })), 'ready');
    expectDecision((await evaluate(env, 'ps51-not-protected-utf16', { branch: noChecks, protection: failed(utf16le(ps51Stderr(BRANCH_PROTECTION_MAIN_STDERR))) })), 'ready');
    // A base branch GitHub does not know is blocked, wrapped or not.
    const gone = expectDecision((await evaluate(env, 'ps51-branch-gone', { branch: failed(ps51Stderr(BRANCH_NOT_FOUND_STDERR)) })), 'blocked');
    assert.ok(reasonOf(gone, 'base-branch-not-found'));
    // The CategoryInfo text mentions "gh: Branch not found" but is not a gh message: a plain Not Found stays unreadable.
    expectDecision((await evaluate(env, 'ps51-not-found', { branch: noChecks, protection: failed(ps51Stderr(PROTECTION_NOT_FOUND_STDERR)) })), 'unverified');
    expectDecision((await evaluate(env, 'ps51-forbidden', { runs: failed(ps51Stderr(FORBIDDEN_STDERR)) })), 'unverified');
  });

  await step('M10 carried-forward gates: an unmentioned open item is pending; carried stays pending; resolved needs evidence', async () => {
    // Earlier work on this branch recorded an open item; a second task reuses the branch.
    p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Earlier work', next_action: 'Continue', open_items: ['Owner accepts the UI'] }));
    p.ok(['record', env.taskPath, '--input', '.scratch/event.json', '--adopt-legacy']);
    p.commitAll('Earlier task audit');
    const second = p.start('ci-second', ['--branch', env.branch]);
    const later = { p, taskPath: second.taskPath, branch: env.branch, head: p.git('rev-parse', 'HEAD') };

    const first = expectDecision((await evaluate(later, 'carried-1')), 'pending');
    assert.equal(first.carried_gates.length, 1, JSON.stringify(first.carried_gates));
    const gate = first.carried_gates[0];
    assert.equal(gate.item, 'Owner accepts the UI');
    assert.equal(gate.task, env.taskPath);
    assert.equal(gate.settled, false);
    assert.ok(reasonOf(first, 'carried-gate-unsettled'));

    const carried = [{ task: gate.task, item: gate.item, disposition: 'carried', evidence_path: null }];
    const open = expectDecision((await evaluate(later, 'carried-2', { carried })), 'pending');
    assert.ok(reasonOf(open, 'carried-gate-open'));

    expectInvalid((await evaluate(later, 'carried-3', { carried: [{ ...carried[0], disposition: 'resolved' }] })), 'carried-evidence-missing');
    expectInvalid((await evaluate(later, 'carried-4', { carried: [{ ...carried[0], disposition: 'resolved', evidence_path: 'evidence/missing.md' }] })), 'carried-evidence-missing');
    expectInvalid((await evaluate(later, 'carried-5', { carried: [{ ...carried[0], item: 'An item nobody listed' }] })), 'carried-unknown');
    expectInvalid((await evaluate(later, 'carried-6', { carried: [...carried, ...carried] })), 'carried-duplicate');

    writeTaskFile(p, later.taskPath, 'evidence/accepted.md', '# Owner accepted\n');
    const resolved = expectDecision((await evaluate(later, 'carried-7', { carried: [{ ...carried[0], disposition: 'resolved', evidence_path: 'evidence/accepted.md' }] })), 'ready');
    assert.equal(resolved.carried_gates[0].settled, true);

    // An unreadable earlier audit becomes a synthetic open item that must also be settled.
    writeFileSync(join(p.root, ...env.taskPath.split('/'), 'records/000001.json'), 'garbage, not json');
    const unreadable = expectDecision((await evaluate(later, 'carried-8')), 'pending');
    assert.equal(unreadable.carried_gates.length, 1);
    assert.equal(unreadable.carried_gates[0].item, 'audit unreadable');
  });

  await step('M10 older delivery records without open_items: recorded items still gate, an empty unreconciled task adds no gate', async () => {
    // The runtime keeps checkpoint items visible when a later delivery record never reconciled them (reconciled false);
    // a task with no recorded items and an unreconciled delivery contributes no gate at all.
    p.commitAll('Commit the unreadable earlier audit');
    const withItems = p.start('ci-legacy-items', ['--branch', env.branch]);
    const itemsRecord = recordLegacyDelivery(p, withItems.taskPath, { items: ['Device acceptance outstanding'], adoptLegacy: true });
    p.commitAll('Earlier task, older delivery record with an item');
    const withoutItems = p.start('ci-legacy-empty', ['--branch', env.branch]);
    const emptyRecord = recordLegacyDelivery(p, withoutItems.taskPath, { items: [], adoptLegacy: true });
    p.commitAll('Earlier task, older delivery record without items');
    const latest = p.start('ci-legacy-later', ['--branch', env.branch]);
    const later = { p, taskPath: latest.taskPath, branch: env.branch, head: p.git('rev-parse', 'HEAD') };

    const out = expectDecision((await evaluate(later, 'legacy-1')), 'pending');
    const listed = Object.fromEntries(out.observed.branch_tasks.map(task => [task.task, task]));
    assert.equal(listed[withItems.taskPath].reconciled, false);
    assert.equal(listed[withItems.taskPath].source, 'delivery');
    assert.equal(listed[withItems.taskPath].sequence, itemsRecord.sequence);
    assert.deepEqual(listed[withItems.taskPath].open_items, ['Device acceptance outstanding']);
    assert.equal(listed[withoutItems.taskPath].reconciled, false);
    assert.equal(listed[withoutItems.taskPath].sequence, emptyRecord.sequence);
    assert.deepEqual(listed[withoutItems.taskPath].open_items, []);

    const gates = out.carried_gates.filter(gate => gate.task === withItems.taskPath || gate.task === withoutItems.taskPath);
    assert.deepEqual(gates.map(gate => [gate.task, gate.item, gate.settled]), [[withItems.taskPath, 'Device acceptance outstanding', false]],
      'unreconciled-without-gate: the empty older task creates no gate to settle');

    // m-3: an earlier task whose task.json cannot be parsed cannot be attributed to a branch, so it is listed as unreadable
    // and must be settled like any other open item (it is never silently dropped).
    writeFileSync(join(p.root, ...withoutItems.taskPath.split('/'), 'task.json'), '{ this is not json');
    const corrupt = expectDecision((await evaluate(later, 'legacy-2')), 'pending');
    const entry = corrupt.observed.branch_tasks.find(task => task.task === withoutItems.taskPath);
    assert.ok(entry, JSON.stringify(corrupt.observed.branch_tasks));
    assert.equal(entry.unreadable, true);
    const gate = corrupt.carried_gates.find(item => item.task === withoutItems.taskPath);
    assert.ok(gate, JSON.stringify(corrupt.carried_gates));
    assert.equal(gate.item, 'audit unreadable');
    assert.equal(gate.settled, false);
    assert.ok(reasonOf(corrupt, 'carried-gate-unsettled'));
    const settled = [...corrupt.carried_gates.filter(item => item.task !== withoutItems.taskPath).map(item => ({ task: item.task, item: item.item, disposition: 'carried', evidence_path: null })),
      { task: withoutItems.taskPath, item: 'audit unreadable', disposition: 'carried', evidence_path: null }];
    const stillOpen = expectDecision((await evaluate(later, 'legacy-3', { carried: settled })), 'pending');
    assert.ok(reasonOf(stillOpen, 'carried-gate-open'));
  });
});

// ---------------------------------------------------------------------------------------------------------------

test('Q-05/AC12 no CI configured is established only from readable, empty evidence', async t => {
  const env = bootstrapEnv(t, { workflow: false, slug: 'ci-none' });
  const none = { checks: [], runs: [], rulesets: rulesWith({ contexts: null }) };

  await t.test('readable required set, no workflows, empty rollup and run list: ready with ci_state no-ci-configured', async () => {
    const out = expectDecision((await evaluate(env, 'none-ok', none)), 'ready');
    assert.equal(out.ci_state, 'no-ci-configured');
    assert.ok(out.notes.some(note => /No CI configured/.test(note)));
    assert.equal(out.required_set.readable, true);
  });

  await t.test('missing or inaccessible evidence is never recorded as no CI configured', async () => {
    for (const [id, spec] of Object.entries({
      'rulesets-null': { rulesets: null },
      'rulesets-forbidden': { rulesets: failed(RULES_FORBIDDEN_STDERR) },
      'runs-forbidden': { runs: failed(FORBIDDEN_STDERR) },
      'branch-forbidden': { branch: failed(FORBIDDEN_STDERR) },
      'pr-forbidden': { pr: failed(FORBIDDEN_STDERR) },
      'workflows-rule': { rulesets: rulesWith({ contexts: null, extra: [unknownRule('workflows')] }) }
    })) {
      const out = expectDecision((await evaluate(env, 'none-' + id, { ...none, ...spec })), 'unverified');
      assert.notEqual(out.ci_state, 'no-ci-configured', id);
    }
  });

  await t.test('an external check or a required check on the head means CI exists', async () => {
    const external = expectDecision((await evaluate(env, 'none-external', { ...none, checks: [statusContext('ci/external', 'SUCCESS')] })), 'ready');
    assert.notEqual(external.ci_state, 'no-ci-configured');
    const required = expectDecision((await evaluate(env, 'none-required', { ...none, rulesets: rulesWith({ contexts: ['Some required check'] }) })), 'unverified');
    assert.notEqual(required.ci_state, 'no-ci-configured');
    const run = expectDecision((await evaluate(env, 'none-run', { ...none, runs: [runEntry({ head: env.head })] })), 'ready');
    assert.notEqual(run.ci_state, 'no-ci-configured');
  });

  await t.test('no CI configured is ready only when the manual gates are clear', async () => {
    const pending = expectDecision((await evaluate(env, 'none-manual', { ...none, manual: [{ id: 'android-ui', status: 'pending', evidence_path: null }] })), 'pending');
    assert.equal(pending.ci_state, 'no-ci-configured');
  });

  await t.test('a workflow file that exists at the head is derived into the inventory: its expected checks are missing, not no-CI', async () => {
    // The repository without workflows gains one at a later commit; the derived inventory includes it.
    env.p.write(WORKFLOW_FILE, WORKFLOW_YAML);
    env.p.commitAll('Add a workflow after the fact');
    const out = expectDecision(await evaluate({ ...env, head: env.p.git('rev-parse', 'HEAD') }, 'none-late-workflow', none), 'unverified');
    assert.notEqual(out.ci_state, 'no-ci-configured');
    assert.deepEqual(out.inventory.files, [WORKFLOW_FILE]);
    assert.deepEqual(checkOf(out, LINUX).sources, ['expected']);
  });
});

// ---------------------------------------------------------------------------------------------------------------

test('AT-10 configured task: declared, GitHub-required and workflow checks together; drift never waives a check; verification evidence is required', async t => {
  const env = (await configuredEnv(t));
  const { p } = env;

  await t.test('Q-03a a GitHub-required but undeclared check that succeeds is ready with a drift warning naming it', async () => {
    const out = expectDecision((await evaluate(env, 'c-q03a')), 'ready');
    assert.deepEqual(out.declared, [LINUX]);
    assert.ok(warningOf(out, 'required-not-declared', WINDOWS), JSON.stringify(out.warnings));
    assert.equal(out.verification.status, 'current');
    assert.equal(out.verification.verdict, 'passed');
    assert.match(out.verification.evidence_sha256, /^[0-9a-f]{64}$/);
  });

  await t.test('Q-03b a GitHub-required but undeclared check that is missing, pending or failed is not ready, with the drift warning', async () => {
    const missing = expectDecision((await evaluate(env, 'c-q03b-missing', { checks: [checkRun(LINUX)] })), 'unverified');
    assert.ok(warningOf(missing, 'required-not-declared', WINDOWS));
    expectDecision((await evaluate(env, 'c-q03b-pending', { checks: [checkRun(LINUX), checkRun(WINDOWS, { status: 'IN_PROGRESS' })], runs: [runEntry({ head: env.head, status: 'in_progress' })] })), 'pending');
    const failing = expectDecision((await evaluate(env, 'c-q03b-failed', { checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'FAILURE' })] })), 'blocked');
    assert.ok(warningOf(failing, 'required-not-declared', WINDOWS));
  });

  await t.test('Q-02 a declared check that is missing, pending, failed or inaccessible is not ready and named', async () => {
    const missing = expectDecision((await evaluate(env, 'c-q02-missing', { checks: [checkRun(WINDOWS)] })), 'unverified');
    assert.equal(checkOf(missing, LINUX).state, 'missing');
    expectDecision((await evaluate(env, 'c-q02-pending', { checks: [checkRun(LINUX, { status: 'QUEUED' }), checkRun(WINDOWS)], runs: [runEntry({ head: env.head, status: 'in_progress' })] })), 'pending');
    expectDecision((await evaluate(env, 'c-q02-failed', { checks: [checkRun(LINUX, { conclusion: 'TIMED_OUT' }), checkRun(WINDOWS)] })), 'blocked');
    expectDecision((await evaluate(env, 'c-q02-inaccessible', { pr: failed(FORBIDDEN_STDERR) })), 'unverified');
  });

  await t.test('Q-04 a declared check that GitHub does not require must still succeed; drift is a warning either way', async () => {
    const onlyWindowsRequired = { rulesets: rulesWith({ contexts: [WINDOWS] }) };
    const ok = expectDecision((await evaluate(env, 'c-q04-ok', onlyWindowsRequired)), 'ready');
    assert.ok(warningOf(ok, 'declared-not-required', LINUX), JSON.stringify(ok.warnings));
    const missing = expectDecision((await evaluate(env, 'c-q04-missing', { ...onlyWindowsRequired, checks: [checkRun(WINDOWS)] })), 'unverified');
    assert.ok(warningOf(missing, 'declared-not-required', LINUX));
    const failed1 = expectDecision((await evaluate(env, 'c-q04-failed', { ...onlyWindowsRequired, checks: [checkRun(LINUX, { conclusion: 'FAILURE' }), checkRun(WINDOWS)] })), 'blocked');
    assert.ok(warningOf(failed1, 'declared-not-required', LINUX));
  });

  await t.test('Q-05 an unreadable required set with ci partially declared is unverified', async () => {
    for (const [id, spec] of Object.entries({ rulesets: { rulesets: null }, forbidden: { rulesets: failed(RULES_FORBIDDEN_STDERR) }, workflows: { rulesets: rulesWith({ extra: [unknownRule('workflows')] }) } })) {
      const out = expectDecision((await evaluate(env, 'c-q05-' + id, spec)), 'unverified');
      assert.equal(out.required_set.readable, false);
      assert.deepEqual(out.declared, [LINUX]);
    }
  });

  await t.test('AC11 the verification evidence must be referenced: none is unverified', async () => {
    const out = expectDecision((await evaluate(env, 'c-no-verification', { verification: null })), 'unverified');
    assert.ok(reasonOf(out, 'verification-missing'));
  });

  await t.test('AC11 failed, incomplete or invalid verification evidence is unverified with its reason', async () => {
    const failedRun = (await selectBuildCheck(p, env.taskPath, decisionsFor(['code']), {
      name: '006-verification-failed.json',
      mutate: evidence => { evidence.results[0] = { ...evidence.results[0], exit_status: 1, outcome: 'failed', summary: 'lint failed' }; }
    }));
    assert.equal(failedRun.check.status, 1, failedRun.check.raw);
    const failedOut = expectDecision((await evaluate(env, 'c-ver-failed', { verification: '' + 'evidence/006-verification-failed.json' })), 'unverified');
    assert.equal(failedOut.verification.verdict, 'failed');
    assert.ok(reasonOf(failedOut, 'verification-failed'));

    writeTaskFile(p, env.taskPath, 'evidence/007-verification-invalid.json', '{ "kind": "something else" }');
    const invalid = expectDecision((await evaluate(env, 'c-ver-invalid', { verification: 'evidence/007-verification-invalid.json' })), 'unverified');
    assert.ok(reasonOf(invalid, 'verification-invalid'));

    const r = (await evaluate(env, 'c-ver-nofile', { verification: 'evidence/no-such-verification.json' }));
    expectInvalid(r, 'bundle-file-missing');
  });

  await t.test('AC11 an applicable review-only rule that has not been reviewed is pending', async () => {
    const reviewOnly = (await selectBuildCheck(p, env.taskPath, decisionsFor(['prose']), {
      name: '008-verification-review.json',
      mutate: evidence => { evidence.review_only_results = [{ rule_id: 'prose', outcome: 'pending', reviewer: null, note: null }]; }
    }));
    assert.equal(reviewOnly.check.out.pending.review_only[0], 'prose');
    const out = expectDecision((await evaluate(env, 'c-review-pending', { verification: 'evidence/008-verification-review.json' })), 'pending');
    assert.ok(reasonOf(out, 'review-only-pending', 'prose'));
    // Reviewed, the same rule is satisfied and never counted as a passed command.
    const reviewed = (await selectBuildCheck(p, env.taskPath, decisionsFor(['prose']), { name: '009-verification-reviewed.json' }));
    assert.equal(reviewed.selected.out.selection.commands.length, 0);
    assert.deepEqual(reviewed.selected.out.selection.review_only, ['prose']);
    expectDecision((await evaluate(env, 'c-review-done', { verification: 'evidence/009-verification-reviewed.json' })), 'ready');
  });

  await t.test('M7 manual acceptance must equal the applicable IDs of the verification evidence; satisfied needs in-task evidence', async () => {
    const applicable = (await selectBuildCheck(p, env.taskPath, standardDecisions({ manual_acceptance: [{ id: 'ui', applies: true, reason: 'UI changed' }] }), { name: '010-verification-ui.json' }));
    assert.equal(applicable.check.status, 0, applicable.check.raw);
    assert.deepEqual(applicable.check.out.pending.manual, ['ui']);
    const v = 'evidence/010-verification-ui.json';
    const pending = expectDecision((await evaluate(env, 'c-manual-pending', { verification: v, manual: [{ id: 'ui', status: 'pending', evidence_path: null }] })), 'pending');
    assert.ok(reasonOf(pending, 'manual-pending', 'ui'));
    writeTaskFile(p, env.taskPath, 'evidence/ui-accepted.md', '# UI accepted\n');
    expectDecision((await evaluate(env, 'c-manual-done', { verification: v, manual: [{ id: 'ui', status: 'satisfied', evidence_path: 'evidence/ui-accepted.md' }] })), 'ready');
    expectInvalid((await evaluate(env, 'c-manual-omitted', { verification: v })), 'manual-ids-mismatch');
    expectInvalid((await evaluate(env, 'c-manual-extra', { manual: [{ id: 'ui', status: 'pending', evidence_path: null }] })), 'manual-ids-mismatch');
    expectInvalid((await evaluate(env, 'c-manual-unknown', { verification: v, manual: [{ id: 'ui', status: 'pending' }, { id: 'ghost', status: 'pending' }] })), 'manual-ids-mismatch');
  });

  await t.test('F7 an unresolved committed configuration change is exit 3; after resume the older verification is stale and unverified', async () => {
    const renamed = mergeConfig(p.config, { project: { name: 'Renamed after verification' } });
    p.commitConfig(json(renamed));
    const before = (await evaluate(env, 'c-changed'));
    assert.equal(before.status, 3, before.raw);
    assert.equal(before.out.code, 'config-changed-unresolved');
    assert.ok(before.out.details.changed_sources.includes('kordrun.config.json'));
    p.ok(['resume', env.taskPath]);
    env.head = p.git('rev-parse', 'HEAD');
    const stale = expectDecision((await evaluate(env, 'c-stale')), 'unverified');
    assert.ok(reasonOf(stale, 'verification-stale'));
    assert.equal(stale.verification.status, 'stale');
  });
});

test('Q-05 configured task with ci declared in full and with ci omitted: an unreadable required set is unverified', async t => {
  for (const [label, declared] of [['declared', [LINUX, WINDOWS]], ['omitted', null]]) {
    const env = (await configuredEnv(t, { declared, slug: 'ci-' + label }));
    const ok = expectDecision((await evaluate(env, 'q05-ok')), 'ready');
    assert.deepEqual(ok.declared, declared, label);
    const out = expectDecision((await evaluate(env, 'q05-unreadable', { rulesets: failed(RULES_FORBIDDEN_STDERR) })), 'unverified');
    assert.equal(out.required_set.readable, false, label);
    assert.deepEqual(out.declared, declared, label);
    // Q-08: with ci omitted an expected workflow check that fails still blocks.
    const blocked = expectDecision((await evaluate(env, 'q08-omitted', { rulesets: rulesWith({ contexts: null }), checks: [checkRun(LINUX), checkRun(WINDOWS, { conclusion: 'FAILURE' })] })), 'blocked');
    assert.equal(blocked.declared === null || Array.isArray(blocked.declared), true);
  }
});

test('F7 a configured task whose configuration was never adopted is exit 3 config-not-adopted; the unconfigured path needs none', t => {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  p.write(WORKFLOW_FILE, WORKFLOW_YAML);
  p.commitAll('Add the workflow');
  p.git('push', '-q', 'origin', 'main');
  const started = p.start('ci-historic');
  const head = p.git('rev-parse', 'HEAD');
  const written = writeGhCase(p, started.taskPath, 'hist', { head });
  assert.equal(parsed(p.run(['ci-readiness', started.taskPath, '--input', written.arg])).status, 0);
  // A configuration committed later is not adopted by the historical task until resume.
  p.commitConfig(json(mergeConfig(defaultConfig(), { repository: { default_branch: 'main', remote: 'origin' } })));
  const after = parsed(p.run(['ci-readiness', started.taskPath, '--input', written.arg]));
  assert.equal(after.status, 3, after.raw);
  assert.equal(after.out.code, 'config-not-adopted');
  assert.ok(existsSync(join(p.root, ...started.taskPath.split('/'), 'task.json')));
});

// Keep the imports that only some builds of the table use referenced.
void [idOf, verifyCheck, saveEvidence];

// ---------------------------------------------------------------------------------------------------------------
// F001 R-1: a required check is bound to its provider. Ruleset `integration_id` and legacy `app_id` (branch and admin shapes)
// are kept per requirement; the check_runs observation (`gh api .../commits/<head>/check-runs --paginate --slurp`) is the
// evidence of who posted a check. The check_runs fixtures are constructed (see ci-fixtures.mjs); `checkRuns` defaults to a page
// consistent with the rollup, `null` means not observed.

test('F001/R-1 required-check provider identity: ruleset integration_id and legacy app_id bind a requirement to its provider', async t => {
  // The decidable workflow: its job's check names come from an audited decision (defaultWorkflows() unless a case says otherwise).
  const env = bootstrapEnv(t, { slug: 'ci-provider', decidable: true });
  const step = (title, fn) => t.test(title, fn);
  const head = env.head;
  const statusOnly = [statusContext(LINUX, 'SUCCESS'), statusContext(WINDOWS, 'SUCCESS')];
  const linuxOnly = { decisions: inventoryDecisions([{ ...defaultWorkflows()[0], expected_checks: [LINUX] }]) };
  const requirements = out => [...out.required_set.requirements].sort((a, b) => (a.context + a.provider_id + a.source).localeCompare(b.context + b.provider_id + b.source));
  const actions = (...names) => checkRunsPage(names.map(name => providerRun(name, { head })));

  await step('R-1 a ruleset requirement from GitHub Actions is satisfied by a check run of that app, and requirements record the provider', async () => {
    const out = expectDecision(await evaluate(env, 'p-ok'), 'ready');
    assert.deepEqual(requirements(out), [
      { context: LINUX, provider_id: ACTIONS_APP_ID, source: 'ruleset' },
      { context: WINDOWS, provider_id: ACTIONS_APP_ID, source: 'ruleset' }
    ]);
    assert.deepEqual([...out.required_set.github_required].sort(), [LINUX, WINDOWS], 'github_required stays the list of names');
    assert.equal(out.required_set.integration_ids, undefined, 'integration_ids is replaced by requirements');
    const providers = checkOf(out, LINUX).providers;
    assert.ok(providers, 'each check entry describes its providers');
    assert.ok(JSON.stringify(providers).includes(String(ACTIONS_APP_ID)), JSON.stringify(providers));
  });

  await step('R-1 the slurped form (an array of pages) is accepted: a requirement may be found on any page', async () => {
    const pages = checkRunsPages([providerRun(LINUX, { head })], [providerRun(WINDOWS, { head })]);
    assert.ok(Array.isArray(pages) && pages.length === 2);
    expectDecision(await evaluate(env, 'p-pages', { checkRuns: pages }), 'ready');
    expectDecision(await evaluate(env, 'p-pages-empty-first', { checkRuns: checkRunsPages([], [providerRun(LINUX, { head }), providerRun(WINDOWS, { head })]) }), 'ready');
  });

  await step('R-1 a same-name StatusContext success never satisfies a provider-bound ruleset requirement: check-provider-mismatch', async () => {
    const out = expectDecision(await evaluate(env, 'p-status', { checks: statusOnly, checkRuns: checkRunsPage([]) }), 'unverified');
    for (const name of [LINUX, WINDOWS]) {
      assert.ok(reasonOf(out, 'check-provider-mismatch', name), JSON.stringify(out.reasons));
      assert.equal(checkOf(out, name).satisfied, false);
    }
  });

  await step('R-1 a same-name check run from another app never satisfies it either: check-provider-mismatch', async () => {
    const other = checkRunsPage([providerRun(LINUX, { app: OTHER_APP_ID, head }), providerRun(WINDOWS, { app: OTHER_APP_ID, head })]);
    const both = expectDecision(await evaluate(env, 'p-other-app', { checkRuns: other }), 'unverified');
    assert.ok(reasonOf(both, 'check-provider-mismatch', LINUX) && reasonOf(both, 'check-provider-mismatch', WINDOWS));
    const mixed = expectDecision(await evaluate(env, 'p-mixed-app', { checkRuns: checkRunsPage([providerRun(LINUX, { head }), providerRun(WINDOWS, { app: OTHER_APP_ID, head })]) }), 'unverified');
    assert.ok(reasonOf(mixed, 'check-provider-mismatch', WINDOWS));
    assert.equal(reasonOf(mixed, 'check-provider-mismatch', LINUX), undefined, 'the correctly provided check is not reported');
    assert.equal(checkOf(mixed, LINUX).satisfied, true);
  });

  await step('R-1 check_runs not observed is provider-evidence-missing (unverified); unreadable or invalid is provider-evidence-unreadable', async () => {
    const missing = expectDecision(await evaluate(env, 'p-not-observed', { checkRuns: null }), 'unverified');
    assert.ok(reasonOf(missing, 'provider-evidence-missing'), JSON.stringify(missing.reasons));
    const unreadable = expectDecision(await evaluate(env, 'p-forbidden', { checkRuns: failed(FORBIDDEN_STDERR) }), 'unverified');
    assert.ok(reasonOf(unreadable, 'provider-evidence-unreadable'), JSON.stringify(unreadable.reasons));
    const invalid = expectDecision(await evaluate(env, 'p-invalid', { checkRuns: raw('{"unexpected": true}') }), 'unverified');
    assert.ok(reasonOf(invalid, 'provider-evidence-unreadable'), JSON.stringify(invalid.reasons));
    assert.equal(reasonOf(invalid, 'provider-evidence-missing'), undefined);
  });

  await step('R-1 a matching provider run that fails blocks and one that is pending is pending, whatever the rollup says', async () => {
    const failing = expectDecision(await evaluate(env, 'p-fail', { checkRuns: checkRunsPage([providerRun(LINUX, { head, conclusion: 'failure' }), providerRun(WINDOWS, { head })]) }), 'blocked');
    assert.ok(failing.reasons.some(item => item.effect === 'blocked'), JSON.stringify(failing.reasons));
    const pending = expectDecision(await evaluate(env, 'p-pending', {
      checkRuns: checkRunsPage([providerRun(LINUX, { head, status: 'in_progress' }), providerRun(WINDOWS, { head })]),
      runs: [runEntry({ head, status: 'in_progress' })]
    }), 'pending');
    assert.equal(checkOf(pending, WINDOWS).satisfied, true);
    assert.equal(checkOf(pending, LINUX).satisfied, false);
    // Consistent rollup and check runs: a failing Actions check blocks.
    expectDecision(await evaluate(env, 'p-fail-rollup', { checks: [checkRun(LINUX, { conclusion: 'FAILURE' }), checkRun(WINDOWS)] }), 'blocked');
  });

  await step('R-1 an unrestricted ruleset requirement (integration_id absent or null) keeps today\'s behaviour: a status context satisfies it', async () => {
    for (const [id, integrationId] of [['absent', false], ['null', null]]) {
      const out = expectDecision(await evaluate(env, 'p-any-' + id, { rulesets: rulesWith({ integrationId }), checks: statusOnly, checkRuns: null }), 'ready');
      assert.deepEqual(requirements(out), [
        { context: LINUX, provider_id: null, source: 'ruleset' },
        { context: WINDOWS, provider_id: null, source: 'ruleset' }
      ], id);
    }
  });

  await step('R-1 legacy `contexts` strings and checks with app_id -1 or null are unrestricted; a positive app_id binds (branch shape)', async () => {
    const none = { rulesets: rulesWith({ contexts: null }), checks: statusOnly, checkRuns: null };
    const viaContexts = expectDecision(await evaluate(env, 'p-legacy-contexts', { ...none, branch: legacyBranch({ contexts: [LINUX] }) }), 'ready');
    assert.deepEqual(requirements(viaContexts), [{ context: LINUX, provider_id: null, source: 'legacy' }]);
    for (const [id, appId] of [['minus-one', -1], ['null', null]]) {
      const out = expectDecision(await evaluate(env, 'p-legacy-' + id, { ...none, branch: legacyBranch({ checks: [LINUX], appId }) }), 'ready');
      assert.deepEqual(requirements(out), [{ context: LINUX, provider_id: null, source: 'legacy' }], id);
    }
    const bound = { rulesets: rulesWith({ contexts: null }), branch: legacyBranch({ checks: [LINUX], appId: ACTIONS_APP_ID }) };
    const mismatch = expectDecision(await evaluate(env, 'p-legacy-status', { ...bound, checks: statusOnly, checkRuns: checkRunsPage([]) }), 'unverified');
    assert.ok(reasonOf(mismatch, 'check-provider-mismatch', LINUX), JSON.stringify(mismatch.reasons));
    const ok = expectDecision(await evaluate(env, 'p-legacy-ok', { ...bound }), 'ready');
    assert.deepEqual(requirements(ok), [{ context: LINUX, provider_id: ACTIONS_APP_ID, source: 'legacy' }]);
    const wrongApp = expectDecision(await evaluate(env, 'p-legacy-other-app', { ...bound, checkRuns: checkRunsPage([providerRun(LINUX, { app: OTHER_APP_ID, head }), providerRun(WINDOWS, { head })]) }), 'unverified');
    assert.ok(reasonOf(wrongApp, 'check-provider-mismatch', LINUX));
    expectDecision(await evaluate(env, 'p-legacy-unobserved', { ...bound, checkRuns: null }), 'unverified');
  });

  await step('R-1 the admin protection endpoint keeps app_id per check as well', async () => {
    const noChecks = legacyBranch({ withChecks: false });
    const base = { rulesets: rulesWith({ contexts: null }), branch: noChecks };
    const bound = { ...base, protection: adminProtection({ checks: [LINUX], appId: ACTIONS_APP_ID }) };
    const ok = expectDecision(await evaluate(env, 'p-admin-ok', bound), 'ready');
    assert.deepEqual(requirements(ok), [{ context: LINUX, provider_id: ACTIONS_APP_ID, source: 'legacy' }]);
    const mismatch = expectDecision(await evaluate(env, 'p-admin-status', { ...bound, checks: statusOnly, checkRuns: checkRunsPage([]) }), 'unverified');
    assert.ok(reasonOf(mismatch, 'check-provider-mismatch', LINUX));
    const any = expectDecision(await evaluate(env, 'p-admin-any', { ...base, protection: adminProtection({ checks: [LINUX], appId: null }), checks: statusOnly, checkRuns: null }), 'ready');
    assert.deepEqual(requirements(any), [{ context: LINUX, provider_id: null, source: 'legacy' }]);
  });

  await step('R-1 two requirements for one name must each be satisfied: one bound and one unrestricted, or two different providers', async () => {
    const both = { ...linuxOnly, rulesets: rulesWith({ contexts: [LINUX] }), branch: legacyBranch({ contexts: [LINUX] }) };
    const ok = expectDecision(await evaluate(env, 'p-two-ok', { ...both, checks: [checkRun(LINUX)] }), 'ready');
    assert.deepEqual(requirements(ok), [
      { context: LINUX, provider_id: null, source: 'legacy' },
      { context: LINUX, provider_id: ACTIONS_APP_ID, source: 'ruleset' }
    ].sort((a, b) => (a.context + a.provider_id + a.source).localeCompare(b.context + b.provider_id + b.source)));
    // The unrestricted one is met by the status context, the bound one is not: the check is not ready.
    const onlyStatus = expectDecision(await evaluate(env, 'p-two-status', { ...both, checks: [statusContext(LINUX, 'SUCCESS')], checkRuns: checkRunsPage([]) }), 'unverified');
    assert.ok(reasonOf(onlyStatus, 'check-provider-mismatch', LINUX));
    // Two providers for the same name.
    const twoApps = { ...linuxOnly, rulesets: rulesWith({ contexts: [LINUX] }), branch: legacyBranch({ checks: [LINUX], appId: OTHER_APP_ID }) };
    const one = expectDecision(await evaluate(env, 'p-two-apps-one', { ...twoApps, checks: [checkRun(LINUX)], checkRuns: checkRunsPage([providerRun(LINUX, { head })]) }), 'unverified');
    assert.ok(reasonOf(one, 'check-provider-mismatch', LINUX));
    expectDecision(await evaluate(env, 'p-two-apps-both', { ...twoApps, checks: [checkRun(LINUX)], checkRuns: checkRunsPage([providerRun(LINUX, { head }), providerRun(LINUX, { app: OTHER_APP_ID, head, id: 9001 })]) }), 'ready');
  });

  await step('R-1 fail-closed choices: a matching run that is skipped or neutral is blocked required-check-skipped; an unknown state is check-unverified', async () => {
    for (const conclusion of ['skipped', 'neutral']) {
      const out = expectDecision(await evaluate(env, 'p-run-' + conclusion, { checkRuns: checkRunsPage([providerRun(LINUX, { head, conclusion }), providerRun(WINDOWS, { head })]) }), 'blocked');
      assert.ok(reasonOf(out, 'required-check-skipped', LINUX), `${conclusion}: ${JSON.stringify(out.reasons)}`);
      assert.equal(checkOf(out, LINUX).satisfied, false);
    }
    for (const [id, entry] of [['conclusion', providerRun(LINUX, { head, conclusion: 'something_new' })], ['status', providerRun(LINUX, { head, status: 'parked' })]]) {
      const out = expectDecision(await evaluate(env, 'p-unknown-' + id, { checkRuns: checkRunsPage([entry, providerRun(WINDOWS, { head })]) }), 'unverified');
      assert.ok(reasonOf(out, 'check-unverified', LINUX), `${id}: ${JSON.stringify(out.reasons)}`);
      assert.equal(checkOf(out, LINUX).satisfied, false);
    }
  });

  await step('R-1 fail-closed choice: a same-name rollup CheckRun with no check run on the head is check-provider-mismatch, never satisfied', async () => {
    const out = expectDecision(await evaluate(env, 'p-rollup-only', { checks: [checkRun(LINUX), checkRun(WINDOWS)], checkRuns: checkRunsPage([providerRun(WINDOWS, { head })]) }), 'unverified');
    assert.ok(reasonOf(out, 'check-provider-mismatch', LINUX), JSON.stringify(out.reasons));
    assert.equal(checkOf(out, LINUX).satisfied, false);
    assert.equal(checkOf(out, WINDOWS).satisfied, true);
    // Check runs of an earlier commit never count for the intended head.
    const stale = expectDecision(await evaluate(env, 'p-earlier-sha', { checkRuns: checkRunsPage([providerRun(LINUX, { head: 'c'.repeat(40) }), providerRun(WINDOWS, { head })]) }), 'unverified');
    assert.equal(checkOf(stale, LINUX).satisfied, false);
  });

  await step('F001/m-2 the mismatch message names the provider ID; same-name rollup CheckRuns with no attributed check run are counted separately as unattributed', async () => {
    const rollupOnly = expectDecision(await evaluate(env, 'm2-unattributed', { checks: [checkRun(LINUX), checkRun(WINDOWS)], checkRuns: checkRunsPage([providerRun(WINDOWS, { head })]) }), 'unverified');
    const reason = reasonOf(rollupOnly, 'check-provider-mismatch', LINUX);
    // The message is the check name, then the provider sentence (the coordinator's wording starts at 'no run from provider').
    const sentence = `no run from provider ${ACTIONS_APP_ID} on the head; same-name results from other or unattributed providers do not satisfy it`;
    assert.equal(reason.message, `${LINUX}: ${sentence}`);
    assert.deepEqual(checkOf(rollupOnly, LINUX).providers, { required_ids: [ACTIONS_APP_ID], matched: 0, other: 0, unattributed: 1 });
    assert.deepEqual(checkOf(rollupOnly, WINDOWS).providers, { required_ids: [ACTIONS_APP_ID], matched: 1, other: 0, unattributed: 0 });
    const status = expectDecision(await evaluate(env, 'm2-status', { checks: statusOnly, checkRuns: checkRunsPage([]) }), 'unverified');
    assert.deepEqual(checkOf(status, LINUX).providers, { required_ids: [ACTIONS_APP_ID], matched: 0, other: 1, unattributed: 0 }, 'a status context is another provider, not unattributed');
    assert.equal(reasonOf(status, 'check-provider-mismatch', LINUX).message, `${LINUX}: ${sentence}`);
    const otherApp = expectDecision(await evaluate(env, 'm2-other-app', { checkRuns: checkRunsPage([providerRun(LINUX, { app: OTHER_APP_ID, head }), providerRun(WINDOWS, { head })]) }), 'unverified');
    assert.deepEqual(checkOf(otherApp, LINUX).providers, { required_ids: [ACTIONS_APP_ID], matched: 0, other: 1, unattributed: 0 }, 'the rollup CheckRun is attributed to the other app by check_runs');
  });

  await step('R-1 a legacy checks[] entry with its mirrored contexts string is one bound requirement, not an extra unrestricted one', async () => {
    const mirrored = { rulesets: rulesWith({ contexts: null }), branch: legacyBranch({ checks: [LINUX], contexts: [LINUX], appId: ACTIONS_APP_ID }) };
    const bound = expectDecision(await evaluate(env, 'p-mirrored-ok', mirrored), 'ready');
    assert.deepEqual(requirements(bound), [{ context: LINUX, provider_id: ACTIONS_APP_ID, source: 'legacy' }]);
    const status = expectDecision(await evaluate(env, 'p-mirrored-status', { ...mirrored, checks: statusOnly, checkRuns: checkRunsPage([]) }), 'unverified');
    assert.ok(reasonOf(status, 'check-provider-mismatch', LINUX), 'the mirrored contexts string does not make a status context enough');
    // A context with no checks[] entry stays unrestricted next to a bound one.
    const mixed = expectDecision(await evaluate(env, 'p-mirrored-extra', { ...mirrored, branch: legacyBranch({ checks: [LINUX], contexts: [LINUX, WINDOWS], appId: ACTIONS_APP_ID }) }), 'ready');
    assert.deepEqual(requirements(mixed), [
      { context: LINUX, provider_id: ACTIONS_APP_ID, source: 'legacy' },
      { context: WINDOWS, provider_id: null, source: 'legacy' }
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// F001 R-2: every applicable-workflow result is explicit. A skipped, neutral or unrecognised run is never ready; a valid workflow
// exclusion ({workflow, reason}) covers only skipped and neutral runs and never satisfies a declared or required check.

test('F001/R-2 applicable workflow results: skipped, neutral and unrecognised runs, workflow exclusions and the empty expected_checks case', async t => {
  // The decidable workflow: applicability and check names come from audited decisions (defaultWorkflows() unless a case says otherwise).
  const env = bootstrapEnv(t, { slug: 'ci-workflow-results', decidable: true });
  const step = (title, fn) => t.test(title, fn);
  const head = env.head;
  const emptyExpected = [{ ...defaultWorkflows()[0], expected_checks: [] }];
  const noRequired = { rulesets: rulesWith({ contexts: null }), decisions: inventoryDecisions(emptyExpected) };
  const run = (conclusion, extra = {}) => runEntry({ head, conclusion, ...extra });
  const exclude = (file = WORKFLOW_FILE) => [{ workflow: file, reason: 'the workflow is path-filtered and legitimately skipped for this change' }];
  const invalidAt = (r, pointer, code) => {
    assert.equal(r.status, 2, r.raw);
    assert.equal(r.out.kind, 'kordrun-diagnostics');
    assert.ok(r.out.diagnostics.some(item => String(item.pointer).startsWith(pointer) && item.code === code), `expected ${code} at ${pointer}: ${JSON.stringify(r.out.diagnostics)}`);
  };

  await step('R-2 skipped and neutral runs are unverified (workflow-run-skipped-without-exclusion), with and without emitted checks', async () => {
    for (const conclusion of ['skipped', 'neutral']) {
      for (const [label, checks] of [['no-checks', []], ['checks', successChecks()]]) {
        const out = expectDecision(await evaluate(env, `r2-${conclusion}-${label}`, { ...noRequired, checks, runs: [run(conclusion)] }), 'unverified');
        assert.ok(reasonOf(out, 'workflow-run-skipped-without-exclusion', WORKFLOW_FILE), `${conclusion}/${label}: ${JSON.stringify(out.reasons)}`);
      }
    }
  });

  await step('R-2 an unrecognised conclusion or status is unverified (workflow-run-unrecognized), never ready', async () => {
    for (const [id, entry] of [['conclusion', run('something_new')], ['status', runEntry({ head, status: 'parked', conclusion: '' })]]) {
      for (const [label, checks] of [['no-checks', []], ['checks', successChecks()]]) {
        const out = expectDecision(await evaluate(env, `r2-unknown-${id}-${label}`, { ...noRequired, checks, runs: [entry] }), 'unverified');
        assert.ok(reasonOf(out, 'workflow-run-unrecognized', WORKFLOW_FILE), `${id}/${label}: ${JSON.stringify(out.reasons)}`);
      }
    }
  });

  await step('R-2 a skipped run with an expected check still named expected: the run result is reported and the check is not satisfied by the skip', async () => {
    const out = expectDecision(await evaluate(env, 'r2-expected', { checks: [], runs: [run('skipped')] }), 'unverified');
    assert.ok(reasonOf(out, 'workflow-run-skipped-without-exclusion', WORKFLOW_FILE));
    assert.ok(reasonOf(out, 'check-missing', LINUX), JSON.stringify(out.reasons));
  });

  await step('R-2 a required check pending on the skipped workflow stays non-ready alongside the workflow reason', async () => {
    const out = expectDecision(await evaluate(env, 'r2-required-pending', {
      checks: [checkRun(LINUX, { status: 'IN_PROGRESS' }), checkRun(WINDOWS)], runs: [run('skipped')]
    }), 'unverified');
    assert.ok(reasonOf(out, 'workflow-run-skipped-without-exclusion', WORKFLOW_FILE));
    assert.equal(checkOf(out, LINUX).state, 'in_progress');
    assert.equal(checkOf(out, LINUX).satisfied, false);
  });

  await step('R-2 a valid workflow exclusion covers skipped and neutral runs (ready) but nothing else', async () => {
    for (const conclusion of ['skipped', 'neutral']) {
      for (const [label, checks] of [['no-checks', []], ['checks', successChecks()]]) {
        const out = expectDecision(await evaluate(env, `r2-excluded-${conclusion}-${label}`, { ...noRequired, checks, runs: [run(conclusion)], exclusions: exclude() }), 'ready');
        assert.equal(reasonOf(out, 'workflow-run-skipped-without-exclusion'), undefined);
      }
    }
    // It does not cover an unrecognised run next to a skipped one.
    const unknown = expectDecision(await evaluate(env, 'r2-excluded-plus-unknown', { ...noRequired, checks: [], runs: [run('skipped', { id: 1 }), run('something_new', { id: 2 })], exclusions: exclude() }), 'unverified');
    assert.ok(reasonOf(unknown, 'workflow-run-unrecognized', WORKFLOW_FILE));
    assert.equal(reasonOf(unknown, 'workflow-run-skipped-without-exclusion'), undefined);
    // A failing run is still blocked.
    expectDecision(await evaluate(env, 'r2-excluded-plus-failure', { ...noRequired, checks: [], runs: [run('skipped', { id: 1 }), run('failure', { id: 2 })], exclusions: exclude() }), 'blocked');
  });

  await step('R-2 a workflow exclusion never satisfies a declared or GitHub-required check: it is still missing', async () => {
    const out = expectDecision(await evaluate(env, 'r2-excluded-required', { checks: [], runs: [run('skipped')], exclusions: exclude() }), 'unverified');
    assert.ok(reasonOf(out, 'check-missing', LINUX), JSON.stringify(out.reasons));
    assert.equal(checkOf(out, LINUX).satisfied, false);
    assert.equal(reasonOf(out, 'workflow-run-skipped-without-exclusion'), undefined, 'the skipped run itself is excluded');
  });

  await step('R-2 invalid workflow exclusions are exit 2: not in the inventory, not applicable, no skipped run, or both/neither of check and workflow', async () => {
    const skipped = { ...noRequired, checks: [], runs: [run('skipped')] };
    invalidAt(await evaluate(env, 'r2-bad-unknown', { ...skipped, exclusions: exclude('.github/workflows/other.yml') }), '/exclusions/0', 'exclusion-workflow-not-applicable');
    invalidAt(await evaluate(env, 'r2-bad-not-applicable', {
      ...skipped, decisions: inventoryDecisions([{ ...emptyExpected[0], applicable: false, note: 'path filters exclude this change' }]), exclusions: exclude()
    }), '/exclusions/0', 'exclusion-workflow-not-applicable');
    invalidAt(await evaluate(env, 'r2-bad-no-skipped', { ...noRequired, checks: successChecks(), runs: [run('success')], exclusions: exclude() }), '/exclusions/0', 'exclusion-workflow-not-skipped');
    invalidAt(await evaluate(env, 'r2-bad-only-unknown', { ...noRequired, checks: [], runs: [run('something_new')], exclusions: exclude() }), '/exclusions/0', 'exclusion-workflow-not-skipped');
    invalidAt(await evaluate(env, 'r2-bad-both', { ...skipped, exclusions: [{ workflow: WORKFLOW_FILE, check: LINUX, reason: 'both set' }] }), '/exclusions/0', 'bundle-exclusions');
    invalidAt(await evaluate(env, 'r2-bad-neither', { ...skipped, exclusions: [{ reason: 'nothing named' }] }), '/exclusions/0', 'bundle-exclusions');
    invalidAt(await evaluate(env, 'r2-bad-duplicate', { ...skipped, exclusions: [...exclude(), ...exclude()] }), '/exclusions/1', 'exclusion-duplicate');
    // An unreadable run list cannot prove a skipped run, so a workflow exclusion is refused.
    invalidAt(await evaluate(env, 'r2-bad-unreadable-runs', { ...noRequired, checks: [], runs: failed(FORBIDDEN_STDERR), exclusions: exclude() }), '/exclusions/0', 'exclusion-workflow-not-skipped');
    // The existing check exclusion form is unchanged.
    expectDecision(await evaluate(env, 'r2-check-form', { checks: [...successChecks(), checkRun('Optional (Linux)', { conclusion: 'SKIPPED' })], exclusions: [{ check: 'Optional (Linux)', reason: 'only for Android' }] }), 'ready');
  });

  await step('F001/m-1 runs of a non-applicable workflow (with its note) and of an uninventoried workflow are listed, not-applicable and uninventoried, without gating', async () => {
    const note = 'path filters exclude this change';
    const notApplicable = inventoryDecisions([{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: false, expected_checks: [], note }]);
    const listed = expectDecision(await evaluate(env, 'm1-not-applicable', { decisions: notApplicable, rulesets: rulesWith({ contexts: null }), checks: [], runs: [run('skipped')] }), 'ready');
    assert.equal(listed.inventory.other_runs.length, 1, JSON.stringify(listed.inventory));
    assert.deepEqual({ workflow: listed.inventory.other_runs[0].workflow, file: listed.inventory.other_runs[0].file, disposition: listed.inventory.other_runs[0].disposition, note: listed.inventory.other_runs[0].note, conclusion: listed.inventory.other_runs[0].conclusion },
      { workflow: WORKFLOW_NAME, file: WORKFLOW_FILE, disposition: 'not-applicable', note: 'decision: ' + note, conclusion: 'skipped' });
    assert.equal(listed.reasons.length, 0, 'a non-applicable workflow never gates');
    assert.deepEqual(listed.inventory.decisions, notApplicable, 'the audited decisions are echoed');
    // An unrecognised or failing run of a non-applicable workflow is still only listed.
    expectDecision(await evaluate(env, 'm1-not-applicable-failed', { decisions: notApplicable, rulesets: rulesWith({ contexts: null }), checks: [], runs: [run('failure')] }), 'ready');
    const stranger = expectDecision(await evaluate(env, 'm1-uninventoried', { ...noRequired, checks: [], runs: [run('success', { id: 1 }), runEntry({ head, workflowName: 'Some other workflow', conclusion: 'skipped', id: 2 })] }), 'ready');
    assert.equal(stranger.inventory.other_runs.length, 1, JSON.stringify(stranger.inventory));
    assert.equal(stranger.inventory.other_runs[0].disposition, 'uninventoried');
    assert.equal(stranger.inventory.other_runs[0].workflow, 'Some other workflow');
    assert.equal(stranger.inventory.other_runs[0].file, null);
    assert.equal(stranger.inventory.matched_runs[0].runs.length, 1, 'the applicable workflow lists only its own run');
  });

  await step('R-2 a success run next to a skipped run of the same workflow is still unverified until it is excluded', async () => {
    const mixed = { ...noRequired, checks: successChecks(), runs: [run('success', { id: 1 }), run('skipped', { id: 2 })] };
    const out = expectDecision(await evaluate(env, 'r2-mixed', mixed), 'unverified');
    assert.ok(reasonOf(out, 'workflow-run-skipped-without-exclusion', WORKFLOW_FILE));
    expectDecision(await evaluate(env, 'r2-mixed-excluded', { ...mixed, exclusions: exclude() }), 'ready');
  });

  await step('R-2 an applicable workflow with an empty expected_checks list and only successful runs stays ready (legitimate case)', async () => {
    expectDecision(await evaluate(env, 'r2-empty-success', { ...noRequired, checks: [], runs: [run('success')] }), 'ready');
    expectDecision(await evaluate(env, 'r2-empty-success-checks', { ...noRequired, checks: successChecks(), runs: [run('success')] }), 'ready');
  });

  await step('AC12 a workflow decided not applicable adds no expected checks, but every observed check still counts', async () => {
    const notApplicable = inventoryDecisions([{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: false, expected_checks: [LINUX, WINDOWS], note: 'path filters exclude this change' }]);
    const out = expectDecision((await evaluate(env, 'inv-not-applicable', { decisions: notApplicable, rulesets: rulesWith({ contexts: null }), runs: [] })), 'ready');
    assert.ok(!out.checks.some(item => item.sources.includes('expected')));
    expectDecision((await evaluate(env, 'inv-not-applicable-fail', { decisions: notApplicable, rulesets: rulesWith({ contexts: null }), runs: [], checks: [checkRun(LINUX, { conclusion: 'FAILURE' })] })), 'blocked');
  });

  await step('undeterminable facts without a decision keep readiness unverified (inventory-undeterminable), never ready', async () => {
    const none = expectDecision(await evaluate(env, 'unresolved-all', { decisions: [] }), 'unverified');
    assert.deepEqual(none.inventory.unresolved.map(item => item.fact), ['applicability']);
    assert.ok(reasonOf(none, 'inventory-undeterminable', WORKFLOW_FILE), JSON.stringify(none.reasons));
    const [applicability] = inventoryDecisions();
    const jobOpen = expectDecision(await evaluate(env, 'unresolved-job', { decisions: [applicability] }), 'unverified');
    assert.deepEqual(jobOpen.inventory.unresolved.map(item => item.fact), [DECIDABLE_JOB]);
    assert.equal(jobOpen.inventory.workflows[0].applicable, true);
    const decided = expectDecision(await evaluate(env, 'unresolved-none'), 'ready');
    assert.deepEqual(decided.inventory.unresolved, []);
    assert.deepEqual(decided.inventory.workflows[0].expected_checks, [LINUX, WINDOWS]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Decision C9 (plan/006-decisions.md): the device acceptance status of a version 2 `verify check` output gates readiness.
// failed and blocked-environment are blocked, incomplete is pending; passed, not-applicable and a check output without
// device_status (version 1 evidence) leave the decision as before. The `verification` summary keeps its shape.

/** A version 2 configured project (default branch main, declared check LINUX) with the workflow committed. */
function deviceEnv(t, slug = 'ci-device') {
  // No shared paths are declared: with them, decision C11 would refuse a none or targeted device scope on evidence that has no prior.
  const config = routeConfig({ repository: { default_branch: 'main' }, ci: { required_checks: [LINUX] }, device_acceptance: { shared_paths: [] } });
  // The route fixture's placeholder workflow (a never-neutral file for the route tests) is dropped: its applicability cannot be derived,
  // and the inventory must be decidable from the one real workflow file.
  const files = { ...routeProjectFiles(), [WORKFLOW_FILE]: WORKFLOW_YAML };
  delete files['.github/workflows/ci.yml'];
  const { p, taskPath } = routeProject(t, { config, files, slug, defaultBranch: 'main' });
  return { p, taskPath, head: p.git('rev-parse', 'HEAD') };
}
/** Verification evidence (version 2) carrying `device` (null: no device section), every run bound to the evidence's own snapshot. */
function deviceEvidence(env, name, device) {
  const selected = selectV2(env.p, env.taskPath, decisionsV2(['documents']), { tools: { node: '22.0.0' } });
  assert.equal(selected.status, 0, selected.raw);
  const recorded = recordEvidence(env.p, env.taskPath, selected, { name, device: null, mutate: evidence => {
    if (device === null) return;
    evidence.device = structuredClone(device);
    for (const item of evidence.device.runs) item.fingerprint = evidence.content.fingerprint;
  } });
  return recorded.rel;
}
const deviceCases = runs => targetedDevice({ cases: [deviceCase('c1')], runs });
const offline = (id, extra = {}) => deviceRun(id, [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })],
  { status: 'environment-failure', environment_issue: 'device-offline', ...extra });
const DEVICE_STATUS_CASES = [
  // [device_status, device section, decision, reason code]
  ['failed', deviceCases([deviceRun('R001', [caseResult('c1', 'failed')])]), 'blocked', 'device-failed'],
  ['blocked-environment', deviceCases([offline('R001'), offline('R002', { retry_of: 'R001' }), offline('R003', { retry_of: 'R002' })]), 'blocked', 'device-blocked-environment'],
  ['incomplete', deviceCases([deviceRun('R001', [caseResult('c1', 'intermittent')])]), 'pending', 'device-incomplete'],
  ['passed', targetedDevice(), 'ready', null],
  ['not-applicable', noneDevice(), 'ready', null]
];

test('C9 device acceptance status gates CI readiness: failed and blocked-environment block, incomplete is pending, the rest is unchanged', async t => {
  const env = deviceEnv(t);
  const evaluateWith = (id, verification) => evaluate(env, id, { verification });
  // The settled effects, with the human-readable detail of each reason.
  const detail = { 'device-failed': /device acceptance status is failed/, 'device-blocked-environment': /device acceptance status is blocked-environment/, 'device-incomplete': /device acceptance status is incomplete/ };

  for (const [status, device, decision, code] of DEVICE_STATUS_CASES) {
    await t.test(`device_status ${status} gives ${decision}${code ? ' with ' + code : ' and no device reason'}`, async () => {
      const verification = deviceEvidence(env, `020-device-${status}.json`, device);
      // The evidence itself is accepted by verify check and reports the status under test.
      const checked = checkV2(env.p, env.taskPath, verification);
      assert.equal(checked.out.device_status, status, checked.raw);
      assert.equal(checked.out.verdict, 'passed', 'the command verdict is unchanged: the device status is what gates readiness');
      const out = expectDecision(await evaluateWith('c9-' + status, verification), decision);
      assert.equal(out.verification.status, 'current');
      assert.equal(out.verification.verdict, 'passed');
      if (code) {
        const reason = reasonOf(out, code);
        assert.ok(reason, JSON.stringify(out.reasons));
        assert.match(reason.message, detail[code]);
        assert.equal(reason.area, 'verification');
        assert.equal(reason.effect, decision, 'the reason carries the effect it causes');
        if (code === 'device-blocked-environment') assert.match(reason.message, /environment retry limit is reached; fix the device or emulator environment/);
        // Exactly one device reason.
        assert.equal(out.reasons.filter(item => item.code.startsWith('device-')).length, 1);
      } else {
        assert.deepEqual(out.reasons.filter(item => item.code.startsWith('device-')), [], JSON.stringify(out.reasons));
      }
      // The verification summary has the same members as before C9 (no device member was added).
      assert.deepEqual(Object.keys(out.verification).sort(), ['evidence_path', 'evidence_sha256', 'pending', 'status', 'verdict']);
    });
  }

  await t.test('a version 2 evidence without a device section (device null) reports not-applicable and is ready', async () => {
    const verification = deviceEvidence(env, '021-device-null.json', null);
    const checked = checkV2(env.p, env.taskPath, verification);
    assert.equal(checked.out.device_status, 'not-applicable', checked.raw);
    const out = expectDecision(await evaluateWith('c9-null', verification), 'ready');
    assert.deepEqual(out.reasons.filter(item => item.code.startsWith('device-')), []);
  });

  await t.test('a device reason does not hide a stronger problem: a failed required check with failed device evidence is still blocked with both reasons', async () => {
    const verification = deviceEvidence(env, '022-device-failed-again.json', DEVICE_STATUS_CASES[0][1]);
    const out = expectDecision(await evaluate(env, 'c9-both', { verification, checks: [checkRun(LINUX, { conclusion: 'FAILURE' }), checkRun(WINDOWS)] }), 'blocked');
    assert.ok(reasonOf(out, 'device-failed'), JSON.stringify(out.reasons));
    assert.ok(out.reasons.length >= 2, 'the failing CI check is reported next to the device reason: ' + JSON.stringify(out.reasons));
  });

  await t.test('an incomplete device status next to a pending CI check is pending', async () => {
    const verification = deviceEvidence(env, '023-device-incomplete-again.json', DEVICE_STATUS_CASES[2][1]);
    expectDecision(await evaluate(env, 'c9-pending-ci', { verification, checks: [checkRun(LINUX, { status: 'QUEUED' }), checkRun(WINDOWS)], runs: [runEntry({ head: env.head, status: 'in_progress' })] }), 'pending');
  });
});

test('C9 a check output without device_status (version 1 evidence) behaves exactly as before', async t => {
  const env = await configuredEnv(t, { slug: 'ci-device-v1' });
  const checked = checkV2(env.p, env.taskPath, env.verification);
  assert.equal(Object.hasOwn(checked.out, 'device_status'), false, 'version 1 check output has no device_status: ' + checked.raw);
  const out = expectDecision(await evaluate(env, 'c9-v1'), 'ready');
  assert.deepEqual(out.reasons.filter(item => item.code.startsWith('device-')), []);
  assert.deepEqual(Object.keys(out.verification).sort(), ['evidence_path', 'evidence_sha256', 'pending', 'status', 'verdict']);
  assert.equal(out.verification.status, 'current');
});

// Review minor 7: any present device_status outside not-applicable and passed blocks readiness; an unknown value is device-unknown-status.
// `verify check` cannot print an unknown status, so the consumer's check result is rewritten (fixture option transformCheck) to carry one.
test('C9/minor 7 an unknown device_status value is blocked with device-unknown-status; the known statuses keep their codes', async t => {
  const env = deviceEnv(t, 'ci-device-unknown');
  const verification = deviceEvidence(env, '030-device-passed.json', targetedDevice());
  let counter = 0;
  const withStatus = async value => {
    const written = writeGhCase(env.p, env.taskPath, 'c9-stub-' + (counter += 1), { head: env.head, verification });
    const transformCheck = result => ({ ...result, output: { ...result.output, device_status: value } });
    return ciReadinessIn(env.p, env.taskPath, written.arg, { transformCheck });
  };
  for (const value of ['mystery', 'skipped', 'PASSED']) {
    const out = expectDecision(await withStatus(value), 'blocked');
    const reason = reasonOf(out, 'device-unknown-status');
    assert.ok(reason, JSON.stringify(out.reasons));
    assert.equal(reason.effect, 'blocked');
    assert.equal(reason.area, 'verification');
    assert.ok(reason.message.includes('device acceptance status is'), reason.message);
    assert.ok(!out.reasons.some(item => ['device-failed', 'device-incomplete', 'device-blocked-environment'].includes(item.code)), JSON.stringify(out.reasons));
  }
  // The known values keep their codes and effects; passed and not-applicable stay ready.
  assert.ok(reasonOf(expectDecision(await withStatus('failed'), 'blocked'), 'device-failed'));
  assert.ok(reasonOf(expectDecision(await withStatus('blocked-environment'), 'blocked'), 'device-blocked-environment'));
  assert.ok(reasonOf(expectDecision(await withStatus('incomplete'), 'pending'), 'device-incomplete'));
  for (const value of ['passed', 'not-applicable']) expectDecision(await withStatus(value), 'ready');
  // An absent device_status (version 1 behavior) is unchanged.
  const absent = await ciReadinessIn(env.p, env.taskPath, writeGhCase(env.p, env.taskPath, 'c9-stub-absent', { head: env.head, verification }).arg,
    { transformCheck: result => { const { device_status: removed, ...rest } = result.output; return { ...result, output: rest }; } });
  expectDecision(absent, 'ready');
});
