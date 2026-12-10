# F001 runtime implementer (D030, W-impl-runtime, resume)

Follow-up F001 on PR #19. Read follow-ups/F001/prompt.md and follow-ups/F001/plan.md (settled design; do not change the
interfaces). Your part:
- F1: add exported `requestSourceKey(event)` and `requestIdentity(event)` to tools/workflow/audit-hash.mjs, exactly as in
  the plan, keeping it dependency-free. Write it first, because W-impl-service imports it. Use it in audit-sync.mjs
  requestRow. Dedupe telemetry rows by that key.
- F2: the durable revision journal in the sync store, per the plan:
  - Journal each runtime write of a central task document (task-files central write path, recorder/status/execution
    writes), fsynced, before any upload or backoff.
  - Journal files changed out of band at sync start.
  - Upload in journal order, at most one revision per path per batch, with per-revision acks.
  - pending/status counts include journal revisions.
  - Keep crash windows (a)-(g) safe, with replay and no duplicates. Keep the journal bounded by removing acked
    entries' bytes after the ack is durable.
- F3: verifyTask compares local request keys with GET /v1/projects/{p}/tasks/{auditId}/request-keys (paged; written by
  W-impl-service now). It reports incomplete for missing requests and for pending revisions, documents, requests,
  outbox, rejected or blocked items. Add the requests, pending and capture_coverage output fields from the plan, and
  keep exit 1 for incomplete.
- F4: check that nothing client-side assumes slug uniqueness; the index stays keyed by task ID.
Do not edit tests or service/**. Verify with `node --test tests/audit-sync.test.mjs`, `tests/audit-optout.test.mjs` and
`tests/audit-invariants.test.mjs` on Windows. The tests may change under you, because W-tests is adding regressions.
Report the changed files, exported names, the journal format and exact counts.
