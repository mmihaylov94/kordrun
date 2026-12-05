I applied all five F001 doc edits, including the optional CONFIG_LOADER and VALIDATION_CASES limitation notes. I did not touch anything under `docs/tasks/`, and I did not re-read `project-context.mjs` or run any tests. The text follows your D035 prompt.

Files changed:
- `<repository root>/plugin/docs/WORKFLOW.md`
- `<repository root>/docs/WORKFLOW_CONFIG_CONTRACT.md` (§15 "Target validation")
- `<repository root>/docs/USER_WORKFLOWS.md`
- `<repository root>/docs/CONFIG_LOADER.md` (the `start` bullet, plus a new Known limitations bullet)
- `<repository root>/docs/workflow-config/VALIDATION_CASES.md` (§18)

What the docs now say:
- The temporary worktree is removed with `git worktree remove --force`.
- If that fails, only this run's own directory and its single administrative entry are removed. That happens only after ownership is verified and the path is confirmed to be a real directory inside this run's temporary parent.
- Nothing is removed through a link.
- There is no `git worktree prune` and no repository-wide sweep.
- If anything of ours remains or cannot be checked, start fails before the switch. It leaves nothing checked out, no task files and no records. The output prints the exact paths and scoped recovery commands. For a link, `WORKFLOW.md` says to remove only the link itself first.
- Real Windows file-lock behaviour is untested; the cleanup-failure tests use simulated faults.

I did not document the rule that a failed ownership check fails start only when the fallback was needed or something of ours remains. The docs say start fails if anything remains or cannot be checked. Say if you want that finer rule spelled out.

The edit to `plugin/docs/WORKFLOW.md` changes the plugin artifact digest. It is prose only, so it still needs the manifest comparison and review gate.
