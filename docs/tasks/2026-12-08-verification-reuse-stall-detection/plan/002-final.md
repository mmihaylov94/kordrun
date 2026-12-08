# Plan revision 002 (final, by reference)

Finalized by reference to the draft [../agents/002-planner-result.md](../agents/002-planner-result.md): the user chose
the planner's recommended option for every question asked (see [../questions/001-design.md](../questions/001-design.md)),
so nothing material changed and the planner was not resumed.

Settled by the user:
- Q1: configuration schema v2 with optional `covers`, `expected_minutes`, `verification.neutral_paths`,
  `device_acceptance` and `progress.thresholds`; v1 still accepted and resolved unchanged.
- Q2: structured, validated `device` section in verification evidence.
- Q3: observed progress = task records, new progress/wait records, and task-bound collector tool events when the
  local store is available.

Coordinator decisions (not user answers): see [003-decisions.md](003-decisions.md).

Critic findings and their dispositions will be recorded in plan/004-critique-dispositions.md; a material correction
produces a new revision rather than an edit of this file.
