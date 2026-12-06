Finding F1 is fixed: a replacement can no longer record a runtime ID the worker had before, and `tests/profile-record.test.mjs` passes 34/34, including the four F001 F1 tests. I changed only `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`.

## Changes
- **Keeping retired IDs (lines 309-314):** each worker now carries a `retired_runtime_ids` list.
  - On a replacement, the worker's current runtime ID is added to the list if it isn't already there. Earlier entries carry over from replacement to replacement.
  - A resume or a result never clears the list.
  - Replay never rejects anything because of this list, so already stored histories (including the old reuse shape) still read through `readRecords`, `--render` and `workerState`.
- **Exposing them (line 444):** `workerState` returns `retired_runtime_ids` for each worker. This is additive; nothing else in the shape changed.
- **New check (lines 454-477, called at line 662):** `enforceRuntimeIdentity` runs in `recordTask` on the new event only, before the record file and views are written. It applies to configured and unconfigured tasks and runs before `enforceProfile`. It rejects:
  - a replacement dispatch that supplies a runtime ID the worker has retired: `A replacement must not reuse a previous runtime ID of &lt;worker&gt; (&lt;id&gt;); record the replacement's own runtime ID.`
  - a result whose runtime ID the worker has retired and which differs from the worker's current ID: `A replacement result must not reuse a previous runtime ID of &lt;worker&gt; (&lt;id&gt;); record the replacement's own runtime ID.` When the dispatch was not itself a replacement, the message starts `A result must not reuse ...`.
- If a replacement dispatch names the immediately previous ID, the existing replay error `A replacement must not reuse the previous runtime ID.` is still the one reported.
- Duplicate dispatch IDs and results for missing or already finished dispatches are left to the existing replay errors.
- A replacement result with a new ID is accepted, and a later resume must name that new ID under the existing resume rule.
- Dispatch-profile decisions, `profile_evidence`, and model, effort and turn-limit behaviour are unchanged.

## Verification
`node --test tests/profile-record.test.mjs`: 34 tests, 34 pass, 0 fail, 0 skipped, exit 0. I ran nothing else, as instructed.

## Limitations
- **Broader than the brief:** the result check covers any dispatch, not only replacements. This catches a resume after a replacement whose own ID was never recorded, if its result then names a retired ID.
- **Exception for old histories:** a result that repeats the worker's current ID is allowed even if that ID is also in the retired list. Without this, follow-up results on an already stored reuse history would be blocked.
- **`dispatch-profile` doesn't use the list:** a resume of a stored reuse history still targets the reused ID. I left this alone because dispatch-profile decisions were out of scope.
