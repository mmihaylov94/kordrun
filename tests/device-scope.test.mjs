// Device acceptance section (plan revision 005, section 4; acceptance criterion 11 and the device fixtures of criterion 17): every
// check rule has a passing and a failing fixture, device_status takes all five values, and the recorded Task Flows and Planner
// Shortcuts device cases are checked as fixtures. A second part drives `verify check` for device sections in evidence version 2.
// Pure functions are called with synthetic manifests and fixed fingerprints; no device, emulator or tool is ever run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import {
  DEVICE_SCOPES, DEVICE_REASONS, CASE_OUTCOMES, RUN_STATUSES, ENVIRONMENT_ISSUES, DEFAULT_RETRY_LIMIT, deviceShapeDiagnostics, retryChains, checkDevice
} from '../tools/workflow/device-scope.mjs';
import { classifyDelta } from '../tools/workflow/verification-route.mjs';
import {
  FP, hex, caseResult, deviceRun, deviceCase, targetedDevice, noneDevice, reusedCase, reviewedCase, fromEvidence, taskFlowsF001, taskFlowsF002,
  plannerShortcutsF002, manifestOf, withFiles, BASE_FILES, NEUTRAL_PATHS, PROCEDURES, routeProject, decisionsV2, selectV2, checkV2, recordEvidence,
  editEvidence, putFile, evidenceHash, sharedPathsConfig
} from './verification-v2-fixtures.mjs';

const codes = result => result.diagnostics.map(item => item.code);
const SHARED = [{ path: 'shared', kind: 'directory' }, { path: 'build.gradle', kind: 'file' }];
const spec = { neutralPaths: NEUTRAL_PATHS, procedures: PROCEDURES };
const base = manifestOf(BASE_FILES);
const delta = (patch, from = base) => classifyDelta(from, manifestOf(withFiles(BASE_FILES, patch)), spec);
/** checkDevice with the settled defaults; options override. */
// Decision C11: with shared paths declared a `none` or `targeted` scope needs a manifest baseline (a prior delta or a reused case with a delta).
// The default is an unchanged-snapshot baseline so that every other rule is exercised in isolation; the C11 tests pass `priorDelta: null`.
const check = (device, options = {}) => checkDevice(device, { fingerprint: FP, retryLimit: null, sharedPaths: SHARED, priorDelta: delta({}), reusedFrom: () => null, ...options });
/** A none scope that carries a recorded baseline review (decision C12). */
const reviewedNone = () => ({ ...noneDevice(), baseline_review: { reviewer: 'Fixture Reviewer', rationale: 'First round: no earlier evidence exists, and nothing in the change can affect a device.' } });
const mutated = (device, edit) => { const copy = structuredClone(device); edit(copy); return copy; };
const run = (id, outcome, extra = {}) => deviceRun(id, [caseResult('c1', outcome)], extra);
const oneCase = (runs, extra = {}) => targetedDevice({ cases: [deviceCase('c1')], runs, ...extra });

test('AC11 the exported vocabularies are exactly the settled ones', () => {
  assert.deepEqual([...DEVICE_SCOPES], ['none', 'targeted', 'expanded', 'full']);
  assert.deepEqual([...DEVICE_REASONS], ['reproduces-issue', 'covers-changed-behavior', 'shared-behavior-changed', 'evidence-invalidated', 'project-policy', 'user-instruction', 'no-device-impact']);
  assert.deepEqual([...CASE_OUTCOMES], ['passed', 'failed', 'invalid', 'precondition-unmet', 'intermittent', 'not-run']);
  assert.deepEqual([...RUN_STATUSES], ['completed', 'invalid', 'environment-failure']);
  assert.deepEqual([...ENVIRONMENT_ISSUES], ['emulator-unresponsive', 'system-dialog', 'display-state', 'device-offline', 'boot-timeout', 'install-failed', 'host-tooling', 'other']);
  assert.equal(DEFAULT_RETRY_LIMIT, 2);
  for (const list of [DEVICE_SCOPES, DEVICE_REASONS, CASE_OUTCOMES, RUN_STATUSES, ENVIRONMENT_ISSUES]) assert.ok(Object.isFrozen(list));
});

// ---------------------------------------------------------------------------------------------------------------
// device.shape

