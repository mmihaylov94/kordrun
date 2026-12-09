# Independent review (D044, W-reviewer, resume): follow-up F001 snapshot 1

Review the uncommitted diff against HEAD 16fdc9a (`git diff` plus the new files scripts/test-shards.mjs and
tests/verify-run-race.test.mjs), excluding docs/tasks/. Plan and acceptance: follow-ups/F001/plan.md (F1 to F7). Worker
results: follow-ups/F001/agents/037, 038, 040, 041 (+039 partial), 042. Baseline timings: follow-ups/F001/evidence/001.
The check runner (D043) runs the checks on the same snapshot (fingerprint 2b24998d…) in parallel; do not run checks.

Check in particular:
- F1: the lock really makes recheck + active-run check + claim atomic across processes; release on every path; stale
  lock recovery cannot let two holders in (W-impl-b reports a remaining put-back window with a third creator: judge it);
  the test-only hold is inert without the variable, cannot widen what runs, and sits inside the lock; interrupted-run
  recovery and already-verified reuse unchanged; the new task-file helpers refuse links and paths outside the task.
- F3: 'unknown' never treated as stopped; no path where a listing failure lets a second run start; the refusal writes nothing.
- F4 to F6: behavior, compatibility (nothing previously accepted is refused except the intended relative-PATH and
  WSL-target cases), the F5 comment matches the recorded observation.
- F2: claims cannot collide across processes; stale-claim takeover; release; tests keep their signatures.
- F7: the Windows aggregate check cannot pass when a shard fails, is cancelled, skipped or missing, or when coverage is
  incomplete or duplicated; the shard --check runs on Linux; validation and both packaging steps still run on both
  platforms; triggers and required names unchanged; action pins by full SHA; behavior of `if: always()` on cancellation.
- Docs: WORKFLOW.md, AUDIT.md, USER_WORKFLOWS.md, test SKILL.md, CI.md and AGENTS.md describe the delivered behavior only.
Return prioritized findings (blocker/major/minor/nit) with file:line evidence and a gate verdict conditional on D043.
