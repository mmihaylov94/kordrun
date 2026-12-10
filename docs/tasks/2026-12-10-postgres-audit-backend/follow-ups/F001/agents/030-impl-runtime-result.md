F001 runtime work (D030) is implemented, but `tests/audit-sync.test.mjs` currently has 4 failures out of 28. The cause is the new fake service in that test file, not the runtime; it needs a fix from W-tests. The other two required files pass, and no files under `tests/` or `service/` were edited.

**Why the 4 tests fail.** The new fake's GET handler answers `/v1/projects/{p}/tasks/{auditId}` with `{}`. It only returns documents on `/documents`, and in a flat `{path, sha256}` shape the real service doesn't use. `sync verify` reads documents from the task route, the same way it did before F001. In the real service (`service/lib/queries.mjs` `resumeIndex`), that route returns `documents[{path, sha256, ...}]`. So against the fake, verify reports `unavailable` (exit 3, reason `http-200`). The failing tests are the three F3 tests and the existing "files over 2 MiB are blocked" test.

To check this, I ran a scratch copy of the file in which the fake also serves documents on the task route. All 4 passed, and nothing else in the copy changed. W-tests should either serve documents on the task route in the fake, or ask for verify to use `/documents`.

**Test counts (Windows, one file at a time):**

| File | Result |
|---|---|
| `tests/audit-sync.test.mjs` | 28 tests: 24 pass, 4 fail (above) |
| `tests/audit-optout.test.mjs` | 8 tests, 8 pass |
| `tests/audit-invariants.test.mjs` | 20 tests, 20 pass |
| `tools/workflow/agent-audit.test.mjs` | 49 tests, 49 pass |
| `tests/legacy-capture.test.mjs` | 13 tests: 10 pass, 3 skipped |

The last two are the outstanding D020 checks; I reran them because `task-record.mjs` changed. The D020 skill-wording changes are already in HEAD (60ab4b2).

I also checked the journal with a scratch test, not a committed one. With the service down, notes.md was written as A, B and C, each followed by a `record`. After the service came back and one sync ran:
- A, B and C reached the service in order, and so did every status.md revision.
- No batch carried two revisions of the same path.
- The journal ended empty, with nothing pending.

The real-PostgreSQL acceptance (F2 end-to-end, F4 through PostgreSQL) was not run, as the brief asked.

**What changed:**
- **F1:** `audit-hash.mjs` now has `requestSourceKey(event)` and `requestIdentity(event)` exactly as the plan defines them, still with no dependencies. Request rows use that key, so telemetry is deduped by it. `request_id` and `client_request_id` are now always kept in `raw`. Before, a path-like value could be dropped, and the service would then compute a different key and reject the batch with 422.
- **F2:** each runtime write to a central task document is journaled and fsynced. This covers both recorder writes and `files.write/create/move`. Changes made outside the runtime are journaled at sync start, before any backoff or refusal, and again before each new batch. Uploads follow journal order with at most one revision per path per batch, and each revision is acknowledged separately. Status counts now include pending revisions.
- **F3:** verify fetches the stored keys from the paged `request-keys` route, but only when this machine observed requests for the task. It is incomplete if any key is missing or anything is pending, rejected or blocked, and it still exits 1 when incomplete. The output gains `requests`, `pending` and `capture_coverage`.
- **F4:** I checked the client side and nothing assumes slugs are unique. The store index is keyed by task ID (date plus slug), so no change was needed.

**Journal format.** The journal lives in `<store>/projects/<id>/sync/<task-id>/journal/`, one file per revision:
- **File name:** `<n:12 digits>-<sha256(path)[:12]>-<sha256(content)[:16]>-<random 8 hex>.json`. Name order is journal order; the path tag and content prefix let new writes be deduplicated without reading file contents.
- **Contents:** `{kind:"kordrun-audit-revision", schema_version:1, id, path, size, sha256, source:"runtime"|"scan", journaled_at, content_base64}`.
- **Writes:** temporary file, fsync, rename, then a directory fsync (skipped on Windows).
- **Skipped:** a revision is not journaled if its bytes already match the path's latest journaled or acknowledged revision.
- **Outbox:** each batch file gains `revisions:[{id, path, sha256}]`. Acknowledgement lines for documents gain `rev:<id>`.
- **Bounded size:** a revision's file is deleted only after its acknowledgement line is durable. Files left behind by a crash are cleaned up on the next sync.

**Choices and limitations:**
- `requests.local`, `requests.stored` and `requests.missing` are counts, not lists. The tests accept either.
- `pending.revisions` counts journaled revisions plus changed files not yet journaled. `pending.rejected` is 1 or 0, based on the rejection recorded in the sync state.
- Two processes writing at the same moment can journal the same bytes twice. This is harmless, because the service skips a revision whose sha256 equals the latest one.
- Stores synced before F001 hold request acknowledgements under the old whole-event keys. Their requests would be uploaded again under the new keys. This only affects stores built from this unreleased branch.
- A background shell from an earlier part of this session (`bo750b74u`) is still listed as running. I had no tool to stop it.

**Exported names:**
- `audit-hash.mjs`: `requestSourceKey`, `requestIdentity`, `canonicalJson`
- `task-record.mjs`: `setTaskWriteObserver`
- `audit-sync.mjs`: `CAPTURE_COVERAGE`
- `taskFiles(...)` takes a new `onWrite` option.

`kordrun status` now shows "N documents (R revisions)" and has a `pending_revisions` total. The protected files are unchanged from 77db725.

Files changed:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-hash.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-files.mjs
- c:\Users\mmiha\Programming\kordrun\tools\cli\lifecycle.mjs
- c:\Users\mmiha\Programming\kordrun\tools\cli\main.mjs

Scratch check: C:\Users\mmiha\AppData\Local\Temp\claude\s\342734756274\scratchpad\sync-fake-patched.test.mjs
