# Plan critic brief (D003, W-critic, new)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping (feature; unconfigured repository;
base 9028ca8 = PR #15 merged). Review once, independently.

Inputs (read in full): prompts/001.md (original request, the acceptance source), agents/002-planner-result.md
(finalized plan, by reference), questions/001.md (actual user answers: verify run executes committed
configured commands in one approved call; scrubbed output tails <=64 KiB per stream committed with raw
hashes; the recorder enforces the lightweight route).

Check the plan against the request and the actual code (tools/workflow/*.mjs, plugin/docs, plugin/skills,
tests/). In particular:
- Does every request requirement map to an acceptance criterion (lightweight default for task, bug AND
  follow-up; bug root cause + failing regression; full opt-in command; recorded route/escalation reason;
  batched selection/execution/timing/evidence/validation; PR #15 routes and device scope; one exact-head
  CI wait operation; concise summaries with evidence links; audit preservation incl. token metrics;
  interruption/retry without duplicates or rerunning valid checks; review/CI/manual gates preserved;
  replay comparison of coordinator tool calls, dispatches, verification invocations; user guide)?
- Are the interfaces implementable against the real code (task-record validation/envelope, withTaskLock,
  verification.mjs select/check/v2 evidence, device-scope, ci-readiness bundle and ci_state, static
  process-spawn guard, packaging lists, audit-report token export)?
- Safety: command execution boundary, output scrubbing in a public repo, Windows shells, gh write
  calls impossible, background lifetime, lock semantics, backward compatibility with older runtimes and
  byte-identical rendering for historical tasks.
- Is the lightweight enforcement rule coherent with follow-ups (per-scope routes), the bug workflow
  (investigator + one test-writer), replacements, and repair rounds? Is anything over-scoped for one PR?
- Is the ownership split truly disjoint and the replay credible and deterministic?

Return prioritized, actionable findings (blocker / major / minor), each with evidence (file:line) and a
concrete correction. Do not implement and do not repeat the whole investigation. Write no files.
