// Device acceptance section of verification evidence version 2 (plan revision 005, section 4): scope, cases, reused
// cases, device runs with retries and environment issues, and the derived device status. Pure: no file system, no
// process, no local imports. Device results are runner-reported; this module checks their consistency, not the device.

export const DEVICE_SCOPES = Object.freeze(['none', 'targeted', 'expanded', 'full']);
export const DEVICE_REASONS = Object.freeze(['reproduces-issue', 'covers-changed-behavior', 'shared-behavior-changed', 'evidence-invalidated',
  'project-policy', 'user-instruction', 'no-device-impact']);
const CASE_PURPOSES = Object.freeze(['reproduction', 'changed-behavior', 'regression', 'policy']);
export const CASE_OUTCOMES = Object.freeze(['passed', 'failed', 'invalid', 'precondition-unmet', 'intermittent', 'not-run']);
export const RUN_STATUSES = Object.freeze(['completed', 'invalid', 'environment-failure']);
export const ENVIRONMENT_ISSUES = Object.freeze(['emulator-unresponsive', 'system-dialog', 'display-state', 'device-offline', 'boot-timeout',
  'install-failed', 'host-tooling', 'other']);
/** Retries allowed after environment-affected runs when the project declares no device_acceptance.environment_retry_limit. */
export const DEFAULT_RETRY_LIMIT = 2;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, fields) => isObject(value) && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const text = (value, limit) => typeof value === 'string' && value.trim() !== '' && value.length <= limit && !value.includes('\0');
const optionalText = (value, limit) => value === null || text(value, limit);
const hex64 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const taskRelative = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.startsWith('/') &&
  !/[\\:\u0000-\u001f\u007f]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
const evidencePath = value => taskRelative(value) && /^evidence\/.+\.json$/.test(value);
const pathList = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const count = value => Number.isInteger(value) && value >= 0;
const RUN_ID = /^R[0-9]{3}$/;
const environmentAffected = run => run.status === 'invalid' || run.status === 'environment-failure';
const affectedRun = run => environmentAffected(run) || (Array.isArray(run.results) && run.results.some(result => result?.outcome === 'invalid'));

const DEVICE_FIELDS = ['scope', 'reason_codes', 'reason', 'policy_note', 'cases', 'reused_cases', 'runs'];

/**
 * Exact shape of the device section; returns [{ code: 'device.shape', pointer, message }]. `null` is valid (no device
 * section). The optional baseline_review key (C12) may be absent, null or {reviewer, rationale}.
 */
