<!-- Coordinator note: actual final report of D031 (runtime a33480d2e62277284), copied from the
task notification. The harness delivered `<`, `>`, `&` as HTML entities; they are decoded here. No other change. -->

D031 is applied to the six assigned docs. I ran no tests, and the text claims no hosted CI results. I did not edit task audits, outcomes, the CI skill or code.

All paths are under `c:\Users\mmiha\Programming\kordrun`.

**`docs/WORKFLOW_CONFIG_CONTRACT.md`**
- **§7 Git Bash form:** it now reads `cd -- '<abs cwd>' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' '<a0>' …`. The text says MSYS rewrites POSIX-looking arguments and breaks literal argv. It also says the assignments are scoped to that one command, that the command's own child processes inherit them, and that conversion is never accepted. Linux POSIX and PowerShell lines are stated unchanged. The probe sentence now lists the path-like arguments `tests/shell-probe.test.mjs` checks.
- **§13 note:** "`integration_id` binding" is removed from the not-migrated list.
- **§15:** the "recorded, not enforced" sentence is gone. Four bullets are added:
  - **Provider identity:** a ruleset `integration_id` integer or a positive legacy `app_id` binds a requirement. Null or absent, `app_id` of -1, and `contexts` mean any provider. `required_set.requirements` and the mirrored-`contexts` rule are described.
  - **`check_runs`:** the capture command, the accepted shapes, and the reason codes `provider-evidence-missing`, `provider-evidence-unreadable`, `check-failing`, `check-pending`, `required-check-skipped`, `check-unverified` and `check-provider-mismatch`.
  - **Workflow dispositions:** `workflow-run-failed`, `workflow-run-unrecognized`, `workflow-run-skipped-without-exclusion`, `workflow-run-pending` and `workflow-run-missing`, ranked blocked, unverified, pending. An empty `expected_checks` with successful runs is ready.
  - **`{workflow, reason}` exclusions:** exactly one of `check` or `workflow`, plus the exit-2 diagnostics `bundle-exclusions`, `exclusion-workflow-not-applicable`, `exclusion-workflow-not-skipped` and `exclusion-duplicate`.
- **§9:** I did not edit it, because §15 carries the delivered rules and §9 stays normative design.

**`docs/workflow-config/VALIDATION_CASES.md`**
- **§6 and C-06:** a Git Bash golden line is added with the prefix. The C-06 row now requires exact literal path-like arguments.
- **AT-08:** it now requires exact literal arguments and says no MSYS conversion is accepted.
- **§18:** the shell-probe row names the F001/R-3 probes. Three new rows map F001/R-3, F001/R-1 and F001/R-2 to their tests.
- **Deferral row:** "`integration_id` binding" is removed and YAML discovery stays deferred.

**`docs/CONFIG_LOADER.md`, `docs/USER_WORKFLOWS.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`:** the `integration_id` deferral is dropped from each. The other deferred items are kept.

**Deviations and uncertainties**
- **No Q-IDs on the F001 rows:** I left Q-case IDs off the new F001/R-1 and F001/R-2 rows, because I could not confirm which Q cases they map to.
- **Behaviour taken from the 028 report:** the three cases beyond the plan are described from the 028 report. These are `required-check-skipped`, `check-unverified` and the same-name rollup CheckRun case that reads as `check-provider-mismatch`. I did not re-read `ci-readiness.mjs`.
- **Mismatch wording is mine:** the contract says "including status contexts and other apps' check runs" for the mismatch case. The 028 report says "any rollup entry or a check run from another app". Please check this wording against the code.
- **"Never satisfies" is my inference:** "a same-name status context never satisfies a provider-bound requirement" follows from the 028 decision table, not from a verbatim statement in the report.
- **Test titles:** I used the titles from the grep, which carry "F001/R-1", "F001/R-2" and the three "F001/R-3" probes. I did not read the new tests' assertions.
