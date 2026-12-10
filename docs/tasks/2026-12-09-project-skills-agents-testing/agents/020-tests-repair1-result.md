Repair round 1 is mostly done. As instructed, I held back the A-dependent runs and m10 until A joins; tell me when it has and I'll run the scoped command and measure the shard weights.

## Done and run (not A-dependent)

- **`tools/workflow/workflow.test.mjs`, the two failing tests (:271 and :536).**
  - Both now call `validate(root, { profiles: templateProfiles(projectRoot) })`, the same pattern the VP tests use. `templateProfiles` is imported from `./validate.mjs`.
  - No assertion was weakened, and the import line is the only change outside those two tests.
  - Run of the file: 55 tests, 53 pass, 0 fail, 2 skipped.
- **m5: `asBeforeDefaultsChange` in `tests/config-v2.test.mjs`.** It now takes `{ rewriteEffort }`, which is false when the project sets its own test-writer effort.
  - Dayflow is never rewritten. Before any mapping, the test asserts that its project and effective test-writer effort is `high`, so a dropped override now changes the digest.
  - The hypothetical example sets no effort. The test asserts that its effective effort is `medium`, and rewrites only that.
  - Run of the file: 25 tests, 25 pass.
- **M1 and m7: `tests/routing-replay.test.mjs`.**
  - The file's header comment and a printed `HEADER` constant now state the three points from decision 006, plus two things:
    - that the differences are not gains of this task alone;
    - what this task's own part is.
  - The fixture-consistency test now compares each `source.json` record hash, on LF-normalised content, against `docs/tasks/<source>/records/NNNNNN.json`. It runs whenever that directory exists, and it also checks the record count. It passed alone. I did not re-run the full replay test.

The new replay header, verbatim (printed before the `source:` line):
```
Routing replay: structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)
Reading the counts:
  - the after side forces the lightweight route on every scope; PR #16's main scope used the full route
  - check runs become `verify run`, which comes from PR #15
  - the before command executions are a re-enactment that the fixture determines, not executions PR #16 measured
  - so the differences come from the combined rules of PR #15, PR #16 and this task, not from this task alone;
    this task's own part: the lightweight route refuses a test writer, no test-writer or check-runner dispatch is needed, and a resume reuses agent and skills
```

## Written, not run (A-dependent)

- **m6: specific message fragments.**
  - In `routing-record.test.mjs` and `routing-skills.test.mjs`, 33 refusal assertions now match specific message fragments instead of broad alternations.
  - Examples: `/definition hash differs from the current/`, `/A resume inherits agent from D001/`, `/skill release-notes is manual-only/`, `/skill nonexistent is not eligible \(missing\)/`.
  - The fragments come from the current `task-record.mjs` source. If A changed any wording, I'll fix them after the first run.
  - `node --check` passes on both files.
- **m2: invalid skill names.** A new test in `routing-skills.test.mjs`:
  - commits a skill directory named `[tr]anslate`;
  - expects routing to exclude it with reason `name-invalid`, and `translate` to stay eligible with its own hash;
  - expects the recorder to refuse `[tr]anslate`, `trans*` and `t?anslate`. Windows cannot create the `*` and `?` names as directories, so those two are recorder events only.

  The `[tr]anslate` refusal accepts either `a skill name matches` or `is not eligible (name-invalid)` for now. I'll pin it once A's actual message is visible.
- **m3: dropped specialist.** A new test in `routing-agents.test.mjs` covers an anchored specialist that was removed from the declared specialists. It expects:
  - dispatch-profile to exit 1 with `blocked` and an `agent.not-declared` diagnostic that mentions `--agent kordrun:implementer`;
  - `--agent android-ui` to give `usage.agent` (exit 2);
  - `--agent kordrun:implementer` to give `replacement-required`, with a reason naming both agents.

## Still to do once A has joined

1. Run `node --test tests/routing-skills.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/routing-replay.test.mjs tests/config-v2.test.mjs tools/workflow/workflow.test.mjs`.
2. Fix any m6 fragment mismatches and pin the m2 refusal fragment.
3. m10: measure routing-skills, routing-agents, routing-record and test-writer-routing one at a time, set those weights in `scripts/test-shards.mjs`, and drop the `'estimated'` marker on all four. The replay's 58.6 s weight is already measured.

## Files changed

All paths are under `c:\Users\mmiha\Programming\kordrun\`:
- `tools\workflow\workflow.test.mjs`
- `tests\config-v2.test.mjs`
- `tests\routing-replay.test.mjs`
- `tests\routing-record.test.mjs`
- `tests\routing-skills.test.mjs`
- `tests\routing-agents.test.mjs`
