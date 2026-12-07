Plan critique brief (task 2026-12-06-step5-generalization-closeout; one critique pass)

Kordrun checkout: c:/Users/mmiha/Programming/kordrun (branch feat/2026-12-06-step5-generalization-closeout,
base 1a044c8). Task directory: docs/tasks/2026-12-06-step5-generalization-closeout/.

Read: prompts/001.md (the authoritative user request), clarifications.md (actual user answers),
agents/003-planner-resume-result.md (draft plan) and agents/004-planner-finalize-result.md (final
deltas; the final plan is the draft plus these deltas), and agents/002-dayflow-survey-result.md
(Dayflow facts). Dayflow PR worktree (read-only for you): c:/Users/mmiha/Programming/dayflow-kordrun-config.
Do NOT read or run git in c:/Users/mmiha/Programming/Dayflow.

Coordinator decision already taken (do not re-litigate unless it breaks a gate): no separate Dayflow
task audit; the user asked for one task audit, so the Dayflow PR links the Kordrun audit (the planner's
"linked Dayflow task record" default is rejected). The live configured startup/resume in Dayflow runs
in a disposable worktree with an isolated audit home.

Independently critique the final plan against the request and the actual code (tools/workflow/*.mjs,
tests/, plugin/, docs/). Focus on:
- items of the request or of step 5 that the checklist misses or closes without a real acceptance check;
- designs that contradict the contract (docs/WORKFLOW_CONFIG_CONTRACT.md), PR #9 decisions (section 15),
  AGENTS.md/CLAUDE.md gates, or the user's answers;
- interfaces that are not settled enough for parallel writers, ownership overlaps (two writers on one
  file), and sequencing hazards;
- capture duplication or store-split risks in the rename and in the Dayflow hook migration (including
  the user-level plugin hook firing in Dayflow checkouts that still have legacy hooks, and in-flight
  legacy /dayflow-* sessions);
- safety: anything that could touch the live collector/service, the real user audit store, real
  credentials, publish packages, or push from a throwaway worktree;
- verification gaps (Linux, Windows, relocated artifact, historical audits, configured/unconfigured,
  fixture vs live labelling).
Return prioritized, actionable findings (blocker / major / minor), each with evidence (file:line) and
a concrete fix. Do not rewrite the plan, do not implement, and do not repeat the investigation. Keep
it compact.
