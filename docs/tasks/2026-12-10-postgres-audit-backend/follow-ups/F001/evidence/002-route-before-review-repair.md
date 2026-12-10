# F001 route at snapshot 75008fba (before the review repairs)

Snapshot: follow-ups/F001/evidence/001, fingerprint 75008fba63e932895d365e4d21c383a31fd3be8335bff84ff9811b40e319c32c.

Linux: WSL2, Node 22.23.5 with its own npm, a throwaway PostgreSQL 18 cluster, KORDRUN_TEST_PG=require, CI unset.
`npm run check` ran 14:39:26-14:50:55Z with exit 0: tests 2226, pass 2185, fail 0, skipped 41. No file reported missing
PostgreSQL binaries.

Windows: a throwaway cluster from the installed PostgreSQL 18 binaries, KORDRUN_TEST_PG=require. node --test, one file
at a time, 14:39:30-14:52:50Z:
- audit-schema 15/15
- audit-service 25/25 (the F1 key rule, the F3 route and F4 slug reuse against real PostgreSQL)
- audit-e2e-feature 14/14 (F2 revisions A, B and C, the F3 verify and F4 through the runtime)
- audit-e2e-bug 8/8
- audit-sync 28/28
- audit-optout 8/8
- audit-invariants 20/20
- audit-config 20 pass, 1 skipped
- audit-service-unit 32/32
- agent-audit 49/49
- legacy-capture 10 pass, 3 skipped
- kordrun-recovery 17/17
validate.mjs: valid. The shard check covers 73 files exactly once.

Nothing connected to kordrun: the harness refuses that database name before and after connecting, and only cluster mode
ran. The independent review (agents/035) then found M1 and M2 in the revision journal, so this snapshot is superseded
by repair round 1.
