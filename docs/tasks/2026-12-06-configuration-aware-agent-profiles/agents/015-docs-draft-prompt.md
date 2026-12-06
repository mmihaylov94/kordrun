Docs drafter brief: DRAFT mode, read-only (task 2026-12-06-configuration-aware-agent-profiles)

Repository c:\Users\mmiha\Programming\kordrun, branch feat/2026-12-06-configuration-aware-agent-profiles.
Implemented behaviour: the working-tree diff (tools/workflow/dispatch-profile.mjs, task-record.mjs,
plugin-runtime.mjs, project-context.mjs, audit-report.mjs, scripts/plugin-package.mjs, plugin/docs/*,
plugin/skills/*). Plan: agents/006-planner-finalize-result.md + delta agents/008-planner-revision-result.md;
decisions D-01..D-14 (decisions.md); runtime evidence agents/001-runtime-research-result.md and
evidence/001-live-runtime-probes.md, evidence/002-live-turn-cap-addendum.md (all in the task directory).

Draft exact patches (do not edit files) for these documents only, describing DELIVERED behaviour and its
limits — never planned behaviour as delivered:
- docs/WORKFLOW_CONFIG_CONTRACT.md: status line, §3 profile rows if needed, §10 provenance meanings
  (configured_* from the dispatch's recorded config revision; requested_* = runtime-computed to send or
  installed-definition-file supplied, with via; observed_* from hooks/telemetry), §13 progress note,
  §15 a new "Choices made when dispatch consumed agent profiles" list (D-01..D-04, blocking, per-run cap,
  resume/replacement, legacy anchors, record-before-call gate, report section only with evidence,
  env warnings, session-reload limitation, m6 example would be blocked; example file unchanged).
- docs/CONFIG_LOADER.md "Not delivered" and any consumer list.
- docs/USER_WORKFLOWS.md: how profiles apply, blocked roles and remedies, turn-limit semantics (one turn ≈
  one model request, observed twice; partial result at the cap; per run including resumed and automatic
  continuations; no hook stop reason; full fresh budget not exercised), legacy-anchor replacement cost.
- docs/WORKFLOW_PLATFORM_ROADMAP.md step 5 progress.
- README.md status/setup lines that mention profiles or unmigrated consumers.
- AGENTS.md and CLAUDE.md: ONLY the factual consumer/status sentences (AGENTS.md "Configured model
  profiles ... are not migrated"; CLAUDE.md "other consumers are unmigrated" list). Keep them consistent.
- plugin/README.md if it describes profiles.
Cite the override of the definition by the Agent model parameter for kordrun agents as documented, not
live-observed. State that the new runtime path is covered by fixture tests only. Keep the documents'
existing style and brevity. Return the exact patches (unified diff or exact old/new text) plus a list of
statements you could not verify from the code.
