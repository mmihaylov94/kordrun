I found two major findings, both in the offline sync's new revision journal. I'm withholding the gate until they are fixed or explicitly accepted, and until the real-PostgreSQL route results and hosted CI are in.

This was a read-only review of `git diff 70bd01e -- service tools tests` against `follow-ups/F001/plan.md`, covering the code, crash safety, the new route and how meaningful the tests are. No project skills were listed, so none were applied.

## Major

**M1. A record can be uploaded before its evidence, and the service then refuses the batch permanently.**
- **Journal order.** When the runtime writes a record, the task-record observer journals it at once (`tools/workflow/task-record.mjs:56-63`, registered at `tools/workflow/audit-sync.mjs:434`). An evidence file that an agent wrote itself is only journaled by the scan at the start of the next automatic sync (`audit-sync.mjs:733`, `:745`). That sync runs after the record write (`plugin-runtime.mjs:963-966`). So the journal usually holds the record before the evidence it cites.
- **Batch building.** `buildBatch` keeps journal order only within one batch. A batch can end between the record and its evidence: the 200-document or 24 MiB cut at `audit-sync.mjs:676`, which is likely after a long outage. A later revision of a path that is already in the batch is skipped, but entries after it still go in (`audit-sync.mjs:671`). A later record can therefore overtake the evidence revision it cites.
- **Result.** The service answers `422 evidence-missing` (`service/lib/ingest.mjs:169-173`). The client treats that as permanent (`audit-sync.mjs:702`, `:786-792`) and parks the batch in `rejected/`. Because of M2, the task's sync then cannot recover.
- **Plan and docs.** Both promise "journal order" (`docs/AUDIT_BACKEND.md:210`), which the implementation does not keep across paths.
- **Fix options:** (a) journal the cited evidence file before writing the record; (b) never end a batch between a record and the entry for its evidence's hash; (c) stop the batch at the first skipped path instead of continuing. Add a test where a record and its evidence are journaled in that order across a batch cut.

**M2. A refused revision blocks the task's sync for good, and the documented repair no longer works.**
- On a permanent 4xx, the batch moves to `rejected/`, but its journal entries stay open (`audit-sync.mjs:786-792`).
- An explicit `runtime sync` clears the rejection (`:735`) and builds the next batch from the oldest open entries (`:744-748`). It resends the same refused revision and gets the same 422 or 409, every time.
- Restoring the file only adds a newer entry behind the bad one.
- Before F001, the batch was rebuilt from the current files, so "restore the file, then run `runtime sync`" worked. `docs/AUDIT_BACKEND.md:220-223` still says "for manual repair", but the only repair now is deleting journal files by hand, which is undocumented.
- Every later document and request for the task waits behind it, because requests go only after all open revisions (`:682`).
- **Fix:** on a permanent rejection, move the batch's journal entries into `rejected/` with the batch. The next explicit sync then journals the current bytes again. Or add a documented discard command. Add a test.

## Minor

- **m1. A corrupt journal entry is never cleaned up.** The comment at `audit-sync.mjs:673` says the scan journals the file again. But `knownRevision` trusts the hash prefix in the file name (`:378-381`). If the current bytes match, nothing is journaled again, the entry is never removed (`:369-375`), and `pending.revisions` never reaches 0, so verify can never be complete. Move unreadable entries aside and leave them out of `knownRevision`.
- **m2. Verify against an older service gives the wrong answer.** A 404 from `request-keys` right after the task lookup returned 200 is treated as "no stored keys" (`audit-sync.mjs:887`). A service without the route returns 404 "No such route" (`service/lib/service.mjs:135`), so verify reports requests missing (exit 1) instead of unavailable (exit 3). Treat it as unavailable, or check the error body.
- **m3. A race can add an extra revision on the service.** The sync scan keeps its view of open entries for the whole scan (`audit-sync.mjs:436-444`) but numbers each new entry at write time (`:391-393`). If a runtime write lands mid-scan, the journal can become B, C, B and the service stores an extra B. It corrects itself on the next sync. This is low risk but plausible with parallel agents.
- **m4. Journal upkeep.** The journal grows without limit during an outage (a full copy per revision), and this isn't documented. Leftover `*.tmp` files in `journal/` are never removed (`:73`).
- **m5. Test coverage of the journal.** No test mentions it (searching `tests/` for "journal" finds nothing). Not covered:
  - journaling of runtime writes through `onWrite` and the observer;
  - removal of acknowledged journal files after a crash at `ack`. Crash test (d) at `tests/audit-sync.test.mjs:218-230` only proves that nothing is sent again;
  - record/evidence ordering (M1) and rejected entries (M2);
  - verify being incomplete only because something is pending while every document matches.
