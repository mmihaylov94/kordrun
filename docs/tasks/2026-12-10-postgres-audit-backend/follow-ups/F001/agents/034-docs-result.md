The sync docs now describe the F001 behavior in `docs/AUDIT_BACKEND.md` and `docs/USER_WORKFLOWS.md`. I checked each statement against `service/lib/*.mjs` and `tools/workflow/audit-sync.mjs`, except the migration-changed and slug-conflict items, which I only partly checked (see below). I did not run any tests. I made no roadmap edit, because its central-audit text never states the old sync behavior.

**`docs/AUDIT_BACKEND.md`**
- **Revision journal (new bullet):** every revision of a runtime-written task file is fsynced into `<sync_dir>/projects/<project id>/sync/<task id>/journal/` before any upload or backoff. Files that agents write directly are journaled at the start of each sync when their bytes differ from the latest journaled or acknowledged revision. Revisions upload in journal order, with at most one per path per batch. A journal entry is removed once its acknowledgement is recorded.
- **Request identity (new bullet):** a request's key comes from `request_id`, then `client_request_id`, then the whole event (a distinct observation). The same request with a different collector event ID or recording time keeps one row, so tokens count once. The service refuses a mismatched key with 422 `request-key-mismatch`.
- **`sync verify`:** it now compares document hashes and request keys against the stored `request-keys`. It exits 1 on anything missing, pending, rejected or blocked. The output has `requests` (`local`, `stored`, `missing`), `pending` (`documents`, `revisions`, `requests`, `outbox`, `rejected`, `blocked`) and `capture_coverage`. I quoted that note's text from the code, and it says verify does not prove Claude emitted or the collector received every event.
- **Routes:** I added `.../request-keys`, paged with `?after=<key>&limit=<1..10000>`, returning `source_keys` and `next_after`.
- **Slugs:** a new bullet says slugs may repeat across tasks and tasks are identified by audit ID. A different slug or workflow for the same audit ID is still refused with 409 `audit-id-conflict`. There was no slug-conflict statement to remove in the docs.
- **Migration:** a new bullet in the database section says 0001 was edited in place before release and dropped the unique slug per project. A throwaway database migrated with the earlier template must be recreated, and the pilot database was never migrated.

**`docs/USER_WORKFLOWS.md`:** the `runtime sync verify` bullet now covers request keys, the pending, rejected and blocked exit 1, the `capture_coverage` note, and local journaling before upload.

**Not fully verified**
- `service/migrations/0001_audit_store.sql` has no `UNIQUE (project_id, slug)` or slug-conflict match, and `service/lib/*.mjs` has no slug-conflict match. I did not read the SQL around the `tasks` table, and I took the list of what the in-place edit changed from `plan.md` (F4).
- The statement that `migrate` reports `migration-changed` for a database migrated with the earlier template is inferred from the checksum mechanism and the startup refusal list. I did not read the `compareMigrations` code.
- "A journal entry is removed after its acknowledgement is recorded" comes from the code near line 780, which I read only in a grep snippet.
- I did not open `follow-ups/F001/agents/030`, `031` or `033`.
- I did not re-read the edited files.
