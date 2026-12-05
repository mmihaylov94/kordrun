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

## Follow-up session 2 (prompts/002.md)

### User decisions

- **U-02 (2026-12-05).** The user authorized a bounded follow-up on the existing branch and PR #3: fix three
  findings, correct the PR description, refresh metrics, commit, push and verify CI; do not merge
  ([prompts/002.md](prompts/002.md)). No clarification question was asked in session 2.

### Coordinator decisions

- **C-11.** Resume the existing task (runtime resume exit 0), save the request as prompts/002.md and bind session
  `077cfc3c-…`. The changed installed runtime artifact is appended as session evidence
  ([evidence/011](evidence/011-session-2-entry.md)); task.json is not rewritten.
- **C-12.** Session-1 worker runtimes cannot be resumed from this conversation; session-2 assignments are
  `replacement` dispatches of the same logical workers with that reason. Within session 2, the same runtime is
  resumed (D020 resumed D019's critic after its turn limit).
- **C-13.** Agent reports arrive with `<`/`>` escaped as HTML entities by the notification transport; saved
  result files decode those entities back to the characters the agent wrote and change nothing else.
- **C-14.** Plan revision 4 critique: F-1…F-8 accepted (F-2 option a; F-6 as a documented limitation); see
  [reviews/004-followup-plan-dispositions.md](reviews/004-followup-plan-dispositions.md). Planner not resumed:
  corrections are precise and do not change ownership.
- **C-15.** Test writer before implementer (sequential) so each regression is observed failing on the unfixed
  loader; this is the reason the two writers do not overlap in session 2.
- **C-16.** The single implementer-run failure (FU-AC-8 case `origin/bad..ref`) is a test-input defect: the
  pre-existing `BRANCH_PATTERN` shape check rejects `..` before git is asked, so the settled
  "rejected by git check-ref-format" text cannot apply. The interface stands (no new routing of `..` values);
  the same test writer replaces the input with `origin/feat.` (git exit 1, verified by the coordinator).
  Raw implementer run: [evidence/013](evidence/013-fu-implementer-run.log).
- **C-17.** Code review D024: no blocker or major. R-1, R-2, R-3 accepted, R-4 deferred, git check-ignore note recorded
  as a limitation; see [reviews/005-followup-code-review-dispositions.md](reviews/005-followup-code-review-dispositions.md).
  The coordinator applied the docs draft (D025, edits 1–5 verbatim) to docs/CONFIG_LOADER.md. Session-2 repair
  round 1 changes documentation and evidence only.
- **C-18.** Per the request, the single full `npm run check` runs once implementation, tests and documentation are
  stable (after the docs apply), not in parallel with the first review; the reviewer receives its actual result
  in the targeted re-review.
- **C-19.** Re-review D026 closed the gate; R-5/R-6 wording nits declined so the committed content equals the
  checked and reviewed snapshot (`62763aad…`). Committed RED/implementer logs have the local checkout path in
  stack traces redacted to `<repo>` (public repository); recorded in evidence/012-fu-red.md.
- **C-20.** Delivery in two commits, as in session 1: the follow-up commit (code, tests, docs, audit through
  local-complete), then one audit closure commit with the observed CI of the follow-up head and the refreshed
  metrics. Final-head CI and readiness are reported only in the PR body, ending the audit/CI cycle.
