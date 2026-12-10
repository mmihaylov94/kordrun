# Plan critic brief (D003, W-critic, kordrun:plan-critic)

Task: docs/tasks/2026-12-10-postgres-audit-backend. Critique the final plan once, independently, against the request and
the actual code. Read-only.

Inputs:
- Request (authority): prompts/001.md
- Owner answers: questions/001.md (attempt 2 is in force)
- Coordinator dispositions: decisions/002-draft-dispositions.md
- Final plan: agents/002-planner-result.md, which refers to unchanged sections of the draft agents/001-planner-result.md
  ("draft §N"); read the referenced draft sections too.

Check the plan against the code it changes (tools/workflow/plugin-runtime.mjs, task-record.mjs, machine-local.mjs,
config-loader.mjs/config-schema.mjs, audit-report.mjs, agent-audit.mjs, start-task.mjs, scripts/plugin-package.mjs,
scripts/test-shards.mjs, tests/package.test.mjs, .github/workflows/workflow-tools.yml) where a finding depends on it.
Do not repeat the whole investigation.

Report prioritized, actionable findings (blocker / major / minor), each with evidence (file:line or plan section) and a
concrete correction. Focus on:
1. Request coverage gaps (every bullet of the request, including "supported entry points", "resume after a process
   restart", "show pending uploads in status", "one optional repository summary per task covering its follow-ups",
   "runtime role cannot ... overwrite evidence", "opted-in runs create no detailed audit folders in either repo", the
   roadmap reorder, and the documented pilot migration command).
2. Security: credential handling, secrets in logs/output/audit/Git, project boundaries, least privilege of the app role,
   TLS policy, pg environment isolation, test safety against the owner's real `kordrun` database.
3. Feasibility and risk of the root/audit-root split in the runtime and of hook capture for tree tasks; whether
   non-opted-in behavior can really stay byte-identical; idempotency/duplicate handling; crash windows in the outbox/ack
   protocol; revision semantics for mutable views (status.md, execution.md).
4. Interfaces between slices (I1 service package, I2 runtime/config, T1 tests): are they settled enough to work in
   parallel without rework? Ownership conflicts?
5. CI feasibility and time budget (Windows shards at 15 minutes; PostgreSQL availability on runners; npm ci in service/).
6. Scope that could be cut or deferred without failing the request, to reduce PR risk.