test('AC11 device.shape: null and the fixtures are valid; every malformed member is reported with its pointer', () => {
  for (const device of [null, noneDevice(), targetedDevice(), taskFlowsF002(), plannerShortcutsF002(), taskFlowsF001().device]) assert.deepEqual(deviceShapeDiagnostics(device), []);
  const bad = [
    ['/device', d => { d.surprise = 1; }],
    ['/device', d => { delete d.runs; }],
    ['/device/scope', d => { d.scope = 'huge'; }],
    ['/device/reason_codes', d => { d.reason_codes = []; }],
    ['/device/reason_codes', d => { d.reason_codes = ['made-up']; }],
    ['/device/reason_codes', d => { d.reason_codes = ['project-policy', 'project-policy']; }],
    ['/device/reason', d => { d.reason = ' '; }],
    ['/device/reason', d => { d.reason = 'x'.repeat(2001); }],
    ['/device/policy_note', d => { d.policy_note = ''; }],
    ['/device/cases/0/purpose', d => { d.cases[0].purpose = 'curiosity'; }],
    ['/device/cases/0/id', d => { d.cases[0].id = 'x'.repeat(401); }],
    ['/device/cases/0', d => { d.cases[0].extra = 1; }],
    ['/device/runs/0/run_id', d => { d.runs[0].run_id = 'R1'; }],
    ['/device/runs/0/fingerprint', d => { d.runs[0].fingerprint = 'abc'; }],
    ['/device/runs/0/status', d => { d.runs[0].status = 'weird'; }],
    ['/device/runs/0/environment_issue', d => { d.runs[0].environment_issue = 'cosmic-rays'; }],
    ['/device/runs/0/retry_of', d => { d.runs[0].retry_of = 'first'; }],
    ['/device/runs/0/device_label', d => { d.runs[0].device_label = ''; }],
    ['/device/runs/0/results/0/case_id', d => { d.runs[0].results[0].case_id = 'unlisted'; }],
    ['/device/runs/0/results/0/outcome', d => { d.runs[0].results[0].outcome = 'meh'; }],
    ['/device/runs/0/results/0/counts', d => { d.runs[0].results[0].counts = { tests: -1, failures: 0, errors: 0, skipped: 0 }; }],
    ['/device/runs/0/results/0/counts', d => { d.runs[0].results[0].counts = { tests: 1 }; }],
    ['/device/runs/0/results/0/evidence_path', d => { d.runs[0].results[0].evidence_path = '/abs/shot.png'; }],
    ['/device/runs/0/results/0/evidence_path', d => { d.runs[0].results[0].evidence_path = '../shot.png'; }]
  ];
  for (const [pointer, edit] of bad) {
    const found = deviceShapeDiagnostics(mutated(targetedDevice(), edit));
    assert.ok(found.length > 0 && found.every(item => item.code === 'device.shape'), pointer);
    assert.ok(found.some(item => item.pointer === pointer), `${pointer} in ${JSON.stringify(found.map(item => item.pointer))}`);
  }
  assert.ok(deviceShapeDiagnostics(mutated(targetedDevice(), d => { d.cases.push(deviceCase('ReproTest.crashOnRotate')); })).some(item => item.pointer === '/device/cases/1/id'), 'duplicate case IDs');
  assert.ok(deviceShapeDiagnostics(mutated(targetedDevice(), d => { d.runs.push(deviceRun('R001', [])); })).some(item => item.pointer === '/device/runs/1/run_id'), 'duplicate run IDs');
  for (const value of [undefined, 5, 'none', []]) assert.ok(deviceShapeDiagnostics(value).length > 0, String(value));
  // reused cases
  const reused = (edit) => deviceShapeDiagnostics(mutated(targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json')] }), d => edit(d.reused_cases[0])));
  assert.deepEqual(reused(() => {}), []);
  assert.ok(reused(r => { r.from = 'notes.md'; }).some(item => item.pointer === '/device/reused_cases/0/from'));
  assert.ok(reused(r => { r.basis = 'guess'; }).some(item => item.pointer === '/device/reused_cases/0/basis'));
  assert.ok(reused(r => { r.delta = { neutral: [] }; }).some(item => item.pointer === '/device/reused_cases/0/delta'));
  assert.ok(reused(r => { r.reviewer = 5; }).some(item => item.pointer === '/device/reused_cases/0/reviewer'));
});

test('AC11 a shape error stops the check: diagnostics are device.shape only and the status is null', () => {
  const result = check(mutated(targetedDevice(), d => { d.scope = 'huge'; }));
  assert.deepEqual([...new Set(codes(result))], ['device.shape']);
  assert.equal(result.status, null);
});

// ---------------------------------------------------------------------------------------------------------------
// The check rules

test('AC11 device.none-with-cases: a none scope has no cases, reused cases or runs', () => {
  const ok = check(noneDevice());
  assert.deepEqual(ok.diagnostics, []);
  assert.equal(ok.status, 'not-applicable');
  assert.ok(codes(check({ ...noneDevice(), cases: [deviceCase('c1')] })).includes('device.none-with-cases'));
  assert.ok(codes(check({ ...noneDevice(), runs: [deviceRun('R001', [])] })).includes('device.none-with-cases'));
  assert.ok(codes(check({ ...noneDevice(), reused_cases: [reviewedCase('c1')] })).includes('device.none-with-cases'));
});

test('AC11 device.targeted-needs-case: a reproduction or changed-behavior case is required', () => {
  const only = purpose => targetedDevice({ cases: [deviceCase('c1', purpose)], runs: [run('R001', 'passed')] });
  for (const purpose of ['reproduction', 'changed-behavior']) assert.deepEqual(check(only(purpose)).diagnostics, [], purpose);
  for (const purpose of ['regression', 'policy']) assert.ok(codes(check(only(purpose))).includes('device.targeted-needs-case'), purpose);
  assert.ok(codes(check(targetedDevice({ cases: [], runs: [] }))).includes('device.targeted-needs-case'));
  // Other scopes are not subject to the rule.
  assert.deepEqual(check(only('regression') && { ...only('regression'), scope: 'expanded' }).diagnostics, []);
});

test('AC11 device.expansion-required: a none or targeted scope cannot stand when the change since the prior touched shared paths', () => {
  const touching = delta({ 'shared/core.kt': 'core changed\n' });
  const gradle = delta({ 'build.gradle': 'new\n', 'src/app.kt': 'x\n' }, manifestOf(withFiles(BASE_FILES, { 'build.gradle': 'old\n' })));
  const elsewhere = delta({ 'src/app.kt': 'changed\n' });
  const device = targetedDevice();
  assert.ok(codes(check(device, { priorDelta: touching })).includes('device.expansion-required'));
  assert.ok(codes(check(device, { priorDelta: gradle })).includes('device.expansion-required'), 'a file entry matches exactly');
  assert.ok(codes(check({ ...noneDevice(), scope: 'none' }, { priorDelta: touching })).includes('device.expansion-required'));
  assert.deepEqual(check(device, { priorDelta: elsewhere }).diagnostics, [], 'a change outside the shared paths is fine');
  // Without a baseline (decision C11) the rule cannot be checked at all: see device.expansion-unverifiable below.
  assert.deepEqual(check(device, { priorDelta: null, sharedPaths: [] }).diagnostics, [], 'no shared paths declared, so no baseline is needed');
  assert.deepEqual(check(device, { priorDelta: touching, sharedPaths: [] }).diagnostics, [], 'no shared paths declared');
  for (const scope of ['expanded', 'full']) assert.deepEqual(check({ ...device, scope }, { priorDelta: touching }).diagnostics, [], scope);
  // The same rule applies to the manifest of a reused case's source.
  const reused = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: [], affecting: ['shared/core.kt'] }, basis: 'reviewed', reviewer: 'R', rationale: 'ok' })] });
  const reusedFrom = () => ({ evidence: fromEvidence(['other']), manifest: base, delta: touching });
  assert.ok(codes(check(reused, { reusedFrom })).includes('device.expansion-required'));
  assert.deepEqual(check({ ...reused, scope: 'expanded' }, { reusedFrom }).diagnostics.filter(item => item.code === 'device.expansion-required'), []);
});

// Repair round 1: decision C11 and the minor findings of the review.

