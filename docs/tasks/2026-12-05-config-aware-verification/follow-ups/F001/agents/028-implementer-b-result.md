<!-- Coordinator note: actual final report of D028 (runtime ae844ca2aa2ba39d5), copied from the
task notification. The harness delivered `>`, `<` as HTML entities; they are decoded here. No other change.
The agent waited for a user permission prompt for one Bash call during this dispatch. -->

R-1 and R-2 are done. Findings F1a and F1b and all three F2 repro cases now come out non-ready with the expected codes. I only ran `node --check`, the repro and my own scratch cases; the test files are untouched and not run.

**R-1: required-check provider identity**
- **New optional source:** `check_runs` (`{path, exit_status, stderr_path}` or null) is in the bundle, validation and normalisation. Both the plain `{check_runs:[...]}` object and the `--paginate --slurp` array of pages are accepted. Runs for any other SHA are ignored.
- **Providers kept:**
  - A ruleset `integration_id` that is an integer binds the requirement.
  - A legacy `checks[].app_id` that is a positive integer binds it, from either the branch or the admin endpoint. Null, absent or -1 means any provider.
  - Legacy `contexts` strings mean any provider.
- **Output:** `required_set.requirements` is `[{context, provider_id|null, source:'ruleset'|'legacy'}]`, de-duplicated. `rulesets.integration_ids` is removed, as the plan says. `github_required` and `legacy.checks` are still name lists, and there is a new `legacy.requirements`.
- **Decision rules for a requirement bound to provider P:**

  | Situation | Result | Code |
  | --- | --- | --- |
  | `check_runs` not observed | `unverified` | `provider-evidence-missing` |
  | `check_runs` unreadable or wrong shape | `unverified` | `provider-evidence-unreadable` |
  | a matching run failed | `blocked` | `check-failing` |
  | a matching run still running | `pending` | `check-pending` |
  | all matching runs succeeded | satisfied | — |
  | no matching run, but same-name results exist | `unverified` | `check-provider-mismatch` |
  | no result at all | today's missing/pending logic | — |

  "Same-name results" means any rollup entry or a check run from another app.
- **Unchanged:** requirements without a provider behave exactly as before, and every same-name rollup entry is still evaluated by name. Two requirements on one name must each be satisfied.
- **Check entries** gain `providers: {required_ids, matched, other}`, or `null` when no requirement is bound. `other` counts check runs from other apps plus same-name non-CheckRun rollup entries.

**R-2: explicit workflow-run dispositions**
- Every run of an applicable workflow on the head now gets a disposition, and the worst one is reported, ranked blocked > unverified > pending:
  - failed: `blocked`, `workflow-run-failed`
  - unrecognised status or conclusion: `unverified`, `workflow-run-unrecognized`
  - skipped or neutral without a workflow exclusion: `unverified`, `workflow-run-skipped-without-exclusion`
  - still running: `pending`, `workflow-run-pending`
  - no run at all: `workflow-run-missing`, unchanged
- One behaviour change: a failed run now outranks a pending one. Before, pending was reported first.
- **Workflow exclusions** `{workflow, reason}`: each entry must set exactly one of `check` or `workflow`, otherwise it is invalid (`bundle-exclusions`, exit 2). Other invalid cases, all exit 2:
  - `exclusion-workflow-not-applicable`: the file is not an applicable inventory workflow.
  - `exclusion-workflow-not-skipped`: no skipped or neutral run on the head, or the run list is unreadable.
  - `exclusion-duplicate`: the same workflow is listed twice.
- An accepted workflow exclusion adds a note. It never satisfies a declared, required or expected check, which are still evaluated by name.
- A guard makes any unrecognised effect `unverified`, so nothing can fall through to `ready`.
- An empty `expected_checks` whose runs all succeed is still `ready`.

**CI skill** (`plugin/skills/ci/SKILL.md`): step 1 adds the `check_runs` command (`gh api repos/<slug>/commits/<intended_head>/check-runs --paginate --slurp`), required whenever a requirement is bound to a provider. Step 2 adds the provider rule, says an empty `expected_checks` is valid, and describes the `{workflow, reason}` exclusion and the dispositions. Nothing else changed.

**Deviations and choices to review**
1. When a legacy `checks[]` entry exists for a name, the mirrored `contexts` string for that name is not added as a second, any-provider requirement. GitHub lists the same requirement in both fields, and the bound requirement is stricter, so nothing is lost.
2. Three cases the plan does not cover, all failing closed:
   - A matching run that is skipped or neutral is `blocked`, `required-check-skipped`.
   - A matching run in an unknown state is `unverified`, `check-unverified`.
   - A same-name rollup CheckRun with no on-head check run reads as `check-provider-mismatch`.
3. Expected checks of an excluded workflow are still reported missing. Set `expected_checks: []` for a workflow that legitimately skips.
4. Fixtures will need updating. The real `rules-branches-main.json` binds both required checks to integration 15368. Any bundle built on it without a `check_runs` source is now `unverified` (`provider-evidence-missing`), not `ready`. That includes my old scratch cases from D007 and D016.

**Scoped results**
- `node --check` passes, and `ci-readiness.mjs` still has no `child_process`.
- The repro is a copy of `repro-ci.mjs` at `.kordrun/f001/repro-ci.mjs`, changed only to print `requirements` and the reason codes:
  - F1a: `unverified`, `provider-evidence-missing` once per check.
  - F1b: `unverified`, `provider-evidence-missing`; the requirement shows `provider_id: 15368` from `source: legacy`.
  - F2 skipped and neutral: `unverified`, `workflow-run-skipped-without-exclusion`.
  - F2 `something_new`: `unverified`, `workflow-run-unrecognized`.
- My 20 inline cases in `.kordrun/f001/cases.mjs` all give the expected result:
  - **Ready:** correct-provider success, the slurped pages form, an unrestricted ruleset requirement satisfied by a status, legacy contexts only, legacy `app_id` -1, a valid workflow exclusion, and empty `expected_checks` with successful runs.
  - **Provider-bound, not ready:** `check_runs` not observed, unreadable or the wrong shape; only other-app runs (mismatch); a failing matching run (`blocked`); a pending one (`pending`); runs on an earlier SHA only; and two requirements on one name where the bound one is unmet.
  - **Exclusions:** a workflow exclusion does not satisfy a required check; a workflow exclusion on a successful workflow, on a file outside the inventory, or with both `check` and `workflow` set is exit 2.
  - **Dispositions:** a failed run outranks a pending one.
