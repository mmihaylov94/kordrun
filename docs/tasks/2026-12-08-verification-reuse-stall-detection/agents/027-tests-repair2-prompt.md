# D027 — resume W-tests: repair round 2 tests (decision C12)

Decision C12 (`plan/006-decisions.md`); settled interface in `agents/026-impl-a-repair2-prompt.md`. Implementer A
changes the code in parallel. In your owned test files:

1. Tests: shared paths declared + `device: null` + baseline touching a shared path → `device.expansion-required` at
   `/device`; shared paths + null + no baseline → `device.expansion-unverifiable`; shared paths + null + baseline not
   touching shared paths → `not-applicable`, passes; no shared paths + null → `not-applicable` (unchanged);
   `targeted`/`none` + no baseline + `baseline_review` → accepted; `baseline_review` with a shared-path-touching
   baseline → still `device.expansion-required`; malformed `baseline_review` → `device.shape`. Include one end-to-end
   `verify check` case (Dayflow-shaped config) for the null + `--prior` + shared-path change scenario from N1.
2. Update any existing fixture that now fails only because of C12 (e.g. v2 configs that declare shared paths but use
   `device: null`), stating each change and why; never weaken an assertion.

When `baseline_review` appears in `tools/workflow/device-scope.mjs`, run once: `node --test` over
`tests/device-scope.test.mjs tests/verification-route.test.mjs tests/ci-readiness.test.mjs
tests/verification-dayflow-shape.test.mjs tests/progress-runtime.test.mjs`. If it is not present yet, report that
instead of waiting in a loop. No full suite. Report files, cases, fixture changes and results.
