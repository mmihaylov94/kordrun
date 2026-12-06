<!-- Coordinator note: actual final report of D007 (runtime ae844ca2aa2ba39d5), saved verbatim. -->

The D007 slice is in place: two new modules (`delivery.mjs` and `ci-readiness.mjs`) and the updated commit and CI skills. I exercised the modules only with ad-hoc scripts built on the gh-samples. As instructed, I ran no shared suite and none of the new test files, and nothing has gone through the real runtime CLI yet.

## Changed files
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\delivery.mjs` (new, 207 lines)
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs` (new, 630 lines)
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\commit\SKILL.md` (77 lines)
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md` (69 lines)

Neither module imports anything from A, and neither contains the string `child_process`, not even in a comment. Git is reached only through `deps.git(root, ...args)`, which matches A's wiring in `plugin-runtime.mjs`.

## Exported signatures

**delivery.mjs**
- `deliveryContextMain(args, deps)` returns `{output, exitCode}`. It calls `taskConfiguration(root, taskPath, {allowBranchMismatch: true})`. When the state is `changed-unresolved` it returns exit 3 itself, with `{kind:'kordrun-precondition', code:'config-changed-unresolved', details:{changed_sources}}`. A usage error returns exit 2 with `kordrun-diagnostics`. Otherwise it exits 0 when `ok` and 1 when there are problems.
- `deliveryContext({configuration, taskPath, git, root, listBranchTasks})` builds the output.
- `slugFromRemoteUrl(url)` returns `'owner/name'` for a github.com URL, otherwise `null`.
- `parseRemoteUrl(url)` returns `{host, owner, name, slug}` or `null`.
- `refusedBranch(branch, {remote, defaultBranch, remoteHeadDefault, protectedBranches})` returns detail codes.

Output shape:
- `kind`, `schema_version`, `ok`, `configured`, `source`, and `configuration` (record reference, or `'configuration not recorded'`)
- `task{path,id,workflow,branch}`, `current_branch`, `branch_matches`
- `remote`, `remote_present`, `remote_urls[{kind,host,slug,matches}]`
- `default_branch`, `remote_head_default`, `protected_branches`, `prefixes`, `expected_prefix`
- `repository_slug`, `slug_source` (`configured`, `derived` or null)
- `argv{push, pr_lookup, pr_create_draft, pr_convert_to_draft, pr_ready}`
- `earlier_tasks`, `problems[{code,message}]`, `warnings[{code,message}]`

**ci-readiness.mjs**
- `normalize({bundle, sources, workflow_files, local_head, evidence_exists, verification_check, branch_tasks})` returns `{diagnostics, observed}`.
- `evaluateReadiness(normalized, policy)`, where `policy = {configured, declared, expected_base, manual_configured, manual_applicable}`. It returns the readiness output, or `{kind:'kordrun-diagnostics', diagnostics}`.
- `ciReadinessMain(args, deps)`: exit 0 ready, 1 not ready, 2 invalid, 3 for `config-changed-unresolved` or `head-unavailable`.
- Helpers: `validateBundle`, `classifyRollupEntry`, `classifyRun`, `parseGhError`, `safeTaskRelative`.

Readiness output:
- `decision`, `ready`, `ci_state` (`no-ci-configured`, `success`, `pending`, `unverified` or `blocked`)
- `head{intended,pr,recheck,matches}`, `local_head`
- `required_set{readable, github_required, sources{rulesets, legacy}}`, `declared`
- `checks[{name, sources, state, satisfied, effect, reason}]`
- `manual[]`, `carried_gates[{task, item, disposition, settled, evidence_path}]`
- `verification{evidence_path, status, verdict, evidence_sha256, pending}`
- `inventory{files, matched_runs}`
- `reasons[{effect, area, code, subject?, message}]`, `warnings[]`, `notes[]`
- `observed{pr, head_recheck, rollup, runs, exclusions, workflow_inventory, branch_tasks}` holds the inputs, kept apart from the decision fields.

