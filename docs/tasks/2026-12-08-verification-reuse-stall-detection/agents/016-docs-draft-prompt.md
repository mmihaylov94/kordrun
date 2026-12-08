# D016 — kordrun:docs-updater (W-docs), DRAFT mode (read-only), mode new

Task `docs/tasks/2026-12-08-verification-reuse-stall-detection`, worktree `c:\Users\mmiha\Programming\kordrun-verification`.
DRAFT mode: do not edit any file. Return exact proposed patches (unified diff or exact old/new text blocks per file).

Inspect the implemented behavior at snapshot S1 (the uncommitted diff plus new files; ignore `docs/tasks/`), the
plan `agents/005-planner-revision-result.md` §6 and §10, decisions `plan/006-decisions.md` (C6, C7, C9, C10), and the
implementer reports (`agents/010-impl-a-result.md`, `agents/007-impl-b-result.md`, `agents/012-impl-a-c9-result.md`)
for what was actually built, including deviations. Document only delivered behavior; label it fixture-tested, with no
live Dayflow or Claude acceptance.

Draft changes for:
1. `docs/USER_WORKFLOWS.md` (the user guide): a diagnostics and recovery section — reading `verify select`/`verify
   check` route output and explanations (run / covered / reused, reason codes), `--prior` and `--context`, reviewed
   reuse, the device section and `device_status`, CI readiness device reasons (C9), `runtime progress` live view and
   `--record`, each state and the recommended action, declaring waits and usage-limit pauses (including after the
   fact), stopping a process yourself then `runtime resume`, minimum runtime and upgrade order, that recorded argv does
   not prove what ran, tool-level caching. Use exact command shapes from `plugin-runtime.mjs` help.
2. `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md` (schema v2
   fields and diagnostics; R-03 example now 3).
3. `plugin/docs/AUDIT.md`, `plugin/docs/WORKFLOW.md`, `plugin/docs/FOLLOW_UP.md` and the skills under
   `plugin/skills/{test,follow-up,task,ci}/` (progress records only at phase changes and wait start/end; scoped
   device checks; route evidence). Check `tests/plugin.test.mjs`/`tests/plugin-install.test.mjs` for assertions on
   these texts and say whether a proposed change would break one.
4. Status lines in `README.md`, `AGENTS.md`, `CLAUDE.md` (kept consistent with each other) and a short unnumbered
   delivery note in `docs/WORKFLOW_PLATFORM_ROADMAP.md`.

Keep patches minimal and factual; list any claim you could not confirm in code. Budget your turns: prioritize item 1,
then 3, then 2, then 4; return before the cap with whatever is complete and a list of what remains.
