<!-- Coordinator note: actual final report of D025 (runtime af5bd8e22fce47edd), copied from the
task notification; no change. -->

Both K-8 fixes are in `tests/verification.test.mjs`. It now passes 39 of 39 with 0 failed and 0 skipped, in 56 s on this Windows host. I ran it twice, the second time after implementer A had finished D024, and got the same result both times. Linux and the full check are yours to run.

**What changed**
- **AC14:** the `selectBuildCheck` call now passes `shell: SHELL`, so on Linux it renders the `posix` line the assertion compares against. The other rendered-line comparisons already pass their shell explicitly: line 164 uses `SHELL` and line 178 uses `'posix'`. The `selectBuildCheck` calls at lines 286 and 717 never compare a rendered line.
- **AC5 leak scan:** it now runs two scans.
  - **Default environment:** scans the forms of the root, `p.root`, `homedir()` and the process's own `tmpdir()`.
  - **Override:** scans the forms of the root, `p.root`, `homedir()` and `p.tmp`, with `TMPDIR`, `TEMP` and `TMP` set to `p.tmp`.
  - Both scans also cover the explicit `D:\elsewhere` and `d:/elsewhere` forms, the UNC form and `C:/Users/someone`. A `finally` block restores the environment.
- **Assertions kept:** the no-echo check, the leaking key, the relative-path negative and the form-count check. The count is now taken over the union of both scans' forms, so it stays above 15.

The leak scan passes against A's `leakNeedles` change. Nothing under `tools/` was touched.
