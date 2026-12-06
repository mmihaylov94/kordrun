// Offline GitHub response fixtures for the CI-readiness tests (tests/ci-readiness.test.mjs).
//
// PROVENANCE. The constants below named after a sample file are the exact bytes of the real read-only `gh` outputs the
// coordinator captured on 2026-12-05 from the public mmihaylov94/kordrun repository (PR 6, branch main):
//   docs/tasks/2026-12-05-config-aware-verification/evidence/gh-samples/{pr-view-6.json, pr-checks-6.json, run-list-6.json,
//   rules-branches-main.json, branch-main.json, branch-protection-main.json, branch-protection-main.stderr,
//   branch-protection-slash-name-not-found.stderr}   (see that folder's README.md for the commands and exit statuses).
// They are embedded verbatim because the task folder is not part of a consuming checkout and tests must stay offline.
// Everything built by the helper functions further down is derived from those shapes, with these deliberate changes:
//   - the PR head SHA is replaced by the head of the isolated test repository (the real head is not a local commit);
//   - check states, conclusions, names and rule types are varied to exercise each decision-table row;
//   - the StatusContext shape (external commit statuses), the legacy `protection.enabled: true` branch body and a
//     200 body of the admin protection endpoint are NOT in the samples: they follow GitHub's documented REST/GraphQL
//     field names (`context`, `state`, `targetUrl`; `required_status_checks.contexts/checks`) and are marked "constructed".
// No test reaches the network or a real token.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

/** pr-view-6.json, verbatim. */
export const PR_VIEW_6 = String.raw`{"baseRefName":"main","headRefOid":"846679f48f379c60df5950c52a3f22240be71907","isDraft":false,"state":"MERGED","statusCheckRollup":[{"__typename":"CheckRun","completedAt":"2026-12-05T20:00:11Z","conclusion":"SUCCESS","detailsUrl":"https://github.com/mmihaylov94/kordrun/actions/runs/47562714608/job/145807462631","name":"Workflow tooling checks (Linux)","startedAt":"2026-12-05T19:59:26Z","status":"COMPLETED","workflowName":"Kordrun tooling CI"},{"__typename":"CheckRun","completedAt":"2026-12-05T20:03:59Z","conclusion":"SUCCESS","detailsUrl":"https://github.com/mmihaylov94/kordrun/actions/runs/47562714608/job/145807462346","name":"Workflow tooling checks (Windows)","startedAt":"2026-12-05T19:59:27Z","status":"COMPLETED","workflowName":"Kordrun tooling CI"}],"url":"https://github.com/mmihaylov94/kordrun/pull/6"}
`;

/** pr-checks-6.json, verbatim. */
export const PR_CHECKS_6 = String.raw`[{"bucket":"pass","event":"pull_request","link":"https://github.com/mmihaylov94/kordrun/actions/runs/47562714608/job/145807462346","name":"Workflow tooling checks (Windows)","state":"SUCCESS","workflow":"Kordrun tooling CI"},{"bucket":"pass","event":"pull_request","link":"https://github.com/mmihaylov94/kordrun/actions/runs/47562714608/job/145807462631","name":"Workflow tooling checks (Linux)","state":"SUCCESS","workflow":"Kordrun tooling CI"}]
`;

/** run-list-6.json, verbatim. */
export const RUN_LIST_6 = String.raw`[{"conclusion":"success","databaseId":47562714608,"event":"pull_request","headSha":"846679f48f379c60df5950c52a3f22240be71907","status":"completed","url":"https://github.com/mmihaylov94/kordrun/actions/runs/47562714608","workflowName":"Kordrun tooling CI"}]
`;

/** rules-branches-main.json, verbatim. */
export const RULES_BRANCHES_MAIN = String.raw`[{"type":"deletion","ruleset_source_type":"Repository","ruleset_source":"mmihaylov94/kordrun","ruleset_id":28811356},{"type":"non_fast_forward","ruleset_source_type":"Repository","ruleset_source":"mmihaylov94/kordrun","ruleset_id":28811356},{"type":"pull_request","parameters":{"required_approving_review_count":0,"dismiss_stale_reviews_on_push":false,"required_reviewers":[],"require_code_owner_review":false,"require_last_push_approval":false,"required_review_thread_resolution":true,"require_extra_approval_for_unattributed_changes":true,"allowed_merge_methods":["squash"]},"ruleset_source_type":"Repository","ruleset_source":"mmihaylov94/kordrun","ruleset_id":28811356},{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"do_not_enforce_on_create":false,"required_status_checks":[{"context":"Workflow tooling checks (Linux)","integration_id":15368},{"context":"Workflow tooling checks (Windows)","integration_id":15368}]},"ruleset_source_type":"Repository","ruleset_source":"mmihaylov94/kordrun","ruleset_id":28811356}]`;

