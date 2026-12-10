# F001 decision 003: review dispositions (agents/035), repair round 1 of 2

All findings are accepted.
- M1 (a record can overtake its evidence): fixed in two parts.
  - (a) When the runtime journals a record whose event cites evidence, the cited evidence file is journaled first
    if its bytes differ from the latest journaled or acknowledged revision.
  - (c) A batch is the longest prefix of open journal entries in journal order. It stops at the first path already in
    the batch, or at the size or count limit. A later entry never overtakes an earlier one.
  - Test: a record and its evidence journaled across a batch cut both reach the service, with no 422.
- M2 (a refused revision blocks the task forever): on a permanent rejection, the batch's journal entries move into
  rejected/ with the batch. The next explicit `runtime sync` journals the current bytes again, so "repair the file,
  then run `runtime sync`" works as documented. Test: a refused revision followed by a repaired file syncs.
- m1: unreadable journal entries are moved aside, reported, and left out of knownRevision.
- m2: a 404 from request-keys after the task lookup succeeded is `unavailable` (an older service), not missing.
- m3: the journal number and the known-revision check happen under one journal lock, or the scan re-reads the open
  entries before each write. The runtime implementer chooses; documenting the case as a limitation is not enough.
- m4: leftover *.tmp files in journal/ are removed during the scan; journal growth during an outage is documented.
- m5: tests for runtime-write journaling, removal of acknowledged entries after a crash at ack, M1, M2, and verify
  being incomplete only because something is pending.
- Nit: the slug-conflict sample in tests/audit-service-unit.test.mjs is replaced.
