`tests/audit-service.test.mjs` is written, but none of its 21 tests have run, because real PostgreSQL is not available here. The file imports cleanly and skips with the harness reason "no PostgreSQL server binaries (set KORDRUN_TEST_PG_BIN, or KORDRUN_TEST_PG_CENTRAL_FILE for a supplied server)".

| File | Run | Pass | Fail | Skipped |
|---|---|---|---|---|
| `tests/audit-service.test.mjs` | `node --test tests/audit-service.test.mjs` | 0 | 0 | 21 |
| `tests/audit-schema.test.mjs` | `node --test tests/audit-schema.test.mjs` | 1 | 0 | 12 |
| `tests/audit-service-unit.test.mjs` | `node --test tests/audit-service-unit.test.mjs` | 28 | 0 | 0 |

- **`audit-service`:** it migrates into its own schema, issues credentials for two projects, starts `serve` through the harness and talks to it over HTTP. It covers:
  - credential issue, list and revoke (including the "revoked credential is refused with 401 `credential-revoked`" case);
  - 401 and 403 on every route, and the 404 for another project's task;
  - registration, slug conflicts and invalid bodies;
  - batch validation and refusals;
  - replay and idempotency conflicts;
  - the A to B to A document revisions, and record immutability;
  - paging, report and a deterministic export on retrieval;
  - dedupe of request rows by source key;
  - log content, startup refusals and `PG*` environment isolation (a wrong password must not fall back to `PGPASSFILE`);
  - the TLS pair (cluster mode only).
- **`audit-schema`:** I checked it against the real `migrate.mjs` exports and the status output. The shapes the test reads (`applied_now`, `pending`, `schema_present`, `checksum_algorithm`, the `role_checks` ids and the exit codes) match. I made no edits. Its one pass is the harness check that the pilot database name is refused before connecting.
- **`audit-service-unit`:** it already used the real exports and needed no changes.

- **Never run against a server:** all 21 `audit-service` tests and the 12 skipped `audit-schema` tests, plus the harness's cluster start, preconditions and TLS paths. Some assertions are guesses at response shapes the plan does not pin down. These are the first to fix when a real run happens:
  - the documents-listing shape (the revisions-listed check is deliberately loose);
  - the 404 status for a malformed audit id;
  - the 404-or-409 outcome when proj-b posts a batch naming proj-a's audit id.
- **Not written:** `audit-sync`, `audit-e2e-feature` and `audit-e2e-bug`, as instructed. `scripts/test-shards.mjs check` still fails until they exist.
