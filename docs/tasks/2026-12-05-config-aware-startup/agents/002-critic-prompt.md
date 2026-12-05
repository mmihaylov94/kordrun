# D002 — plan critic (new) — one independent critique

Task: docs/tasks/2026-12-05-config-aware-startup (feature, branch feat/2026-12-05-config-aware-startup,
base origin/main 7f7f36a). Request: prompts/001.md (authoritative). Plan draft under review:
agents/001-planner-result.md (read it in full).

Role: kordrun:plan-critic, read-only. Critique once against the request and the actual code
(tools/workflow/*.mjs, scripts/plugin-package.mjs, tests/*.mjs, plugin/**, docs named in the
request). Do not re-plan from scratch and do not implement.

## Open questions (do not decide; flag only if a choice changes your findings)

The coordinator is asking the user two questions in parallel:
- Q1 historical bootstrap task resumed after the repo adds kordrun.config.json (plan §9 Q1).
- Q3 configuration difference between checkout and selected base/branch (plan §9 Q3). Options
  under consideration: (A) the plan's switch-then-validate with automatic lossless ref restoration;
  (B) validate the target configuration in a temporary detached worktree before switching, no
  automatic ref rewinds, a post-switch failure leaves no task files and prints the exact state and
  manual cleanup; (C) refuse any difference before mutation.
The coordinator intends to accept plan Q2 option A (configured_* from latest recorded
configured_profiles) and Q4 option A (scratch_dir for prompts/inputs, store stays .dayflow) as
agent choices; challenge these if the code or contract contradicts them.

## Focus

- Gaps against the request's required behavior and verification list (each bullet).
- Contract fidelity: §4 launch-argument evidence, §6 cross-field rules, §10 lifecycle/record
  contents/"configuration not recorded"/task-root move text, VALIDATION_CASES L-01–L-06,
  A-01–A-07, AT-06.
- Safety: ordering before mutation, failure recovery, no stash/reset/force, occupied worktree,
  redaction (no absolute paths/machine values in audit files or stdout that is saved).
- Correctness of interfaces: the proposed loader `task.record` option, task-record changes
  (immutability, hash verification, reserved record type), fingerprint exclusion, audit-report and
  bindTask with custom roots, hook path, packaging layout (loader asset URLs, package.json version
  metadata, determinism), existing tests that must change versus must stay unchanged.
- Scope creep or unnecessary complexity; parallel ownership conflicts.

Return prioritized findings (blocker / major / minor), each with evidence (file:line or doc section)
and a concrete correction. Keep it compact.
