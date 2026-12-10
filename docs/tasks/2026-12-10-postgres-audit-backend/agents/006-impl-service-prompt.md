# Implementer brief I1 (D006, W-impl-service, kordrun:implementer) — service package

Task: docs/tasks/2026-12-10-postgres-audit-backend (branch feat/2026-12-10-postgres-audit-backend; do not commit, push or
switch branches). Plan: docs/tasks/2026-12-10-postgres-audit-backend/plan/README.md (read 002 and the revision 005; 001
only for "draft §N" sections they reference: §3 database design and §5 service/API/validation/credentials).

## Goal
Build the separate private service package `service/` exactly as planned: plan 002 §3 + §4 with revision §4 amendments
(pg env scrub in bin and db.mjs, servername only for host names, schema-derived migration lock key, `role_checks` incl.
`app-no-create-public`), draft §5 routes/payloads/validation/limits/errors/credentials/logging, revision §0 cuts (no
search route, no tsvector). Settings come only from `tools/workflow/audit-central-config.mjs` (`resolveAuditCentral`,
`readSecretFile`; revision §6) and hashes/path rules from `tools/workflow/audit-hash.mjs` (`sha256Raw`, `sha256Utf8Lf`,
`isUtf8`, `pathOK`, `isTransientAuditFile`). Both root modules are written by the other implementer (W-impl-runtime)
first; code against those signatures. If they are not present when you need to run something, wait or write a minimal
local test double inside service/ only for your own scratch testing — never create or edit those root files.

## Ownership (exclusive)
`service/**` only: package.json, package-lock.json, bin/kordrun-audit.mjs, lib/*.mjs, migrations/0001_audit_store.sql.
Do not edit any other file (root package.json, tests/, docs/, tools/ are owned by others).

## Requirements recap (the plan is authoritative)
- `service/package.json`: private, type module, engines node >=22, exact `pg` pin (newest 8.x), no scripts, no
  workspaces. Generate the lockfile with `npm install --ignore-scripts --prefix service` (network allowed) then make sure
  `npm ci --ignore-scripts --prefix service` works. Report the pinned version and the lockfile integrity hash of `pg`.
- Only `lib/db.mjs` imports `pg` (dynamic import after the `/^PG/i` scrub). Explicit config (never connectionString),
  password always supplied. `mapDbError` keeps only {code, sqlstate, constraint}.
- Migrations: template placeholders `{{schema}}`, `{{app_role}}` substituted as quoted identifiers; schema name pattern
  `^[a-z_][a-z0-9_]{0,62}$`; checksum sha256-utf8-lf-v1 of the template; schema_migrations inside the schema;
  append-only triggers (UPDATE/DELETE row trigger and TRUNCATE statement trigger) on evidence tables; grants as planned.
- Commands: `migrate [--status]`, `serve`, `credential issue|revoke|list`, `--schema`, JSON stdout, JSON-line stderr logs,
  exit codes 0/1/2/3, never print host/port/user/database name/passwords/paths of secret files/credential secrets.
- Service refuses: schema drift, running with schema-owner or CREATE rights, non-loopback bind without TLS cert+key.
- Credentials: token `kordrun-ak1.<16 hex key_id>.<base64url 43>`; sha256 stored; timingSafeEqual; `--out` exclusive
  create, 0600 on POSIX, refused inside a Git repository; app role SELECT only on credential tables.
- Batch ingestion all-or-nothing in one transaction with advisory locks, idempotency (replayed vs 409), immutable records
  per sequence, document revisions only on changed content vs the latest revision (A,B,A = 3 revisions), evidence-hash
  checks for records, derived workers/dispatches/follow-ups, telemetry rows with nullable token fields and separate
  configured/requested/observed model and effort, event vs recorded vs ingested time, 403/404 project boundaries.
- Report and deterministic NDJSON export as planned.

## Verification you run (only your own; no shared suites)
- `node --check` on every file; a small throwaway script in the session scratch dir (not committed) may exercise pure
  modules. The owner's development database may not be configured yet; do not connect to any database unless the test
  writer's harness or the coordinator says it is available. Never connect to a database named `kordrun`.
- The test writer (W-tests) writes the committed tests (tests/audit-service-unit, audit-schema, audit-service, e2e).

## Report
Files created, the pinned pg version + integrity, any deviation from the plan with reason, open questions, and what you
could not verify. Do not claim real-PostgreSQL verification you did not run.
