F001 repair round 1 (review D044: follow-ups/F001/agents/044-reviewer-f001-result.md). Be quick: the user asked for
speed; focused tests only, no full suite.
1. m1: close the stale-lock put-back window as the reviewer proposes: serialize recoverers with an exclusively created
   `verify-run.lock.break` (stale break files recovered by the same dead-PID/age rule), re-read the lock's token under
   it before moving the stale lock, so the moved file is always the one judged stale; remove the put-back path if it is
   no longer needed. Docs (WORKFLOW.md, AUDIT.md, test SKILL.md) must state admission exactly as delivered.
2. m2: document the run-status-unknown limit honestly where it is described: while the listing keeps failing, verify
   run stays refused for that task; recovery is to restore the Windows PowerShell process listing (Get-CimInstance).
   No new override in this round.
3. Nit: one line in AUDIT.md that `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` is test-only and writes `<path>.<pid>.reached`.
Run `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` once and report the summary. Do not commit.
