# D027 — docs updater (resume of W-docs) — DRAFT, read-only — F001 cleanup wording

Same task, follow-up F001 (follow-ups/F001/prompt.md). Final behaviour is in tools/workflow/project-context.mjs
(`validateInWorktree`, `cleanUpValidation`, `cleanupError`) and is summarised in
follow-ups/F001/agents/024-implementer-i1-fix-result.md. Read the code to confirm it. Do not edit anything:
return an exact proposed patch (old → new text per file).

Behaviour to document:
- The temporary validation worktree is removed with `git worktree remove --force`. If that fails, only this
  invocation's own worktree directory and its single administrative entry are removed, and only after
  ownership is verified. There is no `git worktree prune` and no repository-wide sweep.
- If anything of ours remains, or cannot be checked, start fails before the switch: exit ≠ 0, nothing checked
  out, no task files, no records. The output keeps the original validation outcome and adds narrowly scoped
  recovery commands.
- The temporary path is scrubbed everywhere except in that cleanup-error output. That output is a limited
  exception: it prints the exact paths needed for recovery. They never enter task records or evidence.
- Real Windows file-lock behaviour is untested. The cleanup-failure tests use simulated faults.

Targets: find every claim that is now inaccurate, for example "always removed", "never printed", or a prune
fallback. Known locations: plugin/docs/WORKFLOW.md:67 and docs/WORKFLOW_CONFIG_CONTRACT.md:314. Also check:
- docs/USER_WORKFLOWS.md, docs/CONFIG_LOADER.md and docs/workflow-config/VALIDATION_CASES.md §18;
- plugin/README.md, plugin/docs/FOLLOW_UP.md and plugin/docs/AUDIT.md;
- README.md and docs/WORKFLOW_PLATFORM_ROADMAP.md.

Do not edit task audit files under docs/tasks/ (the coordinator appends corrections there). Keep the changes
minimal and accurate, and do not claim untested behaviour. Report the patch and the list of files with no
change needed.
