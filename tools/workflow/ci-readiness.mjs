// CI readiness (AC11-AC13, R3.5, R3.6). normalize() and evaluateReadiness() are pure; ciReadinessMain()
// reads the saved gh outputs named by the bundle through the injected deps and writes nothing.
// Exit codes: 0 ready, 1 not ready, 2 invalid bundle, 3 precondition. No process spawning: git only via deps.
// The workflow inventory is derived from the workflow files at the intended head (ci-inventory.mjs); the bundle
// supplies audited decisions only for facts the scanner cannot determine.
import { deriveInventory, applyDecisions, validateDecisionShapes } from './ci-inventory.mjs';

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const MAX_BYTES = 8 * 1024 * 1024;
const FAILING = new Set(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']);
const PENDING = new Set(['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']);
const NON_CHECK_RULES = new Set(['deletion', 'creation', 'update', 'non_fast_forward', 'pull_request', 'required_linear_history',
  'required_signatures', 'commit_message_pattern', 'commit_author_email_pattern', 'committer_email_pattern',
  'branch_name_pattern', 'tag_name_pattern']);
const SOURCES = ['pr_view', 'head_recheck', 'run_list', 'rulesets', 'branch', 'branch_protection', 'check_runs'];
const REQUIRED_SOURCES = new Set(['pr_view', 'run_list']);
const TOP_KEYS = new Set(['schema_version', 'intended_head', 'base_branch', ...SOURCES, 'decisions', 'exclusions',
  'manual_acceptance', 'carried_gates', 'verification', 'note']);
const REPLACED_INVENTORY_KEYS = ['workflow_inventory', 'inventory'];
export const LOCAL_COMMIT_NOTE = 'committed locally; CI not run; not ready';
const RANK = { ready: 0, pending: 1, unverified: 2, blocked: 3 };
// Windows PowerShell 5.1 `2>` wraps native stderr as "gh : gh: <message> (HTTP NNN)" followed by
// "At line:..." and CategoryInfo lines; the optional "gh : " prefix accepts that form.
const GH_ERROR = /^(?:gh : )?gh: (.*) \(HTTP (\d{3})\)\s*$/m;
const NOT_PROTECTED = /^(?:gh : )?gh: Branch not protected \(HTTP 404\)/m;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const diag = (code, pointer, message) => ({ code, pointer, message });

/** Task-relative POSIX path without '..', drive letters, backslashes or a leading '/'. */
export function safeTaskRelative(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.startsWith('/') || /[\\:\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split('/').every(part => part && part !== '.' && part !== '..');
}

/**
 * Decode saved shell output: UTF-16LE/BE by byte-order mark (Windows PowerShell 5.1 `>`), a UTF-8 BOM
 * is stripped (Out-File/Set-Content -Encoding utf8), otherwise UTF-8.
 */
export function decodeText(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? '');
  let value;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) value = buffer.subarray(2).toString('utf16le');
  else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2, 2 + ((buffer.length - 2) & ~1)));
    value = body.swap16().toString('utf16le');
  } else if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) value = buffer.subarray(3).toString('utf8');
  else value = buffer.toString('utf8');
  return value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
}

/** gh stderr "gh: <message> (HTTP NNN)", optionally PowerShell-wrapped as "gh : gh: ..." -> { message, http } or null. */
export function parseGhError(stderr) {
  const match = GH_ERROR.exec(String(stderr ?? ''));
  return match ? { message: match[1], http: Number(match[2]) } : null;
}
const errorText = (source, fallback) => {
  const parsed = parseGhError(source?.stderr);
  if (parsed) return parsed.message + ' (HTTP ' + parsed.http + ')';
  return fallback + (source ? ' (exit ' + source.exit_status + ')' : '');
};

/** R3.6 mapping of one statusCheckRollup item. effect: success | failing | pending | skipped | neutral | unverified. */
export function classifyRollupEntry(entry) {
  if (!isObject(entry)) return { name: '(unnamed check)', kind: 'unknown', source: 'external', workflow: null, state: 'unrecognized', effect: 'unverified' };
  const isStatus = entry.__typename === 'StatusContext' || (entry.__typename === undefined && typeof entry.context === 'string' && !('status' in entry));
  if (isStatus) {
    const state = String(entry.state ?? '').toUpperCase();
    const effect = state === 'SUCCESS' ? 'success' : state === 'FAILURE' || state === 'ERROR' ? 'failing'
      : state === 'PENDING' || state === 'EXPECTED' ? 'pending' : 'unverified';
    return { name: typeof entry.context === 'string' ? entry.context : '(unnamed check)', kind: 'StatusContext', source: 'external', workflow: null, state: state.toLowerCase() || 'unrecognized', effect };
  }
  const name = typeof entry.name === 'string' ? entry.name : '(unnamed check)';
  const workflow = text(entry.workflowName) ? entry.workflowName : null;
  const source = workflow ? 'actions' : 'external';
  const kind = entry.__typename === 'CheckRun' ? 'CheckRun' : 'unknown';
  const status = String(entry.status ?? '').toUpperCase();
  if (kind !== 'CheckRun' && !status) return { name, kind, source, workflow, state: 'unrecognized', effect: 'unverified' };
  if (status === 'COMPLETED') {
    const conclusion = String(entry.conclusion ?? '').toUpperCase();
    const effect = conclusion === 'SUCCESS' ? 'success' : FAILING.has(conclusion) ? 'failing'
      : conclusion === 'SKIPPED' ? 'skipped' : conclusion === 'NEUTRAL' ? 'neutral' : 'unverified';
    return { name, kind, source, workflow, state: conclusion.toLowerCase() || 'unrecognized', effect };
  }
  return { name, kind, source, workflow, state: status.toLowerCase() || 'unrecognized', effect: PENDING.has(status) ? 'pending' : 'unverified' };
}

/** gh run list item -> effect, using the same names (lower case in gh run list). */
export function classifyRun(run) {
  const status = String(run?.status ?? '').toUpperCase();
  const conclusion = String(run?.conclusion ?? '').toUpperCase();
  let effect;
  if (status === 'COMPLETED') effect = conclusion === 'SUCCESS' ? 'success' : FAILING.has(conclusion) ? 'failing'
    : conclusion === 'SKIPPED' ? 'skipped' : conclusion === 'NEUTRAL' ? 'neutral' : 'unverified';
  else effect = PENDING.has(status) ? 'pending' : 'unverified';
  return { id: run?.databaseId ?? null, workflow: typeof run?.workflowName === 'string' ? run.workflowName : null, head_sha: run?.headSha ?? null,
    status: status.toLowerCase() || null, conclusion: conclusion.toLowerCase() || null, effect, url: typeof run?.url === 'string' ? run.url : null };
}

// F001 R-1: legacy required_status_checks keep their provider. checks[].app_id binds when it is a positive
// integer (null, absent or -1 means any provider); contexts strings mean any provider. GitHub mirrors every
// checks[] entry into contexts, so a context already listed in checks[] adds no second requirement.
const providerOf = value => (Number.isInteger(value) && value > 0 ? value : null);
const legacyRequirementsOf = rsc => {
  const fromChecks = Array.isArray(rsc?.checks) ? rsc.checks.filter(item => text(item?.context)).map(item => ({ context: item.context, provider_id: providerOf(item.app_id) })) : [];
  const named = new Set(fromChecks.map(item => item.context));
  const fromContexts = Array.isArray(rsc?.contexts) ? rsc.contexts.filter(text).filter(context => !named.has(context)).map(context => ({ context, provider_id: null })) : [];
  return [...fromChecks, ...fromContexts];
};

