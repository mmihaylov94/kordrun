Implementer B brief (task 2026-12-06-configuration-aware-agent-profiles; feature workflow)

Repository c:\Users\mmiha\Programming\kordrun, branch feat/2026-12-06-configuration-aware-agent-profiles.
Settled plan = docs/tasks/2026-12-06-configuration-aware-agent-profiles/agents/006-planner-finalize-result.md
with the delta agents/008-planner-revision-result.md (the delta wins). User decisions: clarifications.md
and decisions.md (D-01..D-14). Runtime facts: agents/001-runtime-research-result.md and
evidence/001-live-runtime-probes.md. Read those; do not re-plan.

Your slice: report and protocol text. You OWN exactly these files (edit nothing else):
- tools/workflow/audit-report.mjs: optional `dispatches` section (agents.json) and "Dispatch profiles"
  (summary.md) ONLY when at least one dispatch in scope carries profile_evidence; single-task and
  --follow-up scope (filter by record sequence within the round); no section for --all / exportSaved;
  preserved-snapshot path untouched; snapshotWithHistory does not merge dispatches; readSnapshot and
  aggregateSaved accept/ignore it; savedRow/CSV unchanged; degrade-with-note when readTaskRecords
  throws (single-task export only; follow-up exports fail as today); columns and comparisons exactly as
  in delta §2.6 (configured from profile_evidence.configured with hook-difference note; to send
  (runtime-computed) with via; installed definition file values; sent = hook requested_*; observed
  models; observed request effort from api_request; stop-hook effort separate; observed requests
  labelled "not proof of cap enforcement"; outcome; sent-vs-prescribed, observed-vs-expected model incl.
  alias family / exact full ID / inherit not comparable / not observed). Unconfigured and legacy exports
  must stay byte-identical (report_id pinned in tools/workflow/agent-audit.test.mjs:601,719).
  The profile_evidence fragment shape is settled in 006 §2.4; implementer A is writing task-record.mjs
  in parallel: consume records through the existing exported readers (readTaskRecords) and treat
  profile_evidence as plain data — do not import new task-record exports that may not exist yet unless
  the plan names them (workerState is named; prefer not to need it).
- plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md, plugin/docs/FOLLOW_UP.md,
  plugin/skills/task/SKILL.md, plugin/skills/bug/SKILL.md, plugin/skills/follow-up/SKILL.md:
  protocol per 006 §2.7 + delta §2.7: dispatch-profile before every kordrun: dispatch (configured and
  unconfigured), raise env/lower-cap warnings before dispatch, record-then-call order as the gate,
  failure handling, blocked handling (no record, checkpoint, report), resume sends nothing, replacement
  with reason, legacy-anchor replacement cost (FOLLOW_UP), turn-limit semantics (observed: one turn ≈
  one model request; partial result at the cap; per run including each resumed run; no hook stop
  reason; full fresh budget not exercised), the session-reload limitation, the configured/requested/
  observed meanings (requested = runtime-computed to send or installed-definition-file supplied; hook
  shows what was sent; observed from telemetry). Replace the current "profiles ... not applied;
  installed value used" guidance. Keep these protocol files concise and consistent with their style;
  do not touch docs/ outside plugin/ (a docs drafter handles those).

Verification: run only scoped tests for the report (`node --test tools/workflow/agent-audit.test.mjs`),
not `npm run check`. Do not edit test files (the test writer owns them). Report: files changed, the
report section's exact JSON shape as implemented, scoped test results, deviations with reasons, and
limitations. Turn budget is limited (80); if running low, stop and report what remains.
