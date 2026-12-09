# D026 result (W-impl-a, repair round 2, completed)

Exact final report copied from the completion notification (an interim "waiting for the scoped run" notification
preceded it). Reported usage: 10 tool uses, 337882 ms, 326665 subagent tokens.

---

# D026 report (W-impl-a): repair round 2, decision C12

C12 is implemented in `tools/workflow/device-scope.mjs`, and `verification.mjs` needed no change. The scoped run showed 206 of 213 passing. All 7 failures come from C12 itself: fixtures in `tests/verification-dayflow-shape.test.mjs` that leave `device: null` on a first round. I did not edit tests or docs.

## Changes (`tools/workflow/device-scope.mjs` only)
1. **Null section with shared paths declared.** `checkDevice(null, …)` now runs the expansion rules as for scope `none`:
   - If the prior delta touches a shared path, it reports `device.expansion-required`.
   - Otherwise, if there is no prior delta, it reports `device.expansion-unverifiable`.
   - Both use pointer `/device` and return status `null`, so the evidence is invalid.
   - If no rule fires, the status stays `not-applicable`. With no shared paths declared, `null` is `not-applicable` exactly as before.
   - The unverifiable message names the remedies: an expanded or full scope, `--prior <evidence>`, or scope `none` with a `baseline_review`.
2. **Optional `baseline_review`.** The key may be absent, `null`, or exactly `{reviewer, rationale}` (non-empty text, at most 200 and 2000 characters). Anything else is `device.shape` at `/device/baseline_review`.
   - On scope `none` or `targeted`, a non-null review satisfies `device.expansion-unverifiable`.
   - It never satisfies `device.expansion-required`.
   - On `expanded` or `full` it is accepted and has no effect.
3. **`verification.mjs`:** no change was needed. `inspectV2` already calls `checkDevice` for a null section too, passing `sharedPaths` and the prior delta.

## Commands and results
- `node --check tools/workflow/device-scope.mjs`: passes.
- A direct scratch call of `checkDevice` gave the expected result for all eight cases:

| Case | Result |
| --- | --- |
| null section, no shared paths | `not-applicable` |
| null section, shared paths, no baseline | `device.expansion-unverifiable /device` |
| null section, shared path touched | `device.expansion-required /device` |
| null section, prior delta does not touch shared paths | `not-applicable` |
| `none` with a reviewer and rationale, no baseline | accepted |
| `none` with `baseline_review: null` | `device.expansion-unverifiable /device/scope` |
| `none` with a review, shared path touched | `device.expansion-required /device/scope` |
| malformed review | `device.shape /device/baseline_review` |

- `node --test tests/device-scope.test.mjs tests/verification-route.test.mjs tests/ci-readiness.test.mjs tests/verification-dayflow-shape.test.mjs`, once: 213 tests, 206 passed, 7 failed.
  - The AC11 and C11 expansion tests in `device-scope.test.mjs` pass, as do the `ci-readiness` and `verification-route` tests.
  - **All 7 failures are in `tests/verification-dayflow-shape.test.mjs` and are caused by C12.**
  - **Route rows (5 failures):** Task Flows 006, 008, 010 and 012, and Navigation and Checklists F001. The fixture declares `device_acceptance.shared_paths` and checks first-round evidence with the template default `device: null` and no prior. `verify check` now returns exit 2 with `device.expansion-unverifiable` at `/device`, for example at `verification-dayflow-shape.test.mjs:100` (`2 !== 0`).
  - **Device fixtures (1 failure plus its parent AC17 test):** the prior `evidence/001-code.json` has `device: null` under shared paths with no baseline. That prior now fails inspection, so select returns `prior.invalid` plus `device.expansion-unverifiable` at `/device`.
  - **Fixture fix (test writer):** give first-round evidence in that file either a `none` section with a `baseline_review`, or an expanded or full scope, or declare no shared paths in rows that don't exercise device rules.

I did not run the full suite.