/** GitHub REST check run (commits/<sha>/check-runs) -> { name, head_sha, status, conclusion, effect, app_id, app_slug }. */
export function classifyApiCheckRun(run) {
  const classified = classifyRun(run);
  return { name: typeof run?.name === 'string' ? run.name : null, head_sha: typeof run?.head_sha === 'string' ? run.head_sha : null,
    status: classified.status, conclusion: classified.conclusion, effect: classified.effect,
    app_id: Number.isInteger(run?.app?.id) ? run.app.id : null, app_slug: typeof run?.app?.slug === 'string' ? run.app.slug : null };
}

/** Bundle shape (R3.5). Returns diagnostics; empty means the shape is valid. */
export function validateBundle(bundle) {
  const out = [];
  if (!isObject(bundle)) return [diag('bundle-shape', '', 'the bundle must be a JSON object')];
  for (const key of REPLACED_INVENTORY_KEYS) {
    if (Object.hasOwn(bundle, key)) {
      return [diag('bundle-inventory-replaced', '/' + key, key + ' is no longer accepted: the inventory is derived from the workflow files at the intended head; ' +
        'remove it and record decisions[] only for facts reported as undeterminable')];
    }
  }
  for (const key of Object.keys(bundle)) if (!TOP_KEYS.has(key)) out.push(diag('bundle-unknown-key', '/' + key, 'unknown bundle key ' + key));
  if (bundle.schema_version !== 1) out.push(diag('bundle-schema-version', '/schema_version', 'schema_version must be 1'));
  if (typeof bundle.intended_head !== 'string' || !SHA.test(bundle.intended_head)) out.push(diag('bundle-intended-head', '/intended_head', 'intended_head must be a full lower-case commit SHA'));
  if (!text(bundle.base_branch)) out.push(diag('bundle-base-branch', '/base_branch', 'base_branch must be a non-empty branch name'));
  for (const key of SOURCES) {
    const entry = bundle[key];
    if (entry === undefined || entry === null) {
      if (REQUIRED_SOURCES.has(key)) out.push(diag('bundle-source-missing', '/' + key, key + ' is required'));
      continue;
    }
    if (!isObject(entry)) { out.push(diag('bundle-source-shape', '/' + key, key + ' must be {path, exit_status, stderr_path} or null')); continue; }
    if (!Number.isInteger(entry.exit_status) || entry.exit_status < 0) out.push(diag('bundle-source-shape', '/' + key + '/exit_status', 'exit_status must be a non-negative integer'));
    for (const field of ['path', 'stderr_path']) {
      if (!(field in entry)) out.push(diag('bundle-source-shape', '/' + key + '/' + field, field + ' is required (use null when absent)'));
      else if (entry[field] !== null && !safeTaskRelative(entry[field])) out.push(diag('bundle-path', '/' + key + '/' + field, field + ' must be a task-relative path'));
    }
    if (entry.exit_status === 0 && !entry.path) out.push(diag('bundle-source-shape', '/' + key + '/path', 'a successful call needs its saved stdout path'));
  }
  out.push(...validateDecisionShapes(bundle.decisions));
  const list = (key, check) => {
    const value = bundle[key];
    if (value === undefined) return;
    if (!Array.isArray(value)) { out.push(diag('bundle-' + key, '/' + key, key + ' must be an array')); return; }
    value.forEach((item, index) => { const problem = isObject(item) ? check(item) : 'entries must be objects'; if (problem) out.push(diag('bundle-' + key, '/' + key + '/' + index, problem)); });
  };
  list('exclusions', item => ((item.check === undefined) === (item.workflow === undefined) ? 'set exactly one of check (an exact check name) or workflow (an inventory file)'
    : item.check !== undefined && !text(item.check) ? 'check must be an exact check name'
      : item.workflow !== undefined && !text(item.workflow) ? 'workflow must be an inventory workflow file'
        : !text(item.reason) ? 'reason must explain why the condition excludes this change' : null));
  list('manual_acceptance', item => (!text(item.id) ? 'id is required'
    : !['pending', 'satisfied'].includes(item.status) ? 'status must be pending or satisfied'
      : item.evidence_path !== null && item.evidence_path !== undefined && !safeTaskRelative(item.evidence_path) ? 'evidence_path must be a task-relative path'
        : item.reason !== undefined && item.reason !== null && typeof item.reason !== 'string' ? 'reason must be text' : null));
  list('carried_gates', item => (!text(item.task) || !text(item.item) ? 'task and item must match an earlier task open item exactly'
    : !['carried', 'resolved'].includes(item.disposition) ? 'disposition must be carried or resolved'
      : item.evidence_path !== null && item.evidence_path !== undefined && !safeTaskRelative(item.evidence_path) ? 'evidence_path must be a task-relative path' : null));
  if (bundle.verification !== undefined && bundle.verification !== null &&
      (!isObject(bundle.verification) || !safeTaskRelative(bundle.verification.evidence_path))) {
    out.push(diag('bundle-verification', '/verification', 'verification must be {evidence_path: "<task-relative path>"} or null'));
  }
  return out;
}

function parseJson(source, key, diagnostics) {
  if (!source || source.exit_status !== 0) return undefined;
  try { return JSON.parse(source.stdout); } catch {
    diagnostics.push(diag('source-not-json', '/' + key + '/path', key + ' stdout is not JSON although the call succeeded'));
    return undefined;
  }
}

/**
 * Pure normalization of saved observations.
 * @param {{ bundle, sources: Record<string, {exit_status, stdout: string|null, stderr: string|null}|null>,
 *   inventory: object (deriveInventory output at the intended head), local_head: string|null, evidence_exists?: Record<string, boolean>,
 *   verification_check?: object|null, branch_tasks?: object[] }} input
 * @returns {{ diagnostics: object[], observed: object }}
 */