test('C11 device.expansion-unverifiable: a none or targeted scope with declared shared paths and no manifest baseline is refused; an expanded or full scope, no shared paths, or a baseline are accepted', () => {
  const targeted = targetedDevice();
  const refused = check(targeted, { priorDelta: null });
  assert.ok(codes(refused).includes('device.expansion-unverifiable'), JSON.stringify(refused.diagnostics));
  assert.equal(refused.status, null);
  const item = refused.diagnostics.find(entry => entry.code === 'device.expansion-unverifiable');
  assert.equal(item.pointer, '/device/scope');
  assert.match(item.message, /prior/i, 'the message names the remedy: a broader scope or --prior');
  assert.match(item.message, /expanded|full|broader/i);
  assert.ok(codes(check(noneDevice(), { priorDelta: null })).includes('device.expansion-unverifiable'), 'a none scope is also refused');
  // Expanded and full scopes do not depend on the baseline.
  for (const scope of ['expanded', 'full']) assert.deepEqual(check({ ...targeted, scope }, { priorDelta: null }).diagnostics, [], scope);
  // No shared paths declared: nothing to verify, so no baseline is needed.
  assert.deepEqual(check(targeted, { priorDelta: null, sharedPaths: [] }).diagnostics, []);
  assert.deepEqual(check(noneDevice(), { priorDelta: null, sharedPaths: [] }).diagnostics, []);
  // A baseline supplied by the prior (even an unchanged snapshot) or by a reused case's delta is enough.
  assert.deepEqual(check(targeted, { priorDelta: delta({}) }).diagnostics, []);
  assert.deepEqual(check(targeted, { priorDelta: delta({ 'src/app.kt': 'x\n' }) }).diagnostics, [], 'a change outside the shared paths');
  const reused = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: [], affecting: [] }, basis: 'reviewed', reviewer: 'R', rationale: 'ok' })] });
  const reusedFrom = () => ({ evidence: fromEvidence(['other']), manifest: base, delta: delta({}) });
  assert.deepEqual(check(reused, { priorDelta: null, reusedFrom }).diagnostics, [], 'a reused case with an inspectable source supplies a baseline');
  // A reused case whose source cannot be inspected supplies none.
  assert.ok(codes(check(reused, { priorDelta: null, reusedFrom: () => null })).includes('device.expansion-unverifiable'));
  // The existing expansion rule still wins when a baseline shows shared paths touched.
  assert.ok(codes(check(targeted, { priorDelta: delta({ 'shared/core.kt': 'changed\n' }) })).includes('device.expansion-required'));
  assert.ok(!codes(check(targeted, { priorDelta: delta({ 'shared/core.kt': 'changed\n' }) })).includes('device.expansion-unverifiable'));
});

// Repair round 2: decision C12 (re-review N1).

const REVIEW = { reviewer: 'Fixture Reviewer', rationale: 'No earlier evidence exists and the change cannot affect a device.' };
const withReview = (device, review = REVIEW) => ({ ...device, baseline_review: review });
const touching = () => delta({ 'shared/core.kt': 'core changed\n' });

test('C12 device: null with shared paths declared is evaluated as a none scope: expansion-required when the baseline touches a shared path', () => {
  for (const priorDelta of [touching(), delta({ 'build.gradle': 'new\n' }, manifestOf(withFiles(BASE_FILES, { 'build.gradle': 'old\n' })))]) {
    const result = check(null, { priorDelta });
    assert.ok(codes(result).includes('device.expansion-required'), JSON.stringify(result.diagnostics));
    assert.equal(result.status, null, 'the evidence is invalid');
    assert.equal(result.diagnostics.find(item => item.code === 'device.expansion-required').pointer, '/device');
    assert.ok(!codes(result).includes('device.expansion-unverifiable'), 'a baseline exists, so it is not unverifiable');
  }
});

test('C12 device: null with shared paths declared and no baseline is device.expansion-unverifiable', () => {
  const result = check(null, { priorDelta: null });
  assert.deepEqual(codes(result), ['device.expansion-unverifiable'], JSON.stringify(result.diagnostics));
  assert.equal(result.status, null);
  assert.equal(result.diagnostics[0].pointer, '/device');
  assert.match(result.diagnostics[0].message, /prior|baseline|review/i);
});

test('C12 device: null with a baseline that does not touch a shared path is not-applicable; with no shared paths it is not-applicable whatever the baseline', () => {
  for (const priorDelta of [delta({}), delta({ 'src/app.kt': 'changed\n' }), delta({ 'docs/GUIDE.md': 'changed\n' })]) {
    const result = check(null, { priorDelta });
    assert.deepEqual(result.diagnostics, [], JSON.stringify(priorDelta.entries));
    assert.equal(result.status, 'not-applicable');
  }
  // Without declared shared paths nothing changes from before: no baseline, a touching baseline and an unchanged one are all fine.
  for (const priorDelta of [null, touching(), delta({})]) {
    const result = check(null, { priorDelta, sharedPaths: [] });
    assert.deepEqual(result.diagnostics, [], 'no shared paths declared');
    assert.equal(result.status, 'not-applicable');
  }
});

test('C12 baseline_review: a none or targeted scope with no baseline is accepted; it never overrides expansion-required', () => {
  const targeted = targetedDevice();
  // Accepted without a baseline: no diagnostics and the scope's own status.
  const reviewedTargeted = check(withReview(targeted), { priorDelta: null });
  assert.deepEqual(reviewedTargeted.diagnostics, [], JSON.stringify(reviewedTargeted.diagnostics));
  assert.equal(reviewedTargeted.status, 'passed');
  const reviewedNoneResult = check(withReview(noneDevice()), { priorDelta: null });
  assert.deepEqual(reviewedNoneResult.diagnostics, []);
  assert.equal(reviewedNoneResult.status, 'not-applicable');
  // The same sections without the review are refused (decision C11); a null review key is the same as an absent one.
  assert.ok(codes(check(targeted, { priorDelta: null })).includes('device.expansion-unverifiable'));
  assert.ok(codes(check(noneDevice(), { priorDelta: null })).includes('device.expansion-unverifiable'));
  assert.ok(codes(check({ ...targeted, baseline_review: null }, { priorDelta: null })).includes('device.expansion-unverifiable'));
  // A review never overrides an observed shared-path change.
  for (const device of [withReview(targeted), withReview(noneDevice())]) {
    const result = check(device, { priorDelta: touching() });
    assert.ok(codes(result).includes('device.expansion-required'), JSON.stringify(result.diagnostics));
    assert.equal(result.status, null);
  }
  // ... including a change seen only through a reused case's source.
  const reused = withReview(targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: [], affecting: ['shared/core.kt'] }, basis: 'reviewed', reviewer: 'R', rationale: 'ok' })] }));
  const reusedFrom = () => ({ evidence: fromEvidence(['other']), manifest: base, delta: touching() });
  assert.ok(codes(check(reused, { priorDelta: null, reusedFrom })).includes('device.expansion-required'));
  // A review on an expanded or full scope is allowed and has no effect.
  for (const scope of ['expanded', 'full']) {
    const result = check(withReview({ ...targeted, scope }), { priorDelta: null });
    assert.deepEqual(result.diagnostics, [], scope);
    assert.equal(result.status, 'passed', scope);
    assert.deepEqual(check(withReview({ ...targeted, scope }), { priorDelta: touching() }).diagnostics, [], scope + ': expanded scopes never needed the review');
  }
  // With no shared paths declared the review is unnecessary and harmless.
  assert.deepEqual(check(withReview(targeted), { priorDelta: null, sharedPaths: [] }).diagnostics, []);
});

