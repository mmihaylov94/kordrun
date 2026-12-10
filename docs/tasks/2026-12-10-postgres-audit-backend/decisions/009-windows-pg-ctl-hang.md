# Decision 009: hosted Windows CI hang in the PostgreSQL test harness

Observation (evidence/ci/001, run 48553458801, head 60ab4b2): Linux passed, and Windows shard 1 (no PostgreSQL files)
passed. Windows shards 2, 3 and 4, the ones with real-PostgreSQL files, produced no test output and were cancelled at their
15-minute job limit. The aggregate check failed.

Root cause, confirmed locally on Windows with the installed PostgreSQL 18 binaries (a throwaway cluster in a temporary
directory; the installed server and its data were not touched): tests/pg-harness.mjs started the cluster with
`spawnSync(pg_ctl, ['start', ...], { stdio: ['ignore', 'pipe', 'pipe'] })`. On Windows, postgres.exe inherits pg_ctl's pipe
handles and keeps them open, so spawnSync waits for the server to exit. A scratch script showed the piped start blocking
until its 30 s timeout although pg_ctl had started the server (status 0, ETIMEDOUT). On Linux, pg_ctl daemonizes and
closes them, which is why every local Linux run passed. No local Windows run had used real PostgreSQL before.

Fix (coordinator, test harness only): `stdio: 'ignore'` and a 120 s timeout for `pg_ctl start`. The server still writes
server.log. Verification: evidence/011. A new commit is pushed and CI waits again.
