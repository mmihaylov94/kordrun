# Reviewer, CI fix check (D029, W-reviewer)

Hosted CI on 60ab4b2 hung in the Windows real-PostgreSQL shards (decisions/009, evidence/ci/001). The coordinator
changed only tests/pg-harness.mjs: `pg_ctl start` now uses `stdio: 'ignore'` and `timeout: 120000` (see the comment above
the call in startCluster). Evidence: evidence/011, all four real-PostgreSQL files passing on Windows and the schema file on Linux.
Check that the change is correct, that it loses no needed diagnostics, and whether any other call in the harness or the
real-PostgreSQL tests can hang the same way on Windows (piped spawnSync of a process that leaves a child running). Also
check the 15-minute Windows shard timeout in .github/workflows/workflow-tools.yml against the measured times. Read-only.
A short report with file:line evidence and the gate.
