# D021 result (W-tests, completed)

Exact final report returned by the test writer, copied from its completion notification (an interim notification
preceded it). Reported usage: 42 tool uses in this run, 489729 ms, 261068 subagent tokens.

Coordinator note (not part of the report): `tests/verification-fixtures.mjs` (an existing shared helper) was changed
although it was not listed in D021's ownership; the change is additive (optional `transformCheck`) and is disclosed
here for review.

---

# D021 report: repair round 1 tests

All tests pass. I ran one `node --test` over `verification-route`, `device-scope`, `ci-readiness`, `progress-runtime`, `verification` and `verification-dayflow-shape`: 263 tests, 263 pass, 0 fail, 0 skipped. Both implementers' changes were already in the modules when I ran it (`device.expansion-unverifiable` in `device-scope.mjs`, `device-unknown-status` in `ci-readiness.mjs`). I did not run the full suite.

I used the Dayflow-shape file only as a check on my existing C11 changes. It was not changed.

## Tests added or changed, by item
1. **M1** (`tests/verification-route.test.mjs`, 3 tests):
   - A command `check` that covers `validate` (with `reads_neutral_paths`) is run with `reads-neutral-paths` after a docs-only change. Deleted, added and changed neutral files all behave the same. `validate` is `covered-by-run`.
   - The flag counts through the whole coverage closure, so a command that covers `check` also runs.
   - A covering command over unflagged commands is reused.
   - An unchanged snapshot still reuses, and `validate` is `covered-by-reused`.
   - A reviewed reuse is accepted.
   - Without the flag, `check` is reused and `validate` is `covered-by-reused`.
2. **C11** (`tests/device-scope.test.mjs`):
   - `device.expansion-unverifiable` fires for `targeted` and `none` with declared shared paths and no baseline. `expanded` or `full`, no shared paths, a prior delta, or a reused case with an inspectable source are accepted. A reused case with no inspectable source is still refused.
   - There is also an end-to-end `verify check` case: targeted and none are refused with exit 2, expanded passes.
3. **Minor 1:** `device.scope-needs-case` for `expanded` and `full` with no cases.
4. **Minor 2:**
   - With limit 2, R001 to R003 completed with all results invalid gives `blocked-environment`.
   - Limit 3 gives `incomplete`, a valid last run gives `passed`, and environment-failure runs still block.
5. **Minor 4** (`tests/progress-runtime.test.mjs`): with an outcome recorded at T+100, `--now` at T+5 is `active`, at T+60 `probable-stall`, and at T+105 `idle`.
6. **Minor 5:**
   - The resume-under-lock assertions are now unconditional: exit 0, a `progress` member, `recorded: false`, reason `task-locked`.
   - A new wait is recorded first so the resume has something to append. Nothing is written under the lock, and a resume after the lock is released records the change.
7. **Minor 7** (`tests/ci-readiness.test.mjs`): unknown values `mystery`, `skipped` and `PASSED` are blocked with `device-unknown-status`. The known statuses keep their codes, and an absent `device_status` is unchanged.
8. **Nit, `failed` with an environment issue:** `failed`, `passed`, `intermittent` and `not-run` with an `environment_issue` give `device.shape`. `invalid` and `precondition-unmet` do not.
9. **Nit, AT-12 regex** (`tests/verification.test.mjs`):
   - `importsOf` is now a module-level scanner that matches only real import and export-from statements, side-effect imports, dynamic `import()` and `require()`. A new test covers both real and look-alike text.
   - It also replaced the looser regex in the artifact test (AC14). Every existing allowed-import assertion is kept.
10. **Nit, never-neutral lists:** the declared name, folder and root lists in `config-loader.mjs` are parsed from its source and compared with `NEVER_NEUTRAL`. The loader's behavior is checked against `isNeverNeutral` on a 29-path corpus, plus procedures.

## Existing assertions and helpers changed, with reasons
- **`tests/device-scope.test.mjs`:**
  - The default `check` helper now passes an unchanged-snapshot baseline (`priorDelta: delta({})`). Under C11 every other rule would otherwise fail on a missing baseline.
  - The old assertion "`priorDelta: null` gives no diagnostics" is now "`priorDelta: null` with no shared paths gives none". The no-baseline case is covered by the C11 test.
  - The CLI test now builds its baseline evidence from a second select with `--prior` (an origin evidence first).
- **`tests/ci-readiness.test.mjs`:** my own C9 block declares no shared paths, so C11 does not refuse its device sections.
- **`tests/verification-fixtures.mjs`** (a shared helper): `consumerIn` and `ciReadinessIn` gained an optional `{ transformCheck }`, used only for the unknown-status stub.

## Suspected defects
None.
