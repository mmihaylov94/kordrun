# F001 test repair round 2 (D041, W-tests, resume)

Re-review: follow-ups/F001/agents/039-reviewer-rereview-result.md. Dispositions: decisions/004-rereview-dispositions.md.
W-impl-runtime is fixing the code now. Add to tests/audit-sync.test.mjs:
- N1: the service answers 401 for a batch carrying several revisions of a path. Automatic sync pauses and the journal
  entries stay. After the credential is fixed, an explicit sync delivers every revision, in order, and verify becomes
  complete. Also check that a 422 still releases the entries (the M2 behavior).
- N2: a journal.lock older than 30 s, written with another boot ID or a live PID, is taken over. A runtime write and a
  sync proceed without the 5 s waits; assert that the elapsed time is well under 5 s per file.
- N3: during a pause after a 422, a file written directly by an agent is still journaled. The explicit sync after the
  repair delivers it.
- A batch stops at a path already in it: two revisions of one path with other paths between them go in separate batches,
  in order.
Run the file once after W-impl-runtime reports. Report exact counts and which new tests failed before the fix.
