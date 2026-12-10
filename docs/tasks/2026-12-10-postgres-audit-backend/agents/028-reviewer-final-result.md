No blockers and no majors. All three changes do what was asked, and none reopens an earlier finding. I have three minors, all optional before delivery. Gate: closed, on condition that the Windows full check at S3 and both required hosted checks on the final PR head pass. This review was read-only; I ran nothing and relied on the Linux results in evidence/007.

## Your three questions

**Is the retry narrow enough that it cannot hide a service defect?** Mostly yes (`tests/pg-harness.mjs:224-229`).
- It makes one extra attempt, and only when the error cause is `UND_ERR_SOCKET` or `ECONNRESET`. Every other error, and a failed retry, is thrown as before.
- A defect that resets the socket every time still fails on the retry. A crashed service fails because the retry is refused.
- An intermittent socket reset by the service could pass unnoticed once per request. That is acceptable for a test helper.

**Can the R1 test now detect the regression?** Yes (`tests/audit-sync.test.mjs:512, 514`).
- With the strict loopback check reverted, the client would connect to `10.255.255.1`. That ends in `connect-timeout` after the 5 s connect timeout, or a fast `network` error.
- Either way the time limit (under 4 s) or the `insecure-service-url` assertion fails. That string only appears as `last_error` from the refusal path (`audit-sync.mjs:470`).

**Are the docs accurate against `ingest.mjs` and the migration?** Yes.
- `docs/AUDIT_BACKEND.md:49-50` (append-only triggers on every data table, none on `schema_migrations`) matches the migration's trigger list (`0001_audit_store.sql:213-241`) and `migrate.mjs:161-164`.
- `:205-208` (identity from the batch `task` header; `task_json` set only when the task row is created and never changed later) matches `ingest.mjs:29-45, 60-67, 117-118`. A non-UTF-8 `task.json` also leaves it empty, which falls under "not valid JSON".
- `:24-26` (R4) is accurate.

## Other changes
- **R2 is fixed.** `PGBIN` is captured before `loadPg()` removes it (`tests/pg-harness.mjs:43-44, 55`), so the doc line at `docs/AUDIT_BACKEND.md:135` is now true.

## Minor findings
- **m1. The retry's comment overclaims, and it also retries POSTs.** `pg-harness.mjs:222` says "the request never reached the service". That is not guaranteed: a socket error can arrive after the service has handled the request. `http()` in `tests/audit-service.test.mjs:23` also sends POSTs (batches, registration). A retried POST would show up as `replayed` or 200 instead of `accepted` or 201. That fails the test rather than hiding a defect, but it is a spurious failure. Fix: retry only GET/HEAD and reword the comment.
- **m2. Possible Windows flake in R1.** The 4 s limit (`tests/audit-sync.test.mjs:512`) includes spawning the runtime process under shared Windows CI load. The `insecure-service-url` assertion at `:514` is enough on its own to catch the regression. Consider relaxing the time bound.
- **m3. Roadmap row 13 overstates the docs review** (`docs/WORKFLOW_PLATFORM_ROADMAP.md:225`, "delivered (docs-reviewed)"). My re-review checked `USER_WORKFLOWS.md` and contract sections 18-19 for secrets only, and did not check the roadmap's rendered layout. Either name that scope in the row or have someone review those sections.
- **Nit:** the new doc comment at `pg-harness.mjs:219-223` sits between `setupPostgres`'s doc comment (`:215-218`) and the function, so that comment now attaches to `fetchRetrySocket`. Move one of them.

## Gate
The conditions are the Windows full check at S3 (still running) and both required hosted checks on the final PR head (not run yet). If hosted CI shows `fetch failed` again, the retry was not the cause, and the failure needs a proper diagnosis rather than another retry.

Project skills: none listed; none applied.
