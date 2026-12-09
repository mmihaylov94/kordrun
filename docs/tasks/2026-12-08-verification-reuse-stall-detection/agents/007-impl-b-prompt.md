# D007 — kordrun:implementer (W-impl-b), phase implement, mode new

Task `docs/tasks/2026-12-08-verification-reuse-stall-detection`, worktree `c:\Users\mmiha\Programming\kordrun-verification`
(branch `feat/2026-12-08-verification-reuse-stall-detection`). Work only in this worktree.

Plan: `agents/005-planner-revision-result.md` (revision 005). You are **Implementer B**: §5 (progress inputs,
states and precedence, default thresholds, measures and identity, retroactive gap detection, `progress` and
`progress-state` record shapes, `progress <task-dir> [--record] [--now <iso>]` with exit codes, the read-only live
view without the lock, `status.md` showing only the last recorded state, the audit-report section), with the exports
and hook-path isolation rules in §7.2 and the contract in §7.3.

Owned files (edit only these):
- `tools/workflow/progress.mjs` (new; no imports, no reference to `process`)
- `tools/workflow/task-record.mjs` (new record types; `appendProgressStates` under `withTaskLock`; optional `now` on
  `recordTask` for tests; no import of `progress.mjs`; tasks without progress records render byte-identically)
- `tools/workflow/plugin-runtime.mjs` (the `progress` command, resume integration per decision C6 — only tasks that
  already have progress records —, help text including the `verify select … [--prior <evidence>] [--context <file>]`
  line, collector mapping through a dynamic import of `audit-report.mjs` `collectSources` with the same data
  directory `report` uses; `progress.mjs` imported only dynamically)
- `tools/workflow/audit-report.mjs` ("Progress measures" section from recorded `progress-state` only)

Not yours: tests and `package.json` (test writer), config loader, verification, device and `scripts/plugin-package.mjs`
(Implementer A, in parallel). Read `effective.progress.thresholds` and `resolved_commands[id].expected_minutes` per
§7.3; they exist only for v2 configs, which Implementer A is adding now — code against the documented shape and use
defaults when absent.

Hard rules: never terminate, signal or spawn a process from the new code; no session IDs, agent IDs or models in
`progress-state`; collector absence is never evidence of a stall; label receipt-time timestamps.

Verification you may run: targeted `node --test` of existing tests touching your files (`tests/outcome-record.test.mjs`,
`tests/profile-report.test.mjs`, `tests/historical-resume.test.mjs`, `tests/config-runtime.test.mjs`,
`tools/workflow/workflow.test.mjs`) to confirm no regression. Do not run `npm run check` or the full suite; other
writers work in parallel. Report: files changed, exported signatures as implemented, deviations with reasons, commands
run with results, and limitations.
