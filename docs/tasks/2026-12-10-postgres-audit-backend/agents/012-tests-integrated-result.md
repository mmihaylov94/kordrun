All ten new test files now exist, and every file I could run locally passes. The two end-to-end files and `audit-service`/`audit-schema` have still never executed a real test, because real PostgreSQL is not available here and they skip with the harness reason.

`node scripts/test-shards.mjs check` passes: 73 test files, each assigned to exactly one shard. I ran `node --test tests/<file>` once per file.

| File | Pass | Fail | Skipped |
|---|---|---|---|
| `tests/audit-sync.test.mjs` | 21 | 0 | 0 |
| `tests/audit-optout.test.mjs` | 8 | 0 | 0 |
| `tests/audit-invariants.test.mjs` | 20 | 0 | 0 |
| `tests/audit-config.test.mjs` | 20 | 0 | 1 (POSIX file modes) |
| `tests/audit-service-unit.test.mjs` | 28 | 0 | 0 |
| `tests/config-v2.test.mjs` | 25 | 0 | 0 |
| `tests/plugin.test.mjs` | 13 | 0 | 0 |
| `tests/audit-schema.test.mjs` | 1 | 0 | 12 |
| `tests/audit-service.test.mjs` | 0 | 0 | 21 |
| `tests/audit-e2e-feature.test.mjs` | 0 | 0 | 11 |
| `tests/audit-e2e-bug.test.mjs` | 0 | 0 | 8 |

**`audit-sync`:** runs the real runtime as child processes against a fake service. It covers:
- offline start, record and resume, plus backoff;
- an explicit sync, crash windows (a) to (g) via `KORDRUN_TEST_SYNC_EXIT_AFTER`, and A to B to A giving three revisions;
- request acks, 4xx rejection, 5xx handling, and blocked files over 2 MiB;
- `sync verify`, the summary (the only repository file, ignored by the scanners), and `audit-task-not-local`;
- `audit-sync-unavailable`, not-configured, the non-opted-in refusal, and the legacy `start-task` refusal.

**Fixes to existing tests:**
- **`config-v2` and `plugin`:** `tests/config-v2.test.mjs` now expects versions 1 to 3 and refuses version 4, with the error text "supported: 1, 2, 3". `tests/plugin.test.mjs` copies the four new modules and the v3 schema.
- **`audit-optout` skip:** the status byte-identity test skipped because `git archive` named `kordrun-release.json`, which does not exist in 77db725. It also hit a GNU-tar quirk (`tar: Cannot connect to C: resolve failed`) on Windows paths. It now runs on Windows and fails instead of skipping if the archive or extraction breaks. It passes.
- **`pg-harness.mjs`:** I added `runtimeAsync` and `centralProject`, shared by the two e2e files.

**Never run against a real server:**
- **Fake service:** the real service may behave differently from it in edge cases.
- **Entry points not run:** `verify run` and `ci-readiness` are not exercised in the e2e files.
- **Assumed contracts:** the e2e files assume these pieces behave as I read them:
  - the `openStore`/`readSessionEvents` API for the collector-store hook test;
  - `dispatch-profile` accepting `--role`;
  - the runtime accepting `--workflow bug`;
  - `delivery-context` exit codes 0, 1 or 3.

**Behaviours I observed in the runtime (not defects I fixed):**
- **`start`:** it refuses a dirty checkout, so an uncommitted summary file blocks the next `start`. The summary test commits it first.
- **Explicit sync:** it keeps looping until nothing is pending. A file changed after the snapshot is therefore sent as a second batch within the same run, and the test asserts that.

CI shard 2 is the long pole, with `audit-e2e-feature` estimated at 420 s. The weights are estimates, and I still owe measured timings after the first hosted run.
