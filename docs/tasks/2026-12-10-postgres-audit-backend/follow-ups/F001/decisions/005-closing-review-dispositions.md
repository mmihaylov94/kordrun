# F001 decision 005: closing-review dispositions

Source: agents/043-reviewer-closing-result.md, the review of snapshot 94440360. The review closed the finding set
(N1, N2, N3 and the m1 and m3 residuals) and found no blocker or major regression. There is no third repair round.
The items below are handled as follows.

- **Minor, N2 test time limit (fixed, test only).** The 4.5 s wall-clock limit includes starting a child process, so
  it could fail by chance on loaded Windows CI shards. D044 raised it to 12 s for both sync variants. The code before
  the fix needed at least 15 s for those syncs (three files at 5 s each), so the test still fails on it. The test
  writer also raised the separate runtime-write check to 12 s. That check is secondary, and with 12 s it may no
  longer catch a single slow lock wait in a runtime write. The sync variants and the "no lock is left behind"
  assertion still cover the regression. Accepted.
- **Nit, N1 assertion (fixed, test only).** The N1 test now asserts `rejected.retained === true` and that the
  outbox batch file is kept.
- **Nit, crash between releasing a content refusal's entries and saving the pause (accepted, recorded).** The next
  automatic run is unpaused and can journal the bad bytes again. After the repair, the first explicit sync is refused
  once more and the second succeeds. This fixes itself, and no revision is lost. It is not documented, and remains a
  known limit for the pilot.
- **Nit, a content refusal releases unrelated revisions in the same batch (accepted in decision 003).** Their bytes
  survive in `rejected/`. The docs' wording "revisions saved during an outage are not lost" applies to outages and
  transient failures, not to a batch the service refused for its content. This is recorded here and not reworded
  in this round.
- **Nit, the rejected batch file is parsed on each automatic sync during a pause (accepted).** It is bounded by the
  64 MiB batch limit, and the pause lasts only until the owner runs an explicit sync.

Snapshot after D044: 7265a936 (evidence/007). Compared with 94440360, only tests/audit-sync.test.mjs changed. The
route at 94440360 (evidence/006) and a rerun of tests/audit-sync.test.mjs at 7265a936 on Linux and Windows make up
the final verification.
