All three files pass on the stable snapshot, and no test failed because of the code.

| File | Where | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|---|
| `tests/audit-sync.test.mjs` | Windows | 28 | 28 | 0 | 0 |
| `tests/audit-e2e-feature.test.mjs` | WSL, real PostgreSQL | 14 | 14 | 0 | 0 |
| `tests/audit-e2e-bug.test.mjs` | WSL, real PostgreSQL | 8 | 8 | 0 | 0 |

- **Fake service:** in `tests/audit-sync.test.mjs`, `GET /v1/projects/{p}/tasks/{auditId}` now returns the resume index with `documents` of `{path, kind, latest_revision, sha256, size}`. This is the route verify reads. The request-keys route is still paged as the real one is. That change alone fixed the four failing tests, as the runtime worker predicted.
- **Assertions aligned to the actual verify output, and tightened:**
  - `requests.local`, `requests.stored` and `requests.missing` must be numbers. The earlier count-or-list tolerance is gone, in `audit-sync` and in the feature e2e test.
  - For a rejected batch, `pending` must have exactly the keys `blocked`, `documents`, `outbox`, `rejected`, `requests` and `revisions`, and `pending.rejected` must equal 1.
  - For blocked files, `pending.blocked` must equal 1.
  - `capture_coverage` is still required.
- **Before the fix:** the F2 test failed on the earlier, unfinished runtime (revisions A and C stored, B lost). It now passes, so the revision journal does keep A, B and C in order through an outage and restart. The F4 two-task slug test passed in both runs.

I never connected to a database named `kordrun`.
