# F001 route at snapshot b7fa1f09 (after repair round 1)

Snapshot: follow-ups/F001/evidence/003, fingerprint b7fa1f09560a6f1ba6d1af9fa516617378f2b9d3c19d3fbe96b7a464b4beaa25.
Linux (same environment as evidence/002): `npm run check`, exit 0. Tests 2233, pass 2192, fail 0, skipped 41; no
real-PostgreSQL skip.
Windows (throwaway cluster from the installed PostgreSQL 18 binaries, require mode), 15:09:49-15:25:11Z:
- audit-schema 15/15
- audit-service 25/25
- audit-e2e-feature 14/14
- audit-e2e-bug 8/8
- audit-sync 35/35
- audit-optout 8/8
- audit-invariants 20/20
- audit-config 20 pass, 1 skipped
- audit-service-unit 32/32
- agent-audit 49/49
- legacy-capture 10 pass, 3 skipped
- kordrun-recovery 17/17
validate.mjs valid; the shard check passes.
The re-review (agents/039) then reopened two items, N1 and N2, so this snapshot is superseded by repair round 2.
