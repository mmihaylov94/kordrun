# D042: W-docs (resume, APPLY), fixes from the documentation review (D041)

The reviewer closed the S4 gate and reviewed your D040 changes (agents/041-reviewer-s4-gate-docs-result.md). Apply:

1. Minor 1, roadmap row 5 (WORKFLOW_PLATFORM_ROADMAP.md about :143): drop "an edited installed file is refused by
   `verify` (014)". That check edits a non-collector file and is package-integrity evidence, not F-05. Keep the LF/CRLF
   evidence (013) and the fixture-tested note for the start-time refusal.
2. Minor 2, AGENT_AUDIT.md about :178: an update of an isolated running service was run live (row 14, evidence 014); say
   only that an update on a real account (the owner's live collector) has not been run.
3. Nit, USER_WORKFLOWS.md about :265-267 and AGENT_AUDIT.md about :166-167: for an incompatible layout the remedy is a
   CLI release that supports the store's layout; for a resolution error, correcting the variables or the machine file.
4. Row 16: `delivered (docs-reviewed)`, citing the reviews D039 and D041.

Edit only those two or three files. Report the exact changes. Keep your turns few.
