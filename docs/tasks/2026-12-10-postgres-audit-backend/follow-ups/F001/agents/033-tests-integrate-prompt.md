# F001 test writer, integration (D033, W-tests, resume)

All implementers have finished:
- runtime: follow-ups/F001/agents/030-impl-runtime-result.md
- service: follow-ups/F001/agents/031-impl-service-result.md
The code is stable now; only you edit tests.
1. Fix the fake service in tests/audit-sync.test.mjs so it matches the real API.
   - GET /v1/projects/{p}/tasks/{auditId} must return the resume index with documents [{path, sha256, ...}], as
     service/lib/queries.mjs resumeIndex does. verify reads documents from that route.
   - Keep request-keys paged as the real route is.
   - The runtime worker showed that this alone makes the 4 failing tests pass (its scratch copy:
     C:\Users\mmiha\AppData\Local\Temp\claude\s\342734756274\scratchpad\sync-fake-patched.test.mjs).
2. Align assertions with the actual verify output: requests.{local, stored, missing} are counts, plus
   pending.{documents, revisions, requests, outbox, rejected, blocked} and capture_coverage. Do not weaken them.
3. Run once each, on the stable snapshot:
   - tests/audit-sync.test.mjs on Windows
   - tests/audit-e2e-feature.test.mjs and tests/audit-e2e-bug.test.mjs on WSL, with the real-PostgreSQL command from
     agents/032-tests-prompt.md
Report exact counts. If a new test fails because of the code, report it with the failing assertion rather than
changing the test.
