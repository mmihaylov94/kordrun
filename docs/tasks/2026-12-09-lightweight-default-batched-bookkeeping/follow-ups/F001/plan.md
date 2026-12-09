# F001 plan (revision 1)

Route: follow-up continuation (no planner or critic). Findings are bounded, already evidenced (the user's reproduction,
the code paths named below, outcome 002 and 003 review points) and need no scope decision. The live pilot is an
operational step, not a design change; its prerequisites are recorded separately.

## Findings and acceptance

| ID | Finding | Acceptance |
| --- | --- | --- |
| F1 | `verify run` admission race: `runInProgress` (verify-run.mjs:377) and the claim (`allocate` / resume `writeState`, :393-414) are not atomic, so two processes can both pass and both execute. | One admission lock (exclusive creation inside the task's evidence directory) covers the completed-evidence recheck, the active-run check, and the claim of a new or interrupted run; it is released before any command runs. Stale locks of a dead holder are recovered; a live holder makes the other call wait a bounded time and then refuse. A deterministic two-process regression (a test-only admission hold, inert unless explicitly set) shows the old code executing twice and the new code returning `run-in-progress` for the second process with exactly one execution. Interrupted-run recovery and already-verified reuse keep passing. |
| F2 | Collector fixture port race: `freePort()` binds port 0, closes it and hands the number out (`tests/kordrun-fixtures.mjs:63`, copies in `collector.test.mjs:244` and `collector-lifecycle.test.mjs:287`). | Ports handed out cannot collide across concurrently running test files (cross-process claim, outside the OS ephemeral ranges, released at exit, stale claims recovered). The affected suites pass repeatedly under raised `--test-concurrency`. |
| F3 | Windows process listing fails open (`processAlive` returns false when `windowsProcessTable` fails, process-runner.mjs:201-202). | A failed listing is "unknown"; `verify run` refuses (exit 3, code `run-status-unknown`) while a recorded command's status is unknown, and runs nothing. A regression injects the listing failure. |
| F4 | Outcome 002 minor 1: the WSL-launcher skip tests only the PATH directory, not a link's resolved target. | The skip also applies to the resolved target's directory; covered by a test where symlinks can be created. |
| F5 | Outcome 002 minor 2: the app-alias `lstat` fallback comment is unverified. | Verified on a real Windows app execution alias, or the comment is corrected; behavior stays compatible. |
| F6 | Outcome 002 nit: relative PATH entries are searched. | Non-absolute PATH entries are skipped; covered by a test. |
| F7 | Windows CI critical path about 18 min (evidence/001). | The Windows suite is split into balanced shards that run in parallel; validation, every test file and both packaging steps still run on both platforms. The required names "Workflow tooling checks (Linux)" and "Workflow tooling checks (Windows)" stay; the Windows check is an aggregate that fails unless every shard succeeded and reported complete coverage (a failed, cancelled, skipped or missing shard fails it). Triggers stay `opened, synchronize, reopened`. Hosted before/after timings are compared. Kordrun's own delivery wait uses `ci wait --timeout-minutes 45`. |
| F8 | Live Dayflow pilot. | See pilot.md (prerequisites, the user's answers, and what was observed). |

## Ownership (wave 1)

- W-impl-b (resume a68c3a960cf1fc832): F1 lock and admission hold, F3, F4, F5, F6. Files: tools/workflow/verify-run.mjs,
  tools/workflow/process-runner.mjs, tools/workflow/plugin-runtime.mjs (verify run deps only), tests/verify-run.test.mjs
  (F3 to F6 focused coverage), plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md and docs/USER_WORKFLOWS.md (verify run text only).
  First pass: the admission hold and F3 to F6 without the lock (so the race regression can be shown failing); second
  pass: the lock.
- W-tests (resume a39ceb39605385e8d): new tests/verify-run-race.test.mjs (the two-process race regression and the F3
  listing-failure regression through `processAlive`). Runs it on the first-pass code (expected failure) and the
  second-pass code.
- W-impl-a (resume a47246cf4f36dc9d4): F2 and F7. Files: tests/kordrun-fixtures.mjs, tools/workflow/collector.test.mjs and
  tools/workflow/collector-lifecycle.test.mjs (freePort only), .github/workflows/workflow-tools.yml, a new shard script
  under scripts/, package.json (scripts and test list, including tests/verify-run-race.test.mjs), AGENTS.md (CI wait note)
  and CI documentation.
- W-reviewer (resume a41957c3dd5be2c52): independent review of the joined diff with the check results.

## Checks

Focused tests while implementing. One verification route on the final snapshot: `npm run check` on Windows locally (or
the shard commands), plus the WSL Linux run for the process-runner and fixture changes, then hosted Linux and Windows on
the pushed head, awaited with `ci wait --timeout-minutes 45`.
