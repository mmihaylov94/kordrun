# D015 result: re-check of repair round 1 on S2 (kordrun:code-reviewer, resumed W-reviewer)

Received 2026-12-08 (22 tool uses). Summary of the reviewer's report, all findings kept.

**Verdict: pass** (provisional: the S2 check gate was open, with validate passed and tests running). All seven D012
findings and the three test-quality items are fixed as decided, and the reviewer found no regression.

## New findings (minor, optional)

1. `permissions-write-failed` can overclaim. `tools/cli/permissions.mjs:202` always says the settings file and record
   were left as before, but `restoreRecord` (`tools/cli/permissions-settings.mjs:546-547`) swallows its own errors.
   Scenario: EIO before the rename, then the restore also fails. The pending record stays while the message says it
   does not. The same reason name also covers read failures in status and preview (for example EACCES from
   `readTarget`); "write-failed" is misleading there, but harmless (error code only). Fix: `restoreRecord` returns
   success; on failure, say the record may still be pending and add `next: kordrun permissions status`.
2. Leftover temporary files can keep the home after `kordrun remove`. At `tools/cli/lifecycle.mjs:1074-1077`, a
   `<home>/permissions/` that holds only a `.kordrun-permissions-*.tmp` file after a hard kill makes `rmdirSync` fail
   with ENOTEMPTY. The home stays and no warning is given. Fix: call `cleanStaleTemporaries` first, or warn.

## Earlier findings, verified fixed

1. `numbersPreserved` (`:222-239`) skips strings, and `-0` counts as not preserved. The refusal text is fixed and never
   includes the number. It applies only to a re-rendered existing file (`:616`). The handler copies `detail` and adds
   the next line (`permissions.mjs:206-210`).
2. Managed sources use plain `JSON.parse` (`:711-716`); user settings stay strict.
3. Directory removal (`:530-539`) touches only a directory named `permissions`, with non-recursive `rmdirSync`. It
   never removes the home or the settings folder. Lifecycle does the same (`lifecycle.mjs:1074-1077`).
4. `afterPending` moved inside the `try` (`:665-674`). The restore works with or without a previous record. A failed
   finalize still gives `record-not-finalized`. Non-Kordrun errors are reduced to a code matching `^[A-Z0-9_]{1,40}$`
   (`permissions.mjs:197-203`).
5. Misplaced records are listed and warned, never adopted or deleted (`permissions.mjs:77-93`).
6. (a) `permissions.mjs:41-51`, `:161-167`; (b) `main.mjs:205-206`; (c) `main.mjs:66`; (d) `lifecycle.mjs:1082-1086`.
7. The cleanup matches exactly `^\.kordrun-permissions-.*\.tmp$` (`:30`). It deletes regular files only (checked with
   lstat), only when older than 10 minutes, and ignores errors (`:551-562`). It runs on both folders after the hash
   check (`:649-650`).

Tests: `beforePending` was added to both crash loops (`tests/permissions-settings.test.mjs:640`, `:674`). The
`killedAtPending` helper (`:79-85`) faithfully simulates a hard kill and the M3/M2 assertions are unchanged
(`:688-750`), so nothing was weakened. The command-level write-failure test (`tests/kordrun-permissions.test.mjs:946-979`)
asserts that no path, secret or message text appears, that the whole snapshot is unchanged, that the record is
restored byte for byte, and that the same hash still works. The no-number-in-output test is at `:1069-1104`. The
reviewer did not read the Windows registry command tests or the exact `record.state` assertions directly; for those it
relied on the D014 report.
