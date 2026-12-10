The record envelope defect is fixed, and the e2e syncs now reach the store. The six e2e tests that still fail are all caused by one harness defect, not by the service. I didn't edit any tests.

**Changes** (only `service/lib/validate.mjs`):
- **`batch` envelope:** `parseRecord` now accepts the recorder's object exactly:
  - no keys other than `{id, index, count, sha256}`;
  - `id` matches `^B[0-9]{3,6}$`;
  - `count` is an integer from 1 to 50, and `index` an integer from 1 to `count`;
  - `sha256` is 64 lowercase hex characters.

  Anything else, including the old text form or `null`, is refused with 422 `invalid-record`. The full original record bytes are still stored as the document revision.
- **Other envelope fields:** I checked every place `task-record.mjs` writes a record: single, batched, adopted legacy, task-override, config-resolution and the batch builder. All use the same envelope, which the recorder's own reader enforces: `schema_version`, `sequence`, `recorded_at`, `event`, `evidence` (null or exactly `{path, algorithm, sha256}`) and the optional `batch`. The service already accepted all of these except the batch object, so nothing else changed. Event bodies stay with the recorder; the service only requires an object with a `type`.
- **Registration statuses:** 400 `invalid-request` now means only malformed JSON or a body that isn't an object. Every field error in a well-formed object is 422 `invalid-request`; the one that was 400, an invalid `machine_id`, is now 422. Batch statuses are unchanged: 400 `invalid-batch` for shape errors, 422 for hash, record and evidence errors.

**Test runs** (one file at a time, after the edit was finished):

| Run | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `node --test tests/audit-service-unit.test.mjs` (Windows) | 28 | 28 | 0 | 0 |
| `tests/audit-service.test.mjs` (WSL, real PostgreSQL 18) | 21 | 21 | 0 | 0 |
| `tests/audit-e2e-bug.test.mjs` (WSL) | 8 | 6 | 2 | 0 |
| `tests/audit-e2e-feature.test.mjs` (WSL) | 11 | 7 | 4 | 0 |

The service run includes both TLS modes and the `PG*`/`PGPASSFILE` isolation test.

**Remaining e2e failures: a test defect, not the implementation.**
- **Failing tests:**
  - bug 6 ("offline resume") and bug 8 ("no secret or setting reaches the export");
  - feature 5 ("A to B to A"), feature 8 ("complete retrieval"), feature 9 ("report and export") and feature 11 ("other projects stay invisible").
- **Symptom:** each one fails with `TypeError: fetch failed`, thrown at `tests/pg-harness.mjs:393`. No assertion fails.
- **Cause:** the `api()` helper that `centralProject()` returns fetches from `service.url`, which it captured when the project was created. After the outage test stops the service and starts a new one on a different port, `setUrl()` updates only the runtime's `audit-central.json`. `api()` keeps calling the stopped service's port, so every retrieval call after the restart can't connect.
- **Why the service isn't at fault:** in those same tests the runtime steps before the first retrieval call pass against the restarted service. These include `sync` with exit 0 and `sync verify` reporting `complete`, and the crash-window test (feature 4) passes. The batch envelope fix is confirmed: syncs now succeed end to end.
- **Suggested fix for W-tests:** in `centralProject`, keep the URL in a variable that `setUrl()` updates, and use it in `api()` (line 393). Then rerun both e2e files.

The debug output that D013 asked to remove is still in the two e2e files. Those are test files, so I left them alone.
