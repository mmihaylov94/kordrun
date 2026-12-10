I updated `docs/AUDIT_BACKEND.md` for repair round 2 and edited nothing else. I checked every statement against `tools/workflow/audit-sync.mjs`. I did not open `agents/040` or `decisions/004`, and I did not re-read the edited file.

**Exact changes**
1. **N2, journal lock** (journal-lock sub-bullet):
   - An owner proven dead in the same process space, or any lock older than 30 s, is taken over, whatever process or boot left it. This replaces the old "unreadable one older than 30 s" wording.
   - Every wait gives up after about 5 s and the write is skipped.
   - A sync scan stops at the first busy lock and the sync reports `journal_busy: true`. If nothing else is left to send, it reports `status: pending` with `reason: journal-busy`.
2. **m1, set-aside** (set-aside sub-bullet):
   - Only entries that fail to parse or fail the consistency check move to `set-aside/`.
   - A temporary read error leaves the entry in place. If it is first in line, the sync reports `status: pending` with `reason: journal-read-failed` and retries later.
3. **N1 and N3, rejections** (the old "Permanent rejection" bullet is now two bullets):
   - **409 or 422 (content refused):**
     - The batch moves to `rejected/` and its journal entries are released.
     - Automatic sync pauses uploading but keeps scanning. The refused path and hash pairs count as known, so the bad bytes are not journaled again, while files agents write directly still are.
     - An explicit `runtime sync` scans without those pairs: a repaired file is uploaded, and an unchanged bad file is sent again and refused again.
     - I removed the old text saying the pause skips scanning.
   - **Other 4xx (401, 403, 404, 405, 413 and similar):**
     - The batch stays in the outbox with its journal entries, and automatic sync pauses with the error code.
     - Status and sync output show `rejected` with `retained: true`, and `sync verify` stays incomplete.
     - An explicit `runtime sync` sends the same batch again once the cause is fixed.

**Not fully verified**
- In code, `retained` is only set in the pause state written when a non-content refusal occurs. I inferred from `summarize` returning `rejected: state.rejected` that status and sync output expose it.
- "Verify stays incomplete" comes from the pending `rejected` count being 1 whenever `state.rejected` is set, as read in the earlier round.
- I did not read the `PERMANENT` status range, so "other permanent refusals" lists your examples rather than a code-checked set.
- I did not verify that "journaled again by the next scan" after set-aside still holds in every path. The code comment says so for the corrupt case, and the `{ setAside: true }` return makes the caller scan again.
