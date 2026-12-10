# Test writer brief T1 (D008, W-tests, kordrun:test-writer)

Task: docs/tasks/2026-12-10-postgres-audit-backend (branch feat/2026-12-10-postgres-audit-backend; no commits).

## Changed behavior
A separate private service package `service/` (pg; migrations, service, credentials) and an opt-in central audit with an
offline sync store in the root runtime. Plan: docs/tasks/2026-12-10-postgres-audit-backend/plan/README.md (002 + revision
005; tests are specified in revision §7.1-§7.3 and §8; acceptance criteria in revision §10).

## Relevant files
Being written now by two implementers (code against the plan's interfaces; inspect their files as they appear):
service/** (W-impl-service) and tools/workflow/{audit-hash,audit-central-config,task-files,audit-sync}.mjs plus runtime
edits (W-impl-runtime). Existing patterns: tests/config-runtime.test.mjs, tests/batch-record.test.mjs,
tests/package.test.mjs, tests/release.test.mjs, tests/kordrun-fixtures.mjs, scripts/test-shards.mjs,
.github/workflows/workflow-tools.yml.

## Existing coverage
None for the new behavior. Existing suites cover non-opted-in behavior.

## Ownership (exclusive)
New: tests/pg-harness.mjs, tests/audit-service-unit.test.mjs, tests/audit-config.test.mjs,
tests/audit-invariants.test.mjs, tests/audit-sync.test.mjs, tests/audit-optout.test.mjs, tests/audit-schema.test.mjs,
tests/audit-service.test.mjs, tests/audit-e2e-feature.test.mjs, tests/audit-e2e-bug.test.mjs. Edit: tests/package.test.mjs,
tests/release.test.mjs, package.json (test list only), scripts/test-shards.mjs, .github/workflows/workflow-tools.yml,
existing tests only where they enumerate package/plugin/release file lists.

## Order for this assignment
1. Harness (revision §7.1: supplied mode via KORDRUN_TEST_PG_CENTRAL_FILE refusing `kordrun` before and after connecting;
   cluster mode via KORDRUN_TEST_PG_BIN / PGBIN / /usr/lib/postgresql/*/bin; per-test-file kordrun_test_<12hex> schemas
   always dropped; stale sweep; preconditions with the planned messages; pg loaded only via computed createRequire path;
   /^PG/i scrubbed from child envs; KORDRUN_TEST_PG=require turns skips into failures).
2. CI workflow and shard changes (revision §8), package.json test list, package/release test extensions.
3. Unit/config/invariants tests, then sync/optout, then schema/service/e2e, as the implementers' code lands.

## Scoped test command
You are the sole runner of the NEW test files. Run only new files you wrote, one `node --test <file>` at a time, and only
after the code under test exists. Do not run `npm run check` or the full suite (the coordinator runs integrated checks
on a frozen snapshot). Real PostgreSQL is not available locally yet (owner action pending): real-PostgreSQL files must
skip with the planned reason locally; never connect to any database unless KORDRUN_TEST_PG_CENTRAL_FILE is set, and never
to `kordrun`. Report per file: written, run or not run, exact command and pass/fail/skip counts, and anything blocked on
implementer code.
