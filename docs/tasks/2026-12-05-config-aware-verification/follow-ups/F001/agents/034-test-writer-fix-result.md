<!-- Coordinator note: actual final report of D034 (runtime af5bd8e22fce47edd), copied from the
task notification; no change. -->

The D034 tests are written and passing, but my last full `tests/ci-readiness.test.mjs` run predates one fix. In that run 86 of 88 passed; the two failures were one test and its parent, both from the m-2 assertion I fixed afterwards. After the fix I re-ran only the 26 F001 tests, and all 26 pass. Every non-F001 test was in the 86 passes, so I expect 88 of 88 on a full run, but I have not re-run the whole file since.

| File | Result | Duration |
|---|---|---|
| `tests/ci-readiness.test.mjs` | 86 of 88 pass in the full run, 0 skipped. After the fix, the 26 F001 tests pass (26 of 26). | 243 s for the full run |
| `tests/shell-probe.test.mjs` | 27 pass, 0 fail, 15 skipped (PowerShell 7 and Linux bash, not installed here) | 38 s |

I found no implementation defects. I weakened no assertion.

**m-4, in `tests/shell-probe.test.mjs`**
- **`.cmd` target:** `AT-08 [shell] F001/R-3 m-4 a probe.cmd batch target receives path-like values exactly as given` runs `probe.cmd` with all nine path-like values. It passes under Git Bash and powershell.exe.
- **Observation:** cmd.exe changed none of the nine values. `x;/y`, `--opt=/x/y`, `/`, `//double` and the rest all arrive exactly as given, so no explanation was needed.
- **Calling environment:** `AT-08 [shell] F001/R-3 m-4 the per-command MSYS variables are unset again in the same bash session after the command` runs the prefixed command and a `printf` in one `bash -c`. The command receives `/x` and `key=/v` literally. The same session then shows both `MSYS_NO_PATHCONV` and `MSYS2_ARG_CONV_EXCL` unset. The Git Bash version ran; the Linux bash version was skipped here. Neither variable is set in the parent environment, so the check isn't hollow.

**m-1 and m-2, in `tests/ci-readiness.test.mjs`**
- **`F001/m-1 a non-applicable workflow needs a non-empty note: missing, null or empty is exit 2 bundle-inventory at its note pointer`:**
  - Checks the code and the pointer `/workflow_inventory/workflows/0/note`.
  - Also checks that an applicable workflow without a note is still `ready`.
- **`F001/m-1 runs of a non-applicable workflow (with its note) and of an uninventoried workflow are listed, not-applicable and uninventoried, without gating`:**
  - **Non-applicable workflow:** shows up as one `inventory.other_runs` entry with the file, note and conclusion, and adds no reasons. A failing run of such a workflow stays ready.
  - **Uninventoried workflow:** appears with `file: null`, and `matched_runs` still lists only the applicable workflow's own run.
- **`F001/m-2 the mismatch message names the provider ID; same-name rollup CheckRuns with no attributed check run are counted separately as unattributed`:**
  - **Unattributed rollup run:** gives `{required_ids: [15368], matched: 0, other: 0, unattributed: 1}`.
  - **Status context:** gives `other: 1`.
  - **Rollup run attributed to another app:** gives `other: 1, unattributed: 0`.
  - **Matched check:** reports `matched: 1`.
- **Fixture fix:** the one existing fixture with `applicable: false` and no real note now has `note: 'path filters exclude this change'`.

**One difference from your message:** the mismatch reason text begins with the check name (`Workflow tooling checks (Linux): no run from provider 15368 on the head; ...`), not with "no run from provider". I assert the exact full string, including the name prefix.

Files are in `c:\Users\mmiha\Programming\kordrun\tests\`: `ci-readiness.test.mjs` and `shell-probe.test.mjs`. I did not touch `tests/command-render.test.mjs` this round.
