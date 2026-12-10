All 39 tests in `tests/audit-sync.test.mjs` pass on Windows (0 failed, 0 skipped), after W-impl-runtime reported and I ran the file once. The four new tests, and the extra scenarios inside them, are in that file. I ran no other files and no real-PostgreSQL files this round.

**New tests**
- **N1:** with the service answering 401, three revisions of one path stay in the journal, in order. Automatic sync pauses (no new service attempt after a `record`), and verify stays incomplete. After the credential is fixed, an explicit sync delivers revisions A, B and C in order and verify is complete. A 422 still releases the refused revision.
- **N2:** a `journal.lock` older than 30 s is planted in two variants, one from another boot with a live PID and one with an unknown process space. Each time, a sync with three changed files finishes in under 4.5 s, and the files are journaled. A runtime write does not wait either, and no lock is left behind.
- **N3:** after a 422 pauses sync, a file written directly by an agent is still journaled during the pause, and automatic sync stays paused. After the repair, an explicit sync delivers it, and verify is complete.
- **Batch stop:** with journal order a v1, b, a v2, c, the first batch carries a v1 and b, and the second carries a v2 and c. No batch carries a path twice, and `c` does not overtake `a` v2.

**Failed before the fix:** I ran the four new tests (not the whole file) on the pre-fix snapshot, before W-impl-runtime's round-2 edits, and N1, N2 and N3 failed.
- **N1:** the 401 released the journal entries. `the 401 released nothing: []` fired because the journal was empty.
- **N2:** the sync exceeded the 4.5 s limit because of the stale-lock waits.
- **N3:** the file written during the pause was not journaled.
- **Batch stop:** it passed before the fix too, since the round-1 M1 fix already stopped batches at a repeated path. Treat it as a guard, not a regression test.

**Fake service:** it gained a `401` mode, which answers 401 `credential-revoked`.

I never connected to a database named `kordrun`.
