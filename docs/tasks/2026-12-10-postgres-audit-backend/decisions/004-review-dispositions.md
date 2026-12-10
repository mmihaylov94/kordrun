# Review dispositions, round 1 (agents/019-reviewer-result.md), coordinator decisions

| Finding | Disposition | Owner / action |
| --- | --- | --- |
| M1 client loopback check accepts `127.example.com` (token over plain HTTP) | Accepted | W-impl-runtime: strict loopback (IPv4 literal 127/8, `localhost`, `::1`) shared helper; W-tests: unit vectors |
| M2 status byte-identity test skips in CI (shallow checkout) | Accepted | W-tests: fetch the base commit in both CI checkouts (`fetch-depth: 0` or a targeted fetch) and turn the skip into a failure under `CI`/`KORDRUN_TEST_PG=require` |
| M3 `require` TLS mode unverified | Rejected (already covered) | tests/audit-service.test.mjs:410-413 connects with `sslmode: 'require'` in the TLS cluster test; the reviewer did not read that file |
| Minor 1 hook regression for non-opted-in checkouts | Accepted | W-impl-runtime: check the raw opt-in bytes before resolving central settings; non-opted-in hook path silent as before |
| Minor 2 status section gating on resolution errors | Accepted | W-impl-runtime: show the section only when a file or store is present |
| Minor 3 torn ack line glues the next ack | Accepted | W-impl-runtime: newline-prefix repair; W-tests: assert one round |
| Minor 4 files failing pathOK skipped silently | Accepted | W-impl-runtime: report as blocked with a reason; verify exits 1 |
| Minor 5 audit-sync store writes lack directory fsync | Accepted | W-impl-runtime |
| Minor 6 client batch body may exceed server 32 MiB | Accepted | W-impl-runtime: cap serialized size (~24 MiB) |
| Minor 7 orphan credential after failed write; no fsync | Accepted | W-impl-service: fsync and revoke on post-commit write failure |
| Minor 8 commit skill unconditional audit steps | Accepted | W-impl-runtime: inline central-storage qualifiers in the affected steps of commit and other skills |
| Minor 9 evidence changed before first upload → permanent 422 | Accepted (document) | Docs: recovery note in AUDIT_BACKEND.md |
| Minor 10 tasks.task_json only at creation | Accepted (document) | Docs: column is advisory; the document revision is authoritative |
| Nit `replication: undefined` | Accepted | W-impl-service: `false` |
