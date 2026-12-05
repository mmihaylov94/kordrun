# D033 report: preload fix and rerun

All 13 F001 tests and the full `config-runtime` suite pass, including the rewrite test that failed in D032. I changed test files only and left production code untouched.

## Fix

In `<repository root>/tests/runtime-fixtures.mjs`, the preload's `rewrite-dot-git` interference now replaces `<worktree>/.git` instead of opening it for writing. It first deletes the file with the unwrapped `rmSync` and then writes the new `gitdir:` line. That works on this machine, so the two fallbacks I added (write a sibling file and rename it over, or clear the read-only bit with `chmod 0o666`) were not exercised. The precondition assertion that the rewrite was applied is unchanged. I added no runtime skip, because the rewrite can be applied here.

`node --check` passes on the fixtures file and on the generated preload.

## Runs

These ran once, as the only runner, with output in `<temporary path>`:

| Command | Result | Output file |
|---|---|---|
| `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs` | 13 tests, 13 pass, 0 fail, 0 skipped, exit 0 | `green3-f001.txt` |
| `node --test tests/config-runtime.test.mjs` | 99 tests, 99 pass, 0 fail, 0 skipped, exit 0 | `green3-runtime.txt` |

The exit codes are in `green3-exit.txt`. I did not re-run the plugin, config-contract or workflow suites, as the brief said.

## Status of the rewrite test

"F001 (simulated) <worktree>/.git rewritten to an unrelated entry: the unrelated entry is neither deleted nor named" now passes. This is the first time that scenario has actually run: the `.git` file really did point at the unrelated entry. The unrelated entry stayed byte-identical and was never named in the output.

## Limits

- Real Windows file locks are still untested.
- Only Windows was exercised.
- The `.git` rewrite and the junction swap are simulated through the preload.
