# Hosted CI on the first delivery head (observed)

- PR: https://github.com/mmihaylov94/kordrun/pull/7 (draft). Head `e7826cc2fc26616c9936b145529d29122f3e016e`.
- Run: "Kordrun tooling CI" https://github.com/mmihaylov94/kordrun/actions/runs/47583176423
  - Workflow tooling checks (Linux): failure (23:34:47Z to 23:35:52Z). Node test summary: pass 910, fail 3.
  - Workflow tooling checks (Windows): failure (23:34:46Z to 23:38:46Z). Node test summary: pass 929, fail 2.
- Failures (from `gh run view --log-failed`):
  1. Both runners: `AC5/R3.8 the leak scan rejects the repository root, home and temporary directories in
     every spelling` (`tests/verification.test.mjs:479`).
     - Linux: the doubled-backslash spelling of the POSIX fixture root was not rejected.
     - Windows: the MSYS spelling of the runner's temp directory (drive D:) was not rejected.
  2. Linux only: `AC14 the installed, relocated artifact runs verify, delivery-context and ci-readiness in
     a consuming repository` (`tests/verification.test.mjs:735`), "the installed renderer matches the
     source renderer".
  3. The parent `AT-07/AC1-AC8` test fails because of 1 and 2.
- Shell probes (AT-08, U-1 confirmation): every probe passed.
  - Linux: pwsh and bash.
  - Windows: powershell.exe, pwsh and git-bash.
  - The "expected shells are known" test passed on both runners, so no expected shell was missing.
- Durations: Linux job about 1 minute; Windows job 4 minutes, within its 15-minute limit.
- Skips on the runners: platform-specific skips and the shallow-checkout skip (AC-20(a)). None are
  AT-08 probes.
- Local reproduction: the Linux failures reproduce in WSL Ubuntu (Node 22.23.5) on a clone of
  `e7826cc` running `tests/verification.test.mjs` alone (pass 36, fail 3).
  - A temporary diagnostic, in that WSL clone only, showed the cause of failure 2: the installed
    `verify select` rendered the PowerShell form, while the test expected POSIX.
    `selectBuildCheck` defaults to `shell: 'powershell'`, and the AC14 call did not pass `SHELL`.
- Causes:
  - Failure 1, Linux: `leakNeedles` gives POSIX bases only their native spelling (implementation gap).
  - Failure 1, Windows: the test computes the forms from the process temp directory but scans with
    TMPDIR/TEMP/TMP overridden to the fixture directory, so the scan no longer covers the original
    temp directory (test setup). Locally the temp directory sits under home, which hid this.
  - Failure 2: a test bug (missing shell argument), visible only off Windows.
