# Implementer B brief (D007, W-impl-b, new): execution (verify run, ci wait, process runner)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping (feature, branch
feat/2026-12-09-lightweight-default-batched-bookkeeping, unconfigured repository). Request: prompts/001.md.
Settled plan: agents/005-planner-revision-result.md (revision 2; refers to agents/002-planner-result.md
for unchanged interfaces: verify run output/evidence layout, ci wait output/stop rules/evidence layout,
exit codes). User answers: questions/001.md. Dispositions: decisions/001-critique-dispositions.md.

Your slice (implement only these files):
- New tools/workflow/process-runner.mjs: the only new module that starts processes. runLine (section
  2.6 shells: pwsh/powershell.exe -EncodedCommand, /bin/sh -c, Git Bash on Windows skipping System32,
  shell:false, fixed argv, stdin ignored, per-command timeout with process-tree kill, streamed capture)
  and ghRead(kind, params) over the closed template list of section 2.7 with strict parameter checks.
- New tools/workflow/verify-run.mjs: criteria 15-24; same selection/route/template/run lines as verify
  select (export and reuse the shared planner from verification.mjs, do not duplicate it); evidence
  layout and schema 3 `execution`; two-step device flow (2.4) with --annotations (2.3); retry of
  interrupted runs executing only remaining commands; already-verified; --rerun; timeout rule
  (expected_minutes x3 else --timeout-minutes, default 60); changed-during-run; scrub set and fail-closed
  leak check (2.6); v1 -> exit 2 usage.v2-only; unconfigured -> configured:false; shell-unavailable exit 3.
  Spawner injected (no child_process import here).
- New tools/workflow/ci-wait.mjs: criteria 26-29 and rev 1 stop rules; gh, clock, sleep injected; poll
  dirs only on changed outputs; rulesets/branch/protection once per wait; intermediate polls with
  skipVerification; full final evaluation with head recheck; wait.json last; --once; ready_observed_at;
  no records, never gh pr ready or any write; unconfigured supported; local-commit no gh calls.
- tools/workflow/verification.mjs: shared planner export, isV2Family at every schema_version === 2 site,
  TOP_V3 and schema 3 check (tampered outputs, misaligned results/timings, leaks in execution); stays
  free of process calls.
- tools/workflow/ci-readiness.mjs: internal skipVerification option only.
- tools/workflow/plugin-runtime.mjs: `verify run` and `ci wait` dispatch (dynamic import), help text
  (update the "never executes" wording), read task.json `workflow` and pass it to task-record's
  recordTask/main as option `workflow` (P2), map the TASK_LOCKED error from task-record to
  {"kind":"kordrun-precondition","code":"task-locked",...} exit 3 (P1).
- scripts/plugin-package.mjs: add the three new modules.
- plugin/skills/test/SKILL.md (verify run preferred for v2 configs; select/check stay the manual and
  v1 path) and plugin/skills/ci/SKILL.md (ci wait in the background then yield; progress start recorded
  before launch; no commits/pushes during a wait; ci wait --once immediately before gh pr ready; manual
  steps stay the fallback).

Not yours (implementer A, in parallel): task-record.mjs, audit-report.mjs and all other docs/skills/agents.
A implements the `workflow` option and TASK_LOCKED throwing in task-record; rely on the P1/P2 contracts.
Not yours (test writer): any tests/ file, package.json. Do not touch docs/tasks/ except reading.

Verification: run focused existing tests for what you touch (node --test tests/verification.test.mjs
tests/verification-route.test.mjs tests/device-scope.test.mjs tests/ci-readiness.test.mjs
tests/verification-dayflow-shape.test.mjs tests/ci-inventory.test.mjs tests/plugin.test.mjs) and a
quick manual smoke of verify run / ci wait against a temporary fixture if practical; existing tests must
pass unmodified except the plugin artifact list/count and the static guard lists, which the test writer
updates (report those expected failures). Do not run the full suite. Report: files changed, interfaces
as implemented (deviations with reasons), exported functions the tests should call, focused checks with
results, limitations. Do not commit or publish.
