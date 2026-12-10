# Service implementer resume (D014, W-impl-service) — record batch envelope defect

Defect found on real PostgreSQL (agents/013-tests-realpg-result.md, defect 1): `parseRecord` in service/lib/validate.mjs
requires `record.batch` to be text of at most 20 characters, but the recorder writes the batch envelope object
`{"id":"B001","index":1,"count":4,"sha256":"<64 hex>"}` (see tools/workflow/task-record.mjs and the installed
docs AUDIT.md "Batched recording": `batch: {id, index, count, sha256}`, id `B` + 3-6 digits, index from 1, count 1-50).
Records written by the runtime are refused with 422 `invalid-record`, which blocks every e2e sync.

Fix: validate `batch` as absent or that exact object shape (no other keys; id pattern, integer index 1..count, count
1..50, sha256 64 lowercase hex); check task-record.mjs for any other record envelope fields the recorder can write that
RECORD_FIELDS/parseRecord reject (compare against what task-record.mjs actually writes, including legacy/adopted and
config-resolution, task-override, progress-state, route, outcome and follow-up records) and accept them all with strict
shapes. Keep storing the full original record bytes. Also make registration validation failures use one status
consistently (422 for field errors after a well-formed JSON object; 400 only for malformed JSON or a non-object body) and
say so in your report.

Ownership: service/** only. Verify with the real-PostgreSQL run from Git Bash (one file at a time):

    wsl.exe -e bash -lc 'cd /mnt/c/Users/mmiha/Programming/kordrun && export LD_LIBRARY_PATH=/tmp/kordrun-pg/root/usr/lib/x86_64-linux-gnu KORDRUN_TEST_PG_BIN=/tmp/kordrun-pg/root/usr/lib/postgresql/18/bin KORDRUN_TEST_PG=require && node --test tests/audit-service.test.mjs'

then the same for tests/audit-e2e-bug.test.mjs and tests/audit-e2e-feature.test.mjs, and `node --test
tests/audit-service-unit.test.mjs` on Windows. Do not edit tests; report remaining e2e failures with the assertion and
your diagnosis (implementation vs test). The other implementer is editing tools/workflow/task-record.mjs concurrently
(fsync only); coordinate by not running the e2e files until you have finished your edit, and report exact counts.
