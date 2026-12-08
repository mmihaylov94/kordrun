# D012 — resume W-impl-a: decision C9 (CI readiness respects device status)

You reported that `tools/workflow/ci-readiness.mjs` reads the verdict but not `device_status`
(agents/010-impl-a-result.md). Coordinator decision C9 (`plan/006-decisions.md`) assigns the fix to you; this adds
`tools/workflow/ci-readiness.mjs` to your owned files for this dispatch only.

Settled interface (the test writer writes the tests in parallel against exactly this):
- In the configured-verification branch (after the review-only handling, around line 564), when the
  `kordrun-verification-check` output has a `device_status` that is present and not `not-applicable` or `passed`:
  - `failed` → `add('blocked', 'verification', 'device-failed', 'device acceptance status is failed')`
  - `blocked-environment` → `add('blocked', 'verification', 'device-blocked-environment', 'device acceptance status is blocked-environment: the environment retry limit is reached; fix the device or emulator environment')`
  - `incomplete` → `add('pending', 'verification', 'device-incomplete', 'device acceptance status is incomplete')`
- Check outputs without `device_status` (v1 evidence) behave exactly as before; the `verification` summary object's
  shape is unchanged.

Then run `node --test tests/ci-readiness.test.mjs` once (the test writer may still be adding its cases; report the
result as observed). Do not run the full suite. Report the diff summary and the result.
