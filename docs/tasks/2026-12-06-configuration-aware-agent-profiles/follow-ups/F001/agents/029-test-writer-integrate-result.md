All six superseded assertions in `tests/profile-report.test.mjs` now assert the new behavior, and every scoped check passes with no failures. I changed no production code, `tests/profile-record.test.mjs` or `tests/runtime-fixtures.mjs`. I didn't run the full suite.

**Changes per test**

1. **Dispatches array and section (:217).**
   - The expected top-level keys are now `[...EXPORT_KEYS, 'dispatches', 'dispatch_shared_runtime']`.
   - I added two checks: `dispatch_shared_runtime` is an array, and its only entry is `agent-plan`, the runtime ID used by D001 and D002.
2. **Separate columns (:231).**
   - The old assertions on D001's models, request effort, stop-hook effort and 2 requests are replaced. D001 now asserts all four values are null.
   - The same four values (`['claude-sonnet-5-5']`, `['low']`, `['medium']`, 2) are asserted in the `dispatch_shared_runtime` entry. The stop-hook effort stays separate from the request effort there.
   - I added a check that the attributable D003 keeps its per-dispatch values: opus model, effort `high` for both request and stop hook, 1 request.
3. **Comparisons (:252).**
   - D001's observed model and effort comparisons are now `unknown (shared runtime telemetry)`, and its sent comparisons stay `sent as prescribed`.
   - The Markdown check now looks for the `unknown (shared runtime telemetry)` text instead of `consistent (alias family)`.
   - I added a single-dispatch project in the same test that still asserts `observation_attribution === 'dispatch'`, `consistent (alias family)` and `matches`, in JSON and Markdown. That keeps the alias-family rule tested.
4. **Missing telemetry (:289).** The test is renamed to say observed values are "unknown" and hook-sent values are "not observed".
   - D004's comparisons are now sent `not observed` and observed `unknown (no attributable telemetry)`.
   - Its `observed.models`, `request_efforts` and `stop_hook_efforts` are `null`.
   - Its `observation_attribution` is `not_joined`, and it appears in no shared entry.
   - Its Markdown rows contain the unknown text.
   - The "no observed agent row" note, `requests` null, `agent_call_observed` false and the second half of the test are unchanged.
5. **A resume shares its worker row (:308).**
   - The observed comparisons for the resume are now `unknown (shared runtime telemetry)`.
   - The check "resume.observed equals D001.observed" now means both are null.
   - The shared entry has `dispatch_ids` `['D001','D002']`, models `['claude-sonnet-5-5']` and 2 requests, reported once.
   - The notes must match `/runtime ID shared with D00x/` and `/Shared runtime telemetry/`.
   - The checks on nothing sent, `in_effect_from`, the Markdown line and the single agent row are unchanged.
6. **Hook-time configured note (:333).**
   - D001 is shared, so its `hook_configured` is null and it has no per-dispatch note.
   - The shared entry's `hook_configured` must include model `opus` and effort `high`.
   - The negative checks on D003 and D005 are unchanged.
   - The note itself is now tested on a new attributable single-dispatch project, where the hook configured opus/high against recorded sonnet/low. There `hook_configured` equals `{models:['opus'], efforts:['high']}` and the note appears in the notes and the Markdown.

**Commands and counts**

- `node --test tests/profile-record.test.mjs tests/profile-report.test.mjs`: 62 tests, 62 pass, 0 fail, exit 0.
- `node --test tests/outcome-record.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/workflow.test.mjs`: 101 tests, 99 pass, 0 fail, 2 skipped, exit 0. It took about 84 s.

A first rerun after my edits had one failure, a `ReferenceError` in my own edit. A local `const [shared]` shadowed the `shared()` helper in test 2, so I renamed it to `entry`. A report-file rerun then gave 28 of 28.

**Raw output** (all in `C:\Users\mmiha\AppData\Local\Temp\claude\s\537373743181\scratchpad\`)
- `f001-run6.txt`: the final profile-record and profile-report run.
- `f001-run7.txt`: the outside-caller run.

**File changed:** `c:\Users\mmiha\Programming\kordrun\tests\profile-report.test.mjs`
