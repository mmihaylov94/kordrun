# Windows real-PostgreSQL runs after the pg_ctl fix (S5)

Change from S4: tests/pg-harness.mjs only (decisions/009). Snapshot S5: evidence/012.
Environment: Windows 11, Windows Node. The PostgreSQL 18 binaries installed on this machine were used only through
KORDRUN_TEST_PG_BIN, to create a throwaway cluster in a temporary directory. The installed server, its service and its data
were not used. KORDRUN_TEST_PG=require. Git for Windows provides openssl, so the TLS cluster test ran.

Reproduction of the hang with the old call (scratch script): piped `pg_ctl start` gave status 0 and ETIMEDOUT after
30013 ms.

With the fix (node --test, one file at a time):
- tests/audit-schema.test.mjs: 14 tests, 14 pass.
- tests/audit-service.test.mjs: 21 tests, 21 pass, 0 skipped, in 33 s. This includes both TLS modes.
- tests/audit-e2e-feature.test.mjs: 11 tests, 11 pass, in 71 s.
- tests/audit-e2e-bug.test.mjs: 8 tests, 8 pass, in 49 s.
Linux (WSL, same environment as evidence/007): tests/audit-schema.test.mjs 14/14.
These are the first local Windows runs with real PostgreSQL. All earlier Windows runs skipped them (evidence/004, 009).
