<!-- Coordinator note: actual final report of D032 (runtime aef8e03c2e36eda2b), copied from the
task notification; no change. -->

Follow-up F001 meets the request on all three findings, and I found no blocker or major. The gate can close once the local Windows and WSL Linux full checks pass. I reviewed by reading the code, the tests (titles plus the R-3 probe bodies) and the reports, and ran nothing.

## R-1: provider identity (`tools/workflow/ci-readiness.mjs`)
- **Provider is kept for every requirement:**
  - A ruleset `integration_id` that is an integer binds the requirement (`:243`).
  - A legacy `checks[].app_id` that is a positive integer binds it; null, absent or -1 means any provider. This applies to both the branch endpoint and the admin endpoint (`:99-105`, `:262`, `:279`).
  - `required_set.requirements` is de-duplicated by context, provider and source (`:352-358`).
- **A same-name result from the wrong provider never satisfies a bound requirement.** The name-based evaluation runs first. Then each required provider is checked against check runs on the head with that `app.id` (`:490-513`). A successful status context, or another app's run, escalates to `unverified` with `check-provider-mismatch`. A bound requirement is satisfied only when every matching run succeeded.
- **Missing or unreadable provider evidence is explicitly non-ready:** `provider-evidence-missing` and `provider-evidence-unreadable`, both `unverified` (`:501-502`). A `gh` without `--slurp`, or unpaginated output, fails the same way.
- **Unrestricted requirements behave as before.** They never enter the provider loop, and a failing same-name rollup entry still blocks.
- **The evaluator stays pure:** `check_runs` is just another saved source (`:285-299`). The CI skill gains the capture command and the satisfaction rule (`ci/SKILL.md:29-36`).
- **Deviation 1 is sound.** Legacy `contexts` mirrors `checks[]`, so leaving out the mirrored context only drops a weaker duplicate.
- **Deviation 2 is sound.** All three extra cases fail closed: a skipped or neutral matching run is `blocked`, an unknown state is `unverified`, and a same-name rollup CheckRun with no matching provider run is `unverified`.

## R-2: workflow dispositions
- **Every run of an applicable workflow gets a disposition**, and the worst is reported (`:520-538`):
  - failed → `blocked`;
  - unrecognised status or conclusion → `unverified`;
  - skipped or neutral with no workflow exclusion → `unverified`;
  - still running → `pending`;
  - no run → `workflow-run-missing`.
- **Nothing unrecognised reaches ready.** A guard at `:482` turns any unknown check effect into `unverified`.
- **Workflow exclusions are validated** (`:418-427`): the file must be an applicable inventory workflow with a skipped or neutral run, and duplicates are rejected. An exclusion only covers that workflow's skipped and neutral runs. Required and declared checks are still evaluated by name, so they stay missing.
- **Empty `expected_checks` with only successful runs is still `ready`.**
- **Deviation 3 is acceptable.** Expected checks of an excluded workflow are still reported missing. This is strict, it is documented in contract §15, and the skill says `[]` is valid.

## R-3: Git Bash literal argv (`tools/workflow/command-render.mjs:11`, `:71-75`)
- `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` is added per command, only for platform `windows` with shell `posix`, after `cd`.
- **Unchanged:** cwd handling, quoting, control-character rejection, loader validation, batch rules, `extra_args`, exit status, and the Linux and PowerShell lines.
- **No missed rejection.** A quoted `'FOO=bar'` as the program is not treated as a bash assignment. Batch-file metacharacters stay rejected by the loader.
- **Tests are meaningful:**
  - The probes check exact received arguments element by element, with no conversion accepted (`tests/shell-probe.test.mjs:190-221`). They run on every available shell.
  - Golden strings, plus a "one prefix, only on Git Bash" test, are in `tests/command-render.test.mjs:165-186`.
  - Run against the pre-fix code, the Git Bash probes fail on the real conversion (evidence/002).

## Docs
- Contract §7 (line 155) and §15 (lines 333-335) match the code.
- "A same-name status context never satisfies a provider-bound requirement" is correct: status contexts have no app, so they cannot match a provider.
- The `integration_id` deferral is removed consistently.

## Minors (list as limitations)
1. **Runs of non-applicable or uninventoried workflows get no disposition.**
   - Only applicable workflows are dispositioned (`:416-417`, `:521`), and the inventory `note` is optional. Marking a workflow `applicable: false` needs no justification and silently drops its skipped or unknown runs.
   - Required and declared checks are still enforced by name, so no required gate can be bypassed.
   - Fix: require a non-empty `note` when `applicable` is false, and list on-head runs of non-applicable or uninventoried workflows in the output with a `not-applicable` or `uninventoried` disposition.
2. **The mismatch wording can mislead.**
   - `:508` and contract line 333 say "only from other providers". The same code also fires when the only same-name result is a rollup CheckRun that `check_runs` does not attribute; that run might be from the required app (a stale capture or a truncated page). That case is also not counted in `providers.other` (`:496`).
   - The result is safely `unverified`. Fix: reword it as "no run from provider P on the head".
3. **The F001 rows in `VALIDATION_CASES` §18 carry no Q-IDs.** They could cite Q-03a, Q-03b and Q-10 for R-1, and Q-08, Q-09 and Q-11 for R-2.
4. **Two R-3 cases are untested.** No test asserts that the prefix leaves the calling shell's environment unchanged; implementer A only checked this by hand, though bash semantics guarantee it. No test sends path-like arguments to a `.cmd` target under Git Bash.
5. **Child processes inherit the setting.** Configured commands that start MSYS programs relying on conversion (Git hooks, bash scripts calling native tools with `/c/…` paths) lose that conversion. This is documented in §7.
6. **Pre-fix test evidence for R-1 and R-2 shows interface failures only** (the old evaluator rejected the new bundle shape, per the evidence/002 caveat). The defects themselves are proven by evidence/001. The audit keeps these separate correctly.
