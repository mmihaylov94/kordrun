# Route escalation at scoping (coordinator decision)

The task started on the default lightweight route (prompts/001.md has no `--full` and no explicit
request for the full workflow). Before any dispatch the coordinator escalates to full because the
request itself already meets these triggers (WORKFLOW.md, Routes):

- `risk-audit`: "Keep the logical workflow role and actual agent identity visible in the existing
  audit, alongside the skill selection and what the worker reported applying" changes what dispatch
  and result records carry and how the recorder validates role names.
- `risk-config-contract`: "Let a project declare which local agents are eligible for specific roles or
  work" adds a project-level declaration (configuration contract or an equivalent project file).
- `scope-breadth`: three separable deliverables (skill selection, specialist agent routing,
  test-writer efficiency) plus a bounded replay need more than one implementer slice and a parallel
  test-writer slice.

Consequence: planner, critic, up to two implementers, a test writer, independent reviewer and docs
drafter are allowed under the usual caps (three active agents, two implementers).

Separate housekeeping decision: the untracked `evidence/ci/005/` folder of the PR #16 task
(2026-12-09-lightweight-default-batched-bookkeeping) is the final-head `ci wait` evidence for PR #16
(head ee436f4, observed after merge-ready). It was moved aside before `runtime start` and restored
unchanged afterwards (49 files), and is preserved by committing it unchanged in this task's PR, as PR
#14 did for step 8. It is not evidence for this task.