export function deviceShapeDiagnostics(device) {
  const diagnostics = [];
  const add = (at, message) => diagnostics.push({ code: 'device.shape', pointer: '/device' + at, message });
  if (device === null) return diagnostics;
  const fields = isObject(device) && Object.hasOwn(device, 'baseline_review') ? [...DEVICE_FIELDS, 'baseline_review'] : DEVICE_FIELDS;
  if (!exact(device, fields)) {
    add('', 'device must be null or exactly {scope, reason_codes, reason, policy_note, cases, reused_cases, runs} plus an optional baseline_review');
    return diagnostics;
  }
  const review = device.baseline_review ?? null;
  if (review !== null && !(exact(review, ['reviewer', 'rationale']) && text(review.reviewer, 200) && text(review.rationale, 2000))) {
    add('/baseline_review', 'baseline_review must be null or {reviewer, rationale} with a reviewer of at most 200 and a rationale of at most 2000 characters');
  }
  if (!DEVICE_SCOPES.includes(device.scope)) add('/scope', 'scope must be one of ' + DEVICE_SCOPES.join(', '));
  if (!Array.isArray(device.reason_codes) || device.reason_codes.length === 0 || device.reason_codes.some(code => !DEVICE_REASONS.includes(code)) ||
      new Set(device.reason_codes).size !== device.reason_codes.length) {
    add('/reason_codes', 'reason_codes must be a non-empty list of distinct codes (' + DEVICE_REASONS.join(', ') + ')');
  }
  if (!text(device.reason, 2000)) add('/reason', 'reason must be non-empty text of at most 2000 characters');
  if (!optionalText(device.policy_note, 2000)) add('/policy_note', 'policy_note must be null or text of at most 2000 characters');
  const caseIds = new Set();
  if (!Array.isArray(device.cases)) add('/cases', 'cases must be an array');
  else {
    device.cases.forEach((item, index) => {
      const at = '/cases/' + index;
      if (!exact(item, ['id', 'purpose'])) { add(at, 'each case must be exactly {id, purpose}'); return; }
      if (!text(item.id, 400)) add(at + '/id', 'id must be non-empty text of at most 400 characters');
      else if (caseIds.has(item.id)) add(at + '/id', 'case IDs must be unique');
      else caseIds.add(item.id);
      if (!CASE_PURPOSES.includes(item.purpose)) add(at + '/purpose', 'purpose must be one of ' + CASE_PURPOSES.join(', '));
    });
  }
  if (!Array.isArray(device.reused_cases)) add('/reused_cases', 'reused_cases must be an array');
  else {
    const seen = new Set();
    device.reused_cases.forEach((item, index) => {
      const at = '/reused_cases/' + index;
      if (!exact(item, ['id', 'from', 'basis', 'delta', 'reviewer', 'rationale'])) { add(at, 'each reused case must be exactly {id, from, basis, delta, reviewer, rationale}'); return; }
      if (!text(item.id, 400)) add(at + '/id', 'id must be non-empty text of at most 400 characters');
      else if (seen.has(item.id)) add(at + '/id', 'a case may be reused only once');
      else seen.add(item.id);
      if (!evidencePath(item.from)) add(at + '/from', 'from must be a task-relative evidence/*.json path');
      if (!['automatic', 'reviewed'].includes(item.basis)) add(at + '/basis', 'basis must be automatic or reviewed');
      if (item.delta !== null && !(exact(item.delta, ['neutral', 'affecting']) && pathList(item.delta.neutral) && pathList(item.delta.affecting))) {
        add(at + '/delta', 'delta must be null or {neutral, affecting} path lists');
      }
      if (!optionalText(item.reviewer, 200)) add(at + '/reviewer', 'reviewer must be null or text of at most 200 characters');
      if (!optionalText(item.rationale, 2000)) add(at + '/rationale', 'rationale must be null or text of at most 2000 characters');
    });
  }
  if (!Array.isArray(device.runs)) add('/runs', 'runs must be an array');
  else {
    const runIds = new Set();
    device.runs.forEach((run, index) => {
      const at = '/runs/' + index;
      if (!exact(run, ['run_id', 'device_label', 'fingerprint', 'retry_of', 'status', 'environment_issue', 'note', 'results'])) {
        add(at, 'each run must be exactly {run_id, device_label, fingerprint, retry_of, status, environment_issue, note, results}');
        return;
      }
      if (typeof run.run_id !== 'string' || !RUN_ID.test(run.run_id)) add(at + '/run_id', 'run_id must match R followed by three digits');
      else if (runIds.has(run.run_id)) add(at + '/run_id', 'run IDs must be unique');
      else runIds.add(run.run_id);
      if (!text(run.device_label, 200)) add(at + '/device_label', 'device_label must be non-empty text of at most 200 characters');
      if (!hex64(run.fingerprint)) add(at + '/fingerprint', 'fingerprint must be a content fingerprint (64 hex characters)');
      if (run.retry_of !== null && (typeof run.retry_of !== 'string' || !RUN_ID.test(run.retry_of))) add(at + '/retry_of', 'retry_of must be null or a run ID');
      if (!RUN_STATUSES.includes(run.status)) add(at + '/status', 'status must be one of ' + RUN_STATUSES.join(', '));
      if (run.environment_issue !== null && !ENVIRONMENT_ISSUES.includes(run.environment_issue)) add(at + '/environment_issue', 'environment_issue must be null or one of ' + ENVIRONMENT_ISSUES.join(', '));
      if (!optionalText(run.note, 2000)) add(at + '/note', 'note must be null or text of at most 2000 characters');
      if (!Array.isArray(run.results)) { add(at + '/results', 'results must be an array'); return; }
      const resultIds = new Set();
      run.results.forEach((result, position) => {
        const rat = at + '/results/' + position;
        if (!exact(result, ['case_id', 'outcome', 'environment_issue', 'counts', 'evidence_path'])) {
          add(rat, 'each result must be exactly {case_id, outcome, environment_issue, counts, evidence_path}');
          return;
        }
        if (typeof result.case_id !== 'string' || !caseIds.has(result.case_id)) add(rat + '/case_id', 'case_id must name a case listed in cases');
        else if (resultIds.has(result.case_id)) add(rat + '/case_id', 'a run has at most one result per case');
        else resultIds.add(result.case_id);
        if (!CASE_OUTCOMES.includes(result.outcome)) add(rat + '/outcome', 'outcome must be one of ' + CASE_OUTCOMES.join(', '));
        if (result.environment_issue !== null && !ENVIRONMENT_ISSUES.includes(result.environment_issue)) add(rat + '/environment_issue', 'environment_issue must be null or one of ' + ENVIRONMENT_ISSUES.join(', '));
        else if (result.environment_issue !== null && result.outcome !== 'invalid' && result.outcome !== 'precondition-unmet') {
          add(rat + '/environment_issue', 'environment_issue is recorded only for an invalid or precondition-unmet result');
        }
        if (result.counts !== null && !(exact(result.counts, ['tests', 'failures', 'errors', 'skipped']) && Object.values(result.counts).every(count))) {
          add(rat + '/counts', 'counts must be null or {tests, failures, errors, skipped} non-negative integers');
        }
        if (result.evidence_path !== null && !taskRelative(result.evidence_path)) add(rat + '/evidence_path', 'evidence_path must be null or task-relative');
      });
    });
  }
  return diagnostics;
}

