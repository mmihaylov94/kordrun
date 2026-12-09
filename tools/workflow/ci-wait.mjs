// ci wait (plan revision 1 "ci wait" and revision 2 sections 2.7-2.9, criteria 26-29): poll the exact PR head with
// read-only gh calls, save each changed observation set as task evidence, evaluate it with ci-readiness over the saved
// bundle, and stop on a terminal state. gh, the clock and sleep are injected (deps.ghRead from process-runner.mjs, which
// only knows its closed template list); this module imports neither child_process nor the generic runner. It never
// runs gh pr ready or any write, never commits or pushes, and writes no task records.
//
// Evidence: evidence/ci/NNN/ (exclusive), poll-KKK/ only when the per-poll outputs changed (gh outputs, stderr files,
// bundle.json, readiness.json), a final poll with the head recheck and a full evaluation, and wait.json written last.
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { LOCAL_COMMIT_NOTE, ciReadinessMain, decodeText, deliveryModeOf, validateBundle } from './ci-readiness.mjs';
import { deliveryContext } from './delivery.mjs';

const KIND = 'kordrun-ci-wait';
const CHANGED_NOTE = 'configuration changed since the last resolution';
const USAGE = 'ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes 30 (max 120)] [--interval-seconds 60 (min 15)] [--settle-minutes 5] [--once]';
const GATE_KEYS = ['schema_version', 'decisions', 'exclusions', 'manual_acceptance', 'carried_gates', 'verification'];
const HEAD_DRIFT = new Set(['pr-head-differs', 'local-head-differs', 'pr-base-differs', 'base-branch-differs']);
const SETTLING = new Set(['check-missing', 'workflow-run-missing']);
const MAX_FAILURES = 3;
const POLL_KINDS = ['pr_view', 'run_list', 'check_runs'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const iso = ms => new Date(ms).toISOString();
const pad = (value, width = 3) => String(value).padStart(width, '0');
const json = value => JSON.stringify(value, null, 2) + '\n';
const diagnostics = list => ({ output: { kind: 'kordrun-diagnostics', diagnostics: list }, exitCode: 2 });
const usage = message => diagnostics([{ code: 'usage', pointer: '', message }]);
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const ghUnavailable = () => Object.assign(new Error('gh cannot be started; install and authenticate the GitHub CLI'), { code: 'ERR_KORDRUN_GH_UNAVAILABLE' });

const NEXT_ACTION = {
  'ci-terminal-ready': 'CI is terminal and every gate is ready at ready_observed_at. Run ci wait --once immediately before gh pr ready and mark ready only on decision ready.',
  'ci-terminal': 'CI is terminal but the decision is not ready: resolve the listed gates (manual acceptance, carried gates, verification, review-only rules); the PR stays draft.',
  'head-drift': 'The PR or local head moved: resolve the source of the newer head; do not overwrite it or certify an older commit.',
  'pr-state': 'The PR is not open: report it; nothing was changed.',
  'ci-failed': 'A required or applicable check failed: inspect run_links, fix and push a new head, then wait again.',
  unverified: 'CI cannot be verified (missing checks or runs, unreadable required set, unresolved inventory): inspect the reasons; the PR stays draft.',
  timeout: 'CI is still pending at the time limit: checkpoint the pending run links and leave the PR draft; continue later with a new ci wait.',
  'observation-failed': 'gh could not read the PR or its runs (three polls in a row, or the single poll of --once): check gh authentication and the network, then wait again.',
  pending: 'CI is still pending: start ci wait in the background and yield.',
  'invalid-bundle': 'The saved bundle was refused by ci-readiness: fix the gates file from the reported diagnostics.',
  precondition: 'ci-readiness reported a precondition: resolve it (for example runtime resume, or fetch the head) and wait again.',
};

/** Validate the gates file: the bundle without its observation sources. */
function gatesDiagnostics(gates, intended, base) {
  if (!isObject(gates)) return [{ code: 'gates-shape', pointer: '', message: 'the gates file must be a JSON object' }];
  const out = [];
  for (const key of Object.keys(gates)) if (!GATE_KEYS.includes(key) && key !== 'note') out.push({ code: 'gates-unknown-key', pointer: '/' + key, message: 'unknown gates key ' + key + ' (observation sources are collected by ci wait)' });
  for (const key of GATE_KEYS) if (!Object.hasOwn(gates, key)) out.push({ code: 'gates-missing-key', pointer: '/' + key, message: key + ' is required (use [] or null)' });
  if (out.length) return out;
  const placeholder = { path: 'evidence/ci/placeholder.json', exit_status: 0, stderr_path: null };
  return validateBundle({ ...gates, intended_head: intended, base_branch: base, pr_view: placeholder, run_list: placeholder });
}

/** Legacy protection enabled without readable required_status_checks: only then is the admin protection endpoint needed. */
function needsProtection(source) {
  if (!source || source.exit_status !== 0) return false;
  try {
    const value = JSON.parse(decodeText(source.stdout));
    return isObject(value?.protection) && value.protection.enabled === true && !isObject(value.protection.required_status_checks);
  } catch { return false; }
}

function runLinks(readiness) {
  const links = new Set();
  for (const workflow of readiness?.inventory?.matched_runs ?? []) for (const run of workflow.runs ?? []) if (typeof run.url === 'string') links.add(run.url);
  for (const run of readiness?.observed?.runs?.on_head ?? []) if (typeof run.url === 'string') links.add(run.url);
  return [...links];
}

/** Stop rule for one evaluated poll (null: keep polling). */
function stopOutcome(readiness, { pollFailed, failures, elapsedMs, settleMs }) {
  const codes = (readiness.reasons ?? []).map(item => item.code);
  if (codes.some(code => HEAD_DRIFT.has(code))) return 'head-drift';
  if (codes.includes('pr-not-open')) return 'pr-state';
  if (readiness.ci_state === 'blocked') return 'ci-failed';
  if (pollFailed) return failures >= MAX_FAILURES ? 'observation-failed' : null;
  if (readiness.ci_state === 'success' || readiness.ci_state === 'no-ci-configured') return 'final';
  if (readiness.ci_state === 'unverified') {
    const unverified = readiness.reasons.filter(item => (item.area === 'ci' || item.area === 'required-set') && item.effect === 'unverified');
    if (unverified.length && unverified.every(item => SETTLING.has(item.code))) return elapsedMs >= settleMs ? 'unverified' : null;
    return 'unverified';
  }
  return null;
}

/** The slug and branch checks of process-runner ghArgs (this module must not import the runner). */
function localParameterProblems({ slug, branch }) {
  const segments = value => value.split('/').every(part => part !== '' && part !== '.' && part !== '..');
  const problems = [];
  if (slug !== null && !(typeof slug === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug) && !slug.startsWith('-') && segments(slug))) problems.push('slug');
  if (!(typeof branch === 'string' && branch.length <= 255 && /^[A-Za-z0-9._/-]+$/.test(branch) && !branch.startsWith('-') && !branch.includes('..') && segments(branch))) problems.push('branch');
  return problems;
}

