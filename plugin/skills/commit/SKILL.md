---
name: commit
user-invocable: false
description: Verify current task evidence, commit reviewed project changes on its recorded feature or bug branch, push and create or update a PR to the recorded default branch when authorized.
---

# Verified task delivery

This skill is available to the task coordinator; it does not itself grant publication authority.
Read the recorded task scope and delivery instructions. An explicit kordrun:task or kordrun:bug
workflow (lightweight or full route) authorizes its recorded branch commit/push/PR. A standalone commit request authorizes only a local commit
unless push/PR was also requested. Respect plan-only, local-only and wait-for-review instructions.
A user instruction for a local commit only is recorded with runtime override (/task/delivery_mode
local-commit); delivery-context then returns delivery_mode local-commit, argv {} and its note. For
such a task do steps 1-4 (problems about the remote or default branch are not reported), skip steps
5-6 (no push, PR, CI or ready), record only a local-complete delivery (the recorder refuses others)
and stop with exactly "committed locally; CI not run; not ready".

1. Join all active workers before delivery; no background writer may still change this checkout.
   Inspect git status --short -uall, git diff, git diff --staged, recent log, current branch and remote.
   Run node "${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs" delivery-context <task-dir> and
   use its JSON for every later step: remote, default_branch, protected_branches, prefixes,
   repository_slug, argv and earlier_tasks (configured values from the latest verified resolution,
   otherwise origin, task.json default_branch, feat/ and bug/ with a derived slug). Remote URLs are
   never printed; do not echo them yourself. Exit 3 is a precondition (for example changed
   configuration: resume first). If ok is false, stop delivery and report problems[] (wrong branch;
   main/master/HEAD, default, remote-HEAD or protected branch; bug branch without the configured bug
   prefix; missing remote; fetch or push URL not naming the configured slug). Never switch remotes,
   branches or URLs to make it pass. Confirm the starting ref/SHA. An explicitly selected branch can
   be reused; otherwise it was created at entry, before edits. Do not create another branch at delivery.
   On reused branches inspect the complete PR diff against default_branch as well as this task's change; retain
   earlier evidence, identify inherited work and do not claim this task verified unrelated changes.
   Preserve unrelated staged/unstaged changes. If ownership is mixed within a file, isolate safely or
   ask; never include unrelated hunks just because the filename belongs to the task.
2. Check the recorded route of each scope (lightweight by default, full after --full, an explicit request
   or an escalation). A lightweight feature scope requires the implementer's brief with acceptance criteria,
   its focused tests and docs, and the independent code review that checked them; a full feature scope
   requires the latest plan, critique dispositions, implementation review and documentation report. Ordinary bug tasks instead require confirmed diagnosis, reproduction
   evidence (preferably the original failing regression), short fix plan and final passing checks.
   A risky bug plan that needed critique also requires its dispositions. Expected RED evidence belongs
   in the audit; it never replaces the final GREEN gate.
   No unresolved correctness/data/requirement blockers. Preserve pending manual acceptance explicitly.
   Check the audit includes every task prompt, Q/A, plan revision and material decision, plus exact
   initial/resumed handoffs and reports, dispatch outcomes and replacement reasons in the machine records/generated agents/execution.md. Keep exact reports once and link them from review/decision indexes.
   Do not backfill unknown legacy runtime history; record the gap. A message dispatch is not a passed gate.
   Require the current task/round's final outcome report and hashed outcome record per
   ${CLAUDE_PLUGIN_ROOT}/docs/OUTCOMES.md. Confirm it covers the current delivered content and names
   pending gates; append a correction after repairs rather than editing the earlier report. Historical
   missing reports are not backfilled. This is a workflow gate, not a recorder certification of prose.
   Export the current agent audit with node "${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs" report <task-dir>; review its
   metrics/ snapshot and coverage warnings. An in-session export is provisional. Missing metrics
   must be stated, never fabricated or used to claim zero usage; they do not erase test/review gates.
   Read new files, not just git diff. Exclude credentials, device data, scratch/build output.
