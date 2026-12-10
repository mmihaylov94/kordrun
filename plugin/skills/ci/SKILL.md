---
name: ci
user-invocable: false
description: Verify all applicable GitHub checks for the exact project PR head, distinguish no CI from missing evidence, and mark an authorized PR ready only after its gates pass.
---

# Exact-commit CI check

Read .github/workflows if present and the PR's changed paths. Do not create CI or weaken rules as a
side effect. Local checks precede commit via kordrun:test; this skill verifies remote results after a
push. Use delivery-context (node "${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs"
delivery-context <task-dir>) for repository_slug, default_branch and earlier_tasks; never assume
origin or main. The decision comes from the ci-readiness evaluator over saved observations, for
configured and unconfigured tasks alike; it decides nothing without them.

Local-commit tasks (delivery-context delivery_mode local-commit, set only by a recorded user
override): there is no push, PR or CI. Do not run this skill's steps; ci-readiness answers blocked
with reason code local-commit without reading a bundle. Report exactly "committed locally; CI not run;
not ready" and record only a local-complete delivery.

Preferred: `ci wait` (configured and unconfigured tasks). Write a gates file in the scratch directory:
`{schema_version: 1, decisions, exclusions, manual_acceptance, carried_gates, verification, note?}` with the
meanings of step 2 below (the bundle without its observation sources). Record the CI-wait `progress` start (kind
`ci`, `ref` the head SHA) with its own record call before launching. Then start
`plugin-runtime.mjs ci wait <task-dir> --pr <n> --gates <file> [--head <sha>] [--timeout-minutes 30 (max 120)]
[--interval-seconds 60 (min 15)] [--settle-minutes 5]` once with the Bash tool in the background and yield; do
not poll in turns. Make no commits or pushes while a wait runs. It calls only the read-only gh templates of
step 1 (rulesets, branch and branch protection once per wait), saves a poll directory under evidence/ci/NNN/
only when the outputs changed, evaluates with ci-readiness, re-fetches the head before a full final evaluation
and writes wait.json last. It never runs gh pr ready, merges, commits, pushes or writes records. Read `outcome`,
`decision`, `reasons`, `run_links` and `next_action` from its JSON: `ci-terminal` (CI finished; `ready` with
`ready_observed_at` only when every gate passed, valid only at that time), `ci-failed`, `unverified`,
`head-drift` (resolve the newer head; never overwrite it), `pr-state`, `timeout` (checkpoint the pending run
links and leave draft), `observation-failed` (three failed polls in a row, or a failed pr view or run list
under `--once`), `local-commit` (no gh calls). Exit 3 is a precondition (`gh-unavailable`, `gh-parameter-invalid`
for a repository slug or default branch a read-only gh call cannot take, `head-unavailable`,
`base-branch-unknown`, `config-changed-unresolved`), named in `code`; wait.json is still written when an evidence
directory was already allocated. `ci_state`
covers CI and the required set only; `decision` covers every gate. Intermediate polls do not check the verification
evidence: their decision carries the pending reason `verification-not-checked` (never ready, never an invalid
verification claim), and a stop before the final evaluation (for example `timeout`) reports that decision with
`verification_checked: false`; only a final evaluation (`ci-terminal`, `--once`) checks it. If no completion
notice arrives, check once or read wait.json on resume (a missing wait.json marks an interrupted wait; start
a new one); never loop in turns. Record the CI-wait end in the post-wait batch with the delivery records.
Immediately before gh pr ready, run `ci wait <task-dir> --pr <n> --gates <file> --once` (exactly one full
evaluation with a fresh head recheck, in a new NNN) and run gh pr ready only on its decision ready. The manual
steps 1-4 below remain the fallback (for example where the runtime is older than this command).

1. Save each observation as task evidence under evidence/ci/NNN/ (a new NNN per evaluation) through
   the Bash tool (or PowerShell 7): gh ... > out.json 2> out.stderr, then record the exit status
   ($? in Bash, $LASTEXITCODE in PowerShell 7).
   Avoid Windows PowerShell 5.1 redirection, which writes UTF-16 and wraps stderr; the evaluator
   decodes UTF-16/BOM files and the "gh : " wrapper, but plain UTF-8 is the expected form. Never
   rerun a call to tidy its output. URL-encode the branch in REST paths (feat/x is feat%2Fx). If
   repository_slug is null (bootstrap, non-GitHub remote), omit --repo and say so.
   - pr_view: gh pr view <pr> --repo <slug> --json headRefOid,baseRefName,isDraft,url,state,statusCheckRollup
   - run_list: gh run list --repo <slug> --commit <sha> --json databaseId,headSha,status,conclusion,workflowName,event,url
   - rulesets: gh api repos/<slug>/rules/branches/<encoded default_branch>
   - branch: gh api repos/<slug>/branches/<encoded default_branch>
   - branch_protection (admin endpoint; needed only when branch shows legacy protection enabled
     without readable required_status_checks): gh api repos/<slug>/branches/<encoded default_branch>/protection
   - check_runs (required whenever a ruleset integration_id or legacy app_id binds a required check to a
     provider; capture it routinely): gh api repos/<slug>/commits/<intended_head>/check-runs --paginate --slurp
   gh pr checks <pr> --json name,state,bucket,link,event,workflow is useful context, not an input.
