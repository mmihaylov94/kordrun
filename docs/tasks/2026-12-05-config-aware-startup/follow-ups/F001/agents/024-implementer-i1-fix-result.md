F001 is fixed: the temporary-worktree cleanup now removes only what this start created, with no `git worktree prune`. A failed cleanup now stops start before the switch with a non-zero exit. All 8 F001 regressions and the full `config-runtime` suite pass.

**Diff summary.** Only `tools/workflow/project-context.mjs` changed; `plugin-runtime.mjs` needed nothing, because the cleanup error is thrown from `validateInWorktree` before the switch, `applyTask` or `initializeTask`.
- `validateInWorktree` first captures the validation outcome (the result, or the scrubbed thrown error), then cleans up, then verifies what is left.
- New helpers: `ownedAdminEntry`, `cleanUpValidation`, `cleanupError`, `registered`, `gitdirTarget`, `pathKeys`.
- The old `worktreeListed` helper and the `git worktree prune` call are gone. No prune command appears in the runtime.
- Removal order:
  1. Delete the files we wrote.
  2. Run `git worktree remove --force <our worktree>`.
  3. Only if that fails: delete our worktree directory, and then, only once that directory is gone, our single verified admin directory.
  4. Delete the `mkdtemp` parent last.
- Afterwards it checks for the parent, the worktree directory, our registration in `git worktree list --porcelain`, and our admin directory. If anything remains, or a check itself fails, it throws the cleanup error.
- The doc comment no longer claims "always removed" or "never printed"; it describes the cleanup-error exception.

**How ownership is proven.** This check only reads; nothing is deleted while it runs.
- **Finding the entry:** from the `gitdir:` line in `<worktree>/.git`. If that file is missing but the porcelain listing shows our exact worktree path, each `<common-dir>/worktrees/*/gitdir` is read and only an exact match counts.
- **The entry must pass all three checks:**
  - its real path is a direct child of `<git rev-parse --git-common-dir>/worktrees`, and it is not a link;
  - its `gitdir` file resolves to `<our worktree>/.git`, compared with and without real paths, ignoring separators and trailing slashes, and ignoring case on Windows;
  - our worktree is lexically a child of our `mkdtemp` parent and, when it exists, also by real path.
- **If ownership is not proven:** the entry is never deleted. It is listed as "administrative entry (ownership not proven; not removed)".

**Sample cleanup-failure output** (simulated EBUSY plus a failing `worktree remove`):
```
Could not clean up the temporary validation worktree; startup stopped before switching. Nothing was checked out or recorded.
Validation outcome: the target configuration validated successfully.
Still remains (exact local paths are shown only here, for recovery):
  temporary directory: <temp>\kordrun-validate-<id>
  temporary worktree: <temp>\kordrun-validate-<id>\w
  worktree registration: <temp>\kordrun-validate-<id>\w
  administrative entry: <repo>\.git\worktrees\w
Recover manually, touching only these paths (do not run a repository-wide prune):
  git worktree remove --force "<temp>\kordrun-validate-<id>\w"   (only while git worktree list still shows it)
  if git still lists that worktree: check that "<repo>\.git\worktrees\w\gitdir" points to "<temp>\kordrun-validate-<id>\w\.git", then delete only the directory "<repo>\.git\worktrees\w"
  finally delete the directory "<temp>\kordrun-validate-<id>"
```
When validation fails as well, the outcome line becomes either the configuration's diagnostics (under "rejects this task") or the scrubbed error, such as "Could not create the temporary validation worktree… (git exited with status 1…)". Only the recovery section shows exact paths. It goes to stderr and is never written into task records or evidence, because nothing is written at all.

**Checks**
- `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs`: 8 of 8 pass.
- `node --test tests/config-runtime.test.mjs`: 94 of 94 pass.
- `npm run validate`: passes.

**Limitations**
- The EBUSY and failing-remove cases are simulated through the test preload. Real Windows file locks have not been tested, and all runs were on Windows only.
- The recovery commands are shown in full even when only the parent directory remains. The remove line is marked "only while git worktree list still shows it", because the tests expect it in every cleanup error.
- If our entry's ownership cannot be proven, the user has to remove it by hand following the printed check.

Files:
- `<repo>/tools/workflow/project-context.mjs`
