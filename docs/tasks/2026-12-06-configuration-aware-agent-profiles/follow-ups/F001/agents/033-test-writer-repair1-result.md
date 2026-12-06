I added and changed tests for m1 to m3 and did not run any of them, as instructed. I checked only that both files parse with `node --check`. The new tests assume the retired-ID check and the m2/m3 report behavior from agents/031 and 032, so I haven't seen them pass or fail.

**`tests/profile-record.test.mjs`, new test (m1)**

`F001 R1 m1 (fixture) a resume naming a runtime ID retired by a replacement whose result had no ID is rejected untouched; a fresh ID is accepted`

It has two subtests that use the non-`kordrun:` role `reviewer-x`, so `enforceProfile` does not apply: "a configured task, non-kordrun role" and "an unconfigured task". The unconfigured one passes `--adopt-legacy`.
- Setup: W1 is dispatched new with runtime ID `agent-A` and completed. A replacement D002 is recorded with a null runtime ID, and its result is recorded with no runtime ID, so the worker's runtime ID stays null.
- A resume D003 naming `agent-A` is rejected through `h.reject`, which checks that the whole task directory is byte-identical. The message must match `RETIRED`, and the worker's `retired_runtime_ids` must include `agent-A`.
- A resume naming `agent-B` is recorded. A result for it naming `agent-A` is rejected. A result naming `agent-B` is accepted, and the worker's runtime ID becomes `agent-B` with `agent-A` still retired.

**`tests/profile-report.test.mjs`, new tests**

- `F001 R1 m2 (fixture) a resume is never attributable, even when it is the only dispatch with a recorded runtime ID (the original call has none)`
  - A configured planner D001 makes the section appear. D002 is a new non-kordrun `reviewer-x` dispatch with no runtime ID on the dispatch or its result. D003 is its resume, and its result carries `agent-gen`. Telemetry exists for `agent-gen`.
  - Expected for D003: `observation_attribution` is `shared_runtime`, all four observed values and `hook_configured` are `null`, and the model string appears nowhere in D003's JSON.
  - D002 is `not_joined`.
  - `dispatch_shared_runtime` has exactly one entry, for `agent-gen`, listing D003, with the model and 2 requests counted once.
  - D003's Markdown rows read `unknown` and have no model. The shared table has the runtime ID, D003, the model and a cell of `2`.
  - I did not assert D003's comparisons. Without profile evidence they read "not applicable (no profile evidence)", so the test only covers the observed values and the Markdown.
- `F001 R1 m3 (fixture) a resume still reports "nothing sent" from the mechanism, not from an observation`
  - The resume's `sent` is `{models: [], efforts: [], agent_call_observed: false}`.
  - Its sent comparisons read `not applicable (resume sends nothing)`, and its Markdown row shows `nothing sent (resume)`.
  - The original call keeps `{['sonnet'], ['low'], true}`.
- `F001 R1 m3 (fixture) a non-resume dispatch without a runtime ID has unknown hook-sent values in JSON and Markdown`
  - `sent` is `{models: null, efforts: null, agent_call_observed: null}`.
  - Both sent comparisons read `unknown (no attributable telemetry)`.
  - The Markdown row contains that text, and its first-table cells do not contain `not observed`.

**Changed existing test**

`F001 F2 (g)` (a dispatch without a runtime ID or without an observed row) used to assert `agent_call_observed === false` and sent comparisons of `not observed` for both D001 and D002. It now splits them. D001, which has no runtime ID, asserts the `null` sent values and the `unknown (no attributable telemetry)` sent comparisons. D002, which has a runtime ID but no row, still asserts `{models: [], efforts: [], agent_call_observed: false}` and `not observed`, so that case is kept.

The "missing telemetry" test needed no change: D004 has a runtime ID and no row, and its `agent_call_observed` of `false` and `not observed` comparisons stay valid.

**Files changed**
- `c:\Users\mmiha\Programming\kordrun\tests\profile-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\profile-report.test.mjs`