2. Write evidence/ci/NNN/bundle.json (schema_version 1): intended_head (the local commit you pushed),
   base_branch (default_branch), each call as {path, exit_status, stderr_path} with task-relative paths
   (head_recheck, rulesets, branch, branch_protection, check_runs may be null; null means not observed;
   a provider-bound required check is satisfied only by that app's check runs on the head, never by a
   same-name status or another app's run);
   decisions [] (no workflow inventory: the evaluator derives every .yml/.yaml file at the intended
   head, its literal name, whether it runs for a pull request to base_branch or for a push to the task
   branch (a push trigger whose literal branch list names it), and its job check names
   including literal matrices; a bundle with workflow_inventory or inventory is exit 2
   bundle-inventory-replaced). Add a decision only for a fact the evaluator reports undeterminable
   (inventory.unresolved, reason code inventory-undeterminable; for example path filters, branch
   globs, reusable workflows, job conditions or expression matrices), after reading the file and the
   PR's changed paths: `{file, fact: "applicability", applicable, reason}`,
   `{file, fact: "job:<job key>", expected_checks, reason}` with exact check names, or, only when the
   workflow name is undeterminable (an expression, a YAML-typed plain value such as 1.10 or true, or a
   file the scanner cannot parse), `{file, fact: "name", name, reason}` with the exact name gh run list
   shows. Each decision is echoed in the workflow note as `decision: <reason>`. A decision for a derived fact, an unknown file or
   job, or a duplicate is exit 2. An unresolved fact keeps readiness unverified; never decide one to
   reach ready without evidence. Runs of not-applicable or uninventoried workflows are only listed,
   under inventory.other_runs; an applicable workflow with no expected checks must simply succeed;
   exclusions [{check, reason}] only for checks observed skipped/neutral, or [{workflow, reason}] (the
   workflow file) only for an applicable workflow with a skipped/neutral run on the head, each when its
   condition deliberately excludes this change; a workflow exclusion never satisfies a declared or
   required check, and skipped, neutral or unrecognised workflow runs are otherwise unverified; manual_acceptance [{id, status:
   pending|satisfied, evidence_path, reason}] with exactly the applicable IDs of the verification
   evidence (unconfigured: from project guidance); carried_gates [{task, item, disposition:
   carried|resolved, evidence_path}] settling every open item of earlier_tasks (an unreadable earlier
   audit appears as "audit unreadable"); verification {evidence_path} of the current kordrun:test
   evidence, or null for unconfigured tasks. Satisfied/resolved entries need existing in-task evidence.
3. Run plugin-runtime.mjs ci-readiness <task-dir> --input <task-relative bundle path> and read the JSON
   decision, not the exit code alone: ready, pending, unverified or blocked (precedence blocked >
   unverified > pending > ready), with reasons[], checks[], required_set, warnings[] and ci_state.
   Exit 2 means the bundle is invalid (fix it from the saved evidence); exit 3 is a precondition
   (changed configuration, head not fetched locally). Save the output as evidence too. Current
   verification evidence clears its gate with verdict passed, or review-only once every applicable
   review-only rule is reviewed; report review-only as such, never as "verification passed".
   On pr-head-differs or local-head-differs, resolve the source of the newer head; do not overwrite
   it or certify an older commit. Failures, cancellations, timeouts, action-required and a skipped
   required check are blocked. A device reason from the verification evidence (`device-failed`,
   `device-blocked-environment` and `device-unknown-status` are blocked; `device-incomplete` is pending) is
   reported as given, never waived. Record a CI wait with a `progress` event (kind `ci`, `ref` the head SHA)
   at the start and end of polling only.
   Missing expected checks, permission/API errors, an unreadable required set (rulesets, legacy
   protection, uninspectable rule types) and an empty rollup with applicable CI are unverified, not
   "no CI"; for a missing run inspect triggers/path filters and report it. Drift warnings never waive
   a check. Only ci_state no-ci-configured records "No CI configured", never "CI passed"; local gates
   still apply. If the required set cannot be established, leave draft and explain the gap.
   If applicable CI only starts on ready_for_review or excludes draft PRs, record that trigger
   dependency and ask for a bounded decision: change the CI trigger, or authorize marking ready
   solely to start verification. Do not silently relax the gate. If authorized, verify that head
   after the transition and return to draft on failure; never report completion before it passes.
4. Poll in bounded intervals (new NNN each time) and keep the user informed. After 15 minutes without
   completion, checkpoint the pending run links and leave draft; do not spin or launch more agents.
   Continuing this same task later rechecks the head. Any new commit invalidates earlier remote results.
5. Readiness covers the entire PR, not only the newest task. A new task's green checks do not clear
   older outstanding gates; reuse earlier evidence only when still valid for the current content.
   On a reused branch also read the PR review and the relevant earlier task records: carry forward
   still-applicable pending manual acceptance and unresolved review blockers, not only the
   earlier_tasks open items; an unresolved blocker keeps the PR draft even when ci-readiness says ready.
   Record which gates were satisfied, superseded with evidence, or remain open.
   When the decision is pending only for head-recheck-missing, immediately re-fetch headRefOid
   (gh pr view <pr> --repo <slug> --json headRefOid, saved as head_recheck), evaluate again and run
   gh pr ready <pr> --repo <slug> only on decision ready. If the head moved, start again at step 1.
   Never enable auto-merge or merge the PR.

Include explicit remaining open_items (including [] when none) in each delivery record, based on evidence rather than automatically clearing gates. Save each observed SHA/check result/link in immutable evidence and record its machine timestamp with the packaged runtime record command; delivery.md links to the evidence. Recording time is not the job runtime. Subsequent audit-only commits
also need their checks verified (central storage has none; see the central-audit block below); the final SHA observation lives in the PR body/final report, avoiding
an endless "commit the result of the commit" loop.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

For a task whose resume output shows `audit.storage` "central", make no audit-only commits (outcome records and evidence
live in the store). Before reporting the final outcome, run `runtime sync status` and report pending, blocked or rejected
items; run `runtime sync <task-dir>` to upload when the service is reachable.
<!-- /kordrun:central-audit -->
