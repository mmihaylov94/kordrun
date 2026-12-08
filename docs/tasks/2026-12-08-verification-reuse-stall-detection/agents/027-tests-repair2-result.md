# D027 result (W-tests, repair round 2, completed)

Exact final report copied from the completion notification (an interim "scoped run is going" notification preceded
it). Reported usage: 17 tool uses, 371910 ms, 302602 subagent tokens.

---

# D027 report: decision C12 tests pass

I ran one scoped `node --test` over the five files, and all 226 tests pass (226 pass, 0 fail, 0 skipped). `baseline_review` was already in `device-scope.mjs`, so I ran once instead of waiting. I did not run the full suite.

## Files changed
- `tests/device-scope.test.mjs`
- `tests/verification-dayflow-shape.test.mjs`
- `tests/verification-v2-fixtures.mjs`

## New cases
### In `tests/device-scope.test.mjs` (5 pure tests)
- **Expansion required:** `device: null` with shared paths declared and a baseline touching a shared path gives `device.expansion-required` at `/device`, with status null. This covers a directory entry and a file entry.
- **Unverifiable:** `device: null` with shared paths and no baseline gives `device.expansion-unverifiable` at `/device`.
- **Not applicable:** `device: null` with a baseline that touches no shared path, or with no shared paths declared at all, gives `not-applicable` and no diagnostics.
- **Baseline review accepted:**
  - `targeted` and `none` with no baseline and a `baseline_review` are accepted, with statuses `passed` and `not-applicable`.
  - A null `baseline_review` behaves like an absent one.
  - On `expanded` or `full` it is allowed and has no effect.
- **Baseline review never overrides:** with a baseline touching a shared path, or a reused case whose source touches one, `device.expansion-required` still fires.
- **Shape:** absent and null are valid, as are lengths of exactly 200 and 2000. Eleven malformed forms give `device.shape`, and an empty text never counts as a review.

### End to end through `verify check`
- **In `tests/device-scope.test.mjs` (shared-paths project):**
  - The N1 scenario: null with a prior and a shared-path change is refused with exit 2 and `device.expansion-required` at `/device`.
  - Null with no prior is refused with `device.expansion-unverifiable`.
  - `none` or `targeted` with a review and no prior passes.
  - A malformed review gives `device.shape`.
  - A review does not override a shared-path change.
  - The baseline evidence with null and no shared-path change stays `not-applicable`.
- **In `tests/verification-dayflow-shape.test.mjs`:**
  - The Dayflow-shaped N1 scenario: the evidence after a shared-path edit has the template default `device: null` and is refused at `/device` with `device.expansion-required`.
  - The first evidence passes only with a reviewed `none` scope, and the same evidence with `device: null` is refused with `device.expansion-unverifiable`.
  - The docs-only evidence, which has a prior, stays `not-applicable`.

## Fixture changes, each caused only by C12
1. **`routeConfig` in `tests/verification-v2-fixtures.mjs`:** it no longer declares `shared_paths` by default. With them declared, the first evidence of every route flow (no prior) would be refused. I added `sharedPathsConfig()` and `SHARED_DEVICE_PATHS` for the tests that need them. Nothing in the route tests depended on the declared paths.
2. **`tests/device-scope.test.mjs` CLI test:** it now uses `sharedPathsConfig()`, and its origin evidence (no prior) records a reviewed `none` scope. Otherwise the origin and the prior that selects against it would be refused.
3. **`tests/verification-dayflow-shape.test.mjs`:** `001-code.json`, the first evidence in this shared-paths project, now records the reviewed `none` scope, as described above.

No assertion was weakened. The ci-readiness C9 block already declared no shared paths, so it needed no change.

## Notes
- `verification.mjs` had no `baseline_review` text, so `device-scope.mjs` handles the field on its own.
- One shape assertion accepts either `device.shape` or `device.expansion-unverifiable` for an empty reviewer or rationale, because the interface did not settle which one applies. In both cases the status is null and the review does not count.
- I found no implementation defects.