export function normalize({ bundle, sources = {}, inventory = null, local_head: localHead = null,
  evidence_exists: evidenceExists = {}, verification_check: verificationCheck = null, branch_tasks: branchTasks = [] }) {
  const diagnostics = validateBundle(bundle);
  if (diagnostics.length) return { diagnostics, observed: null };
  const intended = bundle.intended_head;

  const prSource = sources.pr_view ?? null;
  const prJson = parseJson(prSource, 'pr_view', diagnostics);
  if (prJson !== undefined && !isObject(prJson)) diagnostics.push(diag('source-shape', '/pr_view', 'pr_view must be a gh pr view JSON object'));
  const prOk = isObject(prJson) && typeof prJson.headRefOid === 'string';
  const pr = {
    readable: prOk, exit_status: prSource?.exit_status ?? null,
    error: prOk ? null : prSource?.exit_status === 0 ? 'headRefOid missing from gh pr view output' : errorText(prSource, 'gh pr view failed'),
    head: prOk ? prJson.headRefOid : null, base: prOk ? prJson.baseRefName ?? null : null,
    is_draft: prOk ? prJson.isDraft ?? null : null, state: prOk ? prJson.state ?? null : null, url: prOk ? prJson.url ?? null : null,
  };
  const rollupOk = prOk && Array.isArray(prJson.statusCheckRollup);
  const rollup = {
    readable: rollupOk,
    error: rollupOk ? null : prOk ? 'statusCheckRollup missing from gh pr view output' : pr.error,
    entries: rollupOk ? prJson.statusCheckRollup.map(classifyRollupEntry) : [],
  };

  let headRecheck = null;
  if (bundle.head_recheck) {
    const json = parseJson(sources.head_recheck, 'head_recheck', diagnostics);
    const ok = isObject(json) && typeof json.headRefOid === 'string';
    headRecheck = { readable: ok, exit_status: sources.head_recheck?.exit_status ?? null, head: ok ? json.headRefOid : null,
      error: ok ? null : errorText(sources.head_recheck, 'gh pr view (head recheck) failed or lacked headRefOid') };
  }

  const runJson = parseJson(sources.run_list, 'run_list', diagnostics);
  if (runJson !== undefined && !Array.isArray(runJson)) diagnostics.push(diag('source-shape', '/run_list', 'run_list must be a gh run list JSON array'));
  const runsOk = Array.isArray(runJson);
  const allRuns = runsOk ? runJson.map(classifyRun) : [];
  const runs = {
    readable: runsOk, error: runsOk ? null : errorText(sources.run_list, 'gh run list failed'),
    on_head: allRuns.filter(run => run.head_sha === intended), other_sha_count: allRuns.filter(run => run.head_sha !== intended).length,
  };

  let rulesets = null;
  if (bundle.rulesets) {
    const json = parseJson(sources.rulesets, 'rulesets', diagnostics);
    if (json !== undefined && !Array.isArray(json)) diagnostics.push(diag('source-shape', '/rulesets', 'rulesets must be the rules/branches JSON array'));
    const ok = Array.isArray(json);
    rulesets = { readable: ok, error: ok ? null : errorText(sources.rulesets, 'rules/branches call failed'), checks: [], ignored: [], uninspectable: [] };
    for (const rule of ok ? json : []) {
      const type = isObject(rule) && typeof rule.type === 'string' ? rule.type : '(unknown)';
      if (type === 'required_status_checks') {
        const items = rule.parameters?.required_status_checks;
        if (!Array.isArray(items) || !items.every(item => text(item?.context))) { rulesets.uninspectable.push(type); continue; }
        for (const item of items) rulesets.checks.push({ context: item.context, provider_id: Number.isInteger(item.integration_id) ? item.integration_id : null, ruleset_id: rule.ruleset_id ?? null });
      } else if (NON_CHECK_RULES.has(type)) rulesets.ignored.push(type);
      else rulesets.uninspectable.push(type);
    }
  }

  let branch = null;
  if (bundle.branch) {
    const source = sources.branch;
    const json = parseJson(source, 'branch', diagnostics);
    const gh = parseGhError(source?.stderr);
    branch = { readable: false, not_found: false, protected: null, legacy: 'unreadable', checks: [], requirements: [], error: null };
    if (isObject(json)) {
      branch.readable = true;
      branch.protected = typeof json.protected === 'boolean' ? json.protected : null;
      const protection = json.protection;
      const rsc = protection?.required_status_checks;
      if (isObject(protection)) {
        if (protection.enabled === false || rsc?.enforcement_level === 'off') branch.legacy = 'none';
        else if (protection.enabled === true && isObject(rsc)) { branch.legacy = 'checks'; branch.requirements = legacyRequirementsOf(rsc); branch.checks = branch.requirements.map(item => item.context); }
        else if (protection.enabled === true) branch.legacy = 'needs-admin';
        else { branch.legacy = 'unreadable'; branch.error = 'protection.enabled is not a boolean'; }
      } else if (json.protected === false) branch.legacy = 'none';
      else { branch.legacy = 'unreadable'; branch.error = 'the branch is protected but its protection object is not readable'; }
    } else if (json !== undefined) diagnostics.push(diag('source-shape', '/branch', 'branch must be the branches/<name> JSON object'));
    else {
      branch.not_found = Boolean(gh && gh.http === 404 && gh.message === 'Branch not found');
      branch.error = errorText(source, 'branches/<name> call failed');
    }
  }

  let protection = null;
  if (bundle.branch_protection) {
    const source = sources.branch_protection;
    const json = parseJson(source, 'branch_protection', diagnostics);
    protection = { readable: false, not_protected: false, checks: [], requirements: [], error: null };
    if (isObject(json)) { protection.readable = true; protection.requirements = legacyRequirementsOf(json.required_status_checks); protection.checks = protection.requirements.map(item => item.context); }
    else if (json !== undefined) diagnostics.push(diag('source-shape', '/branch_protection', 'branch_protection must be the protection JSON object'));
    else if (NOT_PROTECTED.test(String(source?.stderr ?? ''))) { protection.readable = true; protection.not_protected = true; }
    else protection.error = errorText(source, 'branches/<name>/protection call failed');
  }

  // F001 R-1: check runs with their provider (gh api .../commits/<sha>/check-runs [--paginate --slurp]).
  let checkRuns = null;
  if (bundle.check_runs) {
    const source = sources.check_runs;
    let json;
    if (source?.exit_status === 0) { try { json = JSON.parse(source.stdout); } catch { json = undefined; } }
    const pages = Array.isArray(json) ? json : isObject(json) ? [json] : null;
    const ok = Boolean(pages) && pages.every(page => isObject(page) && Array.isArray(page.check_runs));
    const all = ok ? pages.flatMap(page => page.check_runs).map(classifyApiCheckRun) : [];
    checkRuns = {
      readable: ok,
      error: ok ? null : source?.exit_status === 0 ? 'check_runs is not the check-runs JSON object or an array of its pages' : errorText(source, 'check-runs call failed'),
      on_head: all.filter(run => run.head_sha === intended), other_sha_count: all.filter(run => run.head_sha !== intended).length,
    };
  }

  // The inventory is derived from the workflow files at the intended head; decisions apply only to undeterminable facts.
  const derived = inventory ?? { kind: 'kordrun-ci-inventory', head: intended, workflows: [] };
  const applied = applyDecisions(derived, bundle.decisions ?? []);
  diagnostics.push(...applied.diagnostics);

  const withEvidence = item => ({ ...item, evidence_path: item.evidence_path ?? null, evidence_exists: item.evidence_path ? evidenceExists[item.evidence_path] === true : false });
  return {
    diagnostics,
    observed: {
      intended_head: intended, base_branch: bundle.base_branch, local_head: localHead,
      pr, head_recheck: headRecheck, rollup, runs, rulesets, branch, branch_protection: protection, check_runs: checkRuns,
      inventory: { files: derived.workflows.map(wf => wf.file), workflows: applied.workflows, unresolved: applied.unresolved, decisions: applied.decisions, derived },
      exclusions: (bundle.exclusions ?? []).map(item => (item.workflow !== undefined ? { workflow: item.workflow, reason: item.reason } : { check: item.check, reason: item.reason })),
      manual: (bundle.manual_acceptance ?? []).map(item => withEvidence({ id: item.id, status: item.status, evidence_path: item.evidence_path, reason: item.reason ?? null })),
      carried: (bundle.carried_gates ?? []).map(item => withEvidence({ task: item.task, item: item.item, disposition: item.disposition, evidence_path: item.evidence_path })),
      verification: bundle.verification ? { evidence_path: bundle.verification.evidence_path, check: verificationCheck } : null,
      branch_tasks: branchTasks,
    },
  };
}

