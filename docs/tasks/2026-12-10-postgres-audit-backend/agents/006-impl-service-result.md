I've built the `service/` package as planned (D006), but none of it has run against a real PostgreSQL server. No database was available, so the migration SQL, the role checks and ingestion are untested. All files are new and inside `service/**`; nothing is committed.

**Pinned `pg`:** `8.23.1`, the newest 8.x and the current `latest` tag. Lockfile integrity hash: `sha512-aL96AHANtWjPLDOLqnhx+ngp9+UK7ETEU8VJrDCGvsSSi/mGLcWYsS6Herg7lmaBJe4uwrfqsa7gTEFaSizDoQ==`. The lockfile is version 3, generated with `npm install --ignore-scripts --prefix service`, and pulls in 14 packages, none native. `npm ci --ignore-scripts --prefix service` then installed cleanly.

**Migration checksum (sha256-utf8-lf-v1 of the template):** `f6caeeff44f54b12184ed1bb27ee36ffe55e4f58cb3b41c226b04343666dfdfc`

**What I verified**
- `node --check` passes on all 13 `.mjs` files.
- A scratch script (not committed) passed. It covered:
  - the env scrub and the pg config: every listed key present, no `connectionString`, the three SSL modes, `servername` only for host names;
  - `mapDbError`, with messages, addresses and details dropped;
  - token format, hashing and constant-time compare;
  - `validateBatch`: hash mismatch, unsafe path, unknown key, bad record, oversize and negative token count;
  - `pathOK` is the same function object as in `audit-hash.mjs`;
  - the migration checksum and placeholder substitution, and drift detection (changed, unknown and gapped versions);
  - route matching and the bind policy.
- A second script ran the HTTP handler against a fake database pool. It checked:
  - health returns 200; unknown routes and wrong methods return 404 and 405;
  - missing auth returns 401, a revoked credential `credential-revoked`, another project 403;
  - an unreachable database returns 503 with no address in the body;
  - logs carry the route template only, with no query string, token or address.
- CLI refusals with no database involved, each with the planned exit code:
  - usage errors exit 2;
  - a bad schema name and a non-loopback bind without TLS exit 3;
  - an `--out` path inside a repository exits 1;
  - missing settings exit 3.
- One refused connection to 127.0.0.1 port 1 (not a database) gave `db-unavailable`, exit 3. `PGPASSWORD` was set during that run and had no effect.
- Only `lib/db.mjs` imports `pg`, and `service/node_modules` is git-ignored.

**Not verified**
- Anything against real PostgreSQL:
  - the migration SQL, grants and append-only triggers;
  - the `role_checks` queries and the startup refusals;
  - ingestion, idempotency and revision handling, retrieval, report and export;
  - credential issue, revoke and list;
  - TLS modes, and the proof that `PG*` variables and `PGPASSFILE` don't affect the connection.
- The committed tests are W-tests' job; I ran none of the shared suites.

**Deviations from the plan, with reasons**
1. The scrub also removes `NODE_PG_FORCE_NATIVE`, which the pinned `pg` reads but `/^PG/i` doesn't match.
2. `options` is set to `-c client_min_messages=warning`, a non-empty value, so `PGOPTIONS` is ignored even without the scrub.
3. The `role_checks` list has two extra entries, `app-role-exists` and `app-can-connect`. The planned IDs are `server-version`, `connection-encrypted`, `migrator-create-database`, `app-not-superuser`, `app-no-create-database`, `app-no-create-schema`, `app-not-member-of-migrator` and `app-no-create-public`.
4. `serve` refuses a superuser, a role that owns or can create in the audit schema, and CREATE on the database. CREATE on schema `public` only logs the warning `app-role-create-public`; the harness precondition and `role_checks` treat it as a failure.
5. The batch body also accepts optional `batch_seq` and `batch_uuid`. Any other unknown key returns 400 `invalid-batch`.
6. Registration errors use 400 `invalid-request`, which isn't in the draft's error table (it only lists `invalid-batch`). The same code is used for bad query parameters; wrong methods get 405 `method-not-allowed`.
7. `--listen-port` must be 1–65535, because the shared settings module rejects 0. The harness has to pass a free port; `serve` prints one compact JSON line with `listen_port` when it is ready.
8. The `--out` repository check uses `insideGitRepository` from `audit-central-config.mjs`. That module is the only settings source; `machine.json` is never read.
9. Data tables are append-only, including projects and credentials. A revocation is a new row. `schema_migrations` is created by the migrate command, not by `0001`.
10. Every data table has its own `ingested_at` column. Batch receive times live in `ingestion_batches.received_at`, and the report takes its ingested span from there.

**Open questions**
- `audit_id` and `machine_id` must be lowercase UUIDs (`tasks.id` is a `uuid` column). W-impl-runtime should generate them with `randomUUID()`.
- When a follow-up's documents arrive before its start record, the row has no opening time. Queries then fall back to the first start record's `recorded_at`.
- `requests.dispatch_id` links only when that dispatch's record is already stored; the `dispatch_key` text is always kept. Observed model and effort on dispatches stay empty, because nothing in a record carries them.
- Export builds the whole task in memory, so a very large task means a large response held in memory.

**Files**
- c:\Users\mmiha\Programming\kordrun\service\package.json
- c:\Users\mmiha\Programming\kordrun\service\package-lock.json
- c:\Users\mmiha\Programming\kordrun\service\bin\kordrun-audit.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\pg-config.mjs (`buildPgConfig`, `scrubPgEnv`, the `PG_ENV_FALLBACKS` list taken from the pinned source, and `PG_CONFIG_KEYS` for the unit test)
- c:\Users\mmiha\Programming\kordrun\service\lib\errors.mjs (`mapDbError`, `HttpError`, `CommandError`)
- c:\Users\mmiha\Programming\kordrun\service\lib\token.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\validate.mjs (`validateBatch`, `validateRegistration`, `parseRecord`, `documentKind`, re-exported `pathOK`, `LIMITS`)
- c:\Users\mmiha\Programming\kordrun\service\lib\config.mjs (`loadSettings`, `passwordReader`)
- c:\Users\mmiha\Programming\kordrun\service\lib\db.mjs (the only `pg` import)
- c:\Users\mmiha\Programming\kordrun\service\lib\log.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\migrate.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\credentials.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\ingest.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\queries.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\service.mjs
- c:\Users\mmiha\Programming\kordrun\service\migrations\0001_audit_store.sql

The brief listed no project skills, so none were applied.
