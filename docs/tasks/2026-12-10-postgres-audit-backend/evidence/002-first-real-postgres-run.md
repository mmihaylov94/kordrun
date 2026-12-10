# First real-PostgreSQL run (coordinator, exploratory, pre-freeze; not verification evidence for a snapshot)

Environment: WSL2 Ubuntu 24.04, Node 22.23.5, disposable clusters created by tests/pg-harness.mjs cluster mode from the
user-space PostgreSQL 18.7 binaries of evidence/001 (`LD_LIBRARY_PATH` and `KORDRUN_TEST_PG_BIN` as there,
`KORDRUN_TEST_PG=require`), working tree of the task branch with uncommitted wave 1 changes, cwd the repository root
(/mnt/c path). Command per file: `node --test tests/<file>`.

| File | Pass | Fail | Skip | Failures |
| --- | --- | --- | --- | --- |
| audit-schema.test.mjs | 11 | 2 | 0 | `GRANT ALL ON <schema>.projects TO PUBLIC` by the app role returned no error (PostgreSQL issues only a warning and grants nothing when the grantor lacks the privilege); `TRUNCATE <schema>.projects` by the migrator gave 0A000 (FK-referenced table) instead of the trigger's P0001 |
| audit-service.test.mjs | 18 | 3 | 0 | registration: slug lookup response is not an array (`found.length` undefined); batch: int8 token columns come back as strings ('10' vs 10); retrieval: the test helper parses `application/x-ndjson` as JSON ("not JSON") |
| audit-e2e-feature.test.mjs | 1 | 10 | 0 | test 2 uncaught `ENOENT` from a child process spawn; later tests depend on it |
| audit-e2e-bug.test.mjs | 1 | 7 | 0 | same `ENOENT` in test 2 |

Passing on the first real run includes: migrations and checksums, role denials, credential issue/list/revoke, 401/403/404
boundaries, replay and idempotency conflict, A→B→A revisions, record immutability, validation, separate time columns,
request dedupe, log redaction, startup refusals, pg environment isolation and both TLS modes.
