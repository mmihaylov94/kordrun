# D025 report: F001 GREEN run

All three runs passed on the post-fix code, and I changed no production code. My test-only edits changed the snapshot from the frozen fingerprint `48345a8b...`, as the brief anticipated. I did not recompute the fingerprint, so the coordinator needs to refresh it.

## Test edits (all in `<repository root>/tests/config-runtime.test.mjs`, made before the single run)

1. **RT-08 rename and comment.** The test title now says "forced worktree removal" instead of "prune fallback". The comment now says the dirty temporary worktree is removed by `git worktree remove --force`. I kept every assertion.
2. **Regression 1, simulated test, assertions tightened.**
   - **Why:** the test previously accepted either a clean result or a start that reports a scoped recovery. After the fix, the fallback path must clean up completely.
   - **What it asserts now:** our own `.git/worktrees` entry is gone, no `kordrun-validate-*` directory is leaked, our registration is gone from `git worktree list`, and the output has no `git worktree prune`.
   - **What it already asserted:**
     - the log shows the failing `worktree remove`, so the fallback ran;
     - the unrelated stale entry still exists with byte-identical metadata;
     - no `prune` call appears in the log.

## Commands and counts

Each run's full output is saved under `<temporary path>`:

| Command | Result | Output file |
|---|---|---|
| `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs` | 8 tests, 8 pass, 0 fail, 0 skipped, exit 0 | `green-f001.txt` |
| `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs` | 124 tests, 124 pass, 0 fail, 0 skipped, exit 0 | `green-suites.txt` |
| `node --test tools/workflow/workflow.test.mjs` | 55 tests, 53 pass, 0 fail, 2 skipped, exit 0 | `green-workflow.txt` |

`tests/workflow.test.mjs` does not exist. `scripts.test` in `package.json` names `tools/workflow/workflow.test.mjs` as the suite covering start-task, so I ran that file instead. The exit codes are in `green-exit.txt`.

## Regressions 1–4: RED against GREEN

| Item | RED | GREEN |
|---|---|---|
| 1. Fallback with an unrelated prunable worktree: simulated failing-remove test | FAIL | PASS |
| 1. Same scenario with only the real post-checkout hook | FAIL | PASS |
| 2. Validation succeeds, then removal fails (simulated EBUSY plus failing remove) | FAIL | PASS |
| 2. EBUSY alone (simulated) | FAIL | PASS |
| 3. Failed validation combined with a cleanup failure (parent plus both subtests) | FAIL | PASS |
| 4. Normal cleanup | PASS | PASS |

Items 1–3 failed in the RED run and now pass. The behaviour change they check is the exit status, the cleanup-failure output, and the unrelated registration staying untouched.

## Simulated and real

- **Simulated, via the `--import` preload:**
  - EBUSY on `fs.rmSync` of `kordrun-validate-*`.
  - A failing `git worktree remove`, which forces the fallback path.
- **Real:** the post-checkout hook, which leaves an untracked file and exits 1 only in linked worktrees. The stale prunable worktree is also real, created by deleting a real linked worktree's directory.
- **Not simulated:** invalid-target validation and the normal cleanup case.

## Limitations

- Real Windows file locks are untested; EBUSY is injected.
- Only Windows was exercised, with no Linux or CI run.
- The brief's expected fingerprint no longer matches, because the test edits changed the content.
