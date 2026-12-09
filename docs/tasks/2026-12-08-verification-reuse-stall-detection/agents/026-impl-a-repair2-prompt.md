# D026 — resume W-impl-a: repair round 2 (decision C12)

Re-review finding N1 (`agents/025-reviewer-recheck-result.md`) is resolved by decision C12 in `plan/006-decisions.md`.
Implement in `tools/workflow/device-scope.mjs` and `tools/workflow/verification.mjs` (owned):

1. When `sharedPaths` (from `device_acceptance.shared_paths`) is non-empty and `device` is `null`, run the
   expansion rules as for scope `none` with no cases: `device.expansion-required` when the baseline delta touches a
   shared path; otherwise `device.expansion-unverifiable` when there is no baseline. Diagnostics use pointer
   `/device`. With no shared paths declared, `null` stays `not-applicable` exactly as now.
2. Add optional `baseline_review: {reviewer: text≤200, rationale: text≤2000} | null` to the device section shape (key
   may be absent or null). When present, non-empty and the scope is `none` or `targeted`, it satisfies
   `device.expansion-unverifiable` (no baseline). It never satisfies `device.expansion-required`. On `expanded`/`full`
   it is allowed but has no effect.
3. Status: a null section that passes these rules stays `not-applicable`; a null section that fails them yields the
   diagnostic (evidence invalid, as for other device diagnostics).

Do not edit tests or docs (the test writer and a docs worker work in parallel). `node --check`, then at most one
`node --test tests/device-scope.test.mjs tests/verification-route.test.mjs tests/ci-readiness.test.mjs
tests/verification-dayflow-shape.test.mjs` at the end (some fixtures may need the test writer's updates; report
failures as observed and whether they come from C12). No full suite. Report changes and results.
