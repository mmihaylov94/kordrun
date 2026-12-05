# Decisions

User decisions and coordinator/agent decisions are recorded separately.

## User decisions

- **U-01 (2026-12-05).** Q1: edit only the schema `title` and root `$comment`; see [clarifications](clarifications.md).
- Scope, exclusions and delivery authorization come from the original request ([prompts/001.md](prompts/001.md)).

## Coordinator decisions

- **C-01.** Finalize the plan by reference (revision 2 in [plan.md](plan.md)) because the only answer
  selected the planner's recommendation; no planner resume needed.
- **C-02.** Accept planner D-n because the existing launcher already compares main/master/default
  case-insensitively (`tools/workflow/start-task.mjs:84-85`).
- **C-03.** Plan critique D002: all 21 findings accepted (F-8 narrowed); see
  [reviews/001-plan-dispositions.md](reviews/001-plan-dispositions.md). C-02 is superseded by the F-8
  disposition: case-insensitivity only for HEAD (contract) and main/master/default/remote-HEAD default
  (launcher `start-task.mjs:84-85`); prefixes and protected branches compare exactly.
- **C-04.** Resume the same planner (W-planner) for revision 3 because F-1…F-5 change the settled interface.
- **C-05.** Accept planner revision 3 attention points A-1…A-4 (see plan.md revision 3). Move the two
  schema annotation edits (D-u) to the implementer so the Q1 pin test (AC-20) passes before verification.
- **C-06.** Join: resume W-implementer (D007) for the single T-08 wording failure. Task-file
  `resolution.sources[].label` remains the bare repository path (contract §10 "path label"); diagnostics keep
  the `task:` prefix.
- **C-07 (audit deviation, self-reported).** The D009 report was first saved with its patch section
  abbreviated. Because that file was already hashed by the recorder, the verbatim patch sections 1–8 were
  added in agents/009-docs-result-patch.md; the draft CONFIG_LOADER.md body (section 9) is preserved only as
  the applied file plus any differences listed by the APPLY step. Not backfilled further.
- **C-08.** Code review D008/D010: all 16 findings accepted (F-14 partially, F-15 as documentation);
  repair round 1 per [reviews/002-code-review-dispositions.md](reviews/002-code-review-dispositions.md).
- **C-09.** Re-review D014 closes all round-1 findings. N-1…N-4 accepted and fixed in repair round 2 (final
  allowed round); see [reviews/003-rereview-dispositions.md](reviews/003-rereview-dispositions.md).
- **C-10.** Repair round 2 confirmed by D017: N-1…N-4 closed, no new defect; the implementation review gate is
  closed at snapshot `ff3a1ca3…` with local verification [evidence/009](evidence/009-local-verification-3.md).
  Remaining gate: hosted Linux/Windows CI (Node 22) on the PR head (AC-18), which also executes the
  symlink-loop and file-symlink tests skipped on this Windows host.
