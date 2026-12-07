`tests/override-runtime.test.mjs` now passes on the integrated tree: 29 tests, 29 pass, 0 fail, 0 skipped, 407.6 s. I ran only that file with `node --test`, on Windows. I changed no production code and committed nothing. Nothing was run on Linux or WSL, so the Linux branches of the new tests (the faked boot_id, the Linux shape check) are untested.

**Other lock tests.** I searched `tests`, `tools` and `plugin` for `STALE_LOCK`, "stale write lock", `task-locked`, `taskWriteLockPath`, `withTaskLock`, `lockProcessSpace` and the old wording. Only `tests/override-runtime.test.mjs` references the task write lock. The other matches are unrelated:
- `collector.test.mjs`: the collector's own lock.
- `ci-readiness.test.mjs` and `verification.test.mjs`: "stale" in the sense of verification evidence.
- Docs and skills: W-docs' files.

## Diff
- `tests/override-runtime.test.mjs` only: +390 / -36 lines.
- `tests/step5-fixtures.mjs` is unchanged; no helper was needed.
- The `race()` helper takes optional `firstPreloads` and `secondPreloads`. Existing callers are unaffected.
- `expectLocked(b, taskPath, { lock, phrase })`:
  - Keeps "task-locked", "nothing was changed", the task path, and the "Another Kordrun command is writing to task <path>" phrase when `phrase` is true (the default).
  - Replaces the old `/stale/` assertion with the recovery: "retry", "remove `<git-dir>/kordrun/locks/<24hex>.lock`", no host name (when it is 6+ characters), and no lock path or git directory in the output.
- The lock module is imported as a namespace so the file loads on code without the new exports. Tests then fail on behaviour, not at import time.
- OV-22 carried an old-wording assertion, `is no longer running on this host`. The integrated run caught it. I changed it to the exact new note, per the plan; the assertion is no weaker.

## Tests and what each proves
- **OV-23** (updated): two writers race. The second gets `task-locked` and changes nothing, and the first succeeds. The message now carries the redacted label and the lock path is absent.
- **OV-24** (rewritten):
  - A live holder is refused, and its lock bytes are kept.
  - A dead owner in a foreign process space is refused.
  - A dead owner in the caller's own space is taken over. The note is exactly `a stale write lock of task <task> was taken over (its process <pid> has exited; checked in the same process space)`, for both override and resume.
  - An 11-minute-old lock is refused, for override and resume, in three variants: live owner, dead owner in another space, and schema 1. Bytes are kept.
  - Empty, partial, non-JSON, array, null and string locks are refused with the recovery text. Deleting the file lets the retry succeed.
- **OV-25a**, the reported race: a real concurrent holder run through the `race()`/`SECOND_WRITER` harness.
  - The holder preload fakes its process space: a different `boot_id` on Linux, a boot an hour earlier on win32 and darwin.
  - The second-writer preload makes `process.kill(holderPid, 0)` throw ESRCH.
  - The second writer exits 3. The first completes and owns the records and evidence, and the lock is released. The audit verifies (resume `unchanged`, `report` exits 0). This is run for override against override and for resume against resume.
- **OV-25b**: the exact old shape (schema 1, this host name, a dead PID) is refused with bytes kept and nothing moved aside. So are 14 other records:
  - schema 1 with a live PID, schema 1 with a process space, and schema 3;
  - `process_space` null, missing, or a string;
  - another platform, host or boot;
  - bad PIDs: 0, negative, fractional, string, missing.
  A resume that would append is refused the same way, then succeeds once the lock is removed.
- **OV-25c**: a forced `process.kill` outcome on a same-space lock. EPERM, EIO and EINVAL are refused. Only ESRCH takes the lock over.
- **OV-26**, linked worktree: a held lock and a directory at the lock path, each for override and for resume.
  - Each gives exit 3 `task-locked` with the `<git-dir>/kordrun/locks/<name>.lock` label.
  - Neither the worktree root nor the shared git directory appears in stdout, stderr or any task file. Checked forms: native, forward-slash, backslash, realpath, and lower- and upper-case drive.
  - The task files are unchanged. A control resume appends once the lock is gone.
- **OV-27**: `lockProcessSpace` shape on the current platform, and `sameProcessSpace`: equal, platform, host, boot_id and pid_namespace differences, `booted_at` at 120 s (same) and 121 s (different) in both directions, null, missing, non-integer and NaN values, symmetry, and non-object arguments. `STALE_LOCK_MINUTES` is asserted gone.

## Before-fix failures (clone at `8a2146f`, final test file)
I ran the suite twice against the old code: once with the new exports missing, and once with minimal local stubs of the two exports only, so the lock behaviour stayed old. Both runs: 7 of 7 `OV-2[3-7]` tests fail.

| Test | First failure |
|---|---|
| OV-23 | Message has no `<git-dir>` recovery label. The old message prints the absolute path `<repository>\.git\kordrun\locks\<name>.lock`. |
| OV-24 | Missing export (`lockProcessSpace` undefined). With the stub: no label in the held-lock message. |
| OV-25a, the race | `the second writer must not enter`: second writer exit 0, expected 3. In the first pass the second writer also wrote `records/000002.json` ahead of the first (`EEXIST`, first writer exit 1). |
| OV-25b | Missing export. With the stub: the old-shape lock was taken over (override exit 0, `stale_lock` "process … no longer running on this host"), expected 3. |
| OV-25c | Missing export. With the stub: no label in the refusal. |
| OV-26 | Missing export. With the stub: no label in the held-lock message. |
| OV-27 | `lockProcessSpace is exported` fails. With the stub: `STALE_LOCK_MINUTES` is still 10. |

To check the new tests can pass, I also ran them against a local reference implementation of plan.md in a separate clone. Those 7 passed.

## One assertion beyond the plan's wording
OV-27 asserts that two records both lacking `boot_id` or `pid_namespace` (or holding null) are not the same space. The plan only spells out the finite-integer rule for `booted_at`. W-impl-a's code passes this.

Clones used for the before-fix runs are in `C:\Users\mmiha\AppData\Local\Temp\claude\s\316602489812\scratchpad\f001\`:
- `clone` is the coordinator's clone. Its working tree now holds my test file (the only modification).
- `stub` and `stubx` are my copies.

The coordinator's `wt` linked worktree was not touched.

File: `c:\Users\mmiha\Programming\kordrun\tests\override-runtime.test.mjs`
