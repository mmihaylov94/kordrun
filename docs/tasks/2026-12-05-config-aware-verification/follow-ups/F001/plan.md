# F001 plan (coordinator)

Requested delta: fix the three review findings, with regression tests, docs, audit and PR
refresh, plus final-head CI. No merge. Each finding is reproduced in
[evidence/001-reproductions.md](evidence/001-reproductions.md). This is an ordinary bounded
follow-up with no architecture or scope change, so there is no planner or critic cycle. The
interfaces below are settled by the coordinator.

## R-1: required-check provider identity (`tools/workflow/ci-readiness.mjs`)

- **New bundle source `check_runs`:** `{path, exit_status, stderr_path}` or null, captured with
  `gh api repos/<slug>/commits/<intended_head>/check-runs --paginate --slurp` (gh ≥ 2.47; observed
  2.97).
  - Accept an object `{check_runs: [...]}` or an array of such pages.
  - Fields used per run: `name`, `head_sha`, `status`, `conclusion`, `app.id` (`app.slug` for
    display).
  - Keep it a separate observation; the rollup is unchanged.
- **Required set keeps the provider for every requirement:**
  - Ruleset `required_status_checks[].integration_id`: a number binds the requirement; absent or
    null means any provider.
  - Legacy `required_status_checks.checks[].app_id`, from the branch or admin endpoint: a positive
    number binds; null, absent or -1 means any.
  - Legacy `contexts` strings mean any provider.
  - Output: `required_set.requirements: [{context, provider_id|null, source: 'ruleset'|'legacy'}]`.
    `github_required` stays the list of names. `integration_ids` is replaced by `requirements`.
- **A provider-bound requirement (name N, provider P)** is satisfied only by check runs named N on
  the intended head with `app.id === P`. The decision rules:
  - `check_runs` not observed: `unverified`, `provider-evidence-missing`.
  - `check_runs` unreadable or invalid: `unverified`, `provider-evidence-unreadable`.
  - Any matching run failing: `blocked`.
  - Any matching run pending: `pending`.
  - All matching runs succeeded: satisfied.
  - No matching run, but same-name results from another provider (a `StatusContext` or a check run
    from another app): `unverified`, `check-provider-mismatch`. Those results never satisfy it.
  - No result at all: the existing missing/pending logic applies.
- **Unchanged semantics:** every same-name rollup entry is still evaluated by name as before (a
  failing one still blocks). Requirements without a provider keep today's semantics exactly. Two
  requirements for one name, with different providers or one with none, must each be satisfied.
- **Check output:** each entry gets `providers` describing the required ID(s) and the matched and
  other-provider counts.
- **CI skill:** the `plugin/skills/ci/SKILL.md` observation list adds `check_runs`, required whenever
  a requirement is provider-bound. Its bundle description is updated.

## R-2: every applicable-workflow result explicit (`ci-readiness.mjs`)

- **Per applicable workflow,** classify every run on the intended head and take the worst:
  - failing: `blocked`, `workflow-run-failed`;
  - pending: `pending`;
  - unrecognised status or conclusion: `unverified`, `workflow-run-unrecognized`;
  - skipped or neutral: `unverified`, `workflow-run-skipped-without-exclusion`, unless a valid
    workflow exclusion covers it;
  - success: fine;
  - no run at all: `workflow-run-missing`, unchanged.
- **Workflow exclusions:** `exclusions` entries become `{check, reason}` (existing) or
  `{workflow: '<inventory file>', reason}` (new); exactly one of `check` and `workflow` is set.
  - Valid only if the file is an applicable inventory workflow with at least one skipped or neutral
    run on the head. Anything else is a diagnostic, exit 2, like M8.
  - It covers only that workflow's skipped and neutral runs. It never satisfies a declared or
    GitHub-required check: those are still evaluated by name, so missing stays non-ready.
- **Empty `expected_checks` stays valid.** An applicable workflow whose runs all succeed with no
  expected checks is ready (a legitimate case).