function requiredSet(o, add, warnings) {
  const rulesets = o.rulesets ?? { readable: false, error: 'rules/branches was not observed', checks: [], ignored: [], uninspectable: [] };
  const rulesetsReadable = rulesets.readable && rulesets.uninspectable.length === 0;
  for (const type of [...new Set(rulesets.uninspectable)]) {
    warnings.push({ code: 'ruleset-rule-uninspectable', message: 'ruleset rule type ' + type + ' cannot be inspected for required checks' });
  }
  if (!rulesets.readable) add('unverified', 'required-set', 'rulesets-unreadable', 'GitHub rulesets could not be read: ' + rulesets.error);
  else if (!rulesetsReadable) add('unverified', 'required-set', 'ruleset-rule-uninspectable', 'the required set cannot be established: uninspectable rule types ' + [...new Set(rulesets.uninspectable)].join(', '));

  let legacy = { readable: false, via: null, checks: [], requirements: [], error: null };
  const branch = o.branch;
  if (!branch) legacy.error = 'branches/<name> was not observed';
  else if (branch.not_found) {
    legacy.error = 'base branch not found';
    add('blocked', 'required-set', 'base-branch-not-found', 'GitHub reports the base branch ' + o.base_branch + ' as not found');
  } else if (!branch.readable || branch.legacy === 'unreadable') legacy.error = branch.error ?? 'branch protection state unreadable';
  else if (branch.legacy === 'none') legacy = { readable: true, via: 'branch', checks: [], requirements: [], error: null };
  else if (branch.legacy === 'checks') legacy = { readable: true, via: 'branch', checks: [...branch.checks], requirements: [...branch.requirements], error: null };
  else if (!o.branch_protection) legacy.error = 'legacy protection is enabled without readable required checks; the admin protection endpoint was not observed';
  else if (o.branch_protection.readable) legacy = { readable: true, via: 'admin', checks: [...o.branch_protection.checks], requirements: [...o.branch_protection.requirements], error: null };
  else legacy.error = o.branch_protection.error;
  if (!legacy.readable && !branch?.not_found) add('unverified', 'required-set', 'legacy-protection-unreadable', 'legacy branch protection could not be read: ' + legacy.error);

  const githubRequired = [...new Set([...rulesets.checks.map(item => item.context), ...legacy.checks])];
  const requirements = [];
  const seen = new Set();
  for (const item of [...rulesets.checks.map(check => ({ context: check.context, provider_id: check.provider_id, source: 'ruleset' })),
    ...legacy.requirements.map(check => ({ context: check.context, provider_id: check.provider_id, source: 'legacy' }))]) {
    const key = JSON.stringify([item.context, item.provider_id, item.source]);
    if (!seen.has(key)) { seen.add(key); requirements.push(item); }
  }
  return {
    readable: rulesetsReadable && legacy.readable,
    github_required: githubRequired,
    requirements,
    sources: {
      rulesets: { readable: rulesetsReadable, checks: rulesets.checks.map(item => item.context),
        ignored_rule_types: [...new Set(rulesets.ignored)], uninspectable_rule_types: [...new Set(rulesets.uninspectable)], error: rulesets.readable ? null : rulesets.error },
      legacy,
    },
  };
}

/**
 * Pure decision over normalized observations.
 * policy: { configured, declared: string[]|null, expected_base: string|null,
 *           manual_configured: string[], manual_applicable: string[]|null }
 * Returns the readiness output, or { kind: 'kordrun-diagnostics', diagnostics } for invalid input.
 */
