Both repair-round-1 fixes (D-19 and D-21) are in `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`, inside `enforceProfile`, and the scoped tests pass. I edited only that file and no tests.

## D-21 (m5): enforcement steps aside for structural errors
- **Lines 467-469:** profile enforcement now also returns early when:
  - the dispatch is `mode: new` for a worker that already exists;
  - a dispatch with the same `dispatch_id` is already recorded.
- It already did this for active workers and role mismatches.
- The `stateFor` replay then reports the existing errors, unchanged:
  - `Invalid worker creation/resume/replacement.` for `new` on an existing worker;
  - `Duplicate dispatch ID.` for a duplicate ID.

## D-19 (m3): required replacements must use the generated reason
- **Lines 486-489:** when the recorded mode is `replacement` and the recomputed decision is `replacement-required`, the dispatch's `reason` must exactly equal the reason `dispatch-profile` generated.
- This check runs after the mode check and after the `profile_evidence` comparison.
- Exact error message:
  `A required replacement must record the generated reason from dispatch-profile verbatim: <generated reason>`
- A replacement recorded while the decision is `resume` (a replacement chosen for another reason) still accepts free text.
- A replacement can't be recorded when the decision is `dispatch`, because that means the worker is unknown. The existing mode-mismatch check and the replay already reject that case.

## Scoped verification
`node --test tests/profile-record.test.mjs tools/workflow/workflow.test.mjs`: 79 tests, 77 pass, 0 fail, 2 skipped. The skips are existing platform-specific skips in `workflow.test.mjs`.

I did not run tests aimed specifically at the two new rules; the test writer is adding that coverage in parallel.
