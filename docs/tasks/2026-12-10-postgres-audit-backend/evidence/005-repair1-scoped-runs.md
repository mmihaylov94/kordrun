# Repair round 1: scoped runs (coordinator)

Content: S1 plus repair round 1 (D020, D021, D022 partial work and the decision 005 edits). Scoped files only, run one at a time.

Windows (node --test --test-reporter=tap, Windows Node):
- tests/audit-sync.test.mjs: 23 tests, 23 pass. The first run had 22 pass and 1 fail: the non-loopback http test, which
  had nothing pending to upload. Fixed per decision 005.
- tests/audit-optout.test.mjs: 8 tests, 8 pass.
- tests/audit-invariants.test.mjs: 20 tests, 20 pass.
- tests/config-loader.test.mjs: 385 tests, 383 pass, 2 skipped.
- tests/plugin-install.test.mjs: 77 tests, 70 pass, 7 skipped. The first run failed AC-01 on the count 55 versus 50; fixed
  per decision 005.
- tests/audit-service-unit.test.mjs: 31 tests, 31 pass (28 before, plus 3 for minor 7).
- tools/workflow/agent-audit.test.mjs: 49 tests, 49 pass.
- tests/legacy-capture.test.mjs: 13 tests, 10 pass, 3 skipped.

WSL2 Linux (node v22.23.5 Linux x86_64, run directly, not through npm), with a throwaway PostgreSQL 18 cluster
(evidence/001) and KORDRUN_TEST_PG=require:
- tests/audit-schema.test.mjs: 14 tests, 14 pass.
- tests/audit-service.test.mjs: 21 tests, 21 pass.
- tests/audit-e2e-feature.test.mjs: 11 tests, 11 pass.
- tests/audit-e2e-bug.test.mjs: 8 tests, 8 pass.
