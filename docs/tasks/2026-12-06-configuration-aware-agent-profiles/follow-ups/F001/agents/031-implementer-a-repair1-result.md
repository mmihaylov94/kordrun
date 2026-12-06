The m1 bypass is closed: the retired-ID check now covers resume dispatches as well as replacements. Per your instruction I ran no tests; I only confirmed that the module still loads. The only file changed is `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`.

## Change (in `enforceRuntimeIdentity`, lines 454-473)
- **Lines 465-466:** the dispatch check now applies to every dispatch whose mode is not `new`, instead of only `replacement`. It still runs on the new event only, in `recordTask`, before anything is written.
- **Lines 467-469:** the error depends on the mode.
  - A resume gets: `A resume must not reuse a previous runtime ID of <worker> (<id>); a replaced runtime is not resumable.`
  - A replacement keeps: `A replacement must not reuse a previous runtime ID of <worker> (<id>); record the replacement's own runtime ID.`
- **Lines 455, 463-464:** the doc comment and inline comment are updated to match.

This closes the path m1 described. When a replacement's result was recorded without an ID, a later resume naming a retired ID is now refused at the dispatch. Its result can therefore no longer slip through the "repeat the current ID" exemption.

## Exemption kept
A resume that names the worker's current runtime ID is still allowed, even if that ID is also in the retired list. This only happens in histories stored before the fix, and it matches the existing result-side exemption the reviewer accepted. For a replacement, reusing the current ID is still reported by the replay as `A replacement must not reuse the previous runtime ID.`

Nothing else changed: the result check, the `stateFor` replay (stored histories stay readable), `workerState`, and the profile enforcement are as before.
