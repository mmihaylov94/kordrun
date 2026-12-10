The F001 regressions are written, but I can't give you final counts for the runtime-dependent files. `tools/workflow/audit-sync.mjs` and `task-files.mjs` were still being edited by W-impl-runtime when I ran them (last write 16:22:15, no result file yet), so those runs are not on a stable snapshot. Two runs also showed errors that look like mid-edit breakage. One is a `Cannot read properties of undefined (reading 'toString')` crash, and the other is verify exiting 3 (`unavailable`) even in the pre-existing blocked-files test. Please rerun `tests/audit-sync.test.mjs`, `tests/audit-e2e-feature.test.mjs` and `tests/audit-e2e-bug.test.mjs` once the runtime reports. The service-side files ran against W-impl-service's landed code.

**Counts**
| File | Where | Tests | Pass | Fail |
|---|---|---|---|---|
| `tests/audit-service-unit.test.mjs` | Windows | 32 | 32 | 0 |
| `tests/audit-schema.test.mjs` | WSL, real PostgreSQL | 15 | 15 | 0 |
| `tests/audit-service.test.mjs` | WSL, real PostgreSQL | 25 | 25 | 0 |
| `tests/audit-sync.test.mjs` | Windows, mid-edit runtime | 28 | not final | the runs showed 5 failures, 1 pre-existing |
| `tests/audit-e2e-feature.test.mjs` | WSL, mid-edit runtime | 14 | 10 on the first run | 4 on the first run |

- **audit-sync:** the five failures are the insecure-URL test, the blocked-files test, and three of the new F3 tests.
- **audit-e2e-feature first run:** the four failures were F2, F3 and the two tests after them. A second run, after I added output to the sync assertions, failed 9 of 14 because the runtime was changing again.
- **audit-e2e-bug:** not run this dispatch.

**New tests that did not pass in my runs**
- **F2 (revisions A, B, C through an outage):** failed on the first e2e run for the reason the follow-up describes. PostgreSQL held revisions A and C, and B was lost. This fails against the current code, as a regression should.
- **F3 e2e (verify covering requests):** failed because verify still returned the old shape (`status`, `missing`, `mismatched`, no `requests` or `capture_coverage`).
- **F3 in audit-sync:** the pending-requests, lost-request and rejected/blocked tests did not pass against the in-flux runtime. I can't separate a missing feature from mid-edit breakage.
- **F4 (two tasks with one slug, via the runtime):** passed on the first e2e run, so runtime start and sync already handle it.
- **F1 and the F3 route (unit, audit-service):** passed, but only because the code had already landed when I ran them. I never saw them fail. The F1 unit vectors, the audit-service request tests and the request-keys route tests are new. Nothing above is a before-and-after pair.

**What I added**
- **`tests/audit-service-unit.test.mjs`:** `requestSourceKey` vectors. `request_id` wins over `client_request_id`, empty or non-text ids are no identity, event_id, received_at and tokens don't change the key, and the full-event fallback is key-order independent.
- **`tests/audit-schema.test.mjs`:** the task slug has no unique constraint or unique index, and a plain slug index exists. There was no hard-coded checksum to update. The checksum tests already hash the template file.
- **`tests/audit-service.test.mjs`:**
  - The slug-conflict test is now deliberate. The same slug under a second audit ID returns 201, and a slug lookup returns both tasks, oldest first. Equal creation times are ordered by audit ID, and a batch with a reused slug is accepted.
  - The same audit ID with a different slug or workflow still gives 409 `audit-id-conflict`.
  - New F1 tests cover one row and tokens counted once across two uploads, and the `client_request_id` fallback. They also cover `request_id` winning over `client_request_id`, requests with no identity staying distinct, and 422 `request-key-mismatch` with nothing stored.
  - A new request-keys test covers ordering, paging, query validation (400), 401, 403, 404 and 405, and an empty list for a task with no requests.
- **`tests/audit-sync.test.mjs`:** the fake service now answers `GET …/documents` and `GET …/request-keys`. New tests cover three things:
  - The same request is posted and acknowledged once across syncs, with a different `event_id` and `received_at`, for both `request_id` and `client_request_id`. Events with no identity stay separate.
  - Verify is incomplete with the missing requests while 2 are pending locally and the service stores 0, and complete after the sync. `capture_coverage` is present, and a request lost on the service side is caught.
  - Verify is incomplete, with `pending.rejected` or `pending.blocked`, for a rejected batch and for blocked files.
- **`tests/audit-e2e-feature.test.mjs`:** F2, F3 and F4 against real PostgreSQL. `tests/fake-clock.mjs` is new. A runtime child can load it through `clockOffset(days)` in `tests/pg-harness.mjs`, so a task can start "on another date". `centralProject().start` in the harness now accepts per-call options.
- **Edits not requested:** the sync assertions in the existing follow-up and complete-retrieval tests now print the sync output when they fail.

**Assumptions to check**
- The verify output shape I assert (`requests` with local, stored and missing as a count or a list, `pending.rejected`, `pending.blocked`, `capture_coverage` as text) follows `plan.md`. Check it against what W-impl-runtime actually emits.
- No new `audit-e2e-bug` test, since the brief names only the feature-style flows.

I never connected to a database named `kordrun`. No skills were listed in the brief.
