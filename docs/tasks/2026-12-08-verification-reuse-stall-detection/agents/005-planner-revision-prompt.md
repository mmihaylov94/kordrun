# D005 — resume W-planner: plan revision after critique

Same task and worktree as before (read-only). The critic's report is `agents/004-critic-result.md`; every finding was
accepted (`plan/004-critique-dispositions.md`). The user re-answered Q3 (`questions/002-progress-correction.md`):
records + progress/wait records + collector `api_request` and subagent lifecycle events as positive activity only,
source `unavailable` when no store; absence never evidence of a stall.

Produce the revised, implementation-ready plan (it will be saved as plan revision 005). Return the complete plan, not
a diff, but keep unchanged sections short. It must settle, concretely enough for two implementers and a test writer to
start in parallel without further questions:

1. v2 config fields exactly (names, types, bounds, loader diagnostics), including `reads_neutral_paths`, and what the
   effective resolution exposes for v2 only (`effective.schema_version`, `effective.progress.thresholds`,
   `resolved_commands[id].expected_minutes`, `covers`, `reads_neutral_paths`, neutral paths, device_acceptance) with
   v1 byte-identical.
2. `classifyDelta(beforeManifest, afterManifest, spec)` signature and return shape; the never-neutral list.
3. Route actions and the complete list of reason codes; coverage rules (M4); reuse rules (M3, m3); v2 evidence fields
   exactly, including `route`, `execution_context`, `reused_results`, results sequence (m4), verdict wording.
4. Device section exact shape (M5) and the check diagnostics with codes.
5. Progress: inputs, state list, explicit precedence order, default thresholds (numbers), `long-running` definition,
   measures (elapsed, observed activity, declared command/device time, wait, unobserved) and the identity they
   satisfy, retroactive gap detection on resume and `--record` (M6), record shapes for `progress` and
   `progress-state` (privacy m5, frequency m6), CLI `progress <task> [--record] [--now <iso>]` and exit codes, the
   read-only live view not taking the task lock, `status.md` rendering only the last recorded state.
6. Minimum-runtime/upgrade-order documentation (M8).
7. Ownership: Implementer A (config/verification/device/package list), Implementer B (progress/task-record/runtime
   command/report), test writer (new test files, `package.json` test list, and the named existing assertions that may
   change: AT-12 map, plugin-install lists — say which writer owns each), docs updater later. Name exported functions
   and module import constraints (hook-path isolation).
8. Acceptance criteria renumbered, including the corrected Dayflow-shaped comparison table (B2, m2).
9. Any remaining question for the user (only if material).

Budget: you have most facts already; at most about 10 targeted reads to confirm signatures, then return the plan.
