Round 2 is done: all three items are fixed, and the legacy suite and both smoke runs pass.

## Changes
- **n1** (`project-context.mjs`, `failureOutput`): in existing-remote mode the recovery text now carries the same conditional fallback as new mode:
  `  git branch -d <b>     (if git reports it unmerged: git update-ref -d refs/heads/<b> <baseCommit>)`
- **n2** (`plugin-runtime.mjs`): the comment now reads `// S11: safe summary from resolution.effective; no absolute root.`
- **Prune scope** (`project-context.mjs`, `validateInWorktree` cleanup): the order is still `git worktree remove` without `--force`, then delete the temporary directory. `git worktree prune` now runs only while `git worktree list --porcelain` still shows our temporary worktree, checked by a new helper, `worktreeListed`.
  - It compares against both the real path and the path as created, plus their resolved forms. Backslashes become `/`, trailing slashes are dropped, and on Windows the comparison ignores case.
  - If the listing itself fails, prune runs anyway, so our entry is still guaranteed to be gone afterwards.

Nothing else changed. My three files have no CR or literal BOM characters.

## Results
- `node --test tools/workflow/workflow.test.mjs`: 53 passed, 2 skipped, 0 failed.
- **Repair-round smoke script**: all checks passed. That includes a post-checkout hook running `exit 1` in the validation worktree, after which only the main worktree is listed.
- **First smoke script**: all checks passed. Its "hook leaves files behind" case needs the prune path. The worktree count returned to 1, so the path comparison matched git's listing on Windows; a wrong comparison would have left our entry listed.
- **Direct output check**: the existing-remote recovery text shows the new fallback line.
- **Temporary directories**: none left behind. The background run reported exit code 1 only because the final leftover count (`grep -c`) found 0 matches.

## Limitations
- When prune does run, it is repository-wide, because git has no per-entry prune. It can also remove other worktrees' entries that are already stale. It now runs only when our entry is still registered.
- The case where prune is skipped (our worktree was never registered) is not exercised; I found no way to trigger it in a temporary repository.
- Tested on Windows only.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
