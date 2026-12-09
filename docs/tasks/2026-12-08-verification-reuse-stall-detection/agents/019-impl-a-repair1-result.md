# D019 result (W-impl-a, completed)

Exact final report returned by Implementer A, copied from its completion notification (an interim "Waiting for the run
to complete." preceded it). Reported usage: 8 tool uses in this run, 275138 ms, 309667 subagent tokens (cumulative).

---

# D019 report (W-impl-a): repair round 1

All six items are implemented and all changed modules pass `node --check`. The single targeted run showed 181 of 198 passing and 17 failing. In every failure I inspected, the cause is the new `device.expansion-unverifiable` rule (item 2) firing on fixtures written before C11. I believe the fixtures need updating; I did not edit tests.

## Changes, codes as implemented
1. **M1** (`verification-route.mjs`, `computeRoute`): a command is now treated as reading neutral paths if it, or any selected command it covers (directly or transitively), has `reads_neutral_paths: true`. If anything changed, it runs with `reads-neutral-paths`, and the commands it covers become `covered-by-run`.
2. **M2 / C11** (`device-scope.mjs`, `checkDevice`): a `none` or `targeted` scope is refused with `device.expansion-unverifiable` at `/device/scope` when all of these hold:
   - `sharedPaths` is non-empty;
   - there is no prior delta;
   - no reused case has a delta.

   It is checked only when `device.expansion-required` did not fire. The message names both remedies: "use an expanded or full scope, or select with --prior <evidence>". `verification.mjs` already passes `priorDelta` only when a prior exists, and `reusedFrom` already returns a delta only for inspectable version 2 evidence, so it needed no change.
3. **Minor 1**: `device.scope-needs-case` at `/device/cases` when the scope is `expanded` or `full` and `cases` is empty.
4. **Minor 2**: the `blocked-environment` status now uses the same environment-affected test as retry counting, so a completed run with `invalid` results counts.
5. **Minor 7** (`ci-readiness.mjs`):
   - Absent, `not-applicable` and `passed` add nothing.
   - `device-failed` and `device-blocked-environment` (blocked) and `device-incomplete` (pending) are unchanged.
   - Any other value adds `add('blocked', 'verification', 'device-unknown-status', 'device acceptance status is ' + value)`. A present `null` also counts as unknown.
6. **Nit**:
   - A case result's `environment_issue` must be null unless the outcome is `invalid` or `precondition-unmet`; otherwise `device.shape` at `.../environment_issue`.
   - The `'fr' + 'om'` workaround is gone: plain `'from'` field names and `/from` pointers are back. That line will fail AT-12 until the test writer's tightened regex is in place.

## Commands and results
- `node --check` on `verification-route.mjs`, `device-scope.mjs`, `ci-readiness.mjs` and `verification.mjs`: all pass.
- `node --test tests/verification-route.test.mjs tests/device-scope.test.mjs tests/ci-readiness.test.mjs`, once: 198 tests, 181 passed, 17 failed.
  - The output contains `device.expansion-unverifiable` 18 times.
  - The failing device-scope cases I opened (`none-with-cases`, `retry-limit-exceeded`, `run-fingerprint`, "device_status takes all five values", "intermittent never counts") all receive that diagnostic as an extra or only diagnostic. Their status comes back `null` because diagnostics are present, where the tests expect `not-applicable` or `passed`.
  - The 8 failing `ci-readiness` C9 and device cases report `verification-invalid` with the same message, for example `evidence/022-device-failed-again.json: device_acceptance.shared_paths are declared but there is no manifest baseline ...`.
  - The fixtures behind these failures (as far as I opened them) declare `shared_paths` and use a `none` or `targeted` scope with no prior and no reused case. Under C11 that combination is refused. The fix is in the fixtures: use an expanded scope, provide a prior or a reused case with a manifest, or declare no shared paths.
  - I opened the failing device-scope cases one by one but read the `ci-readiness` failures only through the tally and one message. Some other failure could be hidden among them; a re-run after the fixtures are updated will show it.
  - The M1, Minor 1, Minor 2 and Nit tests may not exist yet; none of them showed up among the failures.

I did not run the full suite.
