# Test writer resume (D013, W-tests) — fix failures from the first real-PostgreSQL run

Real PostgreSQL now works locally in WSL cluster mode: see evidence/001-local-postgres-setup.md and the first run in
evidence/002-first-real-postgres-run.md. Run real-PostgreSQL files from Git Bash like this (one file at a time):

    wsl.exe -e bash -lc 'cd /mnt/c/Users/mmiha/Programming/kordrun && export LD_LIBRARY_PATH=/tmp/kordrun-pg/root/usr/lib/x86_64-linux-gnu KORDRUN_TEST_PG_BIN=/tmp/kordrun-pg/root/usr/lib/postgresql/18/bin KORDRUN_TEST_PG=require && node --test tests/<file>'

(If /tmp/kordrun-pg is gone after a WSL restart, recreate it with the commands in evidence/001.)

Fix the failures listed in evidence/002, in your files only:
- audit-schema: the app role's `GRANT ... TO PUBLIC` is a warning-only no-op; assert instead that no privilege was
  granted (for example has_table_privilege for PUBLIC/app stays false). TRUNCATE by the migrator: assert P0001 on a table
  not referenced by a foreign key, and that TRUNCATE on an FK-referenced table is refused (0A000 or P0001) with rows kept.
- audit-service: the slug lookup shape (match the implementation's actual response unless it contradicts the plan in a
  way that matters; say which in your report), int8 token values (compare numerically), and the ndjson helper.
- audit-e2e-feature and audit-e2e-bug: diagnose the `ENOENT` spawn failure in test 2 and fix the test/harness, then work
  through the remaining failures.
If a failure is an implementation defect (service/** or tools/**), do not change production code: report it with the
exact failing assertion, the observed vs expected behavior and the file/function you believe is responsible. Report per
file with exact counts from the WSL command above, and list every implementation defect found.