test('C12 baseline_review shape: absent or null is fine; anything else must be exactly {reviewer, rationale} (device.shape)', () => {
  const shapeOf = review => deviceShapeDiagnostics({ ...targetedDevice(), baseline_review: review }).map(item => item.code);
  assert.deepEqual(deviceShapeDiagnostics(targetedDevice()), [], 'absent');
  assert.deepEqual(shapeOf(null), [], 'null');
  assert.deepEqual(shapeOf(REVIEW), []);
  assert.deepEqual(shapeOf({ reviewer: 'x'.repeat(200), rationale: 'y'.repeat(2000) }), [], 'the length limits are 200 and 2000');
  const malformed = [
    ['a string', 'reviewed'], ['a number', 1], ['an array', []], ['an empty object', {}], ['no rationale', { reviewer: 'R' }], ['no reviewer', { rationale: 'ok' }],
    ['an extra member', { ...REVIEW, extra: 1 }], ['a number reviewer', { reviewer: 7, rationale: 'ok' }], ['a null rationale', { reviewer: 'R', rationale: null }],
    ['a reviewer over 200 characters', { reviewer: 'x'.repeat(201), rationale: 'ok' }], ['a rationale over 2000 characters', { reviewer: 'R', rationale: 'y'.repeat(2001) }]
  ];
  for (const [what, review] of malformed) assert.ok(shapeOf(review).includes('device.shape'), what);
  // checkDevice reports the shape diagnostic and gives no status.
  const result = check({ ...targetedDevice(), baseline_review: { reviewer: 'R' } }, { priorDelta: null });
  assert.ok(codes(result).includes('device.shape'));
  assert.equal(result.status, null);
  // An empty text never counts as a review: it is a shape error or the baseline stays unverifiable.
  for (const empty of [{ reviewer: '', rationale: 'ok' }, { reviewer: 'R', rationale: '' }]) {
    const emptyResult = check({ ...targetedDevice(), baseline_review: empty }, { priorDelta: null });
    assert.ok(codes(emptyResult).includes('device.shape') || codes(emptyResult).includes('device.expansion-unverifiable'), JSON.stringify(empty));
    assert.equal(emptyResult.status, null);
  }
});

test('review minor 1 device.scope-needs-case: an expanded or full scope needs at least one case', () => {
  for (const scope of ['expanded', 'full']) {
    const empty = targetedDevice({ scope, cases: [], runs: [] });
    const result = check(empty);
    assert.ok(codes(result).includes('device.scope-needs-case'), scope + ' ' + JSON.stringify(result.diagnostics));
    assert.equal(result.diagnostics.find(entry => entry.code === 'device.scope-needs-case').pointer, '/device/cases');
    assert.equal(result.status, null);
    // Any case satisfies it, whatever its purpose.
    const regression = targetedDevice({ scope, cases: [deviceCase('c1', 'regression')], runs: [run('R001', 'passed')] });
    assert.deepEqual(check(regression).diagnostics, [], scope);
  }
  // Not a rule of the other scopes: none has its own rule and targeted has targeted-needs-case.
  assert.ok(!codes(check(noneDevice())).includes('device.scope-needs-case'));
  assert.ok(!codes(check(targetedDevice({ cases: [], runs: [] }))).includes('device.scope-needs-case'));
});

test('review minor 2 blocked-environment uses the same environment-affected predicate as retry counting (completed runs with invalid results count)', () => {
  const invalidResults = (id, extra = {}) => deviceRun(id, [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })], extra);
  const chain = oneCase([invalidResults('R001'), invalidResults('R002', { retry_of: 'R001' }), invalidResults('R003', { retry_of: 'R002' })]);
  const blocked = check(chain, { retryLimit: 2 });
  assert.deepEqual(blocked.diagnostics, [], 'two retries are within the limit of two');
  assert.equal(blocked.status, 'blocked-environment', 'the last run is environment-affected and the limit is reached');
  // The default limit is 2 as well.
  assert.equal(check(chain).status, 'blocked-environment');
  // A larger limit leaves the chain open: not blocked, the case has no valid outcome.
  assert.equal(check(chain, { retryLimit: 3 }).status, 'incomplete');
  // A valid last run clears it, whatever the earlier runs were.
  const cleared = oneCase([invalidResults('R001'), invalidResults('R002', { retry_of: 'R001' }), run('R003', 'passed', { retry_of: 'R002' })]);
  assert.equal(check(cleared, { retryLimit: 2 }).status, 'passed');
  // The same chain written with environment-failure runs is blocked as before.
  const failures = oneCase(['R001', 'R002', 'R003'].map((id, index) => invalidResults(id, { status: 'environment-failure', environment_issue: 'device-offline', ...(index ? { retry_of: 'R00' + index } : {}) })));
  assert.equal(check(failures, { retryLimit: 2 }).status, 'blocked-environment');
});

test('review nit: an environment issue on a case result is allowed only with an invalid or precondition-unmet outcome (device.shape)', () => {
  for (const outcome of ['failed', 'passed', 'intermittent', 'not-run']) {
    const device = oneCase([deviceRun('R001', [caseResult('c1', outcome, { environment_issue: 'device-offline' })])]);
    const result = check(device);
    assert.ok(codes(result).includes('device.shape'), outcome + ' ' + JSON.stringify(result.diagnostics));
    assert.equal(result.status, null, outcome);
    assert.equal(deviceShapeDiagnostics(device).some(entry => entry.code === 'device.shape'), true, outcome);
  }
  for (const outcome of ['invalid', 'precondition-unmet']) {
    const device = oneCase([deviceRun('R001', [caseResult('c1', outcome, { environment_issue: 'device-offline', counts: null })])]);
    assert.ok(!codes(check(device)).includes('device.shape'), outcome + ' ' + JSON.stringify(check(device).diagnostics));
  }
});

