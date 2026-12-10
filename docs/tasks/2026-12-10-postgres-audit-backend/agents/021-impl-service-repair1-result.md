Both repair items (D021) are fixed, in `service/lib/credentials.mjs` and `service/lib/pg-config.mjs`. Both required test runs pass.

**Minor 7: credential issue** (`service/lib/credentials.mjs`)
- After the database commit, the token is written to the `--out` file in a loop that handles partial writes, then the file is fsynced, then closed.
- If the write, fsync or close fails after the commit:
  1. The file is closed and the partial file deleted.
  2. A revocation row is inserted for that credential with reason `out-write-failed`.
  3. The command exits 1 with error `out-write-failed`. The details hold only `key_id` and `revoked: true|false`.
  4. If the revocation itself fails, the message tells the operator to run `credential revoke --key-id`.
- A failure before the commit still closes and deletes the empty file, as before. The comments now describe both cases.
- `issueCredential` takes a new optional `io` parameter (`{writeSync, fsyncSync, closeSync}`, real fs functions by default). It lets a test inject a failing writer. There is no committed test for the failure path yet; that would be W-tests' to add.

**Nit** (`service/lib/pg-config.mjs`): `replication` is now `false`. A comment notes that pg treats any falsy value as unset, so the scrub remains the real protection against `PGREPLICATION`.

**Test runs**

| Run | Tests | Pass | Fail | Cancelled | Skipped |
|---|---|---|---|---|---|
| `node --test tests/audit-service-unit.test.mjs` (Windows) | 28 | 28 | 0 | 0 | 0 |
| `tests/audit-service.test.mjs` (WSL Node, disposable PostgreSQL 18 cluster, the D014 command) | 21 | 21 | 0 | 0 | 0 |

No supplied-server file was set, so no other database was touched. Nothing connected to `kordrun`, and no credential was printed.

A scratch script with a fake database pool, not committed, also passed. It checked:
- the normal path fsyncs once, and the output contains no token;
- a write failure after the commit deletes the file, inserts the revocation with reason `out-write-failed`, and fails with exit 1 and only the key ID;
- an fsync failure does the same.

**Not verified:** the post-commit write-failure path has not run against real PostgreSQL. Only the fake pool covered it.
