<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
# F001-1 report (W-impl-a): declared waits now count as pending after the outcome

`taskProgressContext` now treats any open declared wait as pending work, including after the final outcome. All 6 F001-1 regression tests pass.

## Diff summary (`tools/workflow/progress.mjs` only; 19 lines added, 6 removed)
- **`taskProgressContext`**, implementing F001-C1:
  - It now tracks a second set of open declared waits. Only `progress` records whose `wait` has a kind in `WAIT_KINDS` and a usable record time are tracked.
  - Each wait is keyed by kind and ref (`kind + '\u0000' + (ref ?? '')`).
  - A `start` opens the wait, except one declared after the fact whose `resets_at` is at or before the record time. An `end` closes the open wait with the same key. This is the same behaviour as `waitsFromRecords`.
  - The pending value at each record is now `active.size > 0 || !outcome || declaredOpen.size > 0`, using record times, so `pending_at` still answers only for records recorded at or before that time.
  - Phase tracking is unchanged, including for a `progress` record that carries both a phase and a wait. Implicit agent waits (dispatch/result) are unchanged.
- **Doc comment** above `taskProgressContext` now describes the declared-wait rule.
- **`no-pending-work` text** in `reasonText` now reads: "No pending work: no dispatch is awaiting its result, no declared wait is open and a final outcome is recorded for the current scope." The reason code is unchanged, and no test asserts this text.
- My first edit wrote a literal NUL byte into the key string through shell escaping. I replaced it with the `\u0000` escape and confirmed the file has no NUL or other control bytes. `node --check` passes.

## Scoped test result
`node --test --test-name-pattern="F001-1" tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs`: 6 tests, 6 passed, 0 failed. These cover:
- `taskProgressContext`: `pending` and `pending_at` before, inside and after the wait.
- A usage-limit wait declared after the fact.
- Any declared wait kind, keyed by kind and ref.
- The classifier: `waiting-ci`, then `long-running`, then `idle`.
- The CLI `--now` path.
- `--record` transitions.

## Doc sentences
- **`docs/USER_WORKFLOWS.md:753`** is the only place that defines `idle`, and it does not state the old rule: `| idle | No pending work | Nothing |`. It is not wrong. Optional one-sentence clarification for the docs worker:
  > `| idle | No pending work: no dispatch awaits its result, no declared wait is open, and the current scope has its final outcome | Nothing |`
- **`plugin/docs` and `plugin/skills`:** I found no statement of when the state is `idle`.
