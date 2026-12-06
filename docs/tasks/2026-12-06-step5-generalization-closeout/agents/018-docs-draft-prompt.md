Documentation DRAFT brief (read-only; task 2026-12-06-step5-generalization-closeout)

Mode: DRAFT. Do not edit files. Return an exact proposed patch (unified-diff style or exact
old/new text blocks) for the Kordrun repository c:/Users/mmiha/Programming/kordrun only.

Inputs: prompts/001.md, plan.md index (revision 3 authoritative), decisions.md, clarifications.md
(C1-C5), implementation reports agents/012-..., agents/016-... (deviations), agents/015-... (tests),
agents/014-... (Dayflow), evidence/002-j2-checks.md, all in docs/tasks/2026-12-06-step5-generalization-closeout/.
Inspect the actual final code (git diff 1a044c8 and new files) rather than the plan where they differ.

Scope (only unpackaged files; plugin/** and the schema are frozen and already updated by W-impl-a):
- docs/WORKFLOW_PLATFORM_ROADMAP.md: step 5 progress for this closeout and a step 5 closeout checklist
  table (each open item -> implementation -> acceptance check -> fixture/live -> status). Use status
  values "delivered (fixture-tested)", "delivered (live-checked)", "pending: <exact gate>" — the
  coordinator will fill live results (Dayflow CLI flow, C4 session, hosted CI) after they run, so leave
  those cells as "pending: <gate>" placeholders clearly marked. Update the header status line.
- docs/WORKFLOW_CONFIG_CONTRACT.md: status line; sections 4 (runtime override, quote), 5 (machine-local
  file location/format, KORDRUN_* names with DAYFLOW_* fallback, conflict and split rules, store
  selection per C2, KORDRUN_CLAUDE_EXECUTABLE/DAYFLOW_CLAUDE_BIN), example (k) note, 13 (progress),
  new section 15 decisions for this task (store discovery, split guard, legacy-binding capture,
  concurrency and local-commit recorder rules, overrides with quotes, derived CI inventory with
  literal matrix expansion and audited decisions, C3 blocking wording, C5 retention), amending
  15:306/333/344 as superseded (do not delete history; mark superseded).
- docs/CONFIG_LOADER.md: status, machine-local input model now defined, consumers, Not delivered.
- docs/workflow-config/VALIDATION_CASES.md: section 7 machine-local file cases in scope; section 18
  coverage rows mapping cases (incl. A-03, A-04, AT-03, AT-06, AT-09, AT-15, E-01..E-10, V-07) to the
  new test files and test IDs from agents/015-...; mark fixture vs live.
- docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md (Kordrun names, legacy names, stores, retention),
  docs/CI.md if CI inventory guidance lives there, README.md, AGENTS.md and CLAUDE.md together
  (remove "not migrated" statements that are no longer true; keep packaging/permissions/service/pilot/
  PostgreSQL in their stages; no claim that live service upgrade or installer exists).
Keep text factual and concise; never describe fixture-only behaviour as live-verified.
Return the patch plus a list of statements you could not verify.