- **Nit.** `tests/audit-service-unit.test.mjs:197-198` still uses the removed `slug-conflict` code as a sample.

## Confirmed correct

- **F1 request identity:**
  - `requestSourceKey` and `requestIdentity` (`tools/workflow/audit-hash.mjs:34-63`) match the plan and the identity rules in `audit-report.mjs`.
  - The client always keeps `request_id` and `client_request_id` in `raw` (`audit-sync.mjs:457`), so client and service compute the same key.
  - `checkRequestKeys` runs after the replay check and before any write, all or nothing (`ingest.mjs:13-19`, `:125`). Its 422 details carry only the index.
- **F3 route:**
  - The 401, then 403 project-mismatch, then 400, then 404 order holds.
  - It returns GET only, 405 otherwise (`service.mjs:114`, `:123`).
  - `after` must be 64 lowercase hex and `limit` 1 to 10000 (`validate.mjs:243-248`).
  - The query filters by task and project, sorts in C order and pages by the last key (`queries.mjs:68-78`).
  - A request can't be stored under two tasks, because a session is bound to only one task (`audit-sync.mjs:251`).
- **F2 crash safety:**
  - The outbox flow is unchanged.
  - Acknowledgement lines carry the revision ID, and journal files are deleted only after the acknowledgement is fsynced (`:777-780`). Leftovers are removed by the next scan (`:439`).
  - A torn acknowledgement line just causes a duplicate send, which the service ignores because the hash is unchanged.
  - Repositories that haven't opted in are unaffected: the observers run only for central trees and their failures are swallowed (`task-files.mjs:177-181`, `task-record.mjs:59-63`).
- **F4:** the unique slug constraint is gone and replaced by a plain index (`0001_audit_store.sql:83-84`). Registration and ingestion both lock on the audit ID only, in one lock order, so they can't deadlock. `audit-id-conflict` is kept. Slug lookups are ordered by slug, creation time, then audit ID (`queries.mjs:31`).

## Would the tests have caught the bugs?

- **F2:** yes. The end-to-end test failed before the fix (agents/032), but it only covers files agents write directly.
- **F1:**
  - The client test at `audit-sync.test.mjs:537` would fail on the old code: the old whole-event keys differ between the two events, so the request would be sent twice under different keys. The unit vectors would fail too.
  - The service test at `audit-service.test.mjs:442` computes the key inside the test (`:440`), so it would also pass against the old service. It is a guard, not a regression test.
  - The 422 test (`:475`) would fail on the old code.
  - The "neither identity" tests pass either way; they are guards.
- **F3:** the route test (`:488`) would fail on the old code, which had no route and returned 404. The verify tests at `audit-sync.test.mjs:567` and `:591` would fail because the old verify reported complete. In `:604`, only the `pending` assertions are new behavior: the rejected world also has missing documents, so "incomplete" would hold anyway.
- **F4:** never seen failing, but it would fail on the old schema (old code answered 409 slug-conflict).

## Gate: not closed

It can close only after all of these:
1. M1 and M2 are fixed with tests, or explicitly accepted by the coordinator with the limits documented.
2. The real-PostgreSQL route results for Linux and Windows arrive, including `audit-service.test.mjs` F1 and F3 and `audit-schema.test.mjs` F4. Agents/031 says the route and the 422 were not run against real PostgreSQL, and agents/033 reports only audit-sync and the end-to-end suites.
3. Validate and the shard check pass, with evidence that nothing connected to the `kordrun` database.
4. Hosted CI passes.

I have not seen actual results for items 2 to 4.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-files.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-hash.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\ingest.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\queries.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\service.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\validate.mjs
- c:\Users\mmiha\Programming\kordrun\service\migrations\0001_audit_store.sql
- c:\Users\mmiha\Programming\kordrun\docs\AUDIT_BACKEND.md
- c:\Users\mmiha\Programming\kordrun\tests\audit-sync.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-service.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-service-unit.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-e2e-feature.test.mjs
