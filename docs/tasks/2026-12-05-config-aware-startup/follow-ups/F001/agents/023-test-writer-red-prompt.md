# D023 — test writer (resume of W-tests) — F001 failing regressions first

Follow-up F001 of this task. Request: follow-ups/F001/prompt.md. Plan and settled design:
follow-ups/F001/plan.md (read "Design", "Fault injection" and "Acceptance").

Write these regressions in tests/config-runtime.test.mjs, with helpers in tests/runtime-fixtures.mjs.
You own only those two files. Use isolated temporary repositories only; never use the real
checkout's worktrees or the installed plugin.

1. **Fallback with an unrelated prunable worktree.**
   - Setup: create an unrelated linked worktree, delete its directory and confirm git lists it as
     prunable.
   - Trigger: force our targeted removal to fail. Use a real post-checkout hook that leaves an
     untracked file and exits 1 in linked worktrees, and/or the preload fault making
     `git worktree remove` fail.
   - Assert: the unrelated registration and its `.git/worktrees/<name>` metadata are byte-unchanged
     (compare files), and our temporary entry and directory are gone (or the start reports a
     cleanup failure with a narrowly scoped recovery).
   - It must exercise the fallback path. Prove this, for example by asserting the preload observed
     the failing remove call.
2. **Validation succeeds, then removal fails** (preload fault: EBUSY on rmSync of the
   `kordrun-validate-*` path, and/or a failing `git worktree remove`).
   - Assert: exit ≠ 0, the branch and HEAD are unchanged, no task directory and no records exist,
     the output names the cleanup failure with recovery commands, and no repository-wide
     `git worktree prune` command is printed.
   - Assert that the task tree has no absolute temporary path.
3. **Validation fails (an invalid target, or a failing post-checkout hook in the worktree) combined
   with a cleanup failure.** Assert that both the original diagnostic and the cleanup failure appear
   in the output, plus everything from item 2.
4. **Normal successful cleanup.** The temporary directory and parent are gone, `git worktree list`
   shows only the main worktree and `.git/worktrees` has no entry of ours.

Fault injection: a generated preload file loaded with `--import`, wrapping `fs.rmSync` and/or
`child_process.execFileSync`, followed by `module.syncBuiltinESMExports()`, and driven by an
environment variable that only the preload reads. Label these faults simulated in the test names.
The runtime CLI must be spawned with the preload. Add a small helper to runtime-fixtures.

Then, as the only runner, run your new tests against the **current, unfixed** code and record the
RED result. Items 1–3 are expected to fail and item 4 to pass. Run:
  node --test --test-name-pattern "F001" tests/config-runtime.test.mjs
(or name the tests so a pattern selects them). Do not change production code. Report the exact
command, every test's pass/fail with its failure message, and the helper design. Weakening a
requirement to make a test pass, or skipping a test, is not allowed.
