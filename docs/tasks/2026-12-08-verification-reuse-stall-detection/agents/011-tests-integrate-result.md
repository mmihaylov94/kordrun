# D011 result (W-tests, completed)

Exact final report returned by the test writer, copied from its completion notification (an interim notification
"The combined test run is still going in the background…" preceded it). Reported usage: 22 tool uses in this run,
436654 ms, 135023 subagent tokens.

---

# W-tests test report (D008/D009/D011): all my test files pass

## Final results
- The combined run from D011 covered my six new files plus `verification`, `plugin`, `plugin-install` and `config-loader`. It ended at 677 tests, 666 pass, 2 fail, 9 skipped.
- Both failures were mine, and I fixed both afterwards:
  - `plugin-install` AC-01 hard-coded 41 files. It now says 45, because I added three modules and one schema file.
  - The `progress-runtime` supersedes assertion looked at `status.md`. It now reads the `agents/execution.md` ledger, where the reclassification is listed.
- After the fixes, `tests/progress-runtime.test.mjs` passes 7 of 7 on its own. I did not re-run `plugin-install` after its count fix. In the earlier follow-up run (`progress-runtime` plus `plugin-install`), `plugin-install` passed everything, and `progress-runtime` was the only failure, from a regex typo. The first combined run had only the two failures above.
- The 9 skipped tests are existing Windows skips.
- I did not run the full suite or `npm run check`.
- AT-12 in `tests/verification.test.mjs` passes with both implementers' modules. That includes "task-record.mjs never refers to progress.mjs", so Implementer B's statement holds.

## Files written (all under `c:\Users\mmiha\Programming\kordrun-verification\`)
| File | Tests | Acceptance criteria (AC) |
|---|---|---|
| `tests/config-v2.test.mjs` | 25 | 1, 2, 3: v1 golden hashes, v2 rules and pointers, schema bounds, lazy v2 schema |
| `tests/verification-route.test.mjs` | 73 | 3 to 10: coverage, reuse, one-input-changed invalidation, reviewed reuse, CLI flow |
| `tests/device-scope.test.mjs` | 21 | 11 and the device parts of 17 |
| `tests/progress-classifier.test.mjs` | 26 | 12, 13, 16 |
| `tests/progress-runtime.test.mjs` | 7 | 12, 14, 15 |
| `tests/verification-dayflow-shape.test.mjs` | 9 | 17: route counts for the six Dayflow-shaped rows and the three device fixtures |
| `tests/verification-v2-fixtures.mjs` | helper | not a test; deliberately not in `scripts.test` |

- **Device (`device-scope`):** it covers `checkDevice`, `retryChains` and the five `device_status` values. The CLI `device.expansion-required` case passes end to end.
- **Progress classifier:** it has the eight states and their precedence, the measures identity with a hand-computed fixture plus 60 generated rounds, gap detection and the AC16 no-process-API scan.
- **Progress runtime:**
  - It covers the live view with `--now`, exit codes 0/1/2/3, and read-only behaviour with no lock.
  - `--record` is tested for appending on change only, after-the-fact gaps, and a superseding reclassification that leaves older records untouched.
  - The input frequency rules, resume integration for tasks that have progress records, `progressSection`, and v2 thresholds and `expected_minutes` are covered too.
- **Dayflow shape:** `android-build` covers host-tests and shared-check, but not assemble-debug. The test never reads a Dayflow checkout.
  - Row 1: 2 run, 2 covered.
  - Docs plus CLAUDE.md: `instruction-changed`.
  - Code after code: `content-affecting`.
  - Docs-only: 0 run, 2 reused with prior evidence, 2 run without it.
  - Planner Shortcuts: a forced rerun is expressed as extra arguments, which gives `coverage-blocked-extra-args`.
  - Navigation F001: automatic reuse when tools are recorded on both sides; otherwise `tools-unrecorded`, then reviewed reuse.
  - Device fixtures: Task Flows F001 is `incomplete`; a targeted scope after a shared-path change is refused; Task Flows F002 and Planner Shortcuts F002 pass; an unreviewed reuse and a wrong run fingerprint are refused.
- **Not asserted:** the plan's "time saving" column, because it is not established.

`package.json` `scripts.test` now ends with the six new test files. Nothing else in `package.json` changed.

## Existing assertions changed
- **`tests/verification.test.mjs`:**
  - The hook path now forbids `verification-route.mjs`, `device-scope.mjs` and `progress.mjs`, and verify must not load `progress.mjs`.
  - The AT-12 import map covers the new modules.
  - `progress.mjs` must have no imports and no `process` reference, and the runtime may import it only dynamically.
  - `task-record.mjs` and `audit-report.mjs` must not mention it.
  - The AC14 artifact list includes the new modules and the v2 schema.
  - The `decisions.schema-version` and `evidence.schema-version` "unsupported" cases changed from 2 to 3, because 2 is now supported.
- **`tests/plugin-install.test.mjs`:** `RUNTIME_FILES` and `ASSET_FILES` gained the new files, and the count went from 41 to 45.
- **`tests/plugin.test.mjs`:** the CRLF copy list gained the three modules and the v2 schema.
- **`tests/config-loader.test.mjs`:** the supported versions are now `[1, 2]`, the R-03a unsupported literal is `'3'`, and the message reads `supported: 1, 2`.

## D011 items
1. **C10:** the classifier tests now state the restated clause.
   - (a) Collector status alone never changes the state or reason code.
   - (b) Adding collector observations never raises the alarm rank, checked over 8 scenarios and 10 times each.
   - A silent stall ends when the collector shows later activity.
   - The inside-declared-wait test no longer claims that removing observations never causes a stall.
2. **Store isolation:** `progress-runtime` uses `createProject`'s guard environment, with `DAYFLOW_REQUIRE_OVERRIDES=1` and no audit or collector location variables. A test asserts this and that the collector is `unavailable`, so the machine's real user store is never read.
3. **Git repository:** the fixtures use real temporary git repositories, so the task lock works. In-process recording uses `adoptLegacy: true` for the handwritten views of the bootstrap task.
4. **AT-12:** confirmed above.

## Deviations I aligned the tests to
- **Gap detection start:** with no recorded state it starts at the first `progress` record. A task with no progress record gets no after-the-fact gaps. The plan only says "since the last progress-state", so this is a plan gap rather than a bug. My test declares a progress record first.
- **Past-reset declaration:** a usage-limit wait declared after the fact whose reset has already passed is complete and never open, so no end record is valid.
- **Status section:** `status.md` shows the Progress section for any task with a `progress` or `progress-state` record, and the section reads "Last recorded state: none." before any state is recorded.
- **CI waits:** a CI wait longer than the CI threshold is `long-running`, not `waiting-ci`. My precedence table now compares at 20 minutes.
- **Task lock:** the task lock's existing `process.kill(pid, 0)` liveness probe is the one allowed `kill` form in the AC16 scan.

## Ambiguities, and the assumption each test makes
- `--prior` is a task-relative `evidence/x.json` path.
- `--context` is `{ tools: {...} }`.
- A prior chain deeper than 10 hops is refused. This is Implementer A's deviation 2; I did not pin it.
- Failure order for the primary reason code follows the plan's list.
- Select applies reviews only to run-candidates.

## Limitations
- Mode, type and link changes cannot be made through the CLI on Windows, so they are tested only in pure `computeRoute`.
- `platform-changed` is also tested only in pure `computeRoute`.
- I read AC12's "removing collector observations never makes a stall" as it applies to waits within the multiple, and then superseded that wording with C10.

## Suspected implementation defects
None. Every failure I saw traced to my own test or to a documented deviation.