export function evaluateReadiness(normalized, policy = {}) {
  const o = normalized?.observed ?? normalized;
  const reasons = [], warnings = [], notes = [], diagnostics = [];
  const add = (effect, area, code, message, subject = null) => reasons.push({ effect, area, code, ...(subject !== null ? { subject } : {}), message });
  const declared = Array.isArray(policy.declared) ? [...policy.declared] : null;

  // Head identity (AC12, AC13).
  if (!o.pr.readable) add('unverified', 'head', 'pr-view-unreadable', 'the PR could not be read: ' + o.pr.error);
  else {
    if (o.pr.head !== o.intended_head) add('blocked', 'head', 'pr-head-differs', 'PR head ' + o.pr.head + ' is not the intended head ' + o.intended_head);
    if (o.pr.base !== o.base_branch) add('blocked', 'head', 'pr-base-differs', 'PR base ' + o.pr.base + ' is not ' + o.base_branch);
    if (typeof o.pr.state !== 'string') add('unverified', 'head', 'pr-state-unknown', 'the PR state was not captured (request --json state)');
    else if (o.pr.state.toUpperCase() !== 'OPEN') add('blocked', 'head', 'pr-not-open', 'the PR is ' + o.pr.state + ', not OPEN');
  }
  if (policy.expected_base && o.base_branch !== policy.expected_base) add('blocked', 'head', 'base-branch-differs', 'bundle base ' + o.base_branch + ' is not the task default branch ' + policy.expected_base);
  if (o.local_head !== o.intended_head) add('blocked', 'head', 'local-head-differs', 'local HEAD ' + (o.local_head ?? '(unknown)') + ' is not the intended head');
  let recheck = null;
  if (!o.head_recheck) add('pending', 'head', 'head-recheck-missing', 're-fetch headRefOid immediately before gh pr ready and evaluate again with head_recheck');
  else if (!o.head_recheck.readable) add('unverified', 'head', 'head-recheck-unreadable', 'the head recheck could not be read: ' + o.head_recheck.error);
  else {
    recheck = o.head_recheck.head;
    if (recheck !== o.intended_head || (o.pr.readable && recheck !== o.pr.head)) add('pending', 'head', 'head-recheck-differs', 'the PR head moved to ' + recheck + '; earlier remote results are invalid for it');
  }
  const head = { intended: o.intended_head, pr: o.pr.head, recheck, matches: o.pr.readable && o.pr.head === o.intended_head && recheck === o.intended_head };

  const required = requiredSet(o, add, warnings);
  const requiredNames = new Set(required.github_required);
  const declaredNames = new Set(declared ?? []);

  // Drift warnings in both directions; never a waiver.
  if (policy.configured && required.readable) {
    for (const name of declaredNames) if (!requiredNames.has(name)) warnings.push({ code: 'declared-not-required', subject: name, message: 'declared check ' + name + ' is not GitHub-required; it must still succeed' });
    for (const name of requiredNames) if (!declaredNames.has(name)) warnings.push({ code: 'required-not-declared', subject: name, message: 'GitHub requires ' + name + ' but ci.required_checks does not declare it' });
  }

  // Exclusions: only for checks observed on the head as skipped or neutral (M8).
  const entriesFor = name => o.rollup.entries.filter(entry => entry.name === name);
  const exclusions = new Map();
  const workflowExclusions = new Map();
  const applicable = o.inventory.workflows.filter(wf => wf.applicable === true);
  // A workflow whose name is not a literal matches no run (its inventory fact is reported unresolved below).
  const sameWorkflow = (wf, run) => typeof wf.name === 'string' && wf.name === run.workflow;
  const runsOf = wf => o.runs.on_head.filter(run => sameWorkflow(wf, run));
  for (const item of o.inventory.unresolved ?? []) add('unverified', 'ci', item.code, item.message, item.file);
  o.exclusions.forEach((item, index) => {
    if (item.workflow !== undefined) {
      // F001 R-2: a workflow exclusion covers only that applicable workflow's skipped/neutral runs on the head.
      const wf = applicable.find(entry => entry.file === item.workflow);
      if (workflowExclusions.has(item.workflow)) diagnostics.push(diag('exclusion-duplicate', '/exclusions/' + index, 'duplicate exclusion for workflow ' + item.workflow));
      else if (!wf) diagnostics.push(diag('exclusion-workflow-not-applicable', '/exclusions/' + index, 'workflow exclusion ' + item.workflow + ' must name an applicable inventory workflow'));
      else if (!o.runs.readable || !runsOf(wf).some(run => run.effect === 'skipped' || run.effect === 'neutral')) diagnostics.push(diag('exclusion-workflow-not-skipped', '/exclusions/' + index, 'workflow exclusion ' + item.workflow + ' is valid only when the workflow has a skipped or neutral run on the head'));
      else workflowExclusions.set(item.workflow, item.reason);
      return;
    }
    const entries = entriesFor(item.check);
    if (exclusions.has(item.check)) diagnostics.push(diag('exclusion-duplicate', '/exclusions/' + index, 'duplicate exclusion for ' + item.check));
    else if (!o.rollup.readable || !entries.length) diagnostics.push(diag('exclusion-unobserved', '/exclusions/' + index, 'exclusion for ' + item.check + ' names a check not observed on the head'));
    else if (!entries.every(entry => entry.effect === 'skipped' || entry.effect === 'neutral')) diagnostics.push(diag('exclusion-not-skipped', '/exclusions/' + index, 'exclusion for ' + item.check + ' is valid only for a skipped or neutral result'));
    else exclusions.set(item.check, item.reason);
  });

  // Checks evaluated: declared, GitHub-required, expected from applicable workflows, every rollup entry.
  const sources = new Map();
  const expectedBy = new Map();
  const note = (name, source) => { if (!sources.has(name)) sources.set(name, []); if (!sources.get(name).includes(source)) sources.get(name).push(source); };
  for (const name of declaredNames) note(name, 'declared');
  for (const name of requiredNames) note(name, 'required');
  for (const wf of applicable) for (const name of wf.expected_checks) {
    note(name, 'expected');
    if (!expectedBy.has(name)) expectedBy.set(name, []);
    expectedBy.get(name).push(wf);
  }
  for (const entry of o.rollup.entries) note(entry.name, entry.source);

  if (!o.rollup.readable) add('unverified', 'ci', 'rollup-unreadable', 'the PR status rollup could not be read: ' + o.rollup.error);
  if (!o.runs.readable) add('unverified', 'ci', 'run-list-unreadable', 'the workflow run list could not be read: ' + o.runs.error);
  const anyRunPending = o.runs.readable && o.runs.on_head.some(run => run.effect === 'pending');
  const checks = [];
  for (const [name, from] of sources) {
    const gate = declaredNames.has(name) || requiredNames.has(name);
    const entries = entriesFor(name);
    let state, effect, reason;
    if (!o.rollup.readable) [state, effect, reason] = ['unverified', 'unverified', 'status rollup unreadable'];
    else if (!entries.length) {
      const workflows = expectedBy.get(name) ?? [];
      const runs = o.runs.on_head.filter(run => workflows.some(wf => sameWorkflow(wf, run)));
      if (!o.runs.readable) [state, effect, reason] = ['missing', 'unverified', 'not in the rollup and the run list is unreadable'];
      else if (workflows.length && runs.some(run => run.effect === 'pending')) [state, effect, reason] = ['pending', 'pending', 'its workflow run is not completed'];
      else if (workflows.length && runs.some(run => run.effect === 'failing')) {
        const run = runs.find(item => item.effect === 'failing');
        [state, effect, reason] = [run.conclusion, 'blocked', 'its workflow run concluded ' + run.conclusion];
      } else if (!workflows.length && anyRunPending) [state, effect, reason] = ['pending', 'pending', 'missing while a run on the head is in progress'];
      else [state, effect, reason] = ['missing', 'unverified', workflows.length && runs.length ? 'its workflow run completed without this check' : 'no result on the intended head'];
    } else {
      const effects = entries.map(entry => entry.effect);
      if (effects.includes('failing')) {
        const failing = entries.find(entry => entry.effect === 'failing');
        [state, effect, reason] = [failing.state, 'blocked', entries.length > 1 ? 'a duplicate result is ' + failing.state : 'concluded ' + failing.state];
      } else if (effects.includes('unverified')) [state, effect, reason] = ['unverified', 'unverified', 'unrecognized state ' + entries.find(entry => entry.effect === 'unverified').state];
      else if (effects.includes('pending')) [state, effect, reason] = [entries.find(entry => entry.effect === 'pending').state, 'pending', 'not completed'];
      else if (effects.every(item => item === 'success')) [state, effect, reason] = ['success', 'ready', entries.length > 1 ? 'every duplicate succeeded' : 'succeeded'];
      else if (effects.every(item => item === 'skipped' || item === 'neutral')) {
        state = effects[0];
        if (gate) [effect, reason] = ['blocked', 'required-check-skipped: a declared or GitHub-required check cannot be satisfied by ' + state];
        else if (exclusions.has(name)) [effect, reason] = ['ready', 'excluded: ' + exclusions.get(name)];
        else [effect, reason] = ['unverified', state + ' without a recorded exclusion reason'];
      } else [state, effect, reason] = ['ambiguous', 'unverified', 'ambiguous duplicate results'];
    }
    if (!(effect in RANK)) [state, effect, reason] = ['unverified', 'unverified', 'unrecognized evaluation state'];
    if (effect !== 'ready') {
      const code = effect === 'blocked' && (state === 'skipped' || state === 'neutral') ? 'required-check-skipped'
        : effect === 'blocked' ? 'check-failing' : state === 'missing' ? 'check-missing'
          : state === 'skipped' || state === 'neutral' ? 'skipped-without-exclusion' : 'check-' + effect;
      add(effect, 'ci', code, name + ': ' + reason, name);
    }

    // F001 R-1: a provider-bound requirement is satisfied only by check runs of that app on the intended head.
    const providerIds = [...new Set(required.requirements.filter(item => item.context === name && item.provider_id !== null).map(item => item.provider_id))];
    let providers = null;
    if (providerIds.length) {
      const sameName = o.check_runs?.readable ? o.check_runs.on_head.filter(run => run.name === name) : [];
      const matched = sameName.filter(run => providerIds.includes(run.app_id));
      const other = sameName.filter(run => !providerIds.includes(run.app_id)).length + entries.filter(entry => entry.kind !== 'CheckRun').length;
      // Same-name rollup CheckRuns beyond those check_runs attributes to an app (all of them when check_runs is unreadable).
      const unattributed = Math.max(0, entries.filter(entry => entry.kind === 'CheckRun').length - sameName.length);
      providers = { required_ids: providerIds, matched: matched.length, other, unattributed };
      for (const id of providerIds) {
        const runs = sameName.filter(run => run.app_id === id);
        let result = null;
        if (!o.check_runs) result = ['unverified', 'provider-evidence-missing', 'requires provider ' + id + ' but check_runs was not observed'];
        else if (!o.check_runs.readable) result = ['unverified', 'provider-evidence-unreadable', 'requires provider ' + id + ' but check_runs could not be read: ' + o.check_runs.error];
        else if (runs.some(run => run.effect === 'failing')) { const run = runs.find(item => item.effect === 'failing'); result = ['blocked', 'check-failing', 'a provider ' + id + ' run concluded ' + run.conclusion, run.conclusion]; }
        else if (runs.some(run => run.effect === 'pending')) result = ['pending', 'check-pending', 'a provider ' + id + ' run is not completed', runs.find(run => run.effect === 'pending').status];
        else if (runs.length && runs.every(run => run.effect === 'success')) result = null;
        else if (runs.length && runs.every(run => run.effect === 'skipped' || run.effect === 'neutral')) result = ['blocked', 'required-check-skipped', 'the provider ' + id + ' run is ' + runs[0].effect];
        else if (runs.length) result = ['unverified', 'check-unverified', 'a provider ' + id + ' run has an unrecognized state'];
        else if (entries.length || sameName.length) result = ['unverified', 'check-provider-mismatch', 'no run from provider ' + id + ' on the head; same-name results from other or unattributed providers do not satisfy it'];
        // No result at all: the by-name missing/pending evaluation above already applies.
        if (!result) continue;
        add(result[0], 'ci', result[1], name + ': ' + result[2], name);
        if (RANK[result[0]] > RANK[effect]) [state, effect, reason] = [result[3] ?? (result[1] === 'check-provider-mismatch' ? 'provider-mismatch' : result[1]), result[0], result[2]];
      }
    }
    checks.push({ name, sources: from, state, satisfied: effect === 'ready', effect, reason, providers });
  }

  // Applicable workflows and their runs on the exact head.
  const matchedRuns = applicable.map(wf => ({ file: wf.file, name: wf.name, runs: runsOf(wf).map(run => ({ id: run.id, status: run.status, conclusion: run.conclusion, url: run.url })) }));
  // F001 m-1: on-head runs of non-applicable or uninventoried workflows are listed for the record; they do not gate
  // (their checks still count by name in checks[] and every declared/required check stays enforced).
  const otherRuns = o.runs.on_head.filter(run => !applicable.some(wf => sameWorkflow(wf, run))).map(run => {
    const wf = o.inventory.workflows.find(entry => sameWorkflow(entry, run));
    return { workflow: run.workflow, file: wf?.file ?? null, disposition: wf ? 'not-applicable' : 'uninventoried', note: wf?.note ?? null,
      id: run.id, status: run.status, conclusion: run.conclusion, url: run.url };
  });
  // F001 R-2: every run of an applicable workflow gets an explicit disposition; the worst one is reported.
  if (o.runs.readable) for (const wf of applicable) {
    const runs = runsOf(wf);
    if (!runs.length) { add('unverified', 'ci', 'workflow-run-missing', 'applicable workflow ' + wf.file + ' has no run on the intended head (check its triggers, path filters and draft/ready_for_review conditions)', wf.file); continue; }
    const dispositions = runs.map(run => {
      if (run.effect === 'success') return null;
      if (run.effect === 'failing') return ['blocked', 'workflow-run-failed', 'applicable workflow ' + wf.file + ' concluded ' + run.conclusion];
      if (run.effect === 'pending') return ['pending', 'workflow-run-pending', 'applicable workflow ' + wf.file + ' is still running'];
      if (run.effect === 'skipped' || run.effect === 'neutral') {
        return workflowExclusions.has(wf.file) ? null
          : ['unverified', 'workflow-run-skipped-without-exclusion', 'applicable workflow ' + wf.file + ' run is ' + run.effect + ' without a recorded workflow exclusion'];
      }
      return ['unverified', 'workflow-run-unrecognized', 'applicable workflow ' + wf.file + ' run has an unrecognized status/conclusion (' + (run.status ?? '?') + '/' + (run.conclusion ?? '?') + ')'];
    }).filter(Boolean);
    if (workflowExclusions.has(wf.file)) notes.push('workflow ' + wf.file + ' skipped/neutral runs excluded: ' + workflowExclusions.get(wf.file) + ' (never satisfies a declared or required check)');
    if (!dispositions.length) continue;
    const worstRun = dispositions.reduce((acc, item) => (RANK[item[0]] > RANK[acc[0]] ? item : acc));
    add(worstRun[0], 'ci', worstRun[1], worstRun[2], wf.file);
  }

  const noCi = required.readable && required.github_required.length === 0 && !(declared?.length) && applicable.length === 0 &&
    o.rollup.readable && o.rollup.entries.length === 0 && o.runs.readable && o.runs.on_head.length === 0;

  // Local verification evidence (AC11, M7).
  let verification = null;
  if (policy.configured) {
    if (!o.verification) add('unverified', 'verification', 'verification-missing', 'no verification evidence is referenced; run the test stage and verify check first');
    else if (policy.verification_skipped) {
      // ci wait intermediate poll: the evidence check was deliberately not run. Pending (never ready, never invalid);
      // the final evaluation always checks it.
      add('pending', 'verification', 'verification-not-checked', 'the verification evidence is not checked on intermediate ci wait polls; the final evaluation checks it');
      verification = { evidence_path: o.verification.evidence_path, status: 'not-checked', verdict: null, evidence_sha256: null, pending: null };
    } else {
      const check = o.verification.check;
      if (!check || check.kind !== 'kordrun-verification-check') {
        const first = check?.diagnostics?.[0]?.message ?? check?.message ?? 'verify check did not accept the evidence';
        add('unverified', 'verification', 'verification-invalid', o.verification.evidence_path + ': ' + first);
        verification = { evidence_path: o.verification.evidence_path, status: 'invalid', verdict: null, evidence_sha256: null, pending: null };
      } else {
        verification = { evidence_path: o.verification.evidence_path, status: check.status, verdict: check.verdict, evidence_sha256: check.evidence_sha256 ?? null, pending: check.pending ?? null };
        if (check.status !== 'current') add('unverified', 'verification', 'verification-stale', 'verification evidence is stale: ' + (check.stale_reasons ?? []).map(item => item.code).join(', '));
        // K-6: verdict review-only (no command or additional check ran) is accepted once every applicable
        // review-only rule is reviewed; it is reported as review-only, never as passed.
        const pendingReview = check.pending?.review_only ?? [];
        if (check.verdict === 'review-only') {
          if (check.status === 'current' && !pendingReview.length) notes.push('verification verdict is review-only: no command ran; every applicable review-only rule is reviewed (not "verification passed")');
        } else if (check.verdict !== 'passed') add('unverified', 'verification', 'verification-' + (check.verdict ?? 'unknown'), 'verification verdict is ' + check.verdict);
        for (const id of pendingReview) add('pending', 'verification', 'review-only-pending', 'applicable review-only rule ' + id + ' has not been reviewed', id);
        // C9: version 2 evidence also reports device acceptance; version 1 check outputs have no device_status.
        const deviceStatus = check.device_status;
        if (deviceStatus === undefined || deviceStatus === 'not-applicable' || deviceStatus === 'passed') { /* nothing to add */ }
        else if (deviceStatus === 'failed') add('blocked', 'verification', 'device-failed', 'device acceptance status is failed');
        else if (deviceStatus === 'blocked-environment') add('blocked', 'verification', 'device-blocked-environment', 'device acceptance status is blocked-environment: the environment retry limit is reached; fix the device or emulator environment');
        else if (deviceStatus === 'incomplete') add('pending', 'verification', 'device-incomplete', 'device acceptance status is incomplete');
        else add('blocked', 'verification', 'device-unknown-status', 'device acceptance status is ' + deviceStatus);
      }
    }
  } else {
    notes.push('local verification is governed by project guidance and was not checked');
    if (o.verification) verification = { evidence_path: o.verification.evidence_path, status: 'not-checked', verdict: null, evidence_sha256: null, pending: null };
  }

  // Manual acceptance (M7): separate from CI; blocks readiness until evidence exists.
  const manual = [];
  const manualIds = new Set();
  o.manual.forEach((item, index) => {
    if (manualIds.has(item.id)) diagnostics.push(diag('manual-duplicate', '/manual_acceptance/' + index, 'duplicate manual acceptance id ' + item.id));
    manualIds.add(item.id);
    if (item.status === 'satisfied' && !item.evidence_exists) diagnostics.push(diag('manual-evidence-missing', '/manual_acceptance/' + index, item.id + ' is satisfied only with an existing in-task evidence_path'));
    manual.push({ id: item.id, status: item.status, evidence_path: item.evidence_path, reason: item.reason, satisfied: item.status === 'satisfied' && item.evidence_exists });
    if (item.status === 'pending') add('pending', 'manual', 'manual-pending', 'manual acceptance ' + item.id + ' has no evidence yet', item.id);
  });
  if (policy.configured) {
    if (Array.isArray(policy.manual_applicable)) {
      const expected = new Set(policy.manual_applicable);
      const same = expected.size === manualIds.size && [...expected].every(id => manualIds.has(id));
      if (!same) diagnostics.push(diag('manual-ids-mismatch', '/manual_acceptance', 'manual acceptance IDs must equal the applicable IDs in the verification evidence: ' + ([...expected].join(', ') || '(none)')));
    } else {
      const known = new Set(policy.manual_configured ?? []);
      for (const id of manualIds) if (!known.has(id)) diagnostics.push(diag('manual-unknown-id', '/manual_acceptance', 'manual acceptance ' + id + ' is not in the configuration'));
      for (const id of known) if (!manualIds.has(id)) {
        manual.push({ id, status: 'undecided', evidence_path: null, reason: null, satisfied: false });
        add('pending', 'manual', 'manual-undecided', 'manual acceptance ' + id + ' is configured but not decided', id);
      }
    }
  }

  // Carried-forward gates from earlier tasks on the same branch (M10).
  const listed = [];
  for (const task of o.branch_tasks ?? []) {
    if (task.unreadable) listed.push({ task: task.task, item: 'audit unreadable' });
    else for (const item of task.open_items ?? []) listed.push({ task: task.task, item });
  }
  const key = item => JSON.stringify([item.task, item.item]);
  const listedKeys = new Set(listed.map(key));
  const settledBy = new Map();
  o.carried.forEach((item, index) => {
    const k = key(item);
    if (settledBy.has(k)) diagnostics.push(diag('carried-duplicate', '/carried_gates/' + index, 'duplicate carried gate ' + item.task + ': ' + item.item));
    else if (!listedKeys.has(k)) diagnostics.push(diag('carried-unknown', '/carried_gates/' + index, 'carried gate does not match an open item of an earlier task on this branch'));
    else if (item.disposition === 'resolved' && !item.evidence_exists) diagnostics.push(diag('carried-evidence-missing', '/carried_gates/' + index, 'a resolved carried gate needs an existing in-task evidence_path'));
    settledBy.set(k, item);
  });
  const carriedGates = listed.map(item => {
    const entry = settledBy.get(key(item));
    const settled = entry?.disposition === 'resolved' && entry.evidence_exists;
    if (!entry) add('pending', 'carried', 'carried-gate-unsettled', item.task + ': ' + item.item + ' is not settled in the bundle', item.task);
    else if (entry.disposition === 'carried') add('pending', 'carried', 'carried-gate-open', item.task + ': ' + item.item + ' remains open', item.task);
    return { task: item.task, item: item.item, disposition: entry?.disposition ?? null, settled, evidence_path: entry?.evidence_path ?? null };
  });

  if (diagnostics.length) return { kind: 'kordrun-diagnostics', diagnostics };

  const worst = list => list.reduce((acc, item) => (RANK[item.effect] > RANK[acc] ? item.effect : acc), 'ready');
  const decision = worst(reasons);
  const ciWorst = worst(reasons.filter(item => item.area === 'ci' || item.area === 'required-set'));
  const ciState = noCi && ciWorst === 'ready' ? 'no-ci-configured' : ciWorst === 'ready' ? 'success' : ciWorst;
  if (ciState === 'no-ci-configured') notes.push('No CI configured: the required set is readable and empty, nothing is declared, no workflow applies and no check ran on the head');
  return {
    kind: 'kordrun-ci-readiness', schema_version: 1,
    decision, ready: decision === 'ready', ci_state: ciState,
    head, local_head: o.local_head,
    required_set: required, declared,
    checks, manual, carried_gates: carriedGates,
    verification, inventory: { files: o.inventory.files, matched_runs: matchedRuns, other_runs: otherRuns, workflows: o.inventory.workflows,
      unresolved: o.inventory.unresolved ?? [], decisions: o.inventory.decisions ?? [], derived: o.inventory.derived ?? null },
    reasons, warnings, notes,
    observed: {
      pr: { head: o.pr.head, base: o.pr.base, is_draft: o.pr.is_draft, state: o.pr.state, url: o.pr.url, readable: o.pr.readable, error: o.pr.error },
      head_recheck: o.head_recheck, rollup: o.rollup, runs: o.runs, check_runs: o.check_runs ?? null, exclusions: o.exclusions,
      workflow_inventory: o.inventory.workflows, branch_tasks: o.branch_tasks,
    },
  };
}