/** branch-main.json, verbatim. */
export const BRANCH_MAIN = String.raw`{"name":"main","commit":{"sha":"cba07102cd5c1d8373a82ea2adbdc90ce9ac541e"},"protected":true,"protection":{"enabled":false,"required_status_checks":{"enforcement_level":"off","contexts":[],"checks":[]}},"protection_url":"https://api.github.com/repos/mmihaylov94/kordrun/branches/main/protection"}
`;

/** branch-protection-main.json, verbatim. */
export const BRANCH_PROTECTION_MAIN_BODY = String.raw`{"message":"Branch not protected","documentation_url":"https://docs.github.com/rest/branches/branch-protection#get-branch-protection","status":"404"}`;

/** branch-protection-main.stderr, verbatim. */
export const BRANCH_PROTECTION_MAIN_STDERR = String.raw`gh: Branch not protected (HTTP 404)
`;

/** branch-protection-slash-name-not-found.stderr, verbatim. */
export const BRANCH_NOT_FOUND_STDERR = String.raw`gh: Branch not found (HTTP 404)
`;

export const SAMPLE_HEAD = '846679f48f379c60df5950c52a3f22240be71907';
export const LINUX = 'Workflow tooling checks (Linux)';
export const WINDOWS = 'Workflow tooling checks (Windows)';
export const WORKFLOW_NAME = 'Kordrun tooling CI';
export const WORKFLOW_FILE = '.github/workflows/tooling.yml';
export const PROTECTION_NOT_FOUND_STDERR = 'gh: Not Found (HTTP 404)\n';
export const FORBIDDEN_STDERR = 'gh: Resource not accessible by integration (HTTP 403)\n';
export const RULES_FORBIDDEN_STDERR = 'gh: Must have admin rights to Repository. (HTTP 403)\n';
export const STAMP = '2026-12-05T20:00:00Z';

export const SAMPLES = {
  prView: JSON.parse(PR_VIEW_6), prChecks: JSON.parse(PR_CHECKS_6), runList: JSON.parse(RUN_LIST_6),
  rules: JSON.parse(RULES_BRANCHES_MAIN), branch: JSON.parse(BRANCH_MAIN)
};

/** A StatusCheckRollup CheckRun in the sample shape. Incomplete runs have an empty conclusion, as gh prints them. */
export const checkRun = (name, { status = 'COMPLETED', conclusion = 'SUCCESS', workflowName = WORKFLOW_NAME } = {}) => ({
  __typename: 'CheckRun', completedAt: status === 'COMPLETED' ? STAMP : '0001-01-01T00:00:00Z', conclusion: status === 'COMPLETED' ? conclusion : '',
  detailsUrl: 'https://github.com/example/repo/actions/runs/1/job/' + (name.length + 100), name, startedAt: STAMP, status, workflowName
});
/** A CheckRun posted by an external app: no workflow name. */
export const externalCheckRun = (name, options = {}) => checkRun(name, { ...options, workflowName: '' });
/** Constructed (not in the samples): a commit status context as the rollup lists it. */
export const statusContext = (context, state) => ({ __typename: 'StatusContext', context, startedAt: STAMP, state, targetUrl: 'https://ci.example.invalid/build/1' });
export const successChecks = () => [checkRun(LINUX), checkRun(WINDOWS)];

/** Sample-shaped `gh pr view --json headRefOid,baseRefName,isDraft,url,state,statusCheckRollup` body. */
export const prView = ({ head, base = 'main', checks = successChecks(), isDraft = true, state = 'OPEN' }) =>
  ({ baseRefName: base, headRefOid: head, isDraft, state, statusCheckRollup: checks, url: 'https://github.com/example/repo/pull/7' });
