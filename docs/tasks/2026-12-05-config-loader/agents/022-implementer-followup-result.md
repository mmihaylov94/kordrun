The fix is in, but the focused run is not fully green. 377 of 380 tests pass, 2 are skipped and 1 fails. The failure looks like a defect in the test, not the loader, so I left the test alone as instructed.

## The one failing test
`FU-AC-8 (fails before) the same base_ref rule applies to every branch mode` (`tests/config-loader.test.mjs`, around L2735). Its third case is new mode with `base_ref: 'origin/bad..ref'`.
- **What happens:** the loader's existing shape check `BRANCH_PATTERN` (`/^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/u`, config-loader.mjs L29) rejects any value containing `..`. The record therefore fails with the existing message `field 'base_ref' is invalid`, still as `task.record` at `/base_ref`.
- **Why the git check never sees it:** the settled interface (prompt item 4) runs `check-ref-format` only after `base_ref` passes `BRANCH_PATTERN`.
- **Where it breaks:** the code and pointer assertions pass. The exact problem-text assertion fails: actual `field 'base_ref' is invalid`, expected `base_ref 'origin/bad..ref' is rejected by git check-ref-format`.
- **The other cases pass:** the existing-local (`refs/heads/feat/x.lock`) and existing-remote (`refs/remotes/origin/feat/x.lock`) cases run first in that loop and get the settled text.
- **Fix options, for you to choose:**
  - The test writer swaps that input for one that passes `BRANCH_PATTERN` but that git rejects, such as `origin/bad.lock` or `origin/feat.`.
  - Or a new decision sends `..` values to the format message. That goes beyond the settled interface, so I did not do it.

## Changes, by function (all in `tools/workflow/config-loader.mjs`)
- **`walkPath`:**
  - When listing a directory fails, it now records the error and stops, with no classification at that point.
  - The existing real-path and inside-repository check still runs first, so links leaving the repository stay `outside` and dangling or looping links stay `unresolvable`.
  - Only then is a listing failure below the repository root classified: if the entry is not a directory, the result is `{ kind: 'ancestor-not-directory', at }` whatever the error code; if it no longer exists, `missing`; anything else is `unresolvable` with the original listing error.
  - If the repository root itself cannot be listed, the old behaviour is kept.
  - `dir`, `file`, `other` and `missing` results now also carry `resolved` and `linked` as specified; `missing` uses a small new helper, `missingAt`. No raw filesystem error escapes.
- **`checkPath`:**
  - For `tasks.root` and `tasks.scratch_dir`, a file used as a parent folder gives `path.not-directory` with `detail: 'ancestor'` and the settled text. Both the value and `at` go through `echo()`.
  - Docs and procedure paths have an explicit branch that reports it as `path.missing`.
  - The walks for both fields are stored in `state.taskWalks.root` and `state.taskWalks.scratch` (the `describe` holders).
- **Command `cwd`:** an explicit branch maps `ancestor-not-directory` to `path.missing`.
- **Task record checks:** after the `branch` check, if `base_ref` passed `BRANCH_PATTERN` it goes through `checkRef`. A `bad` verdict gives `task.record` at `/base_ref` with the settled text; any other status gives `git.unverifiable` at `/base_ref`. Both set `valid = false`. `config.task.base` is unchanged, and the record and evidence callers keep their outcomes.
- **`crossPhase` rule 6:** the lexical match keeps its text and `detail: null`. Otherwise, if either stored walk is `linked` and scratch resolves inside root, it reports `detail: 'resolved'` with the settled text. It is still suppressed when either pointer is invalid.
- No new git command, no change to `gitAllowed`, no network and no extra process execution.

## Verification
- **Command:** `node --test tests/config-loader.test.mjs` only. The output is in `c:\Users\mmiha\Programming\kordrun\.kordrun\fu-green.log`; despite the name, that log records the 1 failure above.
- **Totals:** 380 tests, 377 pass, 1 fail, 2 skipped.
- **Skips:** both are older tests, P-10 (a file symlink leaving the repository) and F-4 (a symlink loop). Both skip with "symbolic links need privileges on this machine (EPERM)".
- **Other tests:** all other FU tests pass, both the ones that failed before the fix and the locks, along with the existing F-11, P-10 and X-06 tests. Junctions were created without problems on this Windows host.
- I did not run `npm run check`, as instructed.

## Limitations
- Only Windows was tested. Linux behaviour with `dir` symlinks has not been run here.
- The known limits from the plan and dispositions still apply: paths are resolved once at load time, mounts that `realpath` does not reveal are not detected, and Windows 8.3 short names are not handled by the listing-based walk.
