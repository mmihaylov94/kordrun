# Decision 010: CI-fix review minors (agents/029)

Gate closed, on condition of hosted CI on the new head. Dispositions:
- m1 (pg_ctl diagnostics lost): accepted. On a failed cluster start, the error now carries the last five lines of
  server.log, password-redacted, before stop() removes the directory.
- m2 (runtimeAsync has no bound): accepted. The child is killed after 180 s (configurable), and the call resolves with the
  kill noted on stderr. initdb gets a 180 s timeout too.
- m3 (shard weights are estimates): deferred until hosted timings exist. The 15-minute limit stays. Rebalancing follows
  the measured times of this PR's next run if a shard runs close to the limit.
Coordinator edits, test harness only. Verification: evidence/013.
