# D023 report: F001 failing regressions (RED)

I changed no production code. The RED run matches the expectation: items 1–3 fail and item 4 passes. All tests ran against the current, unfixed `validateInWorktree()`.

## Command

Run from `<repository root>`:

```
node --test --test-name-pattern "F001" tests/config-runtime.test.mjs
```

Result: 8 tests (counting subtests), 1 pass, 7 fail, 0 skipped, 0 cancelled. The full output is in `<coordinator scratch>/red2.txt`.

## Per-test results

| Item | Test | Result | Failure message |
|---|---|---|---|
| 1 | F001 (simulated failing targeted removal) the fallback leaves an unrelated prunable worktree untouched | FAIL | `AssertionError: the unrelated administrative entry still exists` (actual false, expected true). The log first confirmed the failing `worktree remove`, so the fallback path ran. |
| 1 | F001 (real hook) a failing hook that leaves an untracked file does not make cleanup prune an unrelated worktree | FAIL | `AssertionError: the unrelated administrative entry still exists`. The real post-checkout hook made removal fail, and the unrelated `.git/worktrees/<name>` entry was then pruned. |
| 2 | F001 (simulated) validation succeeds, then removal fails: start stops before the switch with a scoped recovery | FAIL | `runtime start f001-removal ... unexpectedly succeeded`. It exited 0 with `configuration.status: "recorded"` and a task path and record under `work/audit/...`, although the injected removal failed. |
| 2 | F001 (simulated) EBUSY on the temporary directory alone is a startup failure, not a recorded success | FAIL | `runtime start f001-ebusy ... unexpectedly succeeded`, with the same recorded status. The injected EBUSY on `rmSync` of `kordrun-validate-*` was swallowed. |
| 3 | F001 (simulated) a failed validation combined with a failed cleanup reports both failures (parent) | FAIL | Aggregate of the two subtests below. |
| 3 | subtest: invalid target configuration | FAIL | `the output names the cleanup failure`. The original validation diagnostic is printed, but nothing names the cleanup failure. |
| 3 | subtest: failing post-checkout hook in the validation worktree | FAIL | `the output names the cleanup failure`. Same pattern. |
| 4 | F001 normal cleanup removes the temporary directory, its parent and our worktree registration | PASS | None. The temp dir and parent are gone, `git worktree list` shows only the main worktree, and `.git/worktrees` has none of our entries. |

In the first RED run I asserted "no repository-wide `git worktree prune`" first, so items 1 and 1b failed with `no repository-wide git worktree prune was run`. That message hid the actual harm. I reordered the assertions so they now check that the unrelated registration still exists and that its metadata files are byte-identical. The prune check comes after those. The RED message now shows the real damage.

## Helper design

**`tests/runtime-fixtures.mjs`**
- `project.run(args, { cwd, env, input, runtime, nodeArgs = [] })` now spawns `node ...nodeArgs runtime ...args`. Existing callers are unaffected.
- `project.faults({ rmEbusy = false, failWorktreeRemove = false })` writes a generated preload file into the test's temp area. It returns `{ nodeArgs: ['--import', <file URL>], env: { KORDRUN_TEST_FAULT: <JSON>, KORDRUN_TEST_FAULT_LOG: <log file> }, log() }`.
- Only the preload reads the two environment variables, and the production code never does.
- `log()` returns the preload's JSONL call log. Tests use it to prove the fallback ran, by checking that the failing `worktree remove` was observed. They also use it to prove no `worktree prune` was issued.
- `project.adminEntries()` returns the sorted names under `.git/worktrees`.
- The preload (the `FAULT_PRELOAD` template at the end of the file) wraps three calls, then calls `module.syncBuiltinESMExports()` so the runtime's named ESM imports see the wrappers:
  - `fs.rmSync`: for recursive removals of paths containing `kordrun-validate-`, it logs the call and throws an `EBUSY` error when `rmEbusy` is set.
  - `child_process.execFileSync`: for `git ... worktree ...` calls, it logs the arguments. With `failWorktreeRemove`, `worktree remove` is logged as `{failed: true, simulated: true}` and throws with stderr `fatal: simulated git worktree remove failure`.
  - `child_process.spawnSync`: the same behaviour, returning status 1 instead of throwing.

**`tests/config-runtime.test.mjs`**
- Tests that use fault injection have "simulated" in their names. The two "real hook" tests use an actual post-checkout hook that leaves an untracked file and exits 1 in linked worktrees.
- `assertWorkingTreeFree(p, needles)` checks the working tree for needles, skipping `.git/`. This is how I assert that no absolute temp path appears in the task tree.
- `assertCleanupFailureStopped(p, before, result, { originalFailure })` asserts:
  - exit is not 0;
  - branch and HEAD are unchanged and there is no switch;
  - there is no task directory and no records;
  - the output names the cleanup failure and gives recovery commands scoped to our temp path and entry;
  - no `git worktree prune` is printed;
  - the original failure also appears when one is given.
- The item 1 tests create an unrelated linked worktree, delete its directory and confirm git lists it as prunable. They snapshot its `.git/worktrees/<name>` files before the run. After the run they check the log, that the entry still exists, that the metadata is byte-equal, and that no `prune` appears in the log.
- The item 4 test uses a private TMPDIR, so any leaked `kordrun-validate-*` directory or parent is detected.

## Limits

- Real Windows file locks, Linux and CI are untested. The EBUSY and failing-remove cases are simulated except for the real-hook test.
- I did not test the branch where the fallback is skipped, because the unfixed code has no such branch.
- This run gives RED evidence only. I have not done a GREEN run.

## Files

- `<repository root>/tests/config-runtime.test.mjs`
- `<repository root>/tests/runtime-fixtures.mjs`

---
Coordinator note: local paths in this result were replaced with placeholders before recording. The redacted run output is follow-ups/F001/evidence/001-red.log.