/** Sample-shaped `gh run list` item. */
export const runEntry = ({ head, workflowName = WORKFLOW_NAME, status = 'completed', conclusion = 'success', id = 1 }) => ({
  conclusion: status === 'completed' ? conclusion : '', databaseId: id, event: 'pull_request', headSha: head, status,
  url: 'https://github.com/example/repo/actions/runs/' + id, workflowName
});
/** The real ruleset sample with its required contexts replaced (`null` removes the required_status_checks rule). */
// F001/R-1: `integrationId` binds every context to a provider (15368 is GitHub Actions); `false` omits the field and `null` sends null (any provider).
// A context may also be {context, integrationId} to bind one context differently.
export const rulesWith = ({ contexts = [LINUX, WINDOWS], integrationId = 15368, extra = [] } = {}) => [
  ...SAMPLES.rules.flatMap(rule => {
    if (rule.type !== 'required_status_checks') return [rule];
    if (contexts === null) return [];
    return [{ ...rule, parameters: { ...rule.parameters, required_status_checks: contexts.map(entry => {
      const item = typeof entry === 'string' ? { context: entry, integrationId } : { integrationId, ...entry };
      return item.integrationId === false ? { context: item.context } : { context: item.context, integration_id: item.integrationId };
    }) } }];
  }),
  ...extra
];
export const unknownRule = type => ({ type, parameters: {}, ruleset_source_type: 'Repository', ruleset_source: 'example/repo', ruleset_id: 99 });
/** Constructed: legacy branch protection enabled on `GET branches/<name>` (enabled: false is the real sample). */
// F001/R-1: `appId` is the legacy required check's app_id (a positive number binds; null, -1 or absent means any provider).
export const legacyBranch = ({ contexts = [], checks = [], appId = null, enforcement = 'non_admins', withChecks = true } = {}) => ({
  name: 'main', commit: { sha: SAMPLE_HEAD }, protected: true,
  protection: withChecks ? { enabled: true, required_status_checks: { enforcement_level: enforcement, contexts, checks: checks.map(context => ({ context, app_id: appId })) } } : { enabled: true },
  protection_url: 'https://api.github.com/repos/example/repo/branches/main/protection'
});
/** Constructed: 200 body of the admin `branches/<name>/protection` endpoint. */
export const adminProtection = ({ contexts = [], checks = [], appId = null } = {}) => ({ url: 'https://api.github.com/x', required_status_checks: { strict: true, contexts, checks: checks.map(context => ({ context, app_id: appId })) } });

// F001/R-1: `gh api repos/<slug>/commits/<head>/check-runs --paginate --slurp` (constructed: the shape follows the GitHub REST check-runs
// response, `app.id` being the provider; no live sample is stored). An object `{check_runs: [...]}` or an array of such pages.
export const ACTIONS_APP_ID = 15368;
export const OTHER_APP_ID = 4242;
export const providerRun = (name, { app = ACTIONS_APP_ID, status = 'completed', conclusion = 'success', head = SAMPLE_HEAD, id } = {}) => ({
  id: id ?? 7000 + name.length, name, head_sha: head, status, conclusion: status === 'completed' ? conclusion : null,
  app: { id: app, slug: app === ACTIONS_APP_ID ? 'github-actions' : 'other-app' }
});
export const checkRunsPage = runs => ({ total_count: runs.length, check_runs: runs });
/** The `--slurp` form: one array holding one object per page. */
export const checkRunsPages = (...pages) => pages.map(runs => checkRunsPage(runs));
/** The check runs a consistent GitHub would list for a rollup: workflow check runs belong to Actions, others to another app; status contexts are not check runs. */
export function checkRunsFromRollup(pr, head) {
  const entries = Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup.filter(entry => entry.__typename === 'CheckRun') : [];
  return checkRunsPage(entries.map(entry => providerRun(entry.name, {
    app: entry.workflowName ? ACTIONS_APP_ID : OTHER_APP_ID, status: String(entry.status).toLowerCase(), conclusion: String(entry.conclusion || '').toLowerCase() || null, head
  })));
}

/** A failed gh call: nothing on stdout, the given stderr, exit status 1. */
export const failed = (stderr, exit = 1) => ({ __failed: true, stderr, exit });
/** Text written exactly as given instead of being JSON-encoded. */
export const raw = text => ({ __raw: text });

// Windows PowerShell 5.1 file encodings (M-2): `>` writes UTF-16LE with a BOM, `Out-File -Encoding utf8` writes UTF-8 with a BOM.
export const utf16le = text => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
export const utf16be = text => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]);
export const utf8bom = text => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
/**
 * What Windows PowerShell 5.1 saves for `gh ... 2> err.txt`: the native stderr line wrapped as an error record
 * ("gh : <stderr>") followed by the position and CategoryInfo lines, with CRLF line ends.
 */
export const ps51Stderr = stderr => ['gh : ' + stderr.trimEnd(), 'At line:1 char:1', '+ gh api repos/example/repo/branches/main 2> err.txt',
  '+ ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
  '    + CategoryInfo          : NotSpecified: (gh: Branch not found (HTTP 404):String) [], RemoteException',
  '    + FullyQualifiedErrorId : NativeCommandError', ' ', ''].join('\r\n');

export const defaultWorkflows = () => [{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: true, expected_checks: [LINUX, WINDOWS], note: 'runs on every pull request' }];

