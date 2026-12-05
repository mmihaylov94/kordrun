# D010 — code reviewer (new) — independent review of the frozen snapshot

Task: docs/tasks/2026-12-05-config-aware-startup (branch feat/2026-12-05-config-aware-startup,
base origin/main 7f7f36a). Snapshot: working tree with manifest evidence/001-content.json
(fingerprint 7eacc0ebd95269202bdf7636a4ea1287f77a4068910224ed752444042e2bfbdb). Non-audit files are
frozen while you review.

Role: kordrun:code-reviewer, read-only. Review the complete diff (`git diff` against 7f7f36a plus the
new files tools/workflow/project-context.mjs, tests/config-runtime.test.mjs,
tests/runtime-fixtures.mjs) against:
- the request prompts/001.md (required behavior 1–4, scope boundaries, verification list);
- the final plan agents/004-planner-resume-result.md, user answers clarifications.md, decisions.md
  (D-01, D-02, D-03);
- docs/WORKFLOW_CONFIG_CONTRACT.md §4, §6, §10 and the loader rules in docs/CONFIG_LOADER.md.
Implementer reports (for claims to verify, not to trust): agents/005-implementer-i2-result.md,
agents/006-implementer-i1-result.md (note its deviations 1–5). Test-runner report:
agents/009-test-writer-continue-result.md.

Focus: safety of start (ordering before mutation, temporary worktree location/cleanup/path
scrubbing, no stash/reset/force/automatic rewind, recovery text correctness), resume/bind/record
refusals (B1 immutability, m9, C2 adoption, L-04, configured task never becomes unconfigured),
record integrity (append-only, evidence hashing, reserved type, state no-op, views), redaction (no
absolute paths/machine values in audit files or printed summaries; summary from
resolution.effective), hook fail-soft behavior and cost, fingerprint/report/bind custom roots,
legacy compatibility (workflow.test.mjs unchanged, legacy startTask bytes), packaging (allowlist,
digest coverage, determinism, installed artifact self-contained), and test meaningfulness (do the
tests actually assert the behavior they name; any weakened assertions).

The full `npm run check` is running concurrently; the coordinator will give you its actual result
before your gate closes. Return prioritized findings (blocker / major / minor) with file:line
evidence and a concrete fix, plus an explicit list of what you verified and found correct.