test('AC11 device.reuse-needs-review: an uninspectable source needs a reviewed reuse with reviewer and rationale', () => {
  const none = () => null;
  const automatic = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json')] });
  assert.ok(codes(check(automatic, { reusedFrom: none })).includes('device.reuse-needs-review'));
  assert.deepEqual(check(targetedDevice({ reused_cases: [reviewedCase('other')] }), { reusedFrom: none }).diagnostics, []);
  const noReviewer = targetedDevice({ reused_cases: [reviewedCase('other')] });
  noReviewer.reused_cases[0].reviewer = null;
  assert.ok(codes(check(noReviewer, { reusedFrom: none })).includes('device.reuse-needs-review'));
  const noRationale = targetedDevice({ reused_cases: [reviewedCase('other')] });
  noRationale.reused_cases[0].rationale = null;
  assert.ok(codes(check(noRationale, { reusedFrom: none })).includes('device.reuse-needs-review'));
});

test('AC11 device.reuse-automatic-not-neutral: the recomputed delta must be neutral-only and equal the recorded one', () => {
  const neutral = delta({ 'docs/GUIDE.md': '# Changed\n' });
  const affecting = delta({ 'src/app.kt': 'changed\n' });
  const from = changeDelta => () => ({ evidence: fromEvidence(['other']), manifest: base, delta: changeDelta });
  const recorded = { neutral: [...neutral.neutral], affecting: [...neutral.affecting] };
  const device = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: recorded })] });
  assert.deepEqual(check(device, { reusedFrom: from(neutral) }).diagnostics, []);
  assert.ok(codes(check(device, { reusedFrom: from(affecting) })).includes('device.reuse-automatic-not-neutral'));
  const wrong = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: ['docs/OTHER.md'], affecting: [] } })] });
  assert.ok(codes(check(wrong, { reusedFrom: from(neutral) })).includes('device.reuse-automatic-not-neutral'));
  const none = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: null })] });
  assert.ok(codes(check(none, { reusedFrom: from(neutral) })).includes('device.reuse-automatic-not-neutral'), 'an automatic reuse records its delta');
  // A reviewed reuse may span an affecting change.
  const reviewed = targetedDevice({ reused_cases: [reviewedCase('other')] });
  assert.deepEqual(check(reviewed, { reusedFrom: from(affecting) }).diagnostics.filter(item => item.code === 'device.reuse-automatic-not-neutral'), []);
});

test('AC11 device.reuse-case-unknown: the version 2 source needs a passed last outcome for the case', () => {
  const neutral = delta({ 'docs/GUIDE.md': '# Changed\n' });
  const reused = targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: [...neutral.neutral], affecting: [] } })] });
  const source = evidence => () => ({ evidence, manifest: base, delta: neutral });
  assert.deepEqual(check(reused, { reusedFrom: source(fromEvidence(['other'])) }).diagnostics, []);
  assert.ok(codes(check(reused, { reusedFrom: source(fromEvidence(['unrelated'])) })).includes('device.reuse-case-unknown'));
  for (const outcome of ['failed', 'intermittent', 'not-run', 'precondition-unmet']) {
    assert.ok(codes(check(reused, { reusedFrom: source(fromEvidence(['other'], outcome)) })).includes('device.reuse-case-unknown'), outcome);
  }
  assert.ok(codes(check(reused, { reusedFrom: source({ schema_version: 2, device: null }) })).includes('device.reuse-case-unknown'));
  // The last outcome counts: a pass after an earlier failure is a pass.
  const reran = { schema_version: 2, device: { scope: 'targeted', runs: [deviceRun('R001', [caseResult('other', 'failed')]), deviceRun('R002', [caseResult('other', 'passed')])] } };
  assert.deepEqual(check(reused, { reusedFrom: source(reran) }).diagnostics, []);
});

test('AC11 device.environment-issue-required: invalid runs and invalid results name an issue; "other" needs a note', () => {
  const invalidRun = extra => oneCase([run('R001', 'invalid', { status: 'invalid', ...extra })]);
  assert.ok(codes(check(invalidRun({ environment_issue: null }))).includes('device.environment-issue-required'));
  assert.ok(codes(check(oneCase([run('R001', 'passed', { status: 'environment-failure' })]))).includes('device.environment-issue-required'));
  const resultOnly = oneCase([deviceRun('R001', [caseResult('c1', 'invalid', { environment_issue: null })])]);
  assert.ok(codes(check(resultOnly)).includes('device.environment-issue-required'));
  const named = invalidRun({ environment_issue: 'system-dialog' });
  named.runs[0].results[0].environment_issue = 'system-dialog';
  assert.ok(!codes(check(named)).includes('device.environment-issue-required'));
  const other = invalidRun({ environment_issue: 'other', note: null });
  other.runs[0].results[0].environment_issue = 'other';
  assert.ok(codes(check(other)).includes('device.environment-issue-required'), 'other without a note');
  const withNote = invalidRun({ environment_issue: 'other', note: 'The emulator froze after boot.' });
  withNote.runs[0].results[0].environment_issue = 'other';
  assert.ok(!codes(check(withNote)).includes('device.environment-issue-required'));
  for (const issue of ENVIRONMENT_ISSUES.filter(item => item !== 'other')) {
    const device = invalidRun({ environment_issue: issue });
    device.runs[0].results[0].environment_issue = issue;
    assert.ok(!codes(check(device)).includes('device.environment-issue-required'), issue);
  }
});

test('AC11 device.retry-unknown: retry_of names an earlier run', () => {
  const retry = retryOf => oneCase([run('R001', 'passed'), run('R002', 'passed', { retry_of: retryOf })]);
  assert.deepEqual(check(retry('R001')).diagnostics.filter(item => item.code === 'device.retry-unknown'), []);
  assert.ok(codes(check(retry('R009'))).includes('device.retry-unknown'), 'missing');
  assert.ok(codes(check(retry('R002'))).includes('device.retry-unknown'), 'itself');
  const later = oneCase([run('R001', 'passed', { retry_of: 'R002' }), run('R002', 'passed')]);
  assert.ok(codes(check(later)).includes('device.retry-unknown'), 'a later run');
});

