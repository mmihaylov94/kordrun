Four of the ten files are not written: `audit-sync`, `audit-service`, `audit-e2e-feature` and `audit-e2e-bug`. The code they test has not landed. There is no `tools/workflow/audit-sync.mjs`, no `service/bin/kordrun-audit.mjs` and no `service/lib/service.mjs`, and the other planned query modules are missing too. I did not write them blind against interfaces I could not inspect. Real PostgreSQL is not installed here, so every real-PostgreSQL test skips.

`npm run check` and the shard check currently fail for one reason. `scripts/test-shards.mjs check` and `package.json` list those four files, but they do not exist.

**Per file** (each run once as `node --test tests/<file>`):

| File | Written | Result |
|---|---|---|
| `tests/pg-harness.mjs` | yes | Not run on its own. It loads and skips correctly, and it has no real-server run yet. |
| `tests/audit-service-unit.test.mjs` | yes | 28 pass, 0 fail. |
| `tests/audit-config.test.mjs` | yes | 20 pass, 0 fail, 1 skipped (POSIX file modes). The 3 config v3 tests failed in the earlier run because the loader did not support v3 then. |
| `tests/audit-invariants.test.mjs` | yes | 5 pass, 14 fail, counted before my import-allowlist fix. After the fix the module-import test passes and 13 still fail. |
| `tests/audit-optout.test.mjs` | yes | 6 pass, 1 fail, 1 skipped. |
| `tests/audit-schema.test.mjs` | yes | 1 pass, 12 skipped ("no PostgreSQL server binaries..."). The skipped tests have never run. |
| `tests/audit-sync.test.mjs`, `audit-service.test.mjs`, `audit-e2e-feature.test.mjs`, `audit-e2e-bug.test.mjs` | no | Not run. |

**What is failing and why:**
- **`audit-invariants`:**
  - 10 failures are the skill and doc `<!-- kordrun:central-audit -->` blocks, which are not written yet.
  - 1 failure is the "skills tell an opted-in task never to write task files in the checkout" test, which depends on the same missing blocks.
  - 1 failure is the plugin artifact test (the four runtime modules plus the v3 schema). `audit-sync.mjs` is missing from the artifact.
  - 1 failure is the source scan for task paths built from the repository root. Matches still remain in `audit-report`, `plugin-runtime` and `task-record` (and `start-task`, apart from the allowlisted `writeTask`/`planTask`).
  - 1 failure is the `task-files` exports test, which fails on a real defect (below).
  - The two `service/` import-scan tests now pass.
- **`audit-optout`:** the one failure is `kordrun status` of an installed home. It should print an "audit sync" section when a sync store or central file exists, and does not yet. That is the runtime implementer's CLI work.

**Defect in the implementer's code:**
- **`task-files.mjs`:** `taskFiles(...).path(taskPath, '../escape')` does not throw. Its `safe()` only checks for symlinks, not `..` segments. The plan describes `path()` as a safe absolute path under `auditRoot`, so I kept the assertion.

**Observations on the implementers' code, not failures:**
- **`validateRegistration`:** non-object bodies get 400 and field errors get 422, both with the code `invalid-request`. My test accepts either 400 or 422, because the plan does not say which.
- **Dependency rule:** `task-files.mjs` imports `./task-record.mjs`. I allowed it in the dependency-free scan because it is needed for the lock path.

**CI and packaging edits:**
- **Workflow:**
  - Linux gets `KORDRUN_TEST_PG: require`, a timeout of 40, `npm ci --ignore-scripts --prefix service` and a step that finds the PostgreSQL binaries.
  - Windows sets require on all shards, and shards 2 to 4 get the `npm ci` and locate steps (not shard 1).
- **Shards:** `scripts/test-shards.mjs` has the four-shard assignment of the new files, an exported `SERVICE_FILES`, and a check that fails if any of them lands in shard 1.
- **`package.json`:** the test list contains the nine new files.
- **Tarball tests:** `tests/package.test.mjs` and `tests/release.test.mjs` are extended.
- **Not yet run:** I have not run `tests/package.test.mjs` or `tests/release.test.mjs` after those edits. The additions to `package.test.mjs` also expect `audit-sync.mjs`, which is missing.

**Needed to finish:**
- The four unwritten files need `audit-sync.mjs`, the service bin and `service.mjs`, and the runtime command output shapes.
- The sync, service and e2e files need a real PostgreSQL run in supplied or cluster mode.
- The harness has never connected to a real server: the cluster start, the preconditions, TLS and the exit-handler drop.
