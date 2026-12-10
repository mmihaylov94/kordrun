# Integrated check at S1 (coordinator run)

Snapshot S1: content fingerprint 0b521d1d1238add9b84ac818ad07e534a7dc0e98cbeffe66ebfff2ede386a874 (evidence/003).
Command: `npm run check` launched from a WSL2 bash shell in the repository (/mnt/c path) with LD_LIBRARY_PATH,
KORDRUN_TEST_PG_BIN and KORDRUN_TEST_PG=require exported. Started 2026-12-10T10:56:19Z, finished 11:32:16Z, exit 1.

Correction of the intended environment: inside WSL `npm` resolves to the Windows npm (/mnt/c/nvm4w/nodejs/npm), so the
tests ran under Windows Node (stack traces show C:/ paths) and the exported WSL variables did not reach them. This is
therefore a Windows run of S1, not a Linux run, and the real-PostgreSQL files skipped ("no PostgreSQL server
binaries ..."). No Linux full-suite run exists at S1; Linux full coverage comes from hosted CI, and real-PostgreSQL
coverage locally from the direct WSL Node runs (evidence/002 and agents/013, 014, 016 results; repeated at the final
snapshot).

Summary (node test runner): tests 2227, pass 2108, fail 13, skipped 106, duration 2154966 ms.

Failures:
- tests/config-loader.test.mjs: "AC-1 exports the settled constants and helpers" (supported versions now [1, 2, 3]) and
  "R-03a schema_version 3 is unsupported; no migration is guessed" — stale expectations after config version 3.
- tests/plugin-install.test.mjs: AC-01, AC-02, two AC-03, AC-04, AC-05, two AC-06, AC-09 and m6 — the closed artifact file
  set now includes project-config.v3.schema.json and the four new runtime modules; stale expectations.
- tests/verify-run.test.mjs: "verify run: commands without expected_minutes use --timeout-minutes (default 60)
  (criterion 20)" — pre-existing on this machine: the same test fails on main 77db725 in a temporary detached worktree
  (`node --test --test-name-pattern="without expected_minutes" tests/verify-run.test.mjs`: pass 0, fail 1); not caused by
  this change. Hosted CI passed it on main.
