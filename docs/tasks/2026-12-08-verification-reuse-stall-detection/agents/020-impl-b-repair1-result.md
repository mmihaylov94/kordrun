# D020 result (W-impl-b, completed)

Exact final report returned by Implementer B, copied from its completion notification. Reported usage: 10 tool uses in
this run, 129381 ms, 230397 subagent tokens (cumulative). Coordinator note: the "AC12 contradiction" it mentions was
settled by decision C10.

---

# D020 repair round 1 report (W-impl-b): Minor 4

Minor 4 is fixed. `runtime progress <task-dir> --now <iso>` now judges pending work from the records recorded at or before `--now`. A `--now` that falls before a later result or outcome record is no longer reported as `idle`. The two progress test files pass.

## Change (only `c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\plugin-runtime.mjs`)
- `evaluateProgress(progress, records, settings, collector, nowMs, { recording = false })`:
  - **Live view (any `--now`):** it uses only the records with `recorded_at <= now`. That covers observations, waits, pending work and phase (through `taskProgressContext`), the `would_record` plan, and `previous_recorded_state`.
  - **Recording (`progress --record` and the resume integration):** both call sites pass `{ recording: true }`. The plan is built from every verified record, because new `progress-state` records must chain to the last stored one. Pending work is still worked out from records at or before the recording clock.
- `progress.mjs`, `task-record.mjs`, `audit-report.mjs` and the tests are unchanged.

## Commands and results
- `node --check tools/workflow/plugin-runtime.mjs`: OK.
- Scratch check `C:\Users\mmiha\AppData\Local\Temp\claude\s\491716877017\scratchpad\minor4.mjs`, outside the repo. It builds a temporary bootstrap task: dispatch at minute 0, result at 60, outcome at 61.
  - `--now` at minute 30 gives `active` / `in-declared-wait`; before the fix this was `idle`.
  - `--now` at minute 90 gives `idle` / `no-pending-work`.
- `node --test --test-reporter=tap tests/progress-runtime.test.mjs tests/progress-classifier.test.mjs`, run once: 33 tests, 33 pass, 0 fail, 0 skipped.

## Limitations
- I did not check whether those two test files already contain the test writer's new Minor 4 test; I ran whatever was in the tree.
- No full suite or `npm run check`, as instructed.
- The open points from my D007 report still apply, including the AC12 contradiction about collector observations.
