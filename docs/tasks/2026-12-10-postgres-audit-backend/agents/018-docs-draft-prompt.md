# Docs drafter brief (D018, W-docs, kordrun:docs-updater), DRAFT mode (read-only)

Task: docs/tasks/2026-12-10-postgres-audit-backend. Inspect the final behavior at frozen snapshot S1 (uncommitted diff
plus new files; do not edit anything) and return an exact proposed patch (unified diff or exact replacement blocks per
file) for the documentation listed in plan revision §11 (agents/005-planner-revision-result.md §11; plan index
plan/README.md):

- New docs/AUDIT_BACKEND.md: architecture and trust boundary (separate private service/ package with pinned pg, not
  shipped), schema and roles, role_checks, audit-central.json with placeholders and password-file rules (not
  machine.json, which is unchanged), the owner's development file and kordrun_dev preconditions (including the PUBLIC
  schema REVOKE note for PostgreSQL 13/14), running tests in supplied and cluster mode (KORDRUN_TEST_PG_CENTRAL_FILE,
  KORDRUN_TEST_PG_BIN, KORDRUN_TEST_PG=require; the WSL user-space binaries recipe in evidence/001 as an option),
  credentials issue/list/revoke, `serve` and the bind/TLS policy (WSL2 networking note), opting a project in (config v3
  `audit`), local capture verification (`runtime sync`, `sync status`, `sync verify`, `summary`, `kordrun status`),
  generated views captured at sync time, blocked oversize files, no search until step 14, no cross-machine resume until
  step 13, retention/backup boundaries (step 15), and the exact pilot migration sequence (npm ci --ignore-scripts --prefix
  service; create audit-central.json with name kordrun; migrate --status; migrate; migrate --status).
- docs/WORKFLOW_PLATFORM_ROADMAP.md: the agreed order (plan 002 §2: block "Central audit and pilot — execution order
  agreed 2026-12-10" with steps 11, 12, 10, 13 in that order, step numbers unchanged, a following list starting at 14),
  updated status line and "Audit storage decision" closing paragraph, and a step 11/12 checklist (same columns as steps
  6-8) whose statuses say fixture-tested / real-PostgreSQL-tested locally on WSL; hosted CI reported in the PR; live pilot
  pending.
- README.md, AGENTS.md and CLAUDE.md (kept consistent; tests may use disposable clusters or per-run schemas in the
  development database, never `kordrun`; the service package is not part of the shipped package; PostgreSQL steps 11-12
  delivered for new records as fixture/real-PostgreSQL-tested without live acceptance; step 10 pilot and step 13 import
  not delivered).
- docs/USER_WORKFLOWS.md (opt-in usage, sync commands), docs/AGENT_AUDIT.md (collector and machine.json unchanged;
  runtime telemetry upload), docs/WORKFLOW_CONFIG_CONTRACT.md (new section for config v3 `audit` and one for
  audit-central.json; section 5 unchanged), docs/CONFIG_LOADER.md, docs/CI.md (npm ci --prefix service on Linux and shards
  2-4, PostgreSQL binaries, require mode, shard-1 exclusion), docs/WORKFLOW_AUDIT_RECORDS.md if it describes storage.
Claim only behavior you verified in the code; never claim live pilot, hosted CI or Windows real-PostgreSQL results.
Keep historical text unchanged except where it becomes false. Return the patch and a list of claims you could not verify.
