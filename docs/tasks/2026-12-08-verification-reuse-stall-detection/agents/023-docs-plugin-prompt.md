# D023 — kordrun:docs-updater (W-docs-plugin), APPLY mode, mode new

Task `docs/tasks/2026-12-08-verification-reuse-stall-detection`, worktree `c:\Users\mmiha\Programming\kordrun-verification`.
APPLY mode: edit only the files listed here. Another docs worker (W-docs) edits `docs/USER_WORKFLOWS.md`, README,
AGENTS, CLAUDE, the roadmap and the config docs in parallel; do not touch those.

Source of the changes: the docs draft `agents/017-docs-draft-result.md` item 3 (one line per file, including the test
risks it found) and the behavior delivered (plan `agents/005-planner-revision-result.md` §5–§6 as amended by
`plan/006-decisions.md` C6–C11 and `plan/007-review-dispositions-r1.md`). Notable: C11 `device.expansion-unverifiable`,
`device.scope-needs-case`, CI readiness device reasons including `device-unknown-status`, progress records only at
phase changes and wait start/end, usage-limit pauses declarable after the fact, no process control, minimum runtime
and upgrade order (older runtimes cannot read tasks with progress records).

Your files:
- `plugin/docs/AUDIT.md`, `plugin/docs/WORKFLOW.md`, `plugin/docs/FOLLOW_UP.md`
- `plugin/skills/test/SKILL.md`, `plugin/skills/follow-up/SKILL.md`, `plugin/skills/task/SKILL.md`,
  `plugin/skills/bug/SKILL.md`, `plugin/skills/ci/SKILL.md`
- `docs/WORKFLOW_AUDIT_RECORDS.md` (the project's audit-records doc: add the `progress` and `progress-state` record
  types briefly, consistent with `plugin/docs/AUDIT.md`)

Constraints: keep the phrases `runtime override`/`override <task` and `local-commit`/`local commit` in the task and
bug skills (OV-20 in `tests/override-runtime.test.mjs`); append rather than restructure; document only delivered
behavior, fixture-tested, no live acceptance. Budget turns: one large edit per file, read only the section you edit.
Do not run tests. Report files changed and anything you could not confirm in code.