test('AC11 device.retry-limit-exceeded: retries after environment-affected runs are limited (default 2, project value 0 to 3)', () => {
  const chain = length => oneCase(Array.from({ length }, (_, index) => {
    const last = index === length - 1;
    const id = 'R' + String(index + 1).padStart(3, '0');
    const extra = index === 0 ? {} : { retry_of: 'R' + String(index).padStart(3, '0') };
    return last ? run(id, 'passed', extra) : deviceRun(id, [caseResult('c1', 'invalid', { environment_issue: 'display-state', counts: null })], { status: 'invalid', environment_issue: 'display-state', ...extra });
  }));
  assert.deepEqual(check(chain(3)).diagnostics, [], 'two retries are within the default limit');
  assert.ok(codes(check(chain(4))).includes('device.retry-limit-exceeded'), 'three retries exceed the default');
  assert.deepEqual(check(chain(4), { retryLimit: 3 }).diagnostics, [], 'a project limit of 3');
  assert.ok(codes(check(chain(5), { retryLimit: 3 })).includes('device.retry-limit-exceeded'));
  assert.ok(codes(check(chain(3), { retryLimit: 1 })).includes('device.retry-limit-exceeded'));
  assert.ok(codes(check(chain(2), { retryLimit: 0 })).includes('device.retry-limit-exceeded'), 'limit 0 allows no retry');
  assert.deepEqual(check(chain(1), { retryLimit: 0 }).diagnostics, []);
  // Retries of completed, valid runs are not environment retries.
  const rerun = oneCase([run('R001', 'passed'), run('R002', 'passed', { retry_of: 'R001' }), run('R003', 'passed', { retry_of: 'R002' }), run('R004', 'passed', { retry_of: 'R003' })]);
  assert.deepEqual(check(rerun).diagnostics, []);
});

test('AC11 device.run-fingerprint: runs use the build of this snapshot', () => {
  assert.deepEqual(check(targetedDevice()).diagnostics, []);
  const stale = oneCase([run('R001', 'passed', { fingerprint: hex('b') })]);
  const result = check(stale);
  assert.ok(codes(result).includes('device.run-fingerprint'));
  assert.equal(result.diagnostics.find(item => item.code === 'device.run-fingerprint').pointer, '/device/runs/0/fingerprint');
  assert.deepEqual(check(stale, { fingerprint: hex('b') }).diagnostics, []);
});

// ---------------------------------------------------------------------------------------------------------------
// device_status: all five values

test('AC11 device_status takes all five values', () => {
  const statusOf = (device, options) => check(device, options).status;
  assert.equal(statusOf(null), 'not-applicable');
  assert.equal(statusOf(noneDevice()), 'not-applicable');
  assert.equal(statusOf(oneCase([run('R001', 'passed')])), 'passed');
  assert.equal(statusOf(oneCase([run('R001', 'failed')])), 'failed');
  for (const outcome of ['intermittent', 'precondition-unmet', 'not-run']) assert.equal(statusOf(oneCase([run('R001', outcome)])), 'incomplete', outcome);
  assert.equal(statusOf(oneCase([])), 'incomplete', 'a selected case with no valid result');
  // blocked-environment: the last run of a chain is an environment failure and the chain reached the retry limit.
  const failure = (id, extra = {}) => deviceRun(id, [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })], { status: 'environment-failure', environment_issue: 'device-offline', ...extra });
  const blocked = oneCase([failure('R001'), failure('R002', { retry_of: 'R001' }), failure('R003', { retry_of: 'R002' })]);
  assert.equal(statusOf(blocked), 'blocked-environment');
  assert.equal(statusOf(oneCase([failure('R001'), failure('R002', { retry_of: 'R001' })])), 'incomplete', 'one retry used of two: not blocked yet, the case has no valid result');
  assert.equal(statusOf(oneCase([failure('R001'), failure('R002', { retry_of: 'R001' }), run('R003', 'passed', { retry_of: 'R002' })])), 'passed', 'a completed final run ends the block');
  assert.equal(statusOf(blocked, { retryLimit: 3 }), 'incomplete', 'with a limit of 3 the third failure has used two of three retries');
});

test('AC11 intermittent never counts as passed; the last valid outcome of a case wins; invalid results are ignored', () => {
  const rerun = oneCase([run('R001', 'intermittent'), run('R002', 'passed', { retry_of: 'R001' })]);
  assert.equal(check(rerun).status, 'passed', 'a later valid pass replaces the earlier outcome');
  const flaky = oneCase([run('R001', 'passed'), run('R002', 'intermittent', { retry_of: 'R001' })]);
  assert.equal(check(flaky).status, 'incomplete', 'a later intermittent outcome replaces the earlier pass');
  const invalidLater = oneCase([run('R001', 'passed'), deviceRun('R002', [caseResult('c1', 'invalid', { environment_issue: 'display-state', counts: null })], { retry_of: 'R001' })]);
  assert.equal(check(invalidLater).status, 'passed', 'an invalid result does not count as an outcome');
  const reused = targetedDevice({ cases: [deviceCase('c1'), deviceCase('c2', 'regression')], reused_cases: [reviewedCase('c2')], runs: [run('R001', 'passed')] });
  assert.equal(check(reused).status, 'passed', 'a reviewed reused case counts as passed');
  const failedReusedAnyway = targetedDevice({ cases: [deviceCase('c1')], runs: [run('R001', 'failed')] });
  assert.equal(check(failedReusedAnyway).status, 'failed');
});

test('AC11 retryChains groups runs into chains walking retry_of back to the first run', () => {
  const runs = [run('R001', 'passed'), run('R002', 'passed', { retry_of: 'R001' }), run('R003', 'passed'), run('R004', 'passed', { retry_of: 'R002' }), run('R005', 'passed', { retry_of: 'R009' })];
  assert.deepEqual(retryChains(runs), [['R003'], ['R001', 'R002', 'R004'], ['R005']]);
  assert.deepEqual(retryChains([]), []);
});

// ---------------------------------------------------------------------------------------------------------------
// Recorded device fixtures (criterion 17)

