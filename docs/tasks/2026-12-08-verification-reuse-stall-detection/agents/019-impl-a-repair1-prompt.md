# D019 — resume W-impl-a: repair round 1

Review findings and dispositions: `agents/018-reviewer-result.md`, `plan/007-review-dispositions-r1.md`; decision C11
in `plan/006-decisions.md`. Your items (owned files as before, plus `tools/workflow/ci-readiness.mjs`):

1. **M1** (`verification-route.mjs` `computeRoute`): a command that would be reused is treated as reading neutral
   paths if it or any selected command it covers (transitively) has `reads_neutral_paths: true`; with a non-empty
   change list it runs with reason `reads-neutral-paths`, so its covered commands become `covered-by-run`.
2. **M2 / C11** (`device-scope.mjs` `checkDevice`, and how `verification.mjs` passes the baseline): scope `none` or
   `targeted`, non-empty `sharedPaths`, and no manifest baseline (no prior delta and no reused case with a delta) →
   diagnostic `device.expansion-unverifiable` with a message naming the remedy (a broader scope or `--prior`).
3. **Minor 1**: `device.scope-needs-case` when scope is `expanded` or `full` and `cases` is empty.
4. **Minor 2**: use the same environment-affected predicate (including completed runs with invalid results) for the
   `blocked-environment` status as for retry counting.
5. **Minor 7** (`ci-readiness.mjs`): block on any present `device_status` outside `not-applicable`/`passed`;
   keep `device-failed`, `device-blocked-environment` (blocked) and `device-incomplete` (pending) exactly; any other
   value → `add('blocked', 'verification', 'device-unknown-status', 'device acceptance status is ' + value)`.
6. **Nit**: `environment_issue` on a case result only with outcome `invalid` or `precondition-unmet` (otherwise
   `device.shape`); remove the `'fr' + 'om'` workaround in `device-scope.mjs` (the test writer is tightening the
   AT-12 regex in parallel so plain `from` text in strings is allowed).

The test writer adds tests for all of these in parallel; do not edit tests. Run `node --check` on changed modules and
at most one targeted `node --test` at the end over `tests/verification-route.test.mjs tests/device-scope.test.mjs
tests/ci-readiness.test.mjs` (some new tests may not exist yet; report as observed). No full suite. Report changes,
codes as implemented, commands and results.
