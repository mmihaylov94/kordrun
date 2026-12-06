# D007 — implementer B (new) — delivery context and CI readiness

Task: docs/tasks/2026-12-05-config-aware-verification, branch feat/2026-12-05-config-aware-verification.
Plan = revision 1 (agents/002-planner-resume-result.md) + revision 3 delta
(agents/005-planner-revision-result.md, which wins where they differ) + decisions.md (U-1, U-2,
critique dispositions). Request: prompts/001.md (section 3). Real GitHub response shapes:
evidence/gh-samples/ (README.md explains them) — follow these, do not invent shapes.

## Ownership (edit only these)

- new `tools/workflow/delivery.mjs`: `deliveryContextMain(args, deps)`, `slugFromRemoteUrl(url)`,
  `deliveryContext(...)` per AC9 (R3.2), U-2 and M9: configured values from
  `deps.taskConfiguration` (latest resolution effective settings), bootstrap values otherwise;
  fetch + all push URLs; never print raw URLs; problems list; push/PR argv arrays; `earlier_tasks`
  from `deps.listBranchTasks`. Exit 0 ok / 1 problems / 3 precondition. Git only through `deps.git`.
- new `tools/workflow/ci-readiness.mjs`: pure `normalize(...)` + `evaluateReadiness(normalized,
  policy)` (no I/O) and `ciReadinessMain(args, deps)` reading the bundle and referenced files through
  `deps.readTaskFile`/`deps.taskFileExists`, `git ls-tree`/`rev-parse` through `deps.git`, verification
  through `deps.checkVerification`, carried gates through `deps.listBranchTasks`. Implement AC11–AC13
  and R3.6 exactly (state mapping, ruleset allowlist, legacy protection via branch endpoint + admin
  endpoint stderr classification, exclusions only for skipped/neutral, inventory vs ls-tree,
  manual acceptance, carried gates, head recheck, drift warnings, no-ci-configured vs unverified,
  precedence blocked > unverified > pending > ready). Separate observed inputs from the decision in
  the output and keep reasons explaining pending/blocked states. No child_process import.
- `plugin/skills/commit/SKILL.md` and `plugin/skills/ci/SKILL.md`: use `delivery-context` (remote,
  default branch, prefixes, slug, push/PR argv) instead of hardcoded `origin`/`bug/`; keep branch
  ownership, explicit staging, existing-PR reuse, draft-before-update, no force push, no merge,
  the ready_for_review trigger rule and the 15-minute polling bound; CI skill: save each gh call's
  stdout/stderr/exit status as task evidence through the normal shell tool (URL-encode branch names
  in REST paths), build the bundle, run `ci-readiness`, read the JSON decision, recheck the head
  immediately before `gh pr ready`; unconfigured tasks may use it too. Keep both files compact.

Implementer A concurrently owns plugin-runtime.mjs (provides `deps`: `root, taskConfiguration,
listBranchTasks, git, readTaskFile, taskFileExists, manifest, compareManifests, checkVerification`,
and wires your mains via dynamic import), verification.mjs, command-render.mjs, task-record.mjs and
the test skill. Do not import A's modules; do not edit their files, tests/, or docs/. Do not touch
config-loader.mjs, .github/, the installed plugin under ~/.claude, or global settings.

## Verification

Exercise your pure functions with ad-hoc node scripts in `.kordrun/` (scratch, ignored) using the
gh-samples, plus `node --check` on your modules. Do not run shared suites or the new test files.

## Report

Changed files, exact exported signatures and output shapes (state any deviation from R3.4/R3.5
precisely), what you exercised and its results, known limitations. Keep it compact.
