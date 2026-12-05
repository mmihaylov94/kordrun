# D035 — docs updater (resume of W-docs) — APPLY the F001 doc corrections

Apply your D027 draft (follow-ups/F001/agents/027-docs-draft-result.md), edits 1–5, including the optional
CONFIG_LOADER and VALIDATION_CASES limitation notes. Adjust them to the final behaviour after repair round 1
(tools/workflow/project-context.mjs, frozen):
- Before any destructive step the temporary worktree path must be a real directory inside this run's temporary
  parent. If it is a link or lies outside, nothing is removed through it, start fails, and the recovery text
  says to remove only the link itself first.
- A failed ownership check fails start only when the fallback was needed or something of ours remains.
Keep it short; one clause on the link guard is enough where the cleanup is described. Edit only these files:
plugin/docs/WORKFLOW.md, docs/WORKFLOW_CONFIG_CONTRACT.md, docs/USER_WORKFLOWS.md, docs/CONFIG_LOADER.md and
docs/workflow-config/VALIDATION_CASES.md. Do not edit docs/tasks/. Report the files changed.
