---
name: ci
user-invocable: false
description: Verify all applicable GitHub checks for the exact project PR head, distinguish no CI from missing evidence, and mark an authorized PR ready only after its gates pass.
---

# Exact-commit CI check

Read .github/workflows if present and the PR's changed paths. Check the configured base-branch rules
when accessible. Do not create CI or weaken rules as a side effect. Local checks precede commit via
kordrun:test; this skill verifies remote results after a push.

1. Capture git rev-parse HEAD and gh pr view <pr> --json headRefOid,baseRefName,isDraft,url,statusCheckRollup.
   Confirm PR head equals the intended local commit and base matches task.json's default_branch. On mismatch, resolve the source
   of the newer head; do not overwrite it or certify an older commit.
2. Inspect gh pr checks <pr> --json name,state,bucket,link,event,workflow.
   Also inspect gh run list --commit <sha> --json databaseId,headSha,status,conclusion,workflowName,event,url
   for workflows applicable to this change; inspect details for queued jobs or ambiguous results.
   Include external check/status results from the PR rollup, not just GitHub Actions.
3. All applicable checks must succeed. Pending/queued/in-progress stays pending. Failure, cancellation,
   timeout and action-required block readiness. A skipped/neutral job is acceptable only if its
   condition deliberately excludes this change and no required gate is unmet; record why.
   Missing expected jobs, permission/API errors and an empty rollup with configured CI are UNVERIFIED.
   They are not "no CI". For a missing expected run, inspect triggers/path filters and report it.
   If applicable CI only starts on ready_for_review or excludes draft PRs, record that trigger
   dependency and ask for a bounded decision: change the CI trigger, or authorize marking ready
   solely to start verification. Do not silently relax the gate. If authorized, verify that head
   after the transition and return to draft on failure; never report completion before it passes.
4. If there are no configured workflows, no external/required checks and access is sufficient, record
   "No CI configured", not "CI passed". Continue using the local verification gates. If branch rules
   cannot be inspected and required status cannot be established, leave draft and explain the gap.
5. Poll in bounded intervals and keep the user informed. After 15 minutes without completion,
   checkpoint the pending run links and leave draft; do not spin or launch more agents. Continuing this
   same task later rechecks the head. Any new commit invalidates the previous remote result.
6. Readiness covers the entire PR, not only the newest task. On a reused branch, read the relevant
   earlier task records and PR review: carry forward any still-applicable pending manual acceptance
   and unresolved blockers. Reuse earlier checks only when their evidence is still valid for the
   current content; rerun affected checks after changes, not every unrelated check. A new task's
   green checks do not clear older outstanding gates. Record which gates were satisfied, superseded
   with evidence, or remain open. When all applicable PR checks and acceptance are satisfied, re-fetch headRefOid,
   then gh pr ready <pr>. If it changed, re-evaluate. Never enable auto-merge or merge the PR.

Include explicit remaining open_items (including [] when none) in each delivery record, based on evidence rather than automatically clearing gates. Save each observed SHA/check result/link in immutable evidence and record its machine timestamp with the packaged runtime record command; delivery.md links to the evidence. Recording time is not the job runtime. Subsequent audit-only commits
also need their checks verified; the final SHA observation lives in the PR body/final report, avoiding
an endless "commit the result of the commit" loop.
