Resume as W-tests for F002 repair round 1. You own `tests/profile-report.test.mjs` only. Do not edit production code or docs.

Changed facts since your last turn (agents/039-reviewer-f002-result.md; decisions D-47, D-48 in follow-ups/F002/decisions.md):

1. **D-47 (f1).** In F002 (b), case "requests but no lifecycle hooks at all" (about :967), replace
   `assert.ok([0, null].includes(item.lifecycle_activations), ...)` with
   `assert.equal(item.lifecycle_activations, null)`. The code returns null when there is no lifecycle evidence.
2. **D-48 (f2), direct unit test.** Add one test that calls the exported `dispatchProfiles` from
   `tools/workflow/audit-report.mjs` directly (add it to the existing import). Build:
   - verified-shaped records with one `new` dispatch D001 for runtime ID R and its result (no resume);
   - `agents`: a single windowed row for R with `activations: 1` and some requests/observed values;
   - `events`/`bindings`: the windowed set (one SubagentStart for R, in a bound session);
   - `lifecycleEvents`/`lifecycleBindings`: the unwindowed set with two distinct SubagentStart events for R
     (distinct `event_id`s) in the bound session(s).
   Assert D001 is `shared_runtime`, `lifecycle_activations` is 2, observed values and requests are null,
   and exactly one shared entry for R exists with `activations` 2 and the windowed request count. Also assert
   that the same input with `lifecycleEvents`/`lifecycleBindings` equal to the windowed set gives
   `dispatch` attribution with `lifecycle_activations` 1 (so the test pins the task-wide input, not a constant).
   Read `dispatchProfiles` (:620-765) for the exact record and row shapes it consumes; reuse existing helpers
   where they fit. Label it as fixture coverage like the other F002 tests.

Run only `node --test tests/profile-report.test.mjs` and report the counts. Do not weaken any other assertion.
Return the changes with `file:line`, the run counts and any limitation.
