# Decision 005: the coordinator completes repair round 1

Context: W-impl-runtime (D020) and W-tests (D022) stopped at the account's weekly usage limit (resets 2026-12-13 18:00
Europe/Sofia) after writing most of their repairs, with no final report (agents/020 and 022 results, partial). The owner
asked to continue.

Decision: the coordinator verifies the partial work and completes the small remaining test changes itself, instead of
waiting three days. Each edit is listed here:
1. tests/audit-sync.test.mjs, "an http:// service_url on a non-loopback host is refused without sending a request": the
   test wrote no pending change, so the sync had nothing to upload, never reached the URL check and exited 0. It now writes
   notes.md into the task tree first. The assertions are unchanged.
2. tests/plugin-install.test.mjs AC-01: the closed-list count changed from 50 to 55 (four modules and the version 3 schema
   asset, which W-tests had already added to the lists), and the message and comment were updated to match.
3. tests/audit-service-unit.test.mjs: three tests for review minor 7, using issueCredential's `io` parameter and a fake
   pool. The normal path fsyncs once and never returns the secret. A failing write, and a failing fsync, after the commit
   remove the file, insert one revocation with reason out-write-failed, and fail with exit 1 and details limited to
   key_id and revoked.
The runtime code repairs (M1 and minors 1 to 6 and 8) were written by W-impl-runtime and were not changed. The
coordinator is not an independent reviewer of its own edits; the re-review covers them.
