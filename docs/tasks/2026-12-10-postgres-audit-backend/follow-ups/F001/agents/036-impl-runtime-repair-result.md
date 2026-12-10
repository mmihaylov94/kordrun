All six D036 fixes (M1, M2 and m1-m4) are in `tools/workflow/audit-sync.mjs`, and the three required test files pass on Windows. The m4 docs note on journal growth is still open: it belongs in `docs/AUDIT_BACKEND.md`, which W-docs owns, so I only added a code comment.

**Test counts (Windows, once each, after the edits):**

| File | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `tests/audit-sync.test.mjs` | 35 | 35 | 0 | 0 |
| `tests/audit-optout.test.mjs` | 8 | 8 | 0 | 0 |
| `tests/audit-invariants.test.mjs` | 20 | 20 | 0 | 0 |

The audit-sync file now includes the new W-tests regressions and the corrected fake service, so the 4 failures from my last report are gone. I did not run the real-PostgreSQL route or the end-to-end files.

**What changed:**
- **M1, record overtaking its evidence:**
  - **Part (a):** when the runtime journals a record that cites evidence, it journals the evidence file first if those bytes aren't already the latest known revision. This applies to recorder writes, task-file writes and the sync scan.
  - **Part (c):** a batch is now the longest run of open journal entries in order. It stops at the first path already in the batch, or at the count or size limit, so a later entry never overtakes an earlier one.
- **M2, refused revision blocking the task:** on a permanent rejection, the batch's journal entries are deleted. The rejected batch file in `rejected/` still holds their bytes, so `rejected/` keeps one file per batch. Automatic sync no longer scans while a rejection is recorded. The next explicit `runtime sync` clears the rejection and journals the files' current bytes, so "repair the file, then run `runtime sync`" works in one step.
- **m1, unreadable entries:** when batch building reaches an unreadable entry, it moves it to `sync/<task-id>/set-aside/` and scans again. Moved entries no longer count as known or pending revisions.
- **m2, older service:** a 404 from the request-keys route after the task lookup succeeded is now `unavailable` (exit 3) with reason `request-keys-unsupported`.
- **m3, race:** I chose a lock. The known-revision check, the journal number and the entry write all happen under one short per-task lock, `sync/<task-id>/journal.lock`.
  - A lock left by a dead process, or an unreadable lock older than 30 s, is taken over.
  - After 5 s of waiting, the write is skipped and the next sync scan journals the current bytes.
- **m4, journal upkeep:** leftover `*.tmp` files in `journal/` are removed during the scan, under the lock.

**Crash windows (a)-(g):** the outbox flow and the crash test points are unchanged.
- A crash at any point in the rejection path leaves the outbox file, so the next run resends the batch and the rejection happens again cleanly.
- Acknowledged entries left behind by a crash at `ack` are still removed by the next scan.

**New output field:** `journal_set_aside`, the count of entries moved aside. It appears in the `sync status` task entries, in the sync result summary and in `sync verify` output. There are no new exports.

I checked M1 order, M2 repair and m1 set-aside with scratch tests before running the real suites. The scratch file is `C:\Users\mmiha\AppData\Local\Temp\claude\s\342734756274\scratchpad\sync-fake-patched.test.mjs`.

`task-record.mjs`, `task-files.mjs` and the CLI were not changed in this round. Their F001 changes from D030 are still uncommitted, along with `audit-hash.mjs`.

Changed file: c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
