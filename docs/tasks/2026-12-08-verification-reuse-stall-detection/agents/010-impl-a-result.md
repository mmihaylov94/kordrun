# D010 result (W-impl-a, completed)

Exact final report returned by the resumed Implementer A, copied from its completion notification (an interim
notification "Waiting for the run to complete." preceded it while its own background test run was pending). Reported
usage: 105 tool uses, 2055646 ms, 290840 subagent tokens (cumulative for the runtime).

---

# Implementer A report (D006, resumed as D010)

My slice is in place: config schema v2, the verification route, evidence v2, `verify select --prior/--context`, the device section and the package lists. All six modules pass `node --check`; `verification.mjs` was already valid when D010 arrived.

In the one targeted run, 560 tests passed, 2 were skipped and 1 failed: AT-12. That failure was in my code. Two error strings in `device-scope.mjs` contained the word "from" followed by a quote, and the test's import regex read that as an import. I reworded them and re-ran AT-12 alone. It now gets past my modules and fails on a later assertion about Implementer B's file: `task-record.mjs never refers to progress.mjs (hook-path isolation)`. The 563-test run itself happened before this fix and was not repeated, as the budget allowed one run.

## Files changed (owned only)
- `tools/workflow/config-loader.mjs`
  - Supported versions are now `[1, 2]`, and version messages say `(supported: 1, 2)`.
  - The v2 schema is read only when a document declares version 2.
  - Adds the §2.3 rules with the planned codes: `covers.unknown-command`, `covers.self`, `covers.cycle`, `neutral.path-rule`, `device.path-rule`, `neutral.inside-tasks-root`, `neutral.never-neutral`, `progress.threshold-order`.
  - Adds the §2.4 effective fields for v2 only. The resolution record keeps `schema_version: 1`. No new export, no new import.
- `docs/workflow-config/project-config.v2.schema.json` (new). The v1 schema is byte-identical, and `config-schema.mjs` did not need changing.
- `tools/workflow/verification-route.mjs` (new, no imports at all).
- `tools/workflow/device-scope.mjs` (new, no imports at all).
- `tools/workflow/verification.mjs`
  - v1 checks keep the same order and output; the common field checks were moved into a shared helper.
  - New v2 parts: decisions v2 with `reuse_reviews`, evidence v2 shape and inspection, `--prior` and `--context` on select, and the `route_summary`, `explanations` and `device_status` check outputs.
- `scripts/plugin-package.mjs`: adds `verification-route.mjs`, `device-scope.mjs` and `progress.mjs` to `runtimeFiles`, and the v2 schema to `assetFiles`.

## Exports as implemented
- **`verification-route.mjs`**
  - Exports `NEVER_NEUTRAL`, `ROUTE_ACTIONS`, `ROUTE_REASONS` (`{run, covered, reused}`) and `DELTA_REASONS`.
  - `NEVER_NEUTRAL` is a frozen array of `{path, match: 'name'|'folder'|'root', kind}`, not plain strings.
  - Functions: `isNeverNeutral(path, {procedures})`, `classifyDelta(before, after, {neutralPaths, procedures})`, `coverageClosure(resolvedCommands) → {closure, diagnostics}`, `executionContext({reference, shell, tools})`, `computeRoute({selection, decisions, effective, context, current: {manifest}, prior}) → {route, reused_results, diagnostics}`.
- **`device-scope.mjs`**
  - Exports `DEVICE_SCOPES`, `DEVICE_REASONS`, `CASE_OUTCOMES`, `RUN_STATUSES`, `ENVIRONMENT_ISSUES`, `DEFAULT_RETRY_LIMIT` (2).
  - Functions: `deviceShapeDiagnostics(device)`, `retryChains(runs)` (returns arrays of run IDs), `checkDevice(device, {fingerprint, retryLimit, sharedPaths, priorDelta, reusedFrom}) → {diagnostics, status}`. `priorDelta` and `reusedFrom(path).delta` are `classifyDelta` results.
- **`verification.mjs`**: existing export signatures are unchanged.

