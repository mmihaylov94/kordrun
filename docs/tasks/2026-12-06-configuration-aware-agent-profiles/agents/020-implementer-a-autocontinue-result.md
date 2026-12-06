The notification that just arrived is only the background wait helper for the test run finishing. My repair-round-1 report above still stands.

Both fixes are in `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`, inside `enforceProfile`:

- **D-21 (lines 467-469):** profile checks now step aside in two more cases, so the existing replay error is reported instead.
  - `mode: new` on a worker that already exists gives `Invalid worker creation/resume/replacement.`
  - A repeated `dispatch_id` gives `Duplicate dispatch ID.`
- **D-19 (lines 486-489):** a `replacement` recorded when the runtime decision is `replacement-required` must carry the generated reason exactly. Otherwise the record is rejected with `A required replacement must record the generated reason from dispatch-profile verbatim: <generated reason>`. A replacement chosen while the decision is `resume` still accepts free text.

`node --test tests/profile-record.test.mjs tools/workflow/workflow.test.mjs`: 79 tests, 77 pass, 0 fail, 2 skipped. The skips are platform skips already in `workflow.test.mjs`. I edited no test files. No tests specifically covering these two rules have been run yet; the test writer is adding them.
