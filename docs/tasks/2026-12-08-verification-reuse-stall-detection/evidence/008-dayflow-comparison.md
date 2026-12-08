# Dayflow-shaped comparison (AC17)

Coordinator-written comparison of the recorded Dayflow runs with the routes the new code selects for the same
shapes. Sources:

- **New behavior:** the test `AC17 Dayflow-shaped comparison` in `tests/verification-dayflow-shape.test.mjs`, which
  passed in the S3 full run (`evidence/007-checks-s3.md`, lines 61–73). The fixture is a self-contained temporary git
  repository with Dayflow's four Android commands in a version 2 config.
  - Coverage is declared explicitly as `android-build.covers: ["android-host-tests","android-shared-check"]`, taken
    from the Dayflow command description. `android-assemble-debug` is deliberately not covered, because that
    description does not mention the debug APK.
  - Neutral paths are `docs/**/*.md` and `README.md`.
  - The fixture does not run Gradle. It checks route selection and evidence validation, not build behavior.
- **Recorded runs:** the Dayflow version 1 evidence files listed below, read-only. The Dayflow repository, its config
  and its audits were not changed, and no live Dayflow Gradle or device run was made (plan Q5 (a)).

## Local check routes

| Recorded run (Dayflow evidence) | Recorded | Route on the fixture (S3 test title) | Recorded duration |
| --- | --- | --- | --- |
| Task Flows 006 (code), `2026-12-07-task-flows/evidence/006-verification.json` | 4 commands run in sequence | 2 run (build, debug assemble), 2 covered (`covered-by-run`) | build 11m 36s; others not recorded |
| Task Flows 008 (docs plus `CLAUDE.md`), `…/008-verification.json` | 0 run: manual whole reuse of 006 with a reviewer rationale | 2 run, 2 covered (`instruction-changed`). Stricter than the manual reuse, by design: instruction files are never neutral | — |
| Task Flows 010 (code after code), `…/010-verification.json` | 4 run | 2 run, 2 covered (`content-affecting`) | build 6m 4s; others not recorded |
| Task Flows 012 (docs-only after code), `…/012-verification.json` | 4 run, plus a forced host-test rerun (1709 tests) because Gradle reported the task up to date | (a) with evidence for the code-equal snapshot: 0 run, 2 reused, 2 covered by reused; (b) without it: 2 run | build 4m 44s; forced rerun not timed |
| Planner Shortcuts 005, `2026-12-08-planner-shortcuts/evidence/005-verification.json` | 4 run (host tests and shared check forced with `--rerun`) | 2 run, 2 covered; the recorded empty `extra_args` change nothing | host tests 1m 45s; build 4m 59s |
| Planner Shortcuts 006-f001, `…/006-f001-verification.json` | 4 run (two forced reruns) | 2 run, 2 covered | build 5m 29s |
| Navigation and Checklists F001 repair (only `docs/DATA_MODEL.md` changed), `2026-12-06-navigation-task-checklists/follow-ups/F001/outcomes/001.md` | manual comparison plus reviewer, no rerun | 0 run: automatic reuse (`neutral-delta`) when tools are recorded on both sides; otherwise reviewed reuse | — |

Row 012 (a) depends on Kordrun evidence existing for the code-equal snapshot. The Dayflow record has no such evidence
for c10f4b0, so that row is conditional. The fixture's change there is limited to `docs/*.md`. Whether the recorded
cfad920 commit touched never-neutral files was not confirmed.

### Run counts

Across the five code-bearing rows (006, 010, 005, 006-f001, and 012 without prior evidence), the recorded runs
executed 20 commands (4 each). The new route runs 10 (2 each) and records the other 10 as covered, each with the
covering command and its reason. Where the code-equal evidence exists (012 (a)) and for the Navigation F001 shape,
it runs none. Row 008 runs 2 where the recorded run used a manual reuse, because `CLAUDE.md` is an instruction file.

### Time saving: not established

Dayflow's version 1 evidence records no per-command duration. The only durations are Gradle's "BUILD SUCCESSFUL in …"
lines in the summaries: the full build in each row, and the forced host-test rerun in Planner Shortcuts 005 (1m 45s).

Removing the separate host-test and shared-check runs does not save their full time. The build runs those tasks
itself, and in the recorded order it ran after them, so it probably found them up to date (critic m2,
`agents/004-critic-result.md`). Under the new route the build would execute them, so part of their time moves into
the build.

So these records show fewer command runs and Gradle invocations. They establish no wall-clock saving, and none is
claimed.

## Device scope

The `device fixtures` subtest passed. It used the shapes of the recorded follow-ups:

- **Task Flows F001** (`…/follow-ups/F001/evidence/002-device-verification.md`): three runs.
  - R001: completed, with 17 acceptance cases `invalid` because of display state.
  - R002: an `environment-failure` (system dialog) retrying R001.
  - R003: completed, with one case `intermittent`.
  - The result is 2 retries (within the default limit of 2), status `incomplete` and scope `expanded`, because the
    fixture's change touches declared shared paths. The shared-path claim is a fixture assumption, not a fact about
    the recorded change.
- **Task Flows F002:** `targeted` with a reproduction case; status `passed`.
- **Planner Shortcuts F002:** `targeted`, with the gesture classes rerun and the other classes recorded as reviewed
  reuse; status `passed`.
- **N1 scenario:** after a shared-path edit, the template default `device: null` is refused with
  `device.expansion-required`. The first round passes only with a reviewed `none` (decision C12).

## Not verified

- No live Dayflow run. The route was checked on the fixture, not on the Dayflow repository, which still uses its
  version 1 config.
- No real emulator. The retry chains and statuses come from recorded shapes.
- Whether the Gradle build actually re-executes the covered tasks on a clean cache was not measured.