const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const invalid = diagnostics => ({ output: { kind: 'kordrun-diagnostics', diagnostics }, exitCode: 2 });

function parseCli(args) {
  const positionals = [];
  let input = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--input') { if (input !== null || i + 1 >= args.length) return null; input = args[++i]; }
    else if (arg.startsWith('--input=')) { if (input !== null) return null; input = arg.slice('--input='.length); }
    else if (arg.startsWith('--')) return null;
    else positionals.push(arg);
  }
  return positionals.length === 1 && input ? { taskPath: positionals[0].replaceAll('\\', '/').replace(/\/+$/, ''), input: input.replaceAll('\\', '/') } : null;
}

/** Effective delivery mode of a configured task (latest resolution, which includes recorded user-instruction overrides). */
export function deliveryModeOf(configuration) {
  if (!configuration?.configured) return 'pull-request';
  const effective = configuration.latest?.resolution?.effective ?? configuration.resolution?.effective;
  return effective?.task?.delivery_mode === 'local-commit' ? 'local-commit' : 'pull-request';
}

function localCommitBlocked(configuration, taskPath) {
  const reason = { effect: 'blocked', area: 'delivery', code: 'local-commit', message: LOCAL_COMMIT_NOTE };
  return {
    output: {
      kind: 'kordrun-ci-readiness', schema_version: 1, decision: 'blocked', ready: false, ci_state: 'not-run', delivery_mode: 'local-commit',
      task: { path: taskPath, branch: configuration.task?.branch ?? null },
      configuration: { record_sequence: configuration.latest?.sequence ?? null, resolution_path: configuration.latest?.resolution_path ?? null },
      reasons: [reason], warnings: [], notes: [LOCAL_COMMIT_NOTE],
    },
    exitCode: 1,
  };
}