/**
 * Retry chains: one chain per run that no later run retries, walked back through retry_of to its first run.
 * Returns [[runId, ...]] in run order; runs whose retry_of is unknown or later start their own chain.
 */
export function retryChains(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const position = new Map(list.map((run, index) => [run.run_id, index]));
  const parentOf = (run, index) => (run.retry_of !== null && position.has(run.retry_of) && position.get(run.retry_of) < index ? run.retry_of : null);
  const retried = new Set(list.map((run, index) => parentOf(run, index)).filter(id => id !== null));
  const chains = [];
  list.forEach((run, index) => {
    if (retried.has(run.run_id)) return;
    const chain = [run.run_id];
    let current = run, at = index;
    for (let parent = parentOf(current, at); parent !== null; parent = parentOf(current, at)) {
      chain.unshift(parent);
      at = position.get(parent);
      current = list[at];
    }
    chains.push(chain);
  });
  return chains;
}

/** Last valid outcome per case: completed runs only, results other than `invalid`, in run order. */
function lastOutcomes(device) {
  const outcomes = new Map();
  for (const run of device?.runs ?? []) {
    if (run?.status !== 'completed' || !Array.isArray(run.results)) continue;
    for (const result of run.results) if (result && result.outcome !== 'invalid') outcomes.set(result.case_id, result.outcome);
  }
  return outcomes;
}

function touchesShared(delta, sharedPaths) {
  if (!delta || !Array.isArray(delta.entries)) return [];
  return delta.entries.map(entry => entry.path).filter(path => (sharedPaths ?? []).some(shared =>
    shared && typeof shared.path === 'string' && (shared.kind === 'directory' ? path.startsWith(shared.path + '/') : path === shared.path)));
}

