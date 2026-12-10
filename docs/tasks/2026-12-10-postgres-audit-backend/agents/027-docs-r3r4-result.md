I made the four wording fixes in `docs/AUDIT_BACKEND.md` and `docs/WORKFLOW_PLATFORM_ROADMAP.md` and edited nothing else. I only read `service/lib/ingest.mjs` lines 22-131, not the full file, and I didn't open `agents/025` or `decisions/006`. Nothing was run.

**`docs/AUDIT_BACKEND.md`**
- **R4 (imports, line 24):** it now reads "The service imports only two dependency-free root modules, and their imports: `audit-hash.mjs` (hashes, path rules) and `audit-central-config.mjs` (settings; it imports `machine-local.mjs` and `config-json.mjs`)."
- **R3 (append-only, line 48):** it now says "every **data** table" is append-only and adds "`schema_migrations`, which only the migrator writes, has no such trigger."
- **R3 (`task_json`, line 203):** I replaced the "advisory" sentence with what the code does.
  - **Identity:** a task's identity (audit ID, slug, workflow, branch, tasks root, creation time) comes from the batch's `task` header.
  - **When `task_json` is set:** the column is filled from the batch's `task.json` document, parsed as a JSON object, only when the task row is created.
  - **When it stays empty:** it stays empty if that document is absent, not valid JSON, or not an object.
  - **Later batches:** a later batch never changes it.
  - **Where this comes from:** `taskJsonFrom` and `ensureTask`, where an existing task is returned without an update.

**`docs/WORKFLOW_PLATFORM_ROADMAP.md`**
- **Checklist row 13:** the Acceptance column now reads "Independent review and re-review of the docs; the re-review found two wording errors, now fixed (decisions/006)". The Status column is "delivered (docs-reviewed); hosted CI on the final head stays pending (row 14)". Row 14 is unchanged and still pending.
- **Status values line:** I added `delivered (docs-reviewed)` to the checklist's list of allowed status values, since row 13 now uses it.

I could not confirm that the re-review found exactly two wording errors or that they are recorded in decisions/006. That wording is from your brief.