3. Run kordrun:test or reuse its evidence only if it covers the current content and environment. Compare the saved/current manifests and inspect the actual delta; retain original evidence with reviewer and rationale for unrelated prose. Do not repeat the successful suite merely because delivery started. Instruction/configuration/test changes still need relevant checks. Check staged content matches the tested working-tree content.
   Stale, missing or failed required automated local checks block a commit. Pending manual/device
   acceptance may accompany a draft PR, clearly marked NOT RUN; it blocks readiness. A confirmed
   failure blocks delivery until fixed. No blanket full-suite run for tiny changes.
   Inspect configured CI workflows and run applicable local equivalents; label remote-only checks.
4. Stage explicit paths only; never git add ., -A, -u or git commit -a. Review the staged diff, including
   task records (central storage: the only staged task path is the optional summary; see the central-audit block below). Match the repository's commit style with a short imperative subject and useful why.
   Write multiline commit text to a temporary file and use git commit -F. Never amend, force, bypass
   hooks or change Git identity. Separate unrelated concerns; do not split the audit from its feature
   (central storage: the audit stays in the store, so only code and the optional summary are committed).
5. Verify the commit/tree and working status. Query PRs with argv.pr_lookup (exact head branch,
   default_branch base, --repo repository_slug). Before pushing updates to an open ready PR, convert it
   to draft (argv.pr_convert_to_draft with the number). If that fails, stop publication and report why;
   do not leave unverified updates marked ready. Push only this branch with the explicit refspec in
   argv.push (git push -u <remote> HEAD:refs/heads/<task-branch>); never --force, never another refspec.
   Never push to a default/protected branch. Update the existing open PR rather than creating a duplicate. For a closed,
   unmerged PR, reopen it when the task calls for continuing/reopening it, then keep it draft for checks;
   otherwise ask whether to reopen or create a replacement. A merged PR is not reopened: create a new PR
   only if a real diff remains against default_branch. Record any inherited/dependent work.
   If no applicable PR exists, create a draft with argv.pr_create_draft, replacing only <title> and
   <body-file> (a temporary file). Use a file for multiline body updates too.
   Include problem/result, validation, limitations and links to this and relevant earlier task records.
6. Invoke kordrun:ci. Remote CI cannot precede this first commit/push. Keep the PR draft until its
   current head satisfies applicable checks and required local/manual acceptance for the entire PR,
   including outstanding gates from earlier tasks on a reused branch (earlier_tasks). Do not merge.
   Failures return through focused fix/test/review/docs and a new commit; recheck that new head.
7. Reconcile remaining gates and supply explicit open_items (or []) in each delivery record. Preserve historical checkpoints; do not leave completed push/check items in current status. Record publication/observed checks once in immutable evidence and a task-record delivery entry; link that evidence from delivery.md and the PR body. Before an audit closure commit, the generated published status must direct readers to the PR for later final-head CI/readiness, not leave obsolete push/check instructions. Do not claim a
   commit contains its own hash or its future CI outcome. See the audit closure rule in the workflow
   guide: one audit closure commit is allowed, and its own remote checks must also be verified (central storage: no
   audit closure commit; record delivery in the store and check runtime sync status, see the central-audit block below).

Report commit, branch, PR, checks that actually ran and remaining gaps. If push/auth fails, preserve
the local commit and record recovery; never print tokens, change credential stores or retry blindly.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

For a task whose resume output shows `audit.storage` "central": `runtime report <task-dir>` writes the metrics into the
store, not the checkout. Stage no `<tasks.root>` path except `<tasks.root>/<task-id>.md`, written by
`runtime summary <task-dir> --write` (`summary --write`; automatic after outcome records when the project enables
`audit.summary`). Make no audit-only commits: the audit
reaches the central service through `runtime sync`, not through Git.
<!-- /kordrun:central-audit -->
