I'm reopening two things after repair round 1: the M2 fix drops revisions on any permanent 4xx, and the journal lock can freeze a task. The gate stays closed. I reviewed snapshot b7fa1f09 (read-only); no project skills were listed, so none were applied.

## Findings from agents/035

- **M1: fixed.**
  - When a record cites evidence, the evidence file is now journaled first (`tools/workflow/audit-sync.mjs:448-460`).
  - A batch is now a run of journal entries in order and stops at the first path already in it (`:733-744`).
  - The new test (`tests/audit-sync.test.mjs:683-704`) would fail on the code I reviewed in 035. There, the record was journaled before the 210 notes and the evidence, so the 200-document cut would have produced a 422.
  - Not tested: a batch stopping at a path that is already in it.
- **M2: fixed for refusals caused by file content.**
  - Deleting the journal entries rather than moving them meets the intent of decision 003. The rejected batch file keeps every refused revision's path, hash and bytes (`:853`), and it is written before the entries are deleted (`:856-858`).
  - A crash at any step resends the outbox batch and gets the same rejection. The test is at `:706-728`.
  - It introduces N1 and N3 below.
- **m1: fixed, with one risk left.** Unreadable entries are moved to `set-aside/` (`:374-378`, `:736`). But `readJournalEntry` treats any error as corruption (`:366`). A transient read error, such as a Windows sharing violation, would move a valid entry aside and lose that revision. Only parse or consistency failures should move an entry aside.
- **m2: fixed** (`:1013-1014`, test at `:750-761`).
- **m3: only partly fixed (still minor).** The known-revision check and the entry number now happen under the lock (`:423-433`). But the file bytes are read before the lock is taken (`:449`). So "scan reads B, runtime writes and journals C, scan journals B" can still happen, and waiting for the lock makes that window wider. Fix: read the bytes inside `withJournalLock`.
- **m4: fixed.** Temporary files are removed under the lock (`:500`). That is safe because every journal write takes the lock. Journal growth is now documented (`docs/AUDIT_BACKEND.md:216-217`).
- **m5: addressed** (`tests/audit-sync.test.mjs:649-779`). M1 and M2 were seen failing, but only at a mid-edit snapshot; the other five tests were never seen failing, so they are guards. Not covered: the journal lock, a rejection caused by authentication or configuration, and the batch stop described under M1.
- **Nit: fixed** (`tests/audit-service-unit.test.mjs:197-198`).

## Journal lock: deadlocks and lost revisions

- **Deadlock: none found.**
  - The lock is never taken twice by the same caller: the evidence and the record are journaled one after the other (`:456`, `:459`), and the locked step in `journalChanges` takes no other lock (`:498-501`).
  - `sync.lock` doesn't wait, and every lock wait ends after 5 s.
- **Lost revisions: none from the lock itself.** Entry names are unique (random suffix) and written by temporary file then rename. Two processes can both take over a stale lock, because `:411` deletes it without checking it again, but the worst result is a duplicate entry, never an overwritten one. A write skipped because the lock is busy is caught by the next scan, as documented.

## New findings

- **N1 (major, introduced by the M2 fix).** The client treats every 4xx except 408, 425 and 429 as permanent (`:765`). That includes 401 credential-revoked, 403 project-mismatch, 404 from a wrong service URL, 405 and 413.
  - On those errors the batch's journal entries are now released too. After the credential or setting is fixed, only the files' current bytes are uploaded. The older revisions from the refused batch survive only in the local `rejected/` file.
  - `verify` then reports complete, because it compares only current bytes. The loss is silent, which contradicts "revisions saved during an outage are not lost" (`docs/AUDIT_BACKEND.md:208-209`).
  - A realistic trigger is a machine syncing between `credential revoke` and replacing its credential file.
  - Fix: release entries only for 409 and 422. For other refusals keep the entries but still pause automatic sync. Add a 401 test.
- **N2 (major, liveness).** A lock file that can be read but belongs to another process space is never taken over, however old it is (`:410`).
  - After a reboot every leftover lock falls in this case, because the boot ID or boot time differs (`tools/workflow/task-record.mjs:1655-1687`). So does a lock whose PID was reused by a live process.
  - Effect: every journal write from the runtime waits 5 s and is skipped. Each sync scan waits 5 s for cleanup, then 5 s per task file (`:497-506`), twice per sync (`:799`, `:809`), and the automatic sync deadline doesn't limit this.
  - Every runtime command of the task then stalls for minutes, nothing is journaled, and no message names the lock.
  - Fix: take over any lock older than about 30 s (it is only ever held for milliseconds), stop the scan after the first busy lock, and add a test.
- **N3 (minor).** While a task is paused after a rejection, automatic sync doesn't scan (`:795`). Older versions of files that agents write directly during the pause are never journaled. The docs say the pause skips scanning (`:232`), but they still promise no loss at `:208-209`.
  - Better: treat the refused path and hash pairs from `rejected/` as already known, so scanning can continue.
  - At minimum: document the limitation.

## Gate: not closed

It needs:
1. N1 and N2 fixed, or explicitly accepted in a decision; decision 003 allows one more repair round.
2. Your scoped route results at this snapshot (the Linux full check and the Windows real-PostgreSQL files), which I haven't seen.
3. Hosted CI.

The workers report single Windows runs: audit-sync 35/35, unit 32/32, opt-out 8/8, invariants 20/20. I could not check those myself.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-sync.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-service-unit.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\AUDIT_BACKEND.md
