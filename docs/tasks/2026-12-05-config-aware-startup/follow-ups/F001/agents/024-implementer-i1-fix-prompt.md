# D024 — implementer I1 (resume of W-impl-i1) — F001 cleanup fix

Same task, new follow-up F001. Request: follow-ups/F001/prompt.md. Settled design: follow-ups/F001/plan.md
("Design"). Failing regressions already exist (do not edit tests): follow-ups/F001/agents/023-test-writer-red-result.md
and evidence/001-red.md. You own tools/workflow/project-context.mjs, and tools/workflow/plugin-runtime.mjs only
if start needs a change for the combined error. Do not edit tests, docs or the audit.

## Changed facts since your round 2

- F1-1: the cleanup fallback in `validateInWorktree()` runs repository-wide `git worktree prune`, which deletes
  an unrelated prunable registration. The `worktreeListed` check does not limit what prune removes.
- F1-2: cleanup errors are swallowed in `finally`. A failed cleanup lets start switch and record the configuration
  (exit 0), leaving the directory and the registration behind.

## Required behaviour

1. **Ownership before destruction.** Identify only this invocation's administrative entry:
   - from `<worktree>/.git` (`gitdir: …`) when it exists;
   - otherwise from an exact `git worktree list --porcelain` match on our worktree path.

   Before removing anything except through `git worktree remove`, verify all three:
   - the entry's real path is a direct child of `<git rev-parse --git-common-dir>/worktrees`;
   - its `gitdir` file resolves to `<our worktree>/.git` (separator-, trailing-slash- and, on Windows,
     case-insensitive comparison, with and without realpath);
   - our worktree is inside our own `mkdtemp` parent.

   If ownership cannot be proven, do not delete the entry: report it as a leftover instead.
2. **Removal sequence.**
   1. Remove the files we wrote, as now.
   2. Run `git worktree remove --force <our worktree>`. `--force` is acceptable because the target is our own
      temporary worktree and hooks may leave files.
   3. Only if that fails, run the fallback: remove our worktree directory, then our single verified
      administrative directory. Never remove anything else under `.git/worktrees`.
   4. Remove the `mkdtemp` parent last.

   Remove `git worktree prune` and the prune-oriented `worktreeListed` usage entirely. There must be no
   repository-wide sweep.
3. **Verify, then fail loudly.** After cleanup, check that none of these remain:
   - our parent directory;
   - our worktree directory;
   - our registration in the porcelain listing;
   - our administrative directory.

   If anything remains, or a check itself fails, throw a cleanup error. It must:
   - be a startup failure (exit ≠ 0) raised before the switch, `applyTask` or `initializeTask`, so nothing
     is written and refs are not touched;
   - keep the original outcome diagnosable in the same message. A failed load returns `{ok:false}` rather
     than throwing, so capture the outcome first: the diagnostic lines of an invalid result, the scrubbed
     message of a thrown error (failed `worktree add`, failing hook, link on the task path), or a line saying
     validation succeeded;
   - name the failure clearly. The tests match roughly
     `/clean ?up|could not (?:remove|clean)|still (?:exists|registered|remains)/i`, so make the headline say,
     for example, "Could not clean up the temporary validation worktree"; check the tests for the exact
     expectations;
   - give narrowly scoped recovery commands. Exact local paths are allowed here only (a limited exception to
     "never printed"). Use, for example, `git worktree remove --force <exact worktree path>`; if the entry is
     still registered afterwards, remove only `<exact admin dir>` after checking that its gitdir file points
     to `<exact worktree path>/.git`; then delete `<exact parent>`. Never print `git worktree prune`. Say that
     nothing was checked out or recorded.

   Keep scrubbing the original-outcome part as now. Only the recovery section carries exact paths.
4. Do not change C1 ordering, ref handling, §5.2 text, resume or any other behaviour. The doc comment must stop
   claiming "always removed" and "never returned or printed"; describe the exception accurately.
5. Fault injection is test-only: the preload wraps `fs.rmSync`, `child_process.execFileSync` and `spawnSync`
   and calls `module.syncBuiltinESMExports()`. Keep using the named imports from `node:fs`/`node:child_process`
   (through `git` from start-task.mjs) so the wrappers apply. Add no environment switches to production code.

## Verification (scoped; you are the only runner until you report)

- `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs` (all must pass).
- `node --test tests/config-runtime.test.mjs`.
- `npm run validate`, if it is cheap.

Report: the diff summary, how ownership is proven, a sample of the cleanup-failure output (with paths
replaced by placeholders in your report), the check results and any limitations. Keep the report compact.