function integerOption(value, name, { fallback, min, max }) {
  if (value === undefined) return { value: fallback };
  if (!/^[0-9]{1,6}$/.test(value) || Number(value) < min || Number(value) > max) return { error: '--' + name + ' must be a whole number from ' + min + ' to ' + max };
  return { value: Number(value) };
}

/**
 * ci wait <task-dir> ... Returns { output, exitCode }: 0 decision ready (valid at ready_observed_at), 1 not ready (timeout,
 * failed, unverified, drift, pending gates), 2 invalid gates or bundle, 3 precondition. deps: plugin-runtime consumerDeps
 * plus ghRead(kind, params) -> { exit_status, stdout, stderr } | { unavailable: true }, optional now() (ms) and sleep(ms).
 */
export async function ciWaitMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: {
      pr: { type: 'string' }, gates: { type: 'string' }, head: { type: 'string' }, 'timeout-minutes': { type: 'string' },
      'interval-seconds': { type: 'string' }, 'settle-minutes': { type: 'string' }, once: { type: 'boolean' } } });
  } catch (error) { return usage(String(error.message).split(/\r?\n/)[0] + '; usage: ' + USAGE); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !values.pr || !values.gates) return usage('usage: ' + USAGE);
  if (!/^[1-9][0-9]{0,9}$/.test(values.pr)) return usage('--pr must be a pull request number');
  if (values.head !== undefined && !/^[0-9a-f]{40}$/.test(values.head)) return usage('--head must be a full lower-case 40-character commit SHA');
  const timeout = integerOption(values['timeout-minutes'], 'timeout-minutes', { fallback: 30, min: 1, max: 120 });
  const interval = integerOption(values['interval-seconds'], 'interval-seconds', { fallback: 60, min: 15, max: 3600 });
  const settle = integerOption(values['settle-minutes'], 'settle-minutes', { fallback: 5, min: 0, max: 120 });
  const optionError = [timeout, interval, settle].find(item => item.error);
  if (optionError) return usage(optionError.error);
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));

  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first', { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  if (deliveryModeOf(configuration) === 'local-commit') {
    return { output: { kind: KIND, outcome: 'local-commit', decision: 'blocked', ci_state: 'not-run', ready: false, ready_observed_at: null, intended_head: null, pr_url: null,
      evidence_dir: null, bundle_path: null, readiness_path: null, wait_path: null, polls: 0, written_polls: 0, elapsed_ms: 0,
      reasons: [{ effect: 'blocked', area: 'delivery', code: 'local-commit', message: LOCAL_COMMIT_NOTE }], run_links: [], next_action: LOCAL_COMMIT_NOTE, note: LOCAL_COMMIT_NOTE }, exitCode: 1 };
  }
  let gates;
  try { gates = JSON.parse(decodeText(deps.readInputFile(values.gates))); } catch (error) {
    return diagnostics([{ code: 'gates-read', pointer: '', message: 'the gates file cannot be read as JSON (' + (typeof error?.code === 'string' ? error.code : error instanceof SyntaxError ? 'invalid-json' : 'unreadable') + ')' }]);
  }
  let intended = values.head ?? null;
  if (!intended) {
    try { intended = deps.git(deps.root, 'rev-parse', 'HEAD'); } catch { intended = null; }
    if (!/^[0-9a-f]{40}$/.test(intended ?? '')) return precondition('head-unavailable', 'the local HEAD cannot be read; pass --head <sha>');
  }
  const context = deliveryContext({ configuration, taskPath, git: deps.git, root: deps.root, listBranchTasks: null });
  const slug = context.repository_slug ?? null, base = context.default_branch ?? null;
  if (!base) return precondition('base-branch-unknown', 'no default branch is recorded for this task; the PR base cannot be established');
  // M2: the slug and base branch go into gh api paths; the same checks as process-runner ghArgs, before any call.
  const invalid = [...new Set([...localParameterProblems({ slug, branch: base }), ...(deps.ghParameterProblems?.({ slug, branch: base }) ?? [])])];
  if (invalid.length) {
    return precondition('gh-parameter-invalid', 'the ' + invalid.map(name => name === 'branch' ? 'default branch' : 'repository slug').join(' and ') +
      ' cannot be used in a read-only gh call (allowed: letters, digits, ".", "_", "-", "/" separators, no "." or ".." segment)', { parameters: invalid });
  }
  const gateIssues = gatesDiagnostics(gates, intended, base);
  if (gateIssues.length) return diagnostics(gateIssues);

  const startMs = now();
  const timeoutMs = timeout.value * 60_000, intervalMs = interval.value * 1000, settleMs = settle.value * 60_000;
  const read = async (kind, params) => {
    const result = await deps.ghRead(kind, params);
    if (!result || result.unavailable) throw ghUnavailable();
    const buffer = value => (Buffer.isBuffer(value) ? value : Buffer.from(value ?? ''));
    return { exit_status: Number.isInteger(result.exit_status) && result.exit_status >= 0 ? result.exit_status : 1, stdout: buffer(result.stdout), stderr: buffer(result.stderr) };
  };
  const prParams = { pr: values.pr, slug }, shaParams = { sha: intended, slug };

  let evidenceDir = null;
  const allocate = () => {
    deps.makeTaskDir(taskPath, 'evidence/ci');
    const names = deps.listTaskDir(taskPath, 'evidence/ci');
    let next = Math.max(0, ...names.filter(name => /^[0-9]{3,6}$/.test(name)).map(Number)) + 1;
    for (let attempt = 0; attempt < 20; attempt++, next++) {
      try { deps.makeTaskDir(taskPath, 'evidence/ci/' + pad(next), { exclusive: true }); return 'evidence/ci/' + pad(next); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    throw new Error('could not allocate a CI evidence directory');
  };
  let pollNumber = 0;
  const writeSources = (dir, sources) => {
    const entries = {};
    for (const [kind, source] of Object.entries(sources)) {
      if (!source) { entries[kind] = null; continue; }
      const path = dir + '/' + kind + '.json', stderrPath = dir + '/' + kind + '.stderr.txt';
      deps.writeTaskFile(taskPath, path, source.stdout);
      deps.writeTaskFile(taskPath, stderrPath, source.stderr);
      entries[kind] = { path, exit_status: source.exit_status, stderr_path: stderrPath };
    }
    return entries;
  };
  const evaluate = async (dir, entries, { full }) => {
    const bundle = { schema_version: 1, intended_head: intended, base_branch: base, pr_view: null, head_recheck: null, run_list: null, rulesets: null, branch: null,
      branch_protection: null, check_runs: null, ...entries, decisions: gates.decisions, exclusions: gates.exclusions, manual_acceptance: gates.manual_acceptance,
      carried_gates: gates.carried_gates, verification: gates.verification, ...(Object.hasOwn(gates, 'note') ? { note: gates.note } : {}) };
    const bundlePath = dir + '/bundle.json', readinessPath = dir + '/readiness.json';
    deps.writeTaskFile(taskPath, bundlePath, json(bundle));
    const result = await ciReadinessMain([taskPath, '--input', bundlePath], deps, { skipVerification: !full });
    deps.writeTaskFile(taskPath, readinessPath, json(result.output));
    return { bundlePath, readinessPath, result };
  };
  const newPollDir = () => { pollNumber += 1; const dir = evidenceDir + '/poll-' + pad(pollNumber); deps.makeTaskDir(taskPath, dir, { exclusive: true }); return dir; };

  const polls = [];
  let once = null, last = null, lastFingerprint = null, failures = 0, outcome = null, final = null, readyObservedAt = null;
  try {
    while (!outcome) {
      const at = now();
      const sources = { pr_view: await read('pr_view', prParams), run_list: await read('run_list', shaParams), check_runs: slug ? await read('check_runs', { slug, sha: intended }) : null };
      const onceSources = {};
      if (!once) {
        onceSources.rulesets = slug ? await read('rulesets', { slug, branch: base }) : null;
        onceSources.branch = slug ? await read('branch', { slug, branch: base }) : null;
        onceSources.branch_protection = slug && needsProtection(onceSources.branch) ? await read('branch_protection', { slug, branch: base }) : null;
      }
      const recheck = values.once ? { head_recheck: await read('head_recheck', prParams) } : {};
      const pollFailed = sources.pr_view.exit_status !== 0 || sources.run_list.exit_status !== 0;
      failures = pollFailed ? failures + 1 : 0;
      const fingerprint = sha256(JSON.stringify(POLL_KINDS.map(kind => sources[kind] ? [sources[kind].exit_status, sha256(sources[kind].stdout), sha256(sources[kind].stderr)] : null)));
      if (last && fingerprint === lastFingerprint && !values.once) {
        polls.push({ at: iso(at), same_as: last.dir, ci_state: last.readiness.ci_state ?? null, decision: last.readiness.decision ?? null });
      } else {
        evidenceDir ??= allocate();
        const dir = newPollDir();
        if (!once) once = writeSources(dir, onceSources);
        const entries = { ...writeSources(dir, { ...sources, ...recheck }), ...once };
        if (values.once) readyObservedAt = iso(now());
        const evaluated = await evaluate(dir, entries, { full: Boolean(values.once) });
        last = { dir, entries, full: Boolean(values.once), readiness: evaluated.result.output, exitCode: evaluated.result.exitCode, bundlePath: evaluated.bundlePath, readinessPath: evaluated.readinessPath };
        lastFingerprint = fingerprint;
        polls.push({ at: iso(at), poll_dir: dir, ci_state: last.readiness.ci_state ?? null, decision: last.readiness.decision ?? null });
        if (last.readiness.kind === 'kordrun-diagnostics') { outcome = 'invalid-bundle'; final = last; break; }
        if (last.readiness.kind === 'kordrun-precondition') { outcome = 'precondition'; final = last; break; }
      }
      const elapsedMs = now() - startMs;
      const stop = stopOutcome(last.readiness, { pollFailed, failures, elapsedMs, settleMs });
      if (values.once) {
        const moved = (last.readiness.reasons ?? []).some(item => item.code === 'head-recheck-differs');
        // m3: one poll only, so a failed pr view or run list is an observation failure, not "pending".
        outcome = stop === 'final' ? (moved ? 'head-drift' : 'ci-terminal') : stop ?? (pollFailed ? 'observation-failed' : moved ? 'head-drift' : 'pending');
        final = last;
        break;
      }
      if (stop === 'final') {
        // Final evaluation: a fresh head recheck and a full evaluation (verification included) over the last observations.
        const headRecheck = await read('head_recheck', prParams);
        const observedAt = now();
        const dir = newPollDir();
        const entries = { ...last.entries, ...writeSources(dir, { head_recheck: headRecheck }) };
        const evaluated = await evaluate(dir, entries, { full: true });
        final = { dir, entries, full: true, readiness: evaluated.result.output, exitCode: evaluated.result.exitCode, bundlePath: evaluated.bundlePath, readinessPath: evaluated.readinessPath };
        polls.push({ at: iso(observedAt), poll_dir: dir, ci_state: final.readiness.ci_state ?? null, decision: final.readiness.decision ?? null });
        const codes = (final.readiness.reasons ?? []).map(item => item.code);
        if (final.readiness.kind === 'kordrun-diagnostics') outcome = 'invalid-bundle';
        else if (final.readiness.kind === 'kordrun-precondition') outcome = 'precondition';
        else if (codes.some(code => HEAD_DRIFT.has(code) || code === 'head-recheck-differs')) outcome = 'head-drift';
        else outcome = 'ci-terminal';
        if (final.readiness.ready === true) readyObservedAt = iso(observedAt);
        break;
      }
      if (stop) { outcome = stop; final = last; break; }
      const remaining = timeoutMs - (now() - startMs);
      if (remaining <= 0) { outcome = 'timeout'; final = last; break; }
      await sleep(Math.min(intervalMs, remaining));
    }
  } catch (error) {
    const code = error?.code === 'ERR_KORDRUN_GH_UNAVAILABLE' ? 'gh-unavailable' : error?.code === 'ERR_KORDRUN_GH_PARAMETER' ? 'gh-parameter-invalid' : null;
    if (!code) throw error;
    if (evidenceDir) deps.writeTaskFile(taskPath, evidenceDir + '/wait.json', json({ schema_version: 1, kind: KIND, pr: values.pr, intended_head: intended,
      started_at: iso(startMs), finished_at: iso(now()), polls, outcome: code, final_bundle: null, final_readiness: null, ready_observed_at: null }));
    const message = code === 'gh-unavailable' ? error.message : 'a read-only gh call was refused by its parameter check (' + String(error.message).slice(0, 200) + ')';
    return precondition(code, message, evidenceDir ? { evidence_dir: evidenceDir, wait_path: evidenceDir + '/wait.json' } : {});
  }

  const readiness = final?.readiness ?? {};
  const ready = readiness.kind === 'kordrun-ci-readiness' && readiness.ready === true && (outcome === 'ci-terminal');
  if (!ready) readyObservedAt = null;
  const waitPath = evidenceDir + '/wait.json';
  deps.writeTaskFile(taskPath, waitPath, json({ schema_version: 1, kind: KIND, pr: values.pr, intended_head: intended, started_at: iso(startMs), finished_at: iso(now()),
    polls, outcome, final_bundle: final?.bundlePath ?? null, final_readiness: final?.readinessPath ?? null, ready_observed_at: readyObservedAt }));
  const nextKey = outcome === 'ci-terminal' && ready ? 'ci-terminal-ready' : outcome;
  const output = {
    kind: KIND, outcome, decision: readiness.decision ?? null, ci_state: readiness.ci_state ?? null, ready, ready_observed_at: readyObservedAt,
    intended_head: intended, pr_url: readiness.observed?.pr?.url ?? null, evidence_dir: evidenceDir, bundle_path: final?.bundlePath ?? null,
    readiness_path: final?.readinessPath ?? null, wait_path: waitPath, polls: polls.length, written_polls: pollNumber, elapsed_ms: now() - startMs,
    reasons: outcome === 'precondition' ? [{ effect: 'blocked', area: 'precondition', code: readiness.code ?? null, message: readiness.message ?? null }]
      : readiness.reasons ?? readiness.diagnostics ?? [],
    run_links: runLinks(readiness), next_action: NEXT_ACTION[nextKey] ?? null,
    // decision covers every gate; on a stop before the final evaluation the verification evidence was not checked
    // (reason verification-not-checked, pending), so only the final evaluation's decision can be ready.
    verification_checked: Boolean(final?.full && configuration.configured && gates.verification),
    ...(outcome === 'precondition' ? { code: readiness.code ?? null, message: readiness.message ?? null, details: readiness.details ?? {} } : {}),
  };
  const exitCode = outcome === 'invalid-bundle' ? 2 : outcome === 'precondition' ? 3 : ready ? 0 : 1;
  return { output, exitCode };
}
