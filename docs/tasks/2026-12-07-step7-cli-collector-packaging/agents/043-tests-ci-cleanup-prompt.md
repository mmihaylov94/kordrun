# D043: W-tests (resume), hosted Windows teardown EBUSY

The first hosted CI run on PR #12 passed on Linux; on Windows, two tests failed in their teardown hook with EBUSY on
`<world>\fixture-state` (evidence/021-hosted-ci-run1.md). The tests' assertions passed. Make the world cleanup robust
without weakening any assertion and without killing processes that are not this world's:

- In `world.cleanup` (tests/kordrun-fixtures.mjs about :757-765), after an EPERM/EBUSY, wait for every process this world
  spawned that is still alive (your live-supervisor records, `live.json` / `pids.json`) to exit, for a bounded time such
  as 30 s. Kill one only after checking that it is this world's process (for example its command line names this world's
  directory); never kill a PID by number alone (PIDs are reused across worlds). Then retry the removal with a longer
  retry budget.
- If the folder still cannot be removed, do not fail the test for a leftover temporary folder: warn (stderr) with the
  path and the holder if known, and register it for a best-effort removal at process exit. A test must still fail if a
  collector of this world keeps running (answers on its port) after cleanup; keep that check.

Change only tests/kordrun-fixtures.mjs. Run `tests/kordrun-cli.test.mjs` and `tests/kordrun-repair.test.mjs` serially
(you are the only runner) and report. Do not commit. Keep your turns few.
