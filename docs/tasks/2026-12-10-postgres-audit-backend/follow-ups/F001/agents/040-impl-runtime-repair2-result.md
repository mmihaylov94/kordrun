N1, N2, N3 and the m1 and m3 leftovers are fixed in `tools/workflow/audit-sync.mjs`, and the three required test files pass on Windows. That includes W-tests' new round-2 tests for N1, N2, N3 and the stop at a repeated path. `task-record.mjs` didn't need to change.

**Test counts (Windows, once each, after the edits):**

| File | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `tests/audit-sync.test.mjs` | 39 | 39 | 0 | 0 |
| `tests/audit-optout.test.mjs` | 8 | 8 | 0 | 0 |
| `tests/audit-invariants.test.mjs` | 20 | 20 | 0 | 0 |

I did not run the real-PostgreSQL tests or the end-to-end files.

**Fixes:**
- **N1, 4xx errors losing revisions:** only a 409 or 422 (the content was refused) still moves the batch to `rejected/` and removes its journal entries. Any other 4xx, such as 401, 403, 404, 405 or 413:
  - keeps the batch in the outbox with its journal entries;
  - pauses automatic sync with the error code;
  - leaves verify incomplete, because the outbox and revisions are still pending.

  The next explicit `runtime sync` sends the same batch again.
- **N2, leftover lock:** any `journal.lock` older than 30 s is taken over, whichever process or boot left it. The lock is deleted only if it still has the content that was judged stale. Every wait on the lock now ends after 5 s. A sync scan stops at the first busy lock instead of waiting once per file, and doesn't scan again in that run.
- **N3, scanning during a pause:** while a 409 or 422 has paused sync, automatic sync still scans. The refused path and hash pairs count as already known, so the bad bytes aren't journaled again, but files agents write directly still are. An explicit sync scans without those pairs: a repaired file is uploaded, and an unchanged bad file is sent again and refused again, which shows it is still bad. The M2 behaviour (repair the file, then run `runtime sync` once) still holds.
- **m1, corrupt versus unreadable entries:** only parse or consistency failures move a journal entry to `set-aside/`. A temporary read error leaves it in place. If the entry is first in line, the sync stops with `pending` and retries later; otherwise the batch ends just before it, so it is never skipped.
- **m3, race:** each file's bytes are now read inside the journal lock. The record's evidence citation is read before the lock, only to decide which file to journal first.

The crash windows (a)-(g) are unchanged. For N1, a crash just leaves the outbox batch in place to be sent again. M1 batch building is unchanged.

**New output fields and codes:**
- **`rejected.retained: true`:** set in the sync state, and so in status and sync output, for a non-content 4xx where the batch was kept. Content refusals keep the old `{batch_seq, code}`.
- **`journal_busy: true`:** in the sync result when the scan stopped at a busy lock. If nothing else is left to send, the sync reports `status: 'pending'` with `reason: 'journal-busy'`.
- **`reason: 'journal-read-failed'`:** with `status: 'pending'` when the first journal entry can't be read for now.

**Docs:** the pause section of `docs/AUDIT_BACKEND.md` (W-docs owns it) should now say that automatic sync keeps scanning during a pause after a content refusal. It should also say that non-content 4xx refusals keep the batch for an explicit retry.

Changed file: c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
