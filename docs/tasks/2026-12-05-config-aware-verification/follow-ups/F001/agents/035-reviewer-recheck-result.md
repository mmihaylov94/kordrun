<!-- Coordinator note: actual final report of D035 (runtime aef8e03c2e36eda2b), copied from the
task notification; no change. -->

F001 repair round 1 resolves m-1 to m-4 as dispositioned, and I found no blocker or major. The gate can close once the WSL Linux full check passes. Everything below comes from reading code, tests and docs on snapshot 007; I ran nothing. The local Windows result (972 tests, 953 pass, 0 fail, 19 skipped, exit 0) is the coordinator's observation, not mine.

## m-1 to m-4: resolved

- **m-1:**
  - An inventory workflow with `applicable: false` and a missing, null or empty `note` is now exit 2, `bundle-inventory`, at the note pointer (`tools/workflow/ci-readiness.mjs:150-151`).
  - On-head runs of non-applicable workflows are listed in `inventory.other_runs` as `not-applicable` with their file and note. Runs of uninventoried workflows are listed as `uninventoried` with file `null` (`:523-529`, `:642`).
  - These listings add no reasons. Check results are still evaluated by name.
  - Tests cover both: `tests/ci-readiness.test.mjs:347` and `:1061-1077`.
- **m-2:**
  - The mismatch message now reads "no run from provider P on the head; same-name results from other or unattributed providers do not satisfy it" (`:511`).
  - `providers.unattributed` is the number of same-name rollup CheckRuns minus all same-name check runs, never below zero. When `check_runs` is unreadable or not observed, that is every rollup CheckRun (`:498-500`).
  - The test checks the exact message and the four counts in three situations: a rollup CheckRun alone, a status context, and another app's run (`:941-954`).
- **m-3:** the §18 F001 rows now cite Q-03a, Q-03b and Q-10 for R-1, and Q-08, Q-09 and Q-11 for R-2 (`docs/workflow-config/VALIDATION_CASES.md:363-364`).
- **m-4:**
  - A `probe.cmd` batch target under each Windows shell must receive the nine path-like values exactly (`tests/shell-probe.test.mjs:267-280`).
  - A same-session check prints `AFTER:[unset][unset]` after the prefixed command, which proves the variables are scoped to that command (`:284-294`).
  - On Linux bash that second test passes trivially, because no prefix is rendered there. It only means something under Git Bash.

## R-1, R-2 and R-3: no regression found

- **R-1:** only the mismatch message and the new `unattributed` field changed. The decision branches at `:504-515` are the same ones I accepted in D032.
- **R-2:** the applicable-workflow dispositions at `:531-544` are unchanged. The new note check only adds an exit-2 case for bundles.
- **R-3:** `command-render.mjs` did not change in this round; only tests were added.

## Docs match the code

- **Contract §15** (`docs/WORKFLOW_CONFIG_CONTRACT.md:333-334`):
  - It describes the mismatch condition and wording, the definitions of `other` and `unattributed`, the note requirement with exit 2, and the `other_runs` dispositions.
  - It correctly says those runs "add no reasons of their own" and that by-name evaluation still applies.
- **CI skill:** `plugin/skills/ci/SKILL.md:38-41` states the note requirement and the `other_runs` listing.
- I found no claim the code does not support.

## Minors for the limitations list

1. **Failures in non-applicable workflows can be missed.**
   - A failing or unrecognised run of a non-applicable or uninventoried workflow is only listed, with no reason and no warning. The test asserts `ready` (`tests/ci-readiness.test.mjs:1070`).
   - If such a run fails without emitting any check, for example a startup failure, only `other_runs` shows it. Every check it does emit still blocks by name.
   - Optional fix: add a warning (not a gate) for failing or unrecognised `other_runs` entries.
2. **`unattributed` is an approximation.** It subtracts counts rather than matching individual runs. The decision does not depend on it.
