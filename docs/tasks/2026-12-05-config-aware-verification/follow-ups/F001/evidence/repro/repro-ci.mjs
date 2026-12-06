// F001 reproduction for findings 1 and 2: pure normalize + evaluateReadiness, offline fixtures only.
import { normalize, evaluateReadiness } from '../../tools/workflow/ci-readiness.mjs';
import { prView, statusContext, checkRun, runEntry, rulesWith, LINUX, WINDOWS, WORKFLOW_NAME, WORKFLOW_FILE } from '../../tests/ci-fixtures.mjs';

const HEAD = 'a'.repeat(40);
const src = value => ({ exit_status: 0, stdout: JSON.stringify(value), stderr: '' });
const branchNone = { name: 'main', protected: true, protection: { enabled: false, required_status_checks: { enforcement_level: 'off', contexts: [], checks: [] } } };
function run({ rollup, runs, rules, branch = branchNone, workflows, exclusions = [] }) {
  const bundle = {
    schema_version: 1, intended_head: HEAD, base_branch: 'main',
    pr_view: { path: 'e/pr.json', exit_status: 0, stderr_path: null },
    head_recheck: { path: 'e/h.json', exit_status: 0, stderr_path: null },
    run_list: { path: 'e/runs.json', exit_status: 0, stderr_path: null },
    rulesets: { path: 'e/rules.json', exit_status: 0, stderr_path: null },
    branch: { path: 'e/branch.json', exit_status: 0, stderr_path: null },
    branch_protection: null,
    workflow_inventory: { workflows }, exclusions, manual_acceptance: [], carried_gates: [], verification: null,
  };
  const sources = { pr_view: src(prView({ head: HEAD, checks: rollup })), head_recheck: src({ headRefOid: HEAD }), run_list: src(runs), rulesets: src(rules), branch: src(branch) };
  const n = normalize({ bundle, sources, workflow_files: workflows.map(w => w.file), local_head: HEAD });
  if (n.diagnostics.length) return { diagnostics: n.diagnostics };
  const r = evaluateReadiness(n, { configured: false });
  return { decision: r.decision, reasons: r.reasons?.map(x => x.code + ': ' + x.message), required: r.required_set?.sources?.rulesets?.integration_ids };
}

// Finding 1a: rulesets require the two checks from integration 15368 (GitHub Actions), but only
// generic StatusContext entries with the same names succeed on the head.
console.log('F1a ruleset integration_id, StatusContext same names:', JSON.stringify(run({
  rollup: [statusContext(LINUX, 'SUCCESS'), statusContext(WINDOWS, 'SUCCESS')],
  runs: [], rules: rulesWith(), workflows: [],
}), null, 1));

// Finding 1b: legacy protection requires app_id 15368 for the same checks; StatusContext entries satisfy it.
const legacyApp = { name: 'main', protected: true, protection: { enabled: true, required_status_checks: { enforcement_level: 'non_admins', contexts: [LINUX], checks: [{ context: LINUX, app_id: 15368 }] } } };
console.log('F1b legacy app_id, StatusContext same name:', JSON.stringify(run({
  rollup: [statusContext(LINUX, 'SUCCESS')], runs: [], rules: [], branch: legacyApp, workflows: [],
}), null, 1));

// Finding 2: an applicable workflow has a skipped run on the intended head, emits no checks,
// expected_checks is empty and no exclusion is recorded.
console.log('F2 skipped applicable workflow, no checks, no exclusion:', JSON.stringify(run({
  rollup: [], runs: [runEntry({ head: HEAD, conclusion: 'skipped' })], rules: [],
  workflows: [{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: true, expected_checks: [], note: null }],
}), null, 1));
for (const conclusion of ['neutral', 'something_new']) console.log('F2 ' + conclusion + ':', JSON.stringify(run({
  rollup: [], runs: [runEntry({ head: HEAD, conclusion })], rules: [],
  workflows: [{ file: WORKFLOW_FILE, name: WORKFLOW_NAME, applicable: true, expected_checks: [], note: null }],
})));