/** A workflow whose facts are all derived: literal name, pull_request (applicable), matrix names LINUX and WINDOWS. */
export const DERIVED_WORKFLOW_YAML = 'name: ' + WORKFLOW_NAME + '\non: pull_request\njobs:\n  tooling:\n    name: Workflow tooling checks (${{ matrix.label }})\n' +
  '    strategy:\n      matrix:\n        include:\n          - label: Linux\n          - label: Windows\n';
/** A workflow with a literal name whose applicability (paths filter) and job `checks` (reusable workflow) need audited decisions. */
export const DECIDABLE_WORKFLOW_YAML = 'name: ' + WORKFLOW_NAME + "\non:\n  pull_request:\n    paths:\n      - 'tools/**'\njobs:\n  checks:\n" +
  '    uses: ./.github/workflows/reusable-checks.yml\n';
export const DECIDABLE_JOB = 'job:checks';
/** Audited decisions for DECIDABLE_WORKFLOW_YAML equivalent to an inventory entry { applicable, expected_checks, note }. */
export const inventoryDecisions = (workflows = defaultWorkflows()) => workflows.flatMap(workflow => [
  { file: workflow.file, fact: 'applicability', applicable: workflow.applicable, reason: workflow.note ?? 'the fixture workflow runs for this change' },
  ...(workflow.applicable ? [{ file: workflow.file, fact: DECIDABLE_JOB, expected_checks: [...workflow.expected_checks], reason: 'the reusable workflow posts these checks' }] : [])
]);

/**
 * Write one saved gh observation set and its bundle below <taskPath>/evidence/ci/<id>/ and return
 * { rel (task-relative bundle path), arg (CLI argument), bundle, dir }.
 * spec members (all optional except head): head, prHead, base, prBase, checks, pr, recheck, runs, rulesets, branch, protection,
 * decisions, exclusions, manual, carried, verification, bundle (a function editing the finished bundle).
 */
export function writeGhCase(p, taskPath, id, spec) {
  if (Object.hasOwn(spec, 'workflows')) throw new Error('writeGhCase: spec.workflows was replaced by spec.decisions (the inventory is derived).');
  const head = spec.head;
  const dirRel = `evidence/ci/${id}`;
  const taskDir = join(p.root, ...taskPath.split('/'));
  const put = (name, text) => {
    const file = join(taskDir, ...dirRel.split('/'), name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return `${dirRel}/${name}`;
  };
  const source = (name, value) => {
    if (value === null) return null;
    if (value?.__failed) return { path: null, exit_status: value.exit, stderr_path: put(name + '.stderr', value.stderr) };
    return { path: put(name + '.json', value?.__raw ?? JSON.stringify(value)), exit_status: 0, stderr_path: null };
  };
  const has = key => Object.hasOwn(spec, key);
  const pr = has('pr') ? spec.pr : prView({ head: spec.prHead ?? head, base: spec.prBase ?? spec.base ?? 'main', checks: spec.checks ?? successChecks() });
  // Unless a case says otherwise, the check_runs observation is consistent with the rollup (pass `checkRuns: null` for not observed).
  const prBody = pr?.__raw !== undefined ? (() => { try { return JSON.parse(pr.__raw); } catch { return null; } })() : pr?.__failed ? null : pr;
  const checkRuns = has('checkRuns') ? spec.checkRuns : (prBody ? checkRunsFromRollup(prBody, head) : null);
  const recheck = has('recheck') ? spec.recheck : head;
  const runs = has('runs') ? spec.runs : [runEntry({ head })];
  const bundle = {
    schema_version: 1,
    intended_head: head,
    base_branch: spec.base ?? 'main',
    pr_view: source('pr-view', pr),
    head_recheck: recheck === null ? null : source('head-recheck', typeof recheck === 'string' ? { headRefOid: recheck } : recheck),
    run_list: source('run-list', runs),
    check_runs: source('check-runs', checkRuns),
    rulesets: source('rulesets', has('rulesets') ? spec.rulesets : rulesWith()),
    branch: source('branch', has('branch') ? spec.branch : SAMPLES.branch),
    branch_protection: has('protection') ? source('branch-protection', spec.protection) : null,
    // The workflow inventory is derived from the head; only undeterminable facts carry audited decisions.
    decisions: spec.decisions ?? [],
    exclusions: spec.exclusions ?? [],
    manual_acceptance: spec.manual ?? [],
    carried_gates: spec.carried ?? [],
    verification: spec.verification ? { evidence_path: spec.verification } : null
  };
  if (spec.bundle) spec.bundle(bundle);
  const encode = { utf16le, utf16be, utf8bom }[spec.bundleEncoding] ?? (text => text);
  const rel = put('bundle.json', encode(JSON.stringify(bundle, null, 2) + '\n'));
  return { rel, arg: `${taskPath}/${rel}`, bundle, dir: `${taskPath}/${dirRel}` };
}
