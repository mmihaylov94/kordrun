Resume as W-impl-a for F001 repair round 1. Change only `tools/workflow/task-record.mjs`.

Read the review finding m1 in `follow-ups/F001/agents/030-reviewer-f001-result.md` and the disposition D-35 in `follow-ups/F001/decisions.md`.

## The problem

In `enforceRuntimeIdentity`, the dispatch branch checks only `mode === 'replacement'`. That leaves a bypass:
1. A replacement's result is recorded without a runtime ID, so `worker.runtime_id` stays null.
2. A resume can then name a retired ID. The replay allows it, because the resume rule applies only when the ID is known.
3. The resume's result then passes the "repeat the current ID" exemption.

## The fix

- Apply the retired-ID check to every dispatch whose mode is not `new`. That covers replacements and resumes.
- The message for a resume should read: "A resume must not reuse a previous runtime ID of <worker> (<id>); a replaced runtime is not resumable."
- Keep everything else unchanged. Stored histories must stay readable, and the check stays new-event-only.

W-impl-b is editing `audit-report.mjs` and `AUDIT.md` in parallel. W-tests adds the fixture.

**Do not run tests.** The coordinator runs the scoped checks after all writers join.

**Return:** the change, with line references.
