# Docs updater, APPLY (D023, W-docs)

Apply your draft (agents/018-docs-draft-result.md) to the listed documentation files, with these coordinator
verifications and corrections of your "Claims I could not verify":
1. Test results: real-PostgreSQL files (audit-schema, audit-service, audit-e2e-feature, audit-e2e-bug) passed against a
   throwaway PostgreSQL 18 cluster on WSL2 (agents/013, 014, 016 results; repeated at the final snapshot). Keep rows as
   "real-PostgreSQL-tested locally"; no live acceptance against the owner's server.
2. Tables (service/migrations/0001_audit_store.sql): projects, api_credentials, api_credential_revocations, machines,
   ingestion_batches, tasks, follow_ups, sessions, workers, documents, document_revisions, records, dispatches, requests,
   plus schema_migrations. App role: SELECT only on schema_migrations, projects, api_credentials,
   api_credential_revocations; SELECT and INSERT on the other eleven. All append-only by trigger (UPDATE, DELETE,
   TRUNCATE raise P0001). You may list them.
3. Startup refusals (service/lib/service.mjs): tls-incomplete, tls-required, tls-files-unreadable, role-too-privileged
   (superuser, CREATE or ownership in the audit schema, CREATE on the database), schema-not-migrated and schema-drift
   (details list problems migration-changed, migration-gap, migration-unknown and pending versions); warning
   app-role-create-public.
4. WSL2 networking: keep as guidance, marked untested.
5. Verified: legacy start-task prints precondition `audit-central-unsupported` (exit 3) for opted-in projects;
   `audit-task-not-local` exists in audit-sync.mjs. You may name both.
6. Verified: `kordrun status` prints a line beginning `audit sync:` only when a central settings file or a store layout
   exists (main.mjs, lifecycle.mjs). Read main.mjs around line 131 for the exact wording before quoting.
7. All six skills mention central storage; read plugin/skills/task/SKILL.md and commit/SKILL.md central-audit blocks
   before applying the USER_WORKFLOWS section.
9. Read the test files' names under tests/audit-*.test.mjs to map checklist rows; inspect where needed.
10. Windows runner PGBIN: unverified until hosted CI; say "CI provides" without claiming a result.
11. Verified order: KORDRUN_TEST_PG_BIN, PGBIN, then /usr/lib/postgresql/<highest>/bin (non-Windows).
12. Collector byte-identity is asserted by tests/audit-invariants.test.mjs against 77db725.
13. Do the roadmap move by literal cut and paste; reproduce item bodies verbatim; check numbering.
Additions: document review minors 9 and 10 (decisions/004): evidence files changed after recording but before first
upload are rejected permanently with 422 and stay in sync/<task>/rejected/ for manual repair; `task_json` sent with a
batch is advisory and the service derives identity from records. Repair round 1 changed: http:// service URLs only for
loopback hosts (IPv4 127/8 literal, localhost, ::1); a batch body is capped at about 24 MiB; `sync verify` exits 1 on
blocked files; credential issue revokes the credential (reason out-write-failed, exit 1, only key_id reported) if the out-file cannot be
written after the commit. The pilot command sequence in
AUDIT_BACKEND.md: `npm ci --ignore-scripts --prefix service`; create audit-central.json (database name `kordrun`,
owner-only permissions, outside any repository); `node service/bin/kordrun-audit.mjs migrate --status`; `... migrate`;
`... migrate --status`. Never include a host, port, user password or URL example with real values; use placeholders.
Edit only: docs/AUDIT_BACKEND.md (new), docs/WORKFLOW_PLATFORM_ROADMAP.md, README.md, AGENTS.md, CLAUDE.md,
docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md, docs/WORKFLOW_CONFIG_CONTRACT.md, docs/CONFIG_LOADER.md, docs/CI.md.
Report each file changed and any claim you still could not verify.
