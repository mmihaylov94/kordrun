# D030: test writer (resume): F001 integrated scoped run

Both implementers have joined. Read their reports:
- follow-ups/F001/agents/027-implementer-a-result.md (R-3, no deviations).
- follow-ups/F001/agents/028-implementer-b-result.md (R-1 and R-2). Note its deviations and the
  diagnostic codes `exclusion-workflow-not-applicable`, `exclusion-workflow-not-skipped`,
  `exclusion-duplicate` and `bundle-exclusions`.

Assignment:
1. Correct your own assertion error (the `in_progress` state) if you have not already. Where B's
   report now names a diagnostic code, assert that code in addition to exit 2 and the pointer.
2. **Fixture fallout from deviation 4.** Any existing test whose bundle uses the real ruleset sample
   (integration 15368) without a `check_runs` source is now `provider-evidence-missing`. Fix such
   tests by supplying a consistent `check_runs` source, never by weakening an assertion or dropping
   the provider binding. `tests/verification.test.mjs` (AC14 runs `ci-readiness` from the installed
   artifact) and `tests/delivery-context.test.mjs` are yours as well; check them.
3. Add a test for each fail-closed choice in B's deviation 2:
   - a matching run that is skipped or neutral is `required-check-skipped`;
   - a matching run in an unknown state is `check-unverified`;
   - a same-name rollup CheckRun with no on-head check run is `check-provider-mismatch`.

   Add one for deviation 1 too: a legacy `checks[]` entry with an `app_id` and the mirrored
   `contexts` string must give one bound requirement, not an extra unrestricted one.
4. Run `node --test` once on each of these, and report each file's pass/fail/skip counts and
   duration:
   - `tests/ci-readiness.test.mjs`
   - `tests/command-render.test.mjs`
   - `tests/shell-probe.test.mjs`
   - `tests/verification.test.mjs`
   - `tests/delivery-context.test.mjs`

   Do not run `npm run check`.

Report anything you think is an implementation defect, with evidence, rather than adapting a test to
it. Budget: about 30 tool calls.
