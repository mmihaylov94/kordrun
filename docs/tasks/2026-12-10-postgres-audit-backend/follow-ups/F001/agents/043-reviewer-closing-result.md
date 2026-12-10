The finding set is closed: N1, N2, N3 and the m1 and m3 residuals are all fixed, and round 2 introduced no blocker or major regression. Delivery is still open: the final route results (`evidence/006-route-final.md`) did not exist when I finished, so I can't confirm their counts, and hosted CI is still to run.

I reviewed the content frozen at 94440360 (the fingerprint matches `evidence/005-content-manifest-final.json`) against decision 004, reading only. No project skills were listed, so none were applied.

## Status of each finding

- **N1: closed.**
  - Only 409 and 422 now count as a content refusal (`tools/workflow/audit-sync.mjs:805`).
  - Any other permanent 4xx keeps the batch in the outbox with its journal entries and pauses with `retained: true` (`:900-906`). Nothing is deleted, so a crash there just resends the batch.
  - An explicit sync clears the pause (`:840`) and sends the same batch first (`:852`).
  - The test (`tests/audit-sync.test.mjs:785-818`) failed on the earlier code.
- **N2: closed.**
  - Any lock older than 30 s is taken over, whatever process or boot left it (`:429`). It is deleted only if its content hasn't changed since it was judged stale (`:432-434`).
  - Every wait ends at 5 s (`:421`). A scan stops at the first busy lock (`:522-533`) and doesn't scan again in that run (`:834-835`); it then reports `journal-busy` (`:861`).
  - Deadlock: none. The lock is never taken twice by the same caller, and the work done under it takes no other lock (`:524-527`, `:448-461`).
  - Lost revisions: none from the lock. If two processes take over at once, the unique entry names mean the worst case is a duplicate entry. Test: `:820-843`.
- **N3: closed.**
  - During a pause after a content refusal the scan keeps running, with the refused path and hash pairs counted as known (`:537-543`, `:839-845`, `:404-407`).
  - An explicit sync scans without those pairs, so "repair the file, then run `runtime sync`" still works. Test: `:845-864`.
- **m1 residual: closed.** Only parse or consistency failures move an entry aside (`:369-383`). A read error leaves the entry in place: the batch ends just before it, or the sync stops with `journal-read-failed` (`:774`, `:860`). The entry is never skipped.
- **m3 residual: closed.** The file bytes are read inside the lock (`:449`). The record's evidence path is read earlier, but only to decide which file to journal first (`:477-484`).
- **Batch order (M1): unchanged.** The only addition is the stop on a read error, which never skips an entry. The batch-stop test (`:866-884`) is a guard; it already passed before round 2.
- **Docs: accurate.** `docs/AUDIT_BACKEND.md:218-226` and `:234-243` match the code: the lock and its 5 s wait, the 30 s takeover, `journal_busy`, set-aside versus a temporary read error, the scan continuing during a content pause, and `retained: true` leaving verify incomplete.

## Remaining items (none needs another repair round)

- **Minor:** the N2 test's wall-clock limit of 4.5 s (`tests/audit-sync.test.mjs:835`, `:841`) includes starting a child process, so it may flake on loaded Windows CI shards. The old code took at least 15 s (three files at 5 s each), so a limit of about 12 s would still catch the bug.
- **Nit:** the N1 test accepts `rejected || last_error` (`:798`). It doesn't check `retained: true` or that the outbox file was kept.
- **Nit:** a crash after a content refusal releases the entries (`:910-912`) but before the pause is saved (`:914-915`) leaves the next automatic run unpaused. That run scans without the refused pairs (`:844`) and journals the bad bytes again. After the repair, the first explicit sync is refused once more and a second one succeeds. It fixes itself, but the docs don't mention it.
- **Nit:** a content refusal also releases unrelated revisions that happened to share the refused batch. Their bytes survive only in `rejected/`. Decision 003 accepted this, but "revisions saved during an outage are not lost" (`docs/AUDIT_BACKEND.md:208-209`) is slightly too broad.
- **Nit:** during a pause, every automatic sync parses the whole rejected batch file, up to 64 MiB (`:540`).

## Verification
- **Final route:** `evidence/006-route-final.md` was not there when I finished. The latest recorded run (`evidence/004`, Linux `npm run check` plus the Windows real-PostgreSQL files) is for the superseded snapshot b7fa1f09.
- **Round-2 runs:** the workers report single Windows runs: audit-sync 39/39, audit-optout 8/8, audit-invariants 20/20. W-tests also reports that N1, N2 and N3 failed on the pre-fix code. I didn't check these runs myself.
- **Gate:** delivery needs the 006 counts at 94440360 and hosted CI.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-sync.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\AUDIT_BACKEND.md
