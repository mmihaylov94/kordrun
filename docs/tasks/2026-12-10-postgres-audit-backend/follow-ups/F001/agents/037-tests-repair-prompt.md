# F001 test repair round 1 (D037, W-tests, resume)

Review: follow-ups/F001/agents/035-reviewer-result.md. Dispositions: follow-ups/F001/decisions/003-review-dispositions.md.
W-impl-runtime is fixing M1, M2 and m1-m4 now. Add the m5 tests, and fix the nit, in tests/** only:
- runtime writes are journaled (through the recorder and files.write);
- acknowledged journal entries are removed after a crash at ack (KORDRUN_TEST_SYNC_EXIT_AFTER=ack, then a clean sync);
- M1: a record and its cited evidence journaled across a batch cut (more than 200 documents, or a size cut) all reach
  the service with no 422;
- M2: a permanently refused revision moves to rejected/; after the file is repaired, an explicit sync succeeds and
  verify becomes complete;
- m1: a corrupt journal entry is moved aside and pending.revisions reaches 0;
- m2: verify against a service without the request-keys route gives `unavailable`, exit 3;
- verify is incomplete only because something is pending while every document matches;
- nit: replace the slug-conflict sample in tests/audit-service-unit.test.mjs.
Prefer the fake service in tests/audit-sync.test.mjs; add a real-PostgreSQL case for M1 in audit-e2e-feature if it
is cheap. Run your files once after W-impl-runtime reports, on Windows for fake-service files and on WSL for
real-PostgreSQL files (command in agents/032). Report exact counts, and which new tests failed before the fix.
