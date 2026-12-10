# F001 service implementer (D031, W-impl-service, resume)

Follow-up F001 on PR #19. Read follow-ups/F001/prompt.md, plan.md and decisions/001-migration-in-place.md. Your part,
in service/** only:
- F1: in ingest, refuse a request with 422 request-key-mismatch when its raw carries a text request_id or
  client_request_id and source_key !== requestSourceKey(raw). requestSourceKey comes from
  tools/workflow/audit-hash.mjs and is being written now by W-impl-runtime with the plan's exact definition; import it.
  Keep ON CONFLICT DO NOTHING, and keep reporting duplicates as already stored.
- F3: the route GET /v1/projects/{p}/tasks/{auditId}/request-keys?after=&limit=, per the plan. Use project
  boundaries like the other task routes (403 for another project's credential, 404 for an unknown audit ID). Validate
  `after` as 64 hex characters and `limit` as 1 to 10000 with a default of 10000. Log only the route template.
- F4: edit 0001_audit_store.sql in place. Drop tasks_project_slug_unique, add a non-unique index on (project_id,
  slug), and remove the slug-conflict branch and slug advisory lock in ensureTask (lock on the audit ID). Keep
  audit-id-conflict. listTasks orders by slug, created_at, then id. Update any template checksum constant in service
  code or docs comments; tests are W-tests'.
Verify with `node --test tests/audit-service-unit.test.mjs` on Windows. The real-PostgreSQL files may still carry old
expectations, because W-tests is updating them, so report but do not chase their failures. Never connect to kordrun.
Report the changed files, the new template checksum and exact counts.