/**
 * CLI: ci-readiness <task-dir> --input <bundle>. deps per R3.4. options.skipVerification (internal, never a CLI flag) is
 * used by ci wait for intermediate polls only: the verification evidence check is not run and a pending
 * verification-not-checked reason stands in for it, which leaves ci_state unchanged (it covers only CI and required-set
 * reasons); the final evaluation is always full.
 */
export async function ciReadinessMain(args, deps, { skipVerification = false } = {}) {
  const cli = parseCli(args);
  if (!cli) return invalid([diag('usage', '', 'Usage: ci-readiness <task-dir> --input <bundle.json> (bundle path inside the task directory)')]);
  const { taskPath } = cli;
  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', 'configuration changed since the last resolution; run runtime resume ' + taskPath + ' first',
      { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  // A local-commit task (explicit user instruction) has no PR and no CI: blocked without reading the bundle.
  if (deliveryModeOf(configuration) === 'local-commit') return localCommitBlocked(configuration, taskPath);

  const bundleRel = cli.input.startsWith(taskPath + '/') ? cli.input.slice(taskPath.length + 1) : cli.input;
  if (!safeTaskRelative(bundleRel)) return invalid([diag('bundle-path', '', 'the bundle must be a path inside the task directory')]);
  const readText = rel => decodeText(deps.readTaskFile(taskPath, rel, { maxBytes: MAX_BYTES }));
  const exists = rel => { try { return deps.taskFileExists(taskPath, rel); } catch { return false; } };
  if (!exists(bundleRel)) return invalid([diag('bundle-missing', '', 'bundle ' + bundleRel + ' does not exist in the task directory')]);
  let bundle;
  try { bundle = JSON.parse(readText(bundleRel)); } catch (error) {
    return invalid([diag('bundle-unreadable', '', 'bundle ' + bundleRel + ' is not readable JSON: ' + String(error.message).split(/\r?\n/)[0])]);
  }
  const shape = validateBundle(bundle);
  if (shape.length) return invalid(shape);

  const diagnostics = [];
  const read = (rel, pointer) => {
    if (!exists(rel)) { diagnostics.push(diag('bundle-file-missing', pointer, rel + ' does not exist in the task directory')); return null; }
    try { return readText(rel); } catch (error) { diagnostics.push(diag('bundle-file-unreadable', pointer, rel + ': ' + String(error.message).split(/\r?\n/)[0])); return null; }
  };
  const sources = {};
  for (const key of SOURCES) {
    const entry = bundle[key];
    if (!entry) { sources[key] = null; continue; }
    sources[key] = {
      exit_status: entry.exit_status,
      stdout: entry.path ? read(entry.path, '/' + key + '/path') : null,
      stderr: entry.stderr_path ? read(entry.stderr_path, '/' + key + '/stderr_path') : null,
    };
  }
  const evidenceExists = {};
  for (const item of [...(bundle.manual_acceptance ?? []), ...(bundle.carried_gates ?? [])]) {
    if (item.evidence_path) evidenceExists[item.evidence_path] = exists(item.evidence_path);
  }
  if (bundle.verification && !exists(bundle.verification.evidence_path)) {
    diagnostics.push(diag('bundle-file-missing', '/verification/evidence_path', bundle.verification.evidence_path + ' does not exist in the task directory'));
  }
  if (diagnostics.length) return invalid(diagnostics);

  // Git observations through deps.git only.
  const head = bundle.intended_head;
  let inventory;
  try {
    deps.git(deps.root, 'rev-parse', '--verify', '--quiet', '--end-of-options', head + '^{commit}');
    // Workflow blobs are read as raw bytes (deps.gitBytes: untrimmed, undecoded); the listing may use the text helper.
    // The head branch is the task's recorded branch (task.json), never a new git call.
    const readGit = (...gitArgs) => (gitArgs[0] === 'cat-file' && deps.gitBytes ? deps.gitBytes(deps.root, ...gitArgs) : deps.git(deps.root, ...gitArgs));
    inventory = deriveInventory(readGit, head, { defaultBranch: bundle.base_branch, headBranch: configuration.task?.branch ?? null });
  } catch {
    return precondition('head-unavailable', 'the intended head ' + head + ' is not available locally; fetch it before evaluating readiness', { intended_head: head });
  }
  let localHead = null;
  try { localHead = deps.git(deps.root, 'rev-parse', 'HEAD'); } catch { /* reported as local-head-differs */ }

  const effective = configuration.configured ? (configuration.latest?.resolution?.effective ?? configuration.resolution?.effective ?? {}) : null;
  let verificationCheck = null;
  let manualApplicable = null;
  if (configuration.configured && bundle.verification) {
    const rel = bundle.verification.evidence_path;
    if (!skipVerification) {
      const result = await deps.checkVerification(taskPath, rel, { configuration });
      verificationCheck = result?.output ?? result ?? null;
    }
    try {
      const evidence = JSON.parse(readText(rel));
      const decided = evidence?.decisions?.manual_acceptance;
      if (Array.isArray(decided)) manualApplicable = decided.filter(item => item?.applies === true).map(item => item.id);
    } catch { /* the check result already reports unreadable evidence */ }
  }
  const branchTasks = deps.listBranchTasks
    ? deps.listBranchTasks(deps.root, { branch: configuration.task?.branch, tasksRoot: configuration.tasksRoot, exclude: taskPath })
    : [];

  const normalized = normalize({ bundle, sources, inventory, local_head: localHead, evidence_exists: evidenceExists,
    verification_check: verificationCheck, branch_tasks: branchTasks });
  if (normalized.diagnostics.length) return invalid(normalized.diagnostics);
  const policy = {
    configured: Boolean(configuration.configured),
    declared: effective ? effective.ci?.required_checks ?? null : null,
    expected_base: effective ? effective.repository?.default_branch ?? null : configuration.task?.default_branch ?? null,
    manual_configured: effective ? (effective.manual_acceptance ?? []).map(item => item.id) : [],
    manual_applicable: manualApplicable,
    verification_skipped: Boolean(skipVerification && configuration.configured && bundle.verification),
  };
  const output = evaluateReadiness(normalized, policy);
  if (output.kind === 'kordrun-diagnostics') return invalid(output.diagnostics);
  return { output, exitCode: output.ready ? 0 : 1 };
}
