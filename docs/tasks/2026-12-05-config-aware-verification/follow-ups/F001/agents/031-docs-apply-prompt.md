# D031: docs updater (resume): F001 documentation (APPLY)

Follow-up F001 on PR #7 fixed three findings; see follow-ups/F001/plan.md. The actual behaviour is in
the implementers' reports: follow-ups/F001/agents/027-implementer-a-result.md (R-3) and
028-implementer-b-result.md (R-1 and R-2, including its deviations). Read the changed code before
writing: `tools/workflow/command-render.mjs`, `tools/workflow/ci-readiness.mjs` and the already-updated
`plugin/skills/ci/SKILL.md`. Document only delivered behaviour.

Edit only these files:
1. **`docs/WORKFLOW_CONFIG_CONTRACT.md`:**
   - §7: the Git Bash form now carries `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` per command.
     State why (MSYS argument conversion breaks literal argv), that it is scoped to that one command,
     and that the command's own child processes inherit it. Linux POSIX and PowerShell are unchanged.
     Do not describe conversion as acceptable.
   - §9/§15:
     - the `check_runs` bundle source and how it is captured;
     - provider identity (ruleset `integration_id`, legacy `app_id`, `contexts` meaning any provider,
       `required_set.requirements`);
     - the new reason codes;
     - every applicable-workflow run gets an explicit disposition;
     - `{workflow, reason}` exclusions and their exit-2 diagnostics.
   - Remove "`integration_id` values are recorded, not enforced".
2. **`docs/workflow-config/VALIDATION_CASES.md`:**
   - the §6/C-06 Git Bash strings and the AT-08 text, requiring exact literal arguments;
   - the §18 coverage map, mapping the new regression tests (the test titles carry "F001/R-1",
     "F001/R-2" and the R-3 probes);
   - remove "`integration_id` binding" from the deferral row; keep YAML discovery deferred.
3. **`docs/CONFIG_LOADER.md`** (about line 145), **`docs/USER_WORKFLOWS.md`** (about line 128) and
   **`docs/WORKFLOW_PLATFORM_ROADMAP.md`** (about line 48): drop the `integration_id` deferral.
   Keep the other items.

Do not edit task audits, outcomes, the CI skill or code. Report the exact changes per file. Budget:
about 25 tool calls.
