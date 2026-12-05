---
name: dayflow-bug
description: Diagnose a Dayflow bug, establish its root cause and preferably a failing regression before planning and implementing a minimal fix. Audit and deliver on a bug branch.
argument-hint: "[--branch bug/<name>] [--base <ref>] <bug report> | docs/tasks/<task-id>"
---

# Diagnose before fixing

Read AGENTS.md, docs/CLAUDE_WORKFLOW.md and docs/WORKFLOW_EXECUTION.md. Apply dayflow-task's
entry/continuity, compact handoff, same-task reuse, scheduling and audit rules
using workflow bug, the /dayflow-bug entrypoint and a bug/ branch. A new task needs a fresh conversation.
Use the same launcher with --workflow bug --no-launch for fresh extension sessions; pass --branch
when supplied. No branch means a new bug/YYYY-MM-DD-slug. Never silently reuse the current branch.
An existing record must be workflow bug (legacy records need an explicit recorded classification).
You coordinate; independent agents execute their assigned roles. No product fixes before the
confirmed diagnosis, RED evidence (or justified alternative) and fix plan in step 4. Record every
call/resume using task-record.mjs (docs/WORKFLOW_AUDIT_RECORDS.md); reuse actual IDs, not just the same role name. Recording timestamps come from the tool, not estimates.
After initialization, bind the actual session before delegation:
`node tools/workflow/agent-audit.mjs bind <task-dir> --session "${CLAUDE_SESSION_ID}"`.
Do the same when resuming in a new session. Do not invent an unavailable session ID or rebind one to
another task. Follow docs/AGENT_AUDIT.md and export the token/lifecycle snapshot before delivery;
missing telemetry stays unavailable. No dollars/credits or guessed totals.

1. **Triage:** save the exact report. Clarify only missing inputs needed to reproduce or determine
   intended behavior. Log actual questions/answers. Do not ask for a fix design yet.
2. **Investigate:** start dayflow-bug-investigator and retain its ID. Save the brief/result and diagnosis evidence.
   If NOT A BUG, report the discrepancy with the spec; do not turn it into an unauthorized feature.
   If BLOCKED, save a checkpoint with the reproduction gap. At most two targeted investigation
   rounds for one report, resuming the same investigator; missing evidence stops fix planning.
   Replacement agents do not reset this limit.
3. **Prove:** start dayflow-test-writer for a minimal failing regression on unfixed production
   code. Record its command, failing assertion, environment and content fingerprint. Have the
   same investigator resume to check that the failure confirms the diagnosed cause, not a setup problem.
   Prefer this RED test before any fix plan. If it cannot be automated, record why and concrete,
   repeatable alternative reproduction plus root-cause evidence. Automation difficulty does not
   waive diagnosis. Without confirmed cause and reproduction, stop here; no speculative fix.
4. **Plan:** only after CONFIRMED, write a short numbered fix plan: cause/evidence, affected files,
   smallest behavior change, regression and related checks, data/compatibility risks. Routine fixes
   use the coordinator's plan, not a separate planner/finalizer/critic cycle. If a fix requires a
   schema migration, destructive operation, architecture change or materially uncertain design,
   use one targeted plan critique and record its dispositions before implementation. Honor any
   user-requested approval; do not invent additional approval gates.
5. **Fix and prepare:** start dayflow-implementer, one by default. Keep the regression intact. Where
   useful, resume the test writer alongside it to prepare additional cases against settled interfaces
   in separately owned files. No tests run on changing code; no overlap with the original RED proof.
   Join writers and finish integrated tests before the verification wave.
6. **Verify, review and docs:** freeze non-audit writes and capture the fingerprint/content manifest/full diff/new files.
   In parallel resume the test writer to run the original regression GREEN plus scoped dayflow-test
   checks, start independent dayflow-code-reviewer, and start dayflow-docs-updater in READ ONLY draft
   mode. Use at most three active agents and one check runner. Join all results, then give actual
   checks to the same reviewer. Resume original owners for repairs and rerun affected checks/review,
   with at most two repair rounds. Consolidate doc feedback after the stable wave; the coordinator may apply an exact independently reviewed prose patch, otherwise resume the docs owner for substantive corrections. A reasoned no-doc-change result is valid. Review the manifest delta and retain prior passing behavior evidence for unrelated prose with a recorded reason; rerun only affected checks.
   A failed pre-fix test is useful evidence, never permission to deliver a still-failing change.

7. **Deliver:** invoke dayflow-commit and dayflow-ci on the recorded bug/ branch. A full workflow
   invocation authorizes verified commit/push/PR to main unless scope says otherwise. Reuse an open
   PR for this branch, never merge. Required final checks follow the same gates as feature work.

Keep diagnosis.md (append dated evidence, do not erase rejected hypotheses), numbered plans, exact
prompts/Q&A, agent briefs/results, decisions, verification, delivery and status in the task directory.
Checkpoint at phase/wave transitions, interruptions and delivery; each dispatch/result automatically updates the generated worker index. Save a new exact prompt/result
pair for each resumed message; the coordinator alone writes shared records. Record role model/effort requested and any known runtime
override; do not claim a resolved model or executed test that was not observed.

Apply WORKFLOW_EXECUTION.md design routing only for UI reports. Use its bounded critique if the risk exception requires one, select one scoped/full verification route per stable snapshot, and supply explicit remaining open_items in delivery. Preserve RED evidence and independent review while reducing repeated discovery and checks.
