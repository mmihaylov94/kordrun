# D017 result: W-tests repair round 2 (kordrun:test-writer, resumed)

Received 2026-12-08 (12 tool uses). Summary of the worker's report, every change kept.

The D016 code was present (`permissions-io-failed` at `tools/cli/permissions.mjs:206`) before the run. Only the three
permissions test files were run:
- `permission-profile` and `permissions-settings`: 115 tests, 112 pass, 0 fail, 3 skipped (the same Windows-host skips
  as before).
- `kordrun-permissions`: 58 tests, all pass.
- Combined: 173 tests, 170 pass, 0 fail, 3 skipped. This round added 19 tests (4 engine, 15 CLI). No existing
  assertion was changed or weakened.

Engine tests (`tests/permissions-settings.test.mjs`):
- A hook turns the record path into a non-empty folder and then throws, so the restore itself fails on every platform.
  There is no fs seam, and an unwritable directory is not portable to Windows.
- Cases: apply at `afterPending` and at `beforeRename`, each with and without a previous record, and remove at
  `afterPending`.
- Each case asserts that the original error is rethrown (not the restore error), the settings bytes are unchanged, the
  blocker folder remains and no temporary file is left.

CLI tests (`tests/kordrun-permissions.test.mjs`):
- Double failure on apply and remove, through `deps.permissionsHooks`: `permissions-write-failed`; the message names
  the error code, says the record "may still be pending" and says the settings file was not changed; `next` includes
  `kordrun permissions status`; no path, secret or error text appears; the settings bytes are unchanged.
- Successful restore: no "may still be pending", and `next` is `kordrun permissions preview`.
- Read error: `status`, `preview` and `preview --remove` with a NUL character in `--settings` give
  `permissions-io-failed` (exit 1, `ERR_INVALID_ARG_VALUE` only), never `permissions-write-failed`, and the snapshot is
  unchanged. Only the refusal message is checked for paths, because a `next` line may echo the `--settings` value the
  user typed.
- `kordrun remove` with a leftover `permissions/`: a folder holding only an old matching `.tmp` is cleaned and the
  home is deleted. A fresh matching `.tmp`, an old file with another name, or an old `.kordrun-permissions-x.tmp.bak`
  keeps the folder and warns `permissions-dir-kept` with no path; `next` includes the literal
  `<kordrun-home>/permissions`; there is no `permissions-records-kept` warning and the file is untouched.

`tests/permission-profile.test.mjs`, `tests/kordrun-fixtures.mjs` and `tests/package.test.mjs` were not changed.