## Deviations from the plan
1. **Prior entries carry three more fields.** Each entry also has `argv_sha256`, `cwd` and `extra_args`, which the argv comparison needs.
2. **Depth of 10 counts every prior hop, not only reuse hops.** Checking a v2 route needs its prior checked, which needs that file's prior, and so on, so long chains cost depth even when nothing was reused.
   - In a scratch run, evidence with 10 priors behind it passed; select for the next round was refused with `prior.invalid` and `evidence.reuse-depth`.
   - Practical effect: a task with 12 or more chained verify rounds must pick an earlier prior or none.
   - Select inspects the prior one level deep, so select and check agree on the limit.
3. **Codes added beyond the plan.**
   - `context.read`, `context.shape` and `context.absolute-path` for `--context`.
   - `evidence.prior`, `evidence.route` and `evidence.reused-results` for malformed v2 fields.
   - `decisions.reviewer` for a bad reviewer field.
   - `decisions.reuse-review-not-allowed` is also used when a review names an unselected command, a covered command, or a command with no prior.
4. **All never-neutral matching is case-insensitive**, including folders and `kordrun.config.json`. This only ever makes more paths never-neutral, which is the safe direction.
5. **Retry counting.** A retry counts when its predecessor was `invalid`, `environment-failure`, or completed with any `invalid` result. Without the last case, the Task Flows F001 fixture's "2 retries within the limit" does not come out.
6. **Smaller choices.**
   - v1 check output is unchanged; the new output fields appear only for v2 evidence.
   - v2 evidence must record decisions version 2.
   - The `existing-evidence-for-snapshot` warning is a string that starts with the code, and it scans only top-level `evidence/*.json`.
   - v2 select output also includes `route`, `route_summary`, `explanations` and `content_fingerprint`.
   - For reviewed device reuse, the recorded `delta` is not compared with the recomputed one.

## `plugin-runtime.mjs` change needed
Nothing is needed for routing: `consumer` passes the `verify` arguments to `verifyMain` unchanged. Only the help text at line 668 needs the new select usage, which is Implementer B's file: `verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>]`.

## What delivery and CI readiness read from evidence
- **`delivery.mjs`** reads no verification evidence.
- **`ci-readiness.mjs`** reads more than status and verdict. From the check output it reads `kind`, `status`, `verdict`, `evidence_sha256`, `pending.manual`, `pending.review_only`, `stale_reasons[].code` and the first diagnostic message. It also opens the evidence file to read `decisions.manual_acceptance[].applies/id`, which is the same in decisions v2.
- **Gap:** it does not read `device_status` or the check exit code. Evidence whose verdict is `passed` but whose device status is `failed` or `incomplete` would therefore not block CI readiness. Since the plan excludes changes to CI readiness, this needs a decision from you.

## Commands run
- `node --test tests/config-loader.test.mjs tests/config-contract.test.mjs`: 401 passed, 2 skipped, 0 failed (the test writer had already made the `[1, 2]` and `'3'` changes).
- The six targeted files together (`config-loader`, `config-contract`, `verification`, `config-v2`, `verification-route`, `device-scope`): 563 tests, 560 passed, 2 skipped, 1 failed (AT-12, explained above).
- `node --test --test-name-pattern="AT-12" tests/verification.test.mjs`, after the fix: still fails, now only on the `task-record.mjs` / `progress.mjs` assertion.
- An earlier run of `tests/config-runtime.test.mjs` hit my 900-second timeout while other test runs were going at the same time. That is not evidence of a regression, and I did not re-run it.
- Scratch checks in the scratchpad, not project tests:
  - **v1 identity:** a v1 config resolves the same with the HEAD loader and the new one, apart from the shared label and hash, which come from different package copies.
  - **v2 rules:** every §2.3 code was triggered.
  - **End-to-end through the runtime CLI:** covered-by-run; reuse with `neutral-delta` and `covered-by-reused`; `tools-unrecorded`; a reviewed reuse that passes check; a refused review for `instruction-changed`; a forged route rejected with `evidence.route-mismatch`; `device.expansion-required`; `device_status` incomplete giving exit 1; `usage.v2-only` on a v1 config; the depth limit.

## Limitations
- I did not run the full suite or `npm run check`, as instructed.
- `tests/config-runtime.test.mjs` has no clean result from this round.
- Docs are not updated; that is a later step.
