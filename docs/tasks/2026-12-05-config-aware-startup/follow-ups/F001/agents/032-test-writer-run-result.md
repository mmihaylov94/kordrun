# D032 report: F001 run after repair round 1

One test failed, and the cause is a defect in my fault preload, not in the production code. The other tests, including the link-swap test with the new recovery assertions, passed. I made no edits before the run and did not touch production code.

## Commands, counts and output files

The output files are in `<temporary path>`.

| Command | Result | Output file |
|---|---|---|
| `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs` | 13 tests, 12 pass, 1 fail, 0 skipped, exit 1 | `green2-f001.txt` |
| `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs` | 129 tests, 128 pass, 1 fail, 0 skipped, exit 1 | `green2-suites.txt` |
| `node --test tools/workflow/workflow.test.mjs` | 55 tests, 53 pass, 0 fail, 2 skipped (pre-existing), exit 0 | `green2-workflow.txt` |

The exit codes are in `green2-exit.txt`. The only failure in the wider suite is the same test as in the F001 run.

## Per-test status

- **Earlier F001 tests, all PASS:**
  - the two item-1 fallback tests;
  - the two item-2 removal tests;
  - the item-3 parent test with its two subtests;
  - the item-4 normal cleanup test.
- **Link swap, PASS:**
  - "F001 (simulated link swap) a temporary worktree path replaced by a link to another worktree is never removed through git" ran, and was not skipped.
  - The junction was created, so the other worktree and its uncommitted files survived.
  - The new assertions held: a link-only `rmdir`/`rm` step for `<w>`, every `git worktree remove` line after it, and no recursive removal aimed at `<w>`.
- **`<worktree>/.git` deleted, PASS:**
  - "F001 (simulated) ownership found through the listing when <worktree>/.git is deleted: only our entry can go".
- **No false failure, PASS:**
  - "F001 (simulated) a failing ownership check after a clean removal is not a startup failure".
- **Ownership check needed, PASS:**
  - "F001 (simulated) a failing ownership check still fails the start when the fallback was needed".
- **`<worktree>/.git` rewritten to an unrelated entry, FAIL:**
  - "F001 (simulated) <worktree>/.git rewritten to an unrelated entry: the unrelated entry is neither deleted nor named".
  - The failure message is `rewrite-dot-git was applied to the validation worktree:`, followed by the preload log.
  - That log contains `{"fn":"interfere","kind":"error","message":"EPERM: operation not permitted, open '...\\w\\.git'"}`.

## Cause of the failure (test defect, not fixed)

The preload cannot overwrite the `.git` file of a linked worktree on this Windows machine, and `fs.writeFileSync` fails with EPERM. So the rewrite never happened, and the test's own precondition assertion caught it. The runtime never saw a rewritten `.git`.

This means the rewrite scenario is currently untested. The test asserts the damage was applied before anything else, so it fails loudly and nothing passes by accident.

Likely fixes, for you or me in a later round:
- Delete the file with `realRmSync`, then write it again.
- Replace it through a rename.
- Clear a read-only attribute first. I have not confirmed which one works.

## Skips and limitations

- No test was skipped. The link test ran with a junction.
- Real Windows file locks are still untested, and only Windows was exercised.
