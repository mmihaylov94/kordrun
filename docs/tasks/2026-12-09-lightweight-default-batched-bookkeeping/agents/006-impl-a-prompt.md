# Implementer A brief (D006, W-impl-a, new): audit, routing, protocol docs

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping (feature, branch
feat/2026-12-09-lightweight-default-batched-bookkeeping, unconfigured repository). Request: prompts/001.md.
Settled plan: agents/005-planner-revision-result.md (revision 2; refers to agents/002-planner-result.md
for unchanged interfaces). User answers: questions/001.md. Dispositions: decisions/001-critique-dispositions.md.

Your slice (implement only these files):
- tools/workflow/task-record.mjs: `route` input event (schema rev 1; rules criteria 1-8, table 2.1),
  record-time-only enforcement next to enforceRuntimeIdentity (never in stateFor replay), `workflow`
  option on recordTask/main (P2), `batch` input (criteria 9-12, raw-input canonical sha256, envelope
  `batch` field, sequential batch IDs, retry statuses), withTaskLock on BOTH single and batch writes
  throwing the existing TASK_LOCKED code (P1), batch output JSON (P3), Route: status line and ledger
  rows, byte-identical rendering for tasks without route/batch records, help text.
- tools/workflow/audit-report.mjs only if criterion 14 (equal metrics for batched/routed vs single-record
  tasks) needs it.
- Protocol and user docs: plugin/docs/WORKFLOW.md (lightweight default for feature, bug and follow-up;
  full workflow as explicit opt-in via `--full` or an explicit request, and escalation with the trigger
  codes; route recording; batched recording; verify run and ci wait usage including the two-step device
  flow, background wait and yield, no commits/pushes during a wait, `ci wait --once` before `gh pr ready`;
  approval boundary from criterion 32), plugin/docs/AUDIT.md (route and batch schemas, retry, lock,
  minimum runtime: older runtimes cannot read the whole task once batch/route records or schema 3 evidence
  exist), plugin/docs/FOLLOW_UP.md (per-scope route before the first follow-up dispatch),
  plugin/skills/{task,bug,follow-up,commit}/SKILL.md (`--full` in argument hints; lightweight default
  steps), plugin/agents/*.md (implementer also writes focused tests and docs on the lightweight route;
  code-reviewer checks them; planner/plan-critic/docs-updater marked full-route roles), plugin/README.md,
  docs/USER_WORKFLOWS.md (default flow, the opt-in command for full, new commands from the plan per P6,
  minimum runtime), README.md, AGENTS.md and CLAUDE.md kept consistent, docs/CONFIG_LOADER.md and
  docs/WORKFLOW_CONFIG_CONTRACT.md (only "never executed" statements: verify run now executes committed
  v2 argv; other commands still render only), docs/WORKFLOW_PLATFORM_ROADMAP.md (delivery note:
  fixture-tested only; live Dayflow pilot pending).
Keep the bug workflow's root-cause-first rule and failing regression where practical. Keep independent
review, required CI and pending manual gates. Do not describe anything as live-accepted.

Not yours (implementer B, in parallel): verify-run.mjs, ci-wait.mjs, process-runner.mjs,
verification.mjs, ci-readiness.mjs, plugin-runtime.mjs, scripts/plugin-package.mjs,
plugin/skills/test and ci SKILL.md. B wires `workflow` into your recordTask/main and maps your
TASK_LOCKED error in plugin-runtime.mjs; keep the P1/P2/P3 contracts exactly. Not yours (test writer):
any tests/ file, package.json, tests/verification.test.mjs. Do not touch docs/tasks/ except reading.

Verification: run focused existing tests that cover task-record (e.g. node --test
tools/workflow/workflow.test.mjs tests/outcome-record.test.mjs tests/progress-runtime.test.mjs
tests/profile-record.test.mjs tests/profile-report.test.mjs) and npm run validate; do not run the full
suite. Report: files changed, interfaces as implemented (any deviation from the plan, with reason),
focused checks run with results, limitations. Do not commit or publish.
