# Test writer, re-review fixes (D026, W-tests)

The re-review is in agents/025-reviewer-rereview-resume-result.md and the dispositions in decisions/006. Fix:
- R1: tests/audit-sync.test.mjs "an http:// service_url on a non-loopback host is refused without sending a request".
  Assert that the sync output (or the status last_error) contains `insecure-service-url`, and tighten the time limit to
  less than the 5 s explicit connect timeout (for example 4 s). Drop the regex that can never match. Confirm the test would
  fail if httpJson skipped the isLoopbackHost check (reason it through; do not edit tools/**).
- R2: tests/pg-harness.mjs reads `process.env.PGBIN` after `loadPg()` has scrubbed PG* variables. Capture PGBIN (and
  KORDRUN_TEST_PG_BIN) before any scrub, so cluster mode honors PGBIN as documented.
Run tests/audit-sync.test.mjs on Windows once, and tests/audit-schema.test.mjs in WSL with WSL node directly:
`wsl.exe -e bash -lc 'cd /mnt/c/Users/mmiha/Programming/kordrun && export LD_LIBRARY_PATH=/tmp/kordrun-pg/root/usr/lib/x86_64-linux-gnu KORDRUN_TEST_PG_BIN=/tmp/kordrun-pg/root/usr/lib/postgresql/18/bin KORDRUN_TEST_PG=require && node --test tests/audit-schema.test.mjs'`
Also run audit-schema once more with PGBIN set instead of KORDRUN_TEST_PG_BIN, to show the fallback works. Never connect
to a database named kordrun. Report exact counts.
