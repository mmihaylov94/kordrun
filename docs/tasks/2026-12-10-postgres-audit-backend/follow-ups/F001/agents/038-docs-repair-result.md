I updated `docs/AUDIT_BACKEND.md` only, and checked each statement against `tools/workflow/audit-sync.mjs`. I did not re-read the edited file, and I did not open `agents/036` or `decisions/003`.

**Exact changes**
1. **Journal ordering** (journal bullet):
   - I replaced "Revisions upload in journal order…" with the real rule: a batch is the longest prefix of the open journal entries in journal order, ending at the first path already in the batch or at a size limit. A later entry never overtakes an earlier one, and each batch holds at most one revision per path.
   - A record's cited evidence file is now stated as journaled before the record (code near line 452).
2. **Growth, journal lock and set-aside** (new sub-bullets under the journal bullet):
   - **Growth:** the journal keeps one full copy of every revision until it is acknowledged, so it grows during a long outage. Leftover `.tmp` files in the journal are removed by the scan.
   - **Lock:** `sync/<task id>/journal.lock` is a short per-task lock. A lock whose owner is proven dead in the same process space, or an unreadable one older than 30 s, is taken over. After about 5 s busy, the write is skipped and the next scan catches up.
   - **Set-aside:** an unreadable entry moves to `sync/<task id>/set-aside/`, the next scan journals the file's current bytes again, and the count is `journal_set_aside` in the status, sync and verify output.
3. **Permanent rejection:**
   - I split this out of the generic batch bullet. The refused batch, with its revision bytes, stays in `sync/<task id>/rejected/`, and its journal entries are released.
   - Automatic sync pauses for that task and does not scan or upload.
   - After the file is repaired, an explicit `runtime sync <task-dir>` clears the pause, journals the current bytes again and uploads them in a fresh batch.
   - The "manual repair" wording in the 422 evidence-file bullet now points to this recovery.
4. **Verify against an older service:** the `sync verify` bullet now says exit 3 also covers a service without the request-keys route, with reason `request-keys-unsupported`. The code sets that reason only when the request-keys route returns 404.

**Not fully verified:** the "journal entries are released" detail for the rejected batch comes from code comments and a single grep line (around lines 854-860), not a full read. I did not check the `journal_set_aside` name in the sync output beyond the `summarize` and status code lines seen in grep.