## Deviations from R3.4/R3.5
1. **`problems` are objects**, `{code, message}`, using the R3.5 code strings, not bare strings. The test writer's `tests/delivery-context.test.mjs` already reads `problem.code`.
2. **Two problem codes not in R3.5.** `default-branch-unknown` covers a bootstrap task with no `default_branch`, where the PR base cannot be set. `remote-url-unparsed` is also raised when `get-url` itself fails.
3. **Extra output fields:** `effect` on each check, `area` on each reason, and the `observed` block. All R3.5 fields are still at the top level.
4. **Bundle input:**
   - `--input` accepts a path relative to the task, or one prefixed with the task path.
   - `exclusions`, `manual_acceptance`, `carried_gates` and `verification` may be left out.
   - Unknown top-level keys are rejected, except an optional `note`.
5. **`expected_base`:** a bundle `base_branch` that differs from the configured or `task.json` default branch is `blocked` (`base-branch-differs`).
6. **Head recheck:** an unreadable recheck is `unverified`; a missing or moved one is `pending`, as the plan says.
7. **Workflow-level reasons:** an applicable workflow with no run on the head is `unverified` (`workflow-run-missing`), one still running is `pending`, and a failing run is `blocked`. These are added alongside the check-level reasons.
8. **Invalid verification evidence:** when `verify check` returns diagnostics for the referenced evidence, the result is `unverified` (`verification-invalid`), not exit 2.
9. **Bootstrap verification:** `checkVerification` is not called for bootstrap tasks. The output gets the note that local verification follows project guidance and was not checked.
10. **Drift warnings** are issued only for configured tasks whose required set is readable. If `ci` is omitted, every required check is warned as `required-not-declared`.

## What I exercised (scratch scripts in `.kordrun/b007/`)
- `node --check` passes on both modules.
- `ci.mjs`: 44 of 44 cases matched the expected exit code and decision. Coverage includes:
  - the real-sample success case: required set from the ruleset, legacy protection read via the branch endpoint, one matched run
  - head recheck missing or moved; local head differs
  - drift in both directions
  - required set unreadable: a `workflows` rule, null rulesets, a 403 on rulesets, legacy protection enabled with an admin "Not Found", and admin "Branch not protected" read as readable
  - an admin 200 adding a check; "Branch not found" giving `blocked`
  - failure, in progress, missing, a case mismatch (Q-06), external PENDING and EXPECTED (Q-10)
  - skipped with and without an exclusion (Q-09, Q-11), a required check skipped, an exclusion on a success or an unobserved check (exit 2), a failing duplicate
  - an inventory mismatch (exit 2), head unavailable (exit 3), changed configuration (exit 3)
  - verification missing or stale; a review-only rule pending
  - manual acceptance pending, satisfied, satisfied without evidence (2), IDs mismatched (2) (Q-07)
  - carried gates unsettled, resolved (including "audit unreadable"), unknown (2)
  - pr view failed; runs only for an earlier SHA; bootstrap no-ci-configured versus unreadable rules; an invalid bundle; a usage error
- `dl.mjs`, delivery cases:
  - configured `upstream`, `trunk` and `fix/`, with argv
  - push URL and fetch slug mismatches, a non-GitHub host, an unparsed URL, a missing remote
  - a wrong branch; protected, default-branch (case-insensitive) and `upstream/` branches; a bug task without `fix/`
  - changed configuration (exit 3)
  - bootstrap: derived slug, push URL differing (warning only), no default branch
  - a usage error
  - The test token embedded in a remote URL never appeared in the output.
- All 23 URL forms listed in the test writer's M9 test give the expected result through `slugFromRemoteUrl`.

## Known limitations
- The real runtime CLI path (A's wiring, `readTaskFile` and the real `checkEvidence`) has not been exercised.
- A rollup CheckRun has no SHA field. The "earlier SHA ignored" rule therefore applies to run-list entries; the rollup is trusted to belong to the PR head, which is checked against the intended head.
- `integration_id` values are recorded but not enforced, as the plan defers.
- `ls-tree` reads only the top level of `.github/workflows/`.
- `listBranchTasks` items are taken as returned. A `reconciled: false` entry is not turned into a gate of its own.
- The CI skill drops the separate `gh pr checks` input, which is now context only, and expects the coordinator to build the bundle by hand. It has not been tried end to end.
