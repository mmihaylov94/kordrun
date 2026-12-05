# D004 — planner (resume of W-planner) — finalize the plan

Finalize your draft (agents/001-planner-result.md) into the implementation plan. Inputs that
changed since your draft:

- User answers: clarifications.md (C1 = temporary detached worktree validation, no automatic ref
  rewinds; C2 = adopt configuration from the resume, no backfill).
- Critique: agents/003-critic-resume-result.md. Dispositions and agent choices: decisions.md
  (D-01 Q2-A with safeguards and Q4-A; D-02 accepts all findings, M4 as a named A-03 deferral,
  m1 removes the loader `task.record` API so config-loader.mjs stays unmodified).

Produce the complete final plan (revision 2), standalone, so implementers need not read the draft.
Keep it compact: goal, exclusions, acceptance criteria, code map deltas, start sequence (with the
worktree step: creation location outside the repo, never printed or recorded; finally-removal with
prune fallback; hook/filter side effects; presence check first; mode decided from target tree),
post-switch verification and the exact failure output, resume/bind/record sequences (B1 immutability
rule, m9 unmodified config, C2 adoption with adoptLegacy, L-04 text), record schema and settled
interfaces (include task-record `main(argv, cwd, {tasksRoot})`, no-op state/view branches, input
rejection; fingerprint safePath), coordinator summary (enforced/guidance/unmigrated, not-applied
profile differences, platform drift), packaging, ownership split (I1, I2, T1, docs list per m8),
verification (RT list updated for B1, B2, M1, M3, M5, m2, m6, m9; A-03 deferral), and any residual
risks. No new questions unless something is truly material.
