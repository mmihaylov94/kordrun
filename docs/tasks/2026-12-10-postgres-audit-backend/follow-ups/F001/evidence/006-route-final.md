# F001 route at the final snapshot

Snapshots:
- 94440360e34da29098ad1b9c6c4ac49cb32bcb72e7c88ce9f55448c8340d7abb (evidence/005), after repair round 2.
- 7265a93624001ce22a85c48ca38ec424656f924ec35496e664ae915331923736 (evidence/007), after the test-only hardening
  (D044, decisions/005). Compared with 94440360, only tests/audit-sync.test.mjs changed.

Linux (WSL2, Node 22.23.5 with its own npm, a throwaway PostgreSQL 18 cluster, KORDRUN_TEST_PG=require, CI unset):
- At 94440360, `npm run check` exited 0: tests 2237, pass 2196, fail 0, skipped 41. No file reported missing
  PostgreSQL binaries.
- At 7265a936, tests/audit-sync.test.mjs: 39/39.

Windows (a throwaway cluster from the installed PostgreSQL 18 binaries, KORDRUN_TEST_PG=require, node --test one file
at a time):
- At 94440360, from 15:43:18Z:
  - audit-schema 15/15
  - audit-service 25/25
  - audit-e2e-feature 14/14
  - audit-e2e-bug 8/8
  - audit-sync 39/39
  - audit-optout 8/8
  - audit-invariants 20/20
  - audit-config 20 pass, 1 skipped
  - audit-service-unit 32/32
- At 7265a936, 20:31:33-20:38:21Z:
  - audit-sync 39/39
  - agent-audit 49/49
  - legacy-capture 10 pass, 3 skipped
  - kordrun-recovery 17/17
  - validate.mjs: valid
  - The shard check covers package.json's 73 test files exactly once.

A loop error in the first Windows run passed an empty path for agent-audit. node --test then started the whole suite,
which was stopped after about 4.7 hours and is not used as evidence. The last three files and both checks were rerun
with the correct path, as listed above.

Coverage of the four findings against real PostgreSQL:
- F1 (request identity): audit-service covers one request in two uploads with other event IDs, observations with no
  identity, and the key mismatch. audit-sync adds the two-sync client case against the fake service.
- F2 (revisions A, B and C through an outage and a restart): audit-e2e-feature. audit-sync adds the journal cases.
- F3 (verify checks requests): audit-service (the request-keys route) and audit-e2e-feature.
- F4 (slug reuse across dates, through startup and sync): audit-schema, audit-service and audit-e2e-feature.

Nothing connected to kordrun. The harness refuses that database name before and after connecting, and only cluster
mode ran.