test('AC17 Task Flows F001: three runs, two retries within the limit, status incomplete, scope expanded because shared paths changed', () => {
  const { device, acceptance } = taskFlowsF001();
  assert.equal(acceptance.length, 17);
  assert.deepEqual(device.runs.map(item => [item.run_id, item.status, item.retry_of]), [['R001', 'completed', null], ['R002', 'invalid', 'R001'], ['R003', 'completed', 'R002']]);
  const first = device.runs[0].results;
  assert.equal(first.find(item => item.case_id === 'non-acceptance-suite').counts.tests, 962);
  assert.equal(first.filter(item => item.outcome === 'invalid' && item.environment_issue === 'display-state').length, 17);
  assert.equal(device.runs[1].environment_issue, 'system-dialog');
  assert.equal(device.runs[2].results.filter(item => item.outcome === 'intermittent').length, 1);
  assert.deepEqual(retryChains(device.runs), [['R001', 'R002', 'R003']]);
  const sharedChange = delta({ 'shared/core.kt': 'core changed\n' });
  const result = check(device, { priorDelta: sharedChange });
  assert.deepEqual(result.diagnostics, [], JSON.stringify(result.diagnostics));
  assert.equal(result.status, 'incomplete');
  // The same evidence with a targeted scope is refused: the shared paths changed.
  assert.ok(codes(check({ ...device, scope: 'targeted' }, { priorDelta: sharedChange })).includes('device.expansion-required'));
  // A project limit of 1 would have refused the second retry.
  assert.ok(codes(check(device, { priorDelta: sharedChange, retryLimit: 1 })).includes('device.retry-limit-exceeded'));
  // The 17 acceptance cases were rerun: all but one passed in R003.
  assert.equal(device.runs[2].results.filter(item => item.outcome === 'passed').length, 16);
});

test('AC17 Task Flows F002: targeted with a reproduction case passes', () => {
  const device = taskFlowsF002();
  assert.equal(device.scope, 'targeted');
  assert.ok(device.cases.some(item => item.purpose === 'reproduction'));
  const result = check(device, { priorDelta: delta({ 'src/app.kt': 'fix\n' }) });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.status, 'passed');
});

test('AC17 Planner Shortcuts F002: gesture classes rerun, the other classes as reviewed reuse', () => {
  const device = plannerShortcutsF002();
  assert.equal(device.scope, 'targeted');
  assert.deepEqual(device.cases.map(item => item.id), ['GestureSwipe', 'GestureLongPress']);
  assert.deepEqual(device.reused_cases.map(item => [item.id, item.basis]), [['ListRendering', 'reviewed'], ['SettingsScreen', 'reviewed']]);
  for (const item of device.reused_cases) assert.ok(item.reviewer && item.rationale);
  const result = check(device, { priorDelta: delta({ 'src/app.kt': 'fix\n' }) });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.status, 'passed');
  // Without the review the reuse is refused.
  const unreviewed = mutated(device, d => { d.reused_cases[0].reviewer = null; });
  assert.ok(codes(check(unreviewed)).includes('device.reuse-needs-review'));
});

test('AC11 every rule has a failing and a passing fixture in this file (index of codes)', () => {
  const needed = ['device.shape', 'device.none-with-cases', 'device.targeted-needs-case', 'device.expansion-required', 'device.reuse-needs-review', 'device.reuse-automatic-not-neutral',
    'device.reuse-case-unknown', 'device.environment-issue-required', 'device.retry-unknown', 'device.retry-limit-exceeded', 'device.run-fingerprint'];
  const produced = new Set();
  const collect = result => result.diagnostics.forEach(item => produced.add(item.code));
  collect(check(mutated(targetedDevice(), d => { d.scope = 'x'; })));
  collect(check({ ...noneDevice(), cases: [deviceCase('c')] }));
  collect(check(targetedDevice({ cases: [deviceCase('c', 'policy')], runs: [] })));
  collect(check(targetedDevice(), { priorDelta: delta({ 'shared/core.kt': 'x\n' }) }));
  collect(check(targetedDevice({ reused_cases: [reusedCase('o', 'evidence/001-verification.json')] })));
  const source = changeDelta => () => ({ evidence: fromEvidence(['other']), manifest: base, delta: changeDelta });
  collect(check(targetedDevice({ reused_cases: [reusedCase('other', 'evidence/001-verification.json', { delta: { neutral: [], affecting: ['src/app.kt'] } })] }), { reusedFrom: source(delta({ 'src/app.kt': 'x\n' })) }));
  collect(check(targetedDevice({ reused_cases: [reusedCase('missing', 'evidence/001-verification.json', { delta: { neutral: [], affecting: [] } })] }), { reusedFrom: source(delta({})) }));
  collect(check(oneCase([run('R001', 'invalid', { status: 'invalid' })])));
  collect(check(oneCase([run('R001', 'passed', { retry_of: 'R003' })])));
  collect(check(oneCase([run('R001', 'passed', { fingerprint: hex('c') })])));
  const long = oneCase([deviceRun('R001', [caseResult('c1', 'invalid', { environment_issue: 'display-state', counts: null })], { status: 'invalid', environment_issue: 'display-state' }),
    deviceRun('R002', [caseResult('c1', 'invalid', { environment_issue: 'display-state', counts: null })], { status: 'invalid', environment_issue: 'display-state', retry_of: 'R001' }),
    deviceRun('R003', [caseResult('c1', 'invalid', { environment_issue: 'display-state', counts: null })], { status: 'invalid', environment_issue: 'display-state', retry_of: 'R002' }),
    run('R004', 'passed', { retry_of: 'R003' })]);
  collect(check(long));
  for (const code of needed) assert.ok(produced.has(code), `${code} was not produced by any failing fixture`);
});

// ---------------------------------------------------------------------------------------------------------------
// verify check with a device section (evidence version 2 through the runtime CLI)

