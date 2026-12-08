# D016 result: W-impl repair round 2 (kordrun:implementer, resumed)

Received 2026-12-08 (19 tool uses). Summary of the worker's report, all fixes and limits kept.

Both D015 findings are fixed with the exact names W-tests uses. Scoped run of the three permissions test files: 173
tests, 170 pass, 0 fail, the same 3 platform skips. `node --check` passes for the four changed modules.

1. `restoreRecord` is exported and returns a boolean (`tools/cli/permissions-settings.mjs:546-549`). Write failures are
   tagged on the error (`:551-561`, `writeFailure`; thrown at `:680`, `:689`). A failure in `beforePending` or the
   atomic pending write counts as restored. A failure after the pending record and before the rename is restored only
   if `restoreRecord` succeeds.

   Handler (`tools/cli/permissions.mjs:197-216`):
   - Restore succeeded: `permissions-write-failed`, unchanged message, `next: kordrun permissions preview`.
   - Restore failed: the message says the settings file was not changed but the permissions record may still be
     pending; next lines are `kordrun permissions status`, then preview.
   - Failure outside a write (status, preview, reading the target or record, the home lock): `permissions-io-failed`,
     exit 1, error code only. The next line is status for status, otherwise preview (with `--remove` where it applies).
   - No path or error text appears in any message.

   Beyond the brief (`permissions.mjs:217-221`): when a `settings-changed` refusal's restore fails, its message adds
   the pending note and `kordrun permissions status` becomes the first next line.
2. `tools/cli/lifecycle.mjs:1074-1088`: when no records remain, `kordrun remove` runs `cleanStaleTemporaries` on
   `<home>/permissions/` before removing it. If the folder still cannot be removed, it warns `permissions-dir-kept` with
   no path and `next: inspect <kordrun-home>/permissions`, printed before the npm line. A missing folder gives no
   warning. When records exist, only `permissions-records-kept` is given.

Scratch verification through `main()`:
- `repair2.mjs`: restore succeeded and restore failed (forced by putting a folder at the record path), plus
  `settings-changed` with a failed restore.
- `iofail.mjs`: `permissions-io-failed` for `status` and `preview --remove`.
- A 300-character file name did not fail on this host, so that attempt at a read failure did not work and
  `iofail.mjs` replaced it.

Not done: `permissions-dir-kept` was not run under a real `kordrun remove` because that needs a release build; W-tests'
tests cover it.
