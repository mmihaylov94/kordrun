# F001 docs (D034, W-docs, APPLY)

Follow-up F001 changed sync behavior. Read follow-ups/F001/plan.md, and the results agents/030 (runtime), 031 (service)
and 033 (tests). Update only docs/AUDIT_BACKEND.md, plus the central-audit parts of docs/USER_WORKFLOWS.md and
docs/WORKFLOW_PLATFORM_ROADMAP.md if they state the old behavior:
- Request identity: request_id, then client_request_id, then a distinct observation. The service refuses mismatched
  keys with 422 request-key-mismatch, and tokens are counted once per request.
- The revision journal: every revision is kept locally, fsynced, before upload or backoff, and uploaded in order. Name
  its location relative to the sync store, without machine paths.
- `sync verify` now compares documents and request keys, and reports pending, rejected and blocked items. Its output
  has `requests`, `pending` and `capture_coverage`. Coverage is explicit: verify does not prove that Claude emitted
  every event.
- The new route GET /v1/projects/{p}/tasks/{auditId}/request-keys.
- Slugs may repeat across tasks; tasks are identified by audit ID, and 409 audit-id-conflict remains. Remove any
  slug-conflict statement.
- Migration 0001 was edited in place before release. Any throwaway database migrated with the earlier template must be
  recreated; the pilot database was never migrated.
Check each statement against the code (service/lib/*.mjs, tools/workflow/audit-sync.mjs). Report the exact changes and
anything you could not verify.