test('AC11 verify check reports device_status and gates the exit code; device rules reject forged evidence', t => {
  const { p, taskPath } = routeProject(t, { config: sharedPathsConfig() });
  const decisions = decisionsV2(['documents']);
  const first = selectV2(p, taskPath, decisions, { tools: { node: '22.0.0' } });
  assert.equal(first.status, 0, first.raw);
  // Decision C12: shared paths are declared, so the first evidence (no prior, no baseline) is valid only as a reviewed `none` scope.
  const origin = recordEvidence(p, taskPath, first, { name: '000-origin.json', device: reviewedNone() });
  // The device sections below sit on evidence that has a prior (C11: shared paths are declared, so a baseline is required).
  const again = selectV2(p, taskPath, decisions, { prior: origin.rel, tools: { node: '22.0.0' } });
  assert.equal(again.status, 0, again.raw);
  const baseline = recordEvidence(p, taskPath, again, { name: '001-baseline.json' });
  const checked = checkV2(p, taskPath, baseline.rel);
  assert.equal(checked.status, 0, checked.raw);
  assert.equal(checked.out.device_status, 'not-applicable', 'device null');
  const fingerprint = baseline.evidence.content.fingerprint;
  const withDevice = (name, device, mutate) => {
    const rel = 'evidence/' + name;
    editEvidenceCopy(p, taskPath, baseline.rel, rel, evidence => { evidence.device = device; if (mutate) mutate(evidence); });
    return checkV2(p, taskPath, rel);
  };
  const fixed = device => mutated(device, d => d.runs.forEach(item => { item.fingerprint = fingerprint; }));
  let r = withDevice('002-none.json', noneDevice());
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'not-applicable');
  r = withDevice('003-passed.json', fixed(targetedDevice()));
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'passed');
  r = withDevice('004-intermittent.json', fixed(oneCase([run('R001', 'intermittent')])));
  assert.equal(r.out.device_status, 'incomplete');
  assert.equal(r.status, 1, 'an incomplete device status is not a pass even though every command passed');
  assert.equal(r.out.verdict, 'passed', 'the command verdict values are unchanged');
  r = withDevice('005-failed.json', fixed(oneCase([run('R001', 'failed')])));
  assert.equal(r.out.device_status, 'failed');
  assert.equal(r.status, 1);
  r = withDevice('006-shape.json', mutated(fixed(targetedDevice()), d => { d.scope = 'huge'; }));
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.shape'));
  r = withDevice('007-fingerprint.json', targetedDevice());
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.run-fingerprint'));
  r = withDevice('008-none-cases.json', { ...noneDevice(), cases: [deviceCase('c1')] });
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.none-with-cases'), r.raw);
  r = withDevice('009-blocked.json', fixed(oneCase([
    deviceRun('R001', [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })], { status: 'environment-failure', environment_issue: 'device-offline' }),
    deviceRun('R002', [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })], { status: 'environment-failure', environment_issue: 'device-offline', retry_of: 'R001' }),
    deviceRun('R003', [caseResult('c1', 'invalid', { environment_issue: 'device-offline', counts: null })], { status: 'environment-failure', environment_issue: 'device-offline', retry_of: 'R002' })
  ])));
  assert.equal(r.out.device_status, 'blocked-environment', r.raw);
  assert.equal(r.status, 1);

  // Decision C11 end to end: the project declares shared paths and the evidence has no prior, so a targeted or none scope cannot be verified.
  const noBaseline = (name, device) => {
    const rel = 'evidence/' + name;
    editEvidenceCopy(p, taskPath, origin.rel, rel, evidence => { evidence.device = mutated(device, d => d.runs.forEach(item => { item.fingerprint = origin.evidence.content.fingerprint; })); });
    return checkV2(p, taskPath, rel);
  };
  r = noBaseline('013-targeted-no-baseline.json', targetedDevice());
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-unverifiable'), r.raw);
  r = noBaseline('014-none-no-baseline.json', noneDevice());
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-unverifiable'), r.raw);
  r = noBaseline('015-expanded-no-baseline.json', { ...targetedDevice(), scope: 'expanded', reason_codes: ['project-policy'] });
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'passed');
  // Decision C12 end to end: a null section is evaluated as a none scope (no prior: unverifiable), and a recorded baseline review satisfies that.
  const nullNoBaseline = editEvidenceCopy(p, taskPath, origin.rel, 'evidence/016-null-no-baseline.json', evidence => { evidence.device = null; });
  assert.equal(nullNoBaseline.device, null);
  r = checkV2(p, taskPath, 'evidence/016-null-no-baseline.json');
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-unverifiable' && item.pointer === '/device'), r.raw);
  r = noBaseline('017-targeted-reviewed.json', withReview(targetedDevice()));
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'passed');
  r = noBaseline('018-none-reviewed.json', withReview(noneDevice()));
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'not-applicable');
  r = noBaseline('019-malformed-review.json', withReview(targetedDevice(), { reviewer: 'Fixture Reviewer' }));
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.shape'), r.raw);
  // The baseline evidence itself (device null, prior, no change to shared paths) stays not-applicable and passes.
  r = checkV2(p, taskPath, baseline.rel);
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'not-applicable');

  // device.expansion-required end to end: the change since the route's prior touches a shared path declared by the configuration.
  putFile(p, 'shared/core.kt', 'core changed after the prior evidence\n');
  const second = selectV2(p, taskPath, decisions, { prior: baseline.rel, tools: { node: '22.0.0' } });
  assert.equal(second.status, 0, second.raw);
  const afterShared = recordEvidence(p, taskPath, second, { name: '010-after-shared.json' });
  const sharedFingerprint = afterShared.evidence.content.fingerprint;
  const adopt = (name, device) => {
    const rel = 'evidence/' + name;
    editEvidenceCopy(p, taskPath, afterShared.rel, rel, evidence => { evidence.device = mutated(device, d => d.runs.forEach(item => { item.fingerprint = sharedFingerprint; })); });
    return checkV2(p, taskPath, rel);
  };
  r = adopt('011-targeted-after-shared.json', targetedDevice());
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-required'), r.raw);
  r = adopt('012-expanded-after-shared.json', { ...targetedDevice(), scope: 'expanded', reason_codes: ['shared-behavior-changed'] });
  assert.equal(r.status, 0, r.raw);
  assert.equal(r.out.device_status, 'passed');
  // The N1 scenario: the template default (device null) with a prior and a change to a shared path is refused at /device.
  r = checkV2(p, taskPath, afterShared.rel);
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-required' && item.pointer === '/device'), r.raw);
  // A recorded baseline review does not override a shared-path change that was observed.
  r = adopt('020-reviewed-after-shared.json', withReview(targetedDevice()));
  assert.equal(r.status, 2, r.raw);
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-required'), r.raw);
  r = adopt('021-reviewed-none-after-shared.json', withReview(noneDevice()));
  assert.ok(r.out.diagnostics.some(item => item.code === 'device.expansion-required'), r.raw);
  assert.ok(evidenceHash(p, taskPath, afterShared.rel));
});

/** Copy an evidence file to another name and edit the copy (the original stays valid). */
function editEvidenceCopy(p, taskPath, from, to, edit) {
  const source = join(p.root, ...taskPath.split('/'), ...from.split('/'));
  const target = join(p.root, ...taskPath.split('/'), ...to.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, readFileSync(source));
  return editEvidence(p, taskPath, to, edit);
}
