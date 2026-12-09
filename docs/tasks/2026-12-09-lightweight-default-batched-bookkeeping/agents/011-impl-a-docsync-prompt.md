# Implementer A resume (D011, W-impl-a, resume): reconcile docs with slice B as implemented

Implementer B's actual result: agents/007-impl-b-result.md. Coordinator decisions: decisions/002-implementation-join.md.

In your owned docs only (plugin/docs/WORKFLOW.md, AUDIT.md, FOLLOW_UP.md, skills task/bug/follow-up/commit,
plugin/README.md, docs/USER_WORKFLOWS.md, README/AGENTS/CLAUDE, CONFIG_LOADER, WORKFLOW_CONFIG_CONTRACT, roadmap):
1. Make every statement about `verify run` and `ci wait` match B's implementation: output fields,
   statuses (recorded/resumed/already-verified; changed-during-run), exit-3 codes (shell-unavailable,
   failed-evidence-exists, base-branch-unknown, config-changed-unresolved, head-unavailable,
   gh-unavailable), ci wait outcomes (including --once pending, head-drift, invalid-bundle, precondition),
   withheld streams, shell labels, help text listing both commands. Read the code
   (tools/workflow/verify-run.mjs, ci-wait.mjs, process-runner.mjs, plugin-runtime.mjs help) rather than
   guessing; B's text in plugin/skills/test and ci SKILL.md is B's and is a useful reference.
2. J2: the two-step device flow reaches zero executions only when both calls pass the same --context file
   with tool versions (otherwise the route reports tools-unrecorded and reruns). State it wherever the flow
   is described.
3. J1: document in AUDIT.md that record writes take the task lock inside a git checkout (always through
   the runtime/CLI); direct API calls on a non-git directory write without the lock as before.
4. J5: document the Windows fail-closed withholding of residual drive paths as a limitation.
Run npm run validate. Report the changed statements briefly. No code changes.
