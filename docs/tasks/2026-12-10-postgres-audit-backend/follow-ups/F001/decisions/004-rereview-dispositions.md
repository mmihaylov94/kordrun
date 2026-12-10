# F001 decision 004: re-review dispositions (agents/039), repair round 2 of 2

M1, M2, m2, m4, m5 and the nit are confirmed fixed. All open items are accepted and fixed in round 2. This is the last
repair round allowed for this set of findings; anything still open afterwards goes to the owner as a checkpoint.
- N1 (major): journal entries are released only for 409 and 422, which mean the content was refused. For other 4xx
  responses (401, 403, 404, 405, 413 and similar), the batch stays in the outbox with its journal entries, and
  automatic sync pauses with the error code. An explicit `runtime sync` retries the same batch after the credential
  or setting is fixed. No revision is lost, and verify stays incomplete while entries remain. Test: a 401 rejection,
  then a fixed credential, delivers every revision.
- N2 (major): any journal.lock older than 30 s is taken over, whatever process space it came from; the lock is held
  for milliseconds. The scan stops at the first busy lock instead of waiting for each file, and reports `journal-busy`.
  Test: a leftover lock from another boot or PID is taken over and the scan proceeds.
- N3 (minor): during a pause after a rejection, the scan continues. The refused path and hash pairs from rejected/
  count as known, so files written directly by agents are still journaled. The docs no longer say the pause skips
  scanning.
- m1 residual: only parse and consistency failures move an entry to set-aside/; transient read errors leave it in place.
- m3 residual: the file bytes are read inside withJournalLock.
- Also test that a batch stops at a path already in it.