- **Check entries:** unchanged, apart from making sure an unrecognised effect can never fall through
  to ready.

## R-3: literal argv under Git Bash (`tools/workflow/command-render.mjs`)

- **New Git Bash form** (platform `windows`, shell `posix`), for every command:
  `cd -- '<C:/... cwd>' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' '<a0>' '<a1>' …`.
  - These are bash per-command assignments: they apply to that one command, are not global, and are
    inherited by the command's own child processes. That inheritance is documented.
  - They are applied always rather than conditionally, for one predictable form.
  - Linux POSIX and PowerShell are unchanged.
- **Unsupported cases:** if the implementer finds a case this cannot support reliably, it must be
  rejected with an `ERR_KORDRUN_RENDER` diagnostic, never silently rewritten.
- **Unchanged:** cwd handling, loader validation, batch rules, `extra_args` and exit status.

## Tests (independent test writer)

- **`tests/ci-readiness.test.mjs` and `tests/ci-fixtures.mjs`:**
  - correct, wrong and missing provider: ruleset and legacy `app_id`; a same-name `StatusContext`
    and a same-name check run from another app; `check_runs` not observed or unreadable; provider
    with no restriction; two requirements for one name;
  - skipped, neutral and unknown workflow results, with and without emitted checks, with applicable
    requirements, and with valid and invalid workflow exclusions;
  - the legitimate empty `expected_checks` success case.
- **`tests/command-render.test.mjs`:** the new Git Bash golden strings.
- **`tests/shell-probe.test.mjs`:** exact received arguments, with no MSYS-converted outcome
  accepted. Patterns: `/x`, `--opt=/x/y`, `/a:/b`, `//double`, `-I/inc`, `key=/v`, `x;/y`, `/`,
  `C:/kept`. Run under Git Bash, PowerShell 5.1/7 and Linux bash, with harmless fixtures only.
- Write failing regressions first where practical.

## Docs (docs updater, after the code)

- Contract §7 (Git Bash form and inheritance note), §9/§15 (the `check_runs` input, provider rules,
  workflow exclusions and dispositions). Remove the "`integration_id` values are recorded, not
  enforced" sentence.
- VALIDATION_CASES: §6/C-06 strings, the AT-08 text, the §18 coverage map and the deferral row.
- CONFIG_LOADER:145, USER_WORKFLOWS:128 and roadmap:48: drop the `integration_id` deferral.
- Do not edit the parent's outcomes, earlier evidence or audit.

## Ownership and order

1. In parallel: W-impl-a (`command-render.mjs` and anything strictly needed in `verification.mjs`);
   W-impl-b (`ci-readiness.mjs`, `plugin/skills/ci/SKILL.md`); W-tests (the four test files above
   and the fixtures, writing failing regressions against these interfaces, then running them once
   after the implementers join). That is three active agents and two implementers.
2. Docs apply (W-docs).
3. Freeze the snapshot. The coordinator is the single runner: the full check locally, plus WSL
   Linux. In parallel, W-reviewer does the independent review.
4. Repairs, at most two rounds per finding set. Outcome F001/001, then delivery: draft → commit
   → push → CI → head recheck → ready.

## Checks

Scoped test files during the work, then one full `npm run check` locally and in WSL Linux on the
stable snapshot. Hosted Linux and Windows CI on the final head.

## Repair round 1 (after review D032)

Dispositions are in [decisions.md](decisions.md). Owners:
- **W-impl-b, minors 1 and 2:**
  - an inventory `note` is required when `applicable` is false;
  - on-head runs of non-applicable or uninventoried workflows are listed with a disposition;
  - the mismatch message is reworded.
- **W-tests, minors 1 and 4:** tests for the new note rule and listing; a Git Bash `.cmd` target with
  path-like arguments; the calling environment unchanged.
- **Coordinator prose, minors 2 and 3:** contract wording and the VALIDATION_CASES Q-IDs.

Then the full check runs on its own, followed by WSL Linux, then a targeted re-review.
