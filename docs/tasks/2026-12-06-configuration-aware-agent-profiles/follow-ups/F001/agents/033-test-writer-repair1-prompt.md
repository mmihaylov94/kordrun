Resume as W-tests for F001 repair round 1. You own `tests/profile-record.test.mjs` and `tests/profile-report.test.mjs`.

Read the review findings m1 to m3 in `follow-ups/F001/agents/030-reviewer-f001-result.md` and the dispositions D-35 to D-37 in `follow-ups/F001/decisions.md`. W-impl-a (agents/031) and W-impl-b (agents/032) are making the matching code changes in parallel.

Add or adjust these tests:

1. **m1, `profile-record`.** Use an unconfigured task, or a non-`kordrun:` role, so that `enforceProfile` does not apply.
   - Set up the sequence: W1 is new with runtime ID A, completed. Then a replacement with a null runtime ID, whose result is also recorded with no runtime ID.
   - A resume naming A must be rejected. The task directory must stay byte-identical.
   - A resume naming a fresh ID B is accepted.
2. **m2, `profile-report`.** The original dispatch and its result both lack a runtime ID, and the resume's result carries R. Telemetry exists for R.
   - The resume has `observation_attribution` `shared_runtime` and null observed values.
   - `dispatch_shared_runtime` has one entry for R, listing the resume, with the values counted once.
   - The Markdown shows "unknown".
3. **m3, `profile-report`.** A non-resume dispatch with no runtime ID has sent values `{models: null, efforts: null, agent_call_observed: null}`, and its sent comparisons read `unknown (no attributable telemetry)`.
   - Update the pinned wording near `:314-315` in that case.
   - Keep the case of a runtime ID with no row as "not observed".
   - A resume still shows "nothing sent".

**Do not run tests.** The coordinator runs the scoped checks after all writers join.

**Return:** the tests you added or changed, with their names.
