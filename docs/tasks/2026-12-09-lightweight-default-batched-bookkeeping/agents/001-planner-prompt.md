# Planner brief (D001, W-planner, new)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping (feature, unconfigured repository,
branch feat/2026-12-09-lightweight-default-batched-bookkeeping, base origin/main 9028ca8 = PR #15 merged).
Original request: prompts/001.md in the task directory. Read it in full; it is the acceptance source.

Read first: AGENTS.md, README.md, docs/WORKFLOW_PLATFORM_ROADMAP.md (relevant parts), docs/USER_WORKFLOWS.md
(sections "Run and resume", "Reading the verification route", "Device acceptance evidence", "Progress,
stalls and recovery", "Audit and telemetry"), plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md,
plugin/docs/FOLLOW_UP.md, plugin/skills/{task,bug,follow-up,test,ci,commit}/SKILL.md, plugin/agents/*.md.
Code: tools/workflow/plugin-runtime.mjs (command dispatch), task-record.mjs (records, rendering),
verification.mjs + verification-route.mjs + device-scope.mjs (PR #15 routes and device scope),
ci-readiness.mjs + ci-inventory.mjs, progress.mjs, delivery.mjs, dispatch-profile.mjs, audit-report.mjs,
fingerprint.mjs, and tests/verification-dayflow-shape.test.mjs, tests/verification-route.test.mjs,
tests/ci-readiness.test.mjs for fixture patterns. Do not reload unrelated specifications (collector,
packaging, permissions) beyond what the plan touches.

Context the coordinator has established:
- The installed user-level plugin running this task is 0.2.0-dev (pre-PR #15); the repository source in
  plugin/ and tools/workflow/ is newer. Plan changes to the repository source only; do not install anything.
- The current protocol has a single full feature sequence (planner, questions, critic, implementer +
  test writer, check runner, reviewer, docs drafter). The bug sequence already uses a short fix plan.
- The runtime never executes project commands today ("rendered, never executed"); the request asks to
  batch selection, execution, timing, evidence capture and validation on one snapshot, within configured
  commands and existing approval boundaries.
- The ci skill currently asks the coordinator to run ~6 gh calls per evaluation, write a bundle, run
  ci-readiness, and poll in bounded intervals across turns.

Coordinator's tentative design (challenge it where the code says otherwise):
1. Routing: lightweight is the default for task, bug and follow-up; `full` is an explicit opt-in (a
   flag or a phrase in the request, e.g. `/kordrun:task --full ...`) or an escalation. Route and
   escalation reason are recorded as an audit event (e.g. a `route` record type or field) and shown in
   status. Define deterministic escalation triggers (scope breadth, ambiguity, risk categories such as
   audit/gate/security/config contract changes, repair-round exhaustion) and whether the runtime
   decides or only validates/records the coordinator's decision with a reason.
   Lightweight feature: short coordinator plan (saved), material questions only, one implementer who
   also writes focused tests, one independent code reviewer, docs updated by the implementer when
   behavior/instructions change. Lightweight bug: investigator confirms root cause, failing regression
   where practical, then same as above. Independent review, required CI and pending manual gates stay.
2. Batched recording: one `record` call can append several logical events in order (each still its own
   numbered immutable record with its own hash/provenance), with idempotent retry (e.g. a stable
   client event key or content hash) so a retried batch after interruption never duplicates records.
3. Batched verification: one runtime command (e.g. `verify run`) that, for a configured task, performs
   select (with PR #15 route: run/reused/covered and device scope), executes only the configured argv
   (no shell interpolation of request text), captures timing, stdout/stderr evidence files, manifests,
   writes evidence/NNN-verification.json and runs check, returning a concise summary with links. On
   interruption, completed command results are kept and a retry on the same fingerprint reruns only
   missing/failed commands. Decide how unconfigured repositories are handled (likely: not supported,
   project guidance unchanged) and how this stays within approval boundaries (one coordinator call
   the user approves; only commands from committed configuration).
4. One CI operation (e.g. `ci wait <task-dir> --pr <n> [--timeout <min>]`) that runs the read-only gh
   observations for the exact PR head, writes evidence/ci/NNN/ bundle + outputs, evaluates
   ci-readiness, and loops until a terminal decision or timeout, so Claude can start it once in the
   background and yield. It never marks ready or merges. Head drift is reported, not overwritten.
   It must be testable without network (injectable gh runner / fixture outputs).
5. Docs: WORKFLOW.md, AUDIT.md, FOLLOW_UP.md, skills, agents, USER_WORKFLOWS.md (default flow and the
   full opt-in command), README/AGENTS/CLAUDE where status changes, roadmap note.
6. Proof: deterministic tests for lightweight routing, escalation, batch interruption/retry,
   exact-head CI evidence; a replay of a bounded Dayflow-shaped change through the old and new paths
   counting coordinator tool calls, worker dispatches and verification invocations (a deterministic
   script/test whose counted output can be cited). Token/elapsed savings only where measured.

Return a plan with: goal, exclusions, acceptance criteria (numbered, testable), code map (files to
add/change and why), interfaces (CLI syntax, record schemas, exit codes, evidence layout) settled
enough for parallel work, ownership split into at most two implementer slices plus one test-writer
slice with disjoint files, verification plan (focused tests during implementation; one final route
over npm run check), risks, and a short list of material questions for the user (only those that
change the result). Keep it bounded: prefer extending existing modules and patterns over new
frameworks. Do not implement. Write nothing; return the plan as your report.
