Draft only. I edited nothing. I read `validateInWorktree`, `cleanUpValidation` and `cleanupError` in `tools/workflow/project-context.mjs` and the I1 result (`024-implementer-i1-fix-result.md`). Only the first three edits are required corrections.

## 1. `<repository root>/plugin/docs/WORKFLOW.md` (lines 66-68)

OLD:
```
is validated in a temporary detached worktree outside the repository (a full checkout that runs the
repository's post-checkout hook and filters). It is always removed and its path is never printed. A
hook or filter failure at that step refuses start with nothing checked out. A failure after the real
```
NEW:
```
is validated in a temporary detached worktree outside the repository (a full checkout that runs the
repository's post-checkout hook and filters). It is removed with `git worktree remove --force`. If
that fails, only this run's own worktree directory and its single administrative entry are removed,
and only after ownership is verified; there is no `git worktree prune` and no repository-wide sweep.
Its path is scrubbed from all output, task records and evidence, with one exception. If anything of
ours remains or cannot be checked, start fails before the switch (exit non-zero, nothing checked out,
no task files, no records). The output keeps the original validation outcome and prints the exact
paths with narrowly scoped recovery commands. A hook or filter failure at that step refuses start
with nothing checked out. A failure after the real
```

## 2. `<repository root>/docs/WORKFLOW_CONFIG_CONTRACT.md` (§15, line 314, first sentence only)

OLD:
```
validated in a temporary detached worktree outside the repository, which is always removed (`git worktree prune` as fallback) and never printed. The loader is unmodified.
```
NEW:
```
validated in a temporary detached worktree outside the repository. It is removed with `git worktree remove --force`; if that fails, only this run's own worktree directory and its single administrative entry are removed, after ownership is verified. There is no `git worktree prune` and no repository-wide sweep. The temporary path is scrubbed everywhere except in the cleanup-error output, which prints the exact paths needed for manual recovery and never reaches task records or evidence. If anything of ours remains or cannot be checked, start fails before the switch with nothing checked out, no task files and no records. The loader is unmodified.
```

## 3. `<repository root>/docs/USER_WORKFLOWS.md` (lines 97-102)

OLD:
```
  hook and filters; a failure there refuses start with nothing checked out). It also refuses a base
```
NEW:
```
  hook and filters; a failure there refuses start with nothing checked out). The worktree is removed
  by this run alone, with no `git worktree prune`; if its cleanup fails or cannot be checked, start
  fails before the switch and prints the exact paths and scoped recovery commands. It also refuses a base
```

## 4. `<repository root>/docs/CONFIG_LOADER.md` (line 117, optional but recommended)

OLD:
```
A hook or filter failure at that step refuses start with nothing checked out; a failure during the real switch prints the "stopped after switching" output.
```
NEW:
```
A hook or filter failure at that step refuses start with nothing checked out. The worktree is removed with `git worktree remove --force`; on failure only this run's own directory and administrative entry are removed, after ownership is verified (no `git worktree prune`). If anything remains or cannot be checked, start fails before the switch with no task files or records, and the output shows the exact paths needed for recovery. A failure during the real switch prints the "stopped after switching" output.
```

Also add to Known limitations, after the Schema title bullet:
```
- **Cleanup under Windows file locks.** The cleanup-failure paths of the temporary validation worktree are tested with simulated faults only; real Windows file-lock behaviour is untested.
```
For that insertion, OLD is the `- **Schema title.** ... carry the status.` bullet and NEW is that bullet plus the new line.

## 5. `<repository root>/docs/workflow-config/VALIDATION_CASES.md` (§18, after the existing "Limitation:" line, optional)

OLD:
```
Only invalid-target cases reach the worktree diagnostics.
```
NEW:
```
Only invalid-target cases reach the worktree diagnostics.

Limitation: the F001 cleanup-failure tests (`tests/config-runtime.test.mjs`) use simulated faults. Real Windows file-lock behaviour of the temporary worktree cleanup is untested.
```

## Files that need no change
- `<repository root>/README.md`
- `<repository root>/AGENTS.md`
- `<repository root>/CLAUDE.md`
- `<repository root>/plugin/README.md`
- `<repository root>/plugin/docs/FOLLOW_UP.md`
- `<repository root>/plugin/docs/AUDIT.md`
- `<repository root>/docs/WORKFLOW_PLATFORM_ROADMAP.md`. Line 44 mentions the temporary worktree only generically and makes no removal or print claim.
- `<repository root>/docs/WORKFLOW_AUDIT_RECORDS.md`
- The three `plugin\skills\*\SKILL.md` files

## Notes
- Edits 1 to 3 touch the plugin artifact digest through `plugin/docs/WORKFLOW.md`. The rest are docs outside the artifact.
- "Scrubbed from task records and evidence" holds because nothing is written when start fails before the switch, as stated in the I1 result.
- Real Windows file-lock behaviour is not claimed. The tests simulate the faults, and all runs were on Windows only. I make no Linux or CI claim.
- I did not edit the task audit files under `docs/tasks/`.