/**
 * Check rules and status for a shape-valid device section (deviceShapeDiagnostics first).
 * fingerprint: the evidence content fingerprint; retryLimit: device_acceptance.environment_retry_limit or null (default
 * DEFAULT_RETRY_LIMIT); sharedPaths: device_acceptance.shared_paths; priorDelta: classifyDelta(prior manifest, this
 * manifest) or null; reusedFrom(path): { evidence, manifest, delta } for inspectable version 2 evidence (delta is
 * classifyDelta(from manifest, this manifest)), otherwise null.
 * Returns { diagnostics, status }.
 */
export function checkDevice(device, { fingerprint, retryLimit = null, sharedPaths = [], priorDelta = null, reusedFrom = () => null } = {}) {
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: '/device' + at, message });
  const shape = deviceShapeDiagnostics(device);
  if (shape.length) return { diagnostics: shape, status: null };
  const shared = sharedPaths ?? [];
  if (device === null) {
    // C12: with declared shared paths a missing section is evaluated as scope none for the two expansion rules.
    if (shared.length > 0) {
      const touchedByPrior = touchesShared(priorDelta, shared);
      if (touchedByPrior.length > 0) {
        add('device.expansion-required', '', 'device is null, which counts as scope none, but the change touches device_acceptance.shared_paths (' + [...new Set(touchedByPrior)].sort().join(', ') + '); record an expanded or full device scope');
      } else if (!priorDelta) {
        add('device.expansion-unverifiable', '', 'device is null, which counts as scope none, and device_acceptance.shared_paths are declared but there is no manifest baseline (no prior evidence), so it cannot be shown that shared paths are unchanged; record an expanded or full scope, select with --prior <evidence>, or record scope none with a baseline_review');
      }
    }
    return diagnostics.length ? { diagnostics, status: null } : { diagnostics, status: 'not-applicable' };
  }
  const limit = Number.isInteger(retryLimit) ? retryLimit : DEFAULT_RETRY_LIMIT;
  const { scope, cases, reused_cases: reused, runs } = device;

  if (scope === 'none' && (cases.length || runs.length || reused.length)) add('device.none-with-cases', '/scope', 'a none scope has no cases, reused cases or runs');
  if (scope === 'targeted' && !cases.some(item => item.purpose === 'reproduction' || item.purpose === 'changed-behavior')) {
    add('device.targeted-needs-case', '/cases', 'a targeted scope needs at least one reproduction or changed-behavior case');
  }
  if ((scope === 'expanded' || scope === 'full') && cases.length === 0) add('device.scope-needs-case', '/cases', 'an ' + scope + ' scope needs at least one case');

  const touched = new Set(touchesShared(priorDelta, shared));
  let baseline = Boolean(priorDelta);
  reused.forEach((item, index) => {
    const at = '/reused_cases/' + index;
    const from = reusedFrom(item.from);
    const reviewed = item.basis === 'reviewed' && item.reviewer !== null && item.rationale !== null;
    if (item.basis === 'reviewed' && !reviewed) add('device.reuse-needs-review', at, 'a reviewed reuse names its reviewer and rationale');
    if (!from) {
      if (item.basis !== 'reviewed') add('device.reuse-needs-review', at + '/basis', 'the source is not inspectable version 2 evidence with a manifest; only a reviewed reuse with a reviewer and rationale is allowed');
      return;
    }
    if (from.delta) baseline = true;
    for (const path of touchesShared(from.delta, shared)) touched.add(path);
    const last = lastOutcomes(from.evidence?.device ?? null).get(item.id);
    if (last !== 'passed') add('device.reuse-case-unknown', at + '/id', 'the source evidence has no passed last outcome for case ' + JSON.stringify(item.id));
    if (item.basis === 'automatic') {
      const recomputed = { neutral: [...(from.delta?.neutral ?? [])], affecting: [...(from.delta?.affecting ?? [])] };
      const recorded = item.delta;
      const equal = recorded !== null && recorded.neutral.length === recomputed.neutral.length && recorded.affecting.length === recomputed.affecting.length &&
        recorded.neutral.every((path, i) => path === recomputed.neutral[i]) && recorded.affecting.every((path, i) => path === recomputed.affecting[i]);
      if (recomputed.affecting.length > 0) add('device.reuse-automatic-not-neutral', at, 'the change since the source evidence affects ' + recomputed.affecting.length + ' path(s); automatic reuse needs a neutral-only change');
      else if (!equal) add('device.reuse-automatic-not-neutral', at + '/delta', 'the recorded delta differs from the comparison of the two content manifests');
    }
  });
  if ((scope === 'none' || scope === 'targeted') && touched.size > 0) {
    add('device.expansion-required', '/scope', 'the change touches device_acceptance.shared_paths (' + [...touched].sort().join(', ') + '); use an expanded or full scope');
  } else if ((scope === 'none' || scope === 'targeted') && shared.length > 0 && !baseline && device.baseline_review == null) {
    // C11: without a manifest baseline the expansion rule cannot be evaluated, so a narrow scope is refused unless a
    // baseline_review records who decided and why (C12). A review never overrides expansion-required above.
    add('device.expansion-unverifiable', '/scope', 'device_acceptance.shared_paths are declared but there is no manifest baseline (no prior evidence and no reused case from inspectable version 2 evidence), so it cannot be shown that shared paths are unchanged; use an expanded or full scope, select with --prior <evidence>, or record a baseline_review');
  }

  const position = new Map();
  runs.forEach((run, index) => {
    const at = '/runs/' + index;
    if (run.fingerprint !== fingerprint) add('device.run-fingerprint', at + '/fingerprint', 'a run must use the build of this content snapshot; earlier builds may only be reused cases');
    if (environmentAffected(run) && run.environment_issue === null) add('device.environment-issue-required', at + '/environment_issue', 'an invalid or environment-failure run names its environment issue');
    const other = run.environment_issue === 'other' || run.results.some(result => result.environment_issue === 'other');
    if (other && run.note === null) add('device.environment-issue-required', at + '/note', 'an environment issue "other" needs a note');
    run.results.forEach((result, resultIndex) => {
      if (result.outcome === 'invalid' && result.environment_issue === null) add('device.environment-issue-required', at + '/results/' + resultIndex + '/environment_issue', 'an invalid result names its environment issue');
    });
    if (run.retry_of !== null && (!position.has(run.retry_of))) add('device.retry-unknown', at + '/retry_of', 'retry_of must name an earlier run');
    position.set(run.run_id, index);
  });

  const byId = new Map(runs.map(run => [run.run_id, run]));
  const chains = retryChains(runs);
  let blocked = false;
  for (const chain of chains) {
    let retries = 0;
    for (let i = 1; i < chain.length; i += 1) if (affectedRun(byId.get(chain[i - 1]))) retries += 1;
    if (retries > limit) {
      const at = '/runs/' + runs.indexOf(byId.get(chain[chain.length - 1]));
      add('device.retry-limit-exceeded', at + '/retry_of', 'chain ' + chain.join(' -> ') + ' retries ' + retries + ' time(s) after environment-affected runs; the limit is ' + limit);
    }
    const last = byId.get(chain[chain.length - 1]);
    if (affectedRun(last) && retries >= limit) blocked = true;
  }
  if (diagnostics.length) return { diagnostics, status: null };

  if (scope === 'none') return { diagnostics, status: 'not-applicable' };
  if (blocked) return { diagnostics, status: 'blocked-environment' };
  const outcomes = lastOutcomes(device);
  const reusedIds = new Set(reused.map(item => item.id));
  const finals = cases.map(item => outcomes.get(item.id) ?? (reusedIds.has(item.id) ? 'passed' : null));
  if (finals.includes('failed')) return { diagnostics, status: 'failed' };
  if (finals.some(outcome => outcome !== 'passed')) return { diagnostics, status: 'incomplete' };
  return { diagnostics, status: 'passed' };
}
