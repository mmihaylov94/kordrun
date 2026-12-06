<!-- Coordinator note: actual final report of D026 (runtime aef8e03c2e36eda2b), copied from the
task notification; no change. -->

The K-8 fix can be accepted, pending the local Windows and WSL Linux full checks. I found no blocker or major. I reviewed by reading only and ran nothing.

**1. The `leakNeedles` change (`tools/workflow/verification.mjs:212-216`) is correct and fails closed.**
- POSIX bases now give three spellings, all case-sensitive: native (`/home/runner/x`), single backslash (`\home\runner\x`) and doubled backslash (`\home\runner\x`). That covers the Linux CI failure.
- The Windows branch at lines 218-222 is unchanged and keeps the MSYS `/d/…` form.
- The new spellings go through the same boundary check as before (`:231`), so relative paths stay clean:
  - `src\tmp\x` and `..\tmp` are not matched, because the character before `\tmp` is a path character.
  - `\tmpl` and `\rootfs` are not matched, because the character after is a path character.
  - Text in the doubled form is caught by the doubled needle.
- Real tab characters in JSON strings are not backslashes, so they cannot trigger a false match.

**2. The leak-step restructure (`tests/verification.test.mjs:468-506`) keeps the original Windows-runner case.**
- The default-environment scan builds its forms from the process's own `tmpdir()` at line 474, before any override. On the Windows runner that is `D:\a\_temp`, since the workflow sets TEMP/TMP to the runner temp directory.
- The scan then runs with the original environment restored, so `leakNeedles` reads the same `tmpdir()` and must reject `/d/a/_temp` and `/D/a/_temp`, the forms that failed in CI.
- The fixture temp directory is still scanned, now under the TMPDIR/TEMP/TMP override. A `finally` block restores the environment.
- **Assertions kept:** the explicit `D:`/UNC/`C:/Users` forms, the no-echo check, the leaking key, the relative-path negative, the more-than-15 forms count (now over both scans), and the end-to-end `verify check` exit-2 and exit-0 cases (`:493-505`). I compared these against the step's earlier content and the test writer's report; I could not diff it.

**3. AC14 (`tests/verification.test.mjs:738`)** now passes `shell: SHELL`, which reaches the installed runtime's `verify select`. The rendered-line assertion therefore compares the same shell on Linux. The test writer reports the other `selectBuildCheck` calls compare no rendered line.

**Minor, for the limitations list:** on Linux, a note containing a bare `\tmp` or `\root` with a space or quote before it is now rejected. That is intended strictness and matches the existing drive-letter rule.
