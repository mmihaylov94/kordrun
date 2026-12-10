All seven new journal tests pass on the repaired code, and so does the rest of both files.

| File | Where | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|---|
| `tests/audit-sync.test.mjs` | Windows, after W-impl-runtime reported | 35 | 35 | 0 | 0 |
| `tests/audit-service-unit.test.mjs` | Windows | 32 | 32 | 0 | 0 |

I did not rerun the real-PostgreSQL files. This round changed no e2e or service tests, and I skipped the optional real-PostgreSQL M1 case. The fake-service M1 test covers the batch cut.

**New tests in `tests/audit-sync.test.mjs`**
- **Runtime writes journaled:** after `start` and `record`, `task.json`, `prompts/001.md` and each record file are in the journal with `source` "runtime" and their exact bytes. Nothing has been uploaded at that point, and journal order is name order.
- **Ack crash:** after a crash at `ack` and then a clean sync, the journal is empty, nothing is sent again, and `pending.revisions` is 0.
- **M1:** 210 note files, an evidence file `prompts/002.md` written directly, and a record citing it. I check that the evidence entry comes before the record entry in the journal. The sync then crosses a 200-document cut (at least 2 posts) with no refused batch, and verify is complete.
- **M2:** the service refuses one revision with 422. The batch moves to `rejected/` and the refused revision no longer holds the journal. After the file is repaired, an explicit sync succeeds, the journal is empty, and verify is complete.
- **m1:** a torn journal entry is gone from the journal afterwards. The current bytes are sent once and `pending.revisions` is 0.
- **m2:** with the request-keys route returning 404, verify exits 3 with status `unavailable`.
- **Pending only:** after a crash at `send`, the service holds the document and `missing` and `mismatched` are both empty. Verify is still incomplete (exit 1) with something pending, then complete after a clean sync.
- **Fake service:** it now enforces `evidence-missing` with a 422, as the real service does. A new `refuseSha` option refuses given revisions permanently. A new `noKeysRoute` option answers the request-keys route with 404.

**Which new tests failed before the fix:** I can't give a before-and-after pair for all of them.
- My only run before the fix was a mid-edit snapshot, while W-impl-runtime was still changing `audit-sync.mjs`. In that run M1 and M2 failed, and runtime-write journaling, ack removal, m1, m2 and the pending-only test passed.
- No clean pre-fix snapshot exists. The M1 and M2 failures match the reviewer's findings, and the other five were never seen failing. The m1 test is the one the review said should fail on the old code, but it passed at that snapshot, so the runtime may already have had part of the m1 fix then.
- Treat M1 and M2 as the confirmed regressions and the other five as guards.

**Nit:** in `tests/audit-service-unit.test.mjs` the `HttpError` sample now uses `audit-id-conflict` instead of the removed `slug-conflict`.

I never connected to a database named `kordrun`.
