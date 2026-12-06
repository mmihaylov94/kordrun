## F001 repair round 1 re-review (W-reviewer, snapshot 3c7715b3…, read-only)

**Verdict:** m1 to m4 are resolved, and the new tests and W-impl-b's deviation are sound. I found one new minor issue and no blocker or major. The gate stays open until I have the round-1 full check result for 3c7715b3. I did not run any checks.

### Original findings
- **m1, resolved.** `enforceRuntimeIdentity` now checks every dispatch that is not `new` (`tools/workflow/task-record.mjs:465-469`). It also has a separate message for a resume. The current ID is still exempt: for a replacement the replay at :293 catches it, and for a resume only a stored history from before the fix can reach it. The result branch (:473-476) is unchanged.
- **m2, resolved.** A resume is never `dispatch` (`tools/workflow/audit-report.mjs:652-653`). A shared entry is now emitted for any runtime ID used by several dispatches or by any resume (:715).
- **m3, resolved as dispositioned.**
  - A non-resume dispatch with no runtime ID now has null sent values and `unknown (no attributable telemetry)` (:666, :672, :680).
  - A runtime ID with no row keeps "not observed". The key exists, so this is defensible.
  - A resume's "nothing sent" is explained as following from the mechanism (:663-664).
- **m4, resolved.** `plugin/docs/AUDIT.md:54-57` now covers resumes and both configured and unconfigured tasks. My original m4 was partly wrong: the replacement sentence was already at :54-55, and my search missed it because it says "earlier runtime IDs".

### W-impl-b's deviation
It is consistent. A resume whose ID other dispatches also use stays `shared_runtime` even when the export has no row for it (:652, `sharers.length > 1` is checked first). A lone resume with no row is `not_joined`. Neither case ever gets attributed observations.

### New tests
- **`F001 R1 m1`** (`tests/profile-record.test.mjs:616-648`): runs a configured task with a non-`kordrun:` role and an unconfigured task. In both, a resume naming the retired ID is rejected with every byte under the task directory unchanged. A fresh ID is accepted, the old ID is refused for the result, and the retired list persists.
- **`F001 R1 m2`** (`tests/profile-report.test.mjs:814-852`): the original call has no runtime ID and the resume carries it. The resume is `shared_runtime` with null values. The row appears once in the JSON and the Markdown table, with requests counted as 2.
- **`F001 R1 m3`** (:854-878): checks the resume's "nothing sent" and the null sent values without a runtime ID, including that the Markdown "Sent (hook)" cell is not "not observed".
- **F2 (g) split** (:785-809): pins both the no-ID case and the ID-without-row case.

All of these assert specific values; none is weaker than before.

### New finding (minor)
**n1. A lone-resume shared entry is described as "used by several dispatches".** The m2 test creates an entry with one dispatch (`dispatch_ids` contains only D003), but three texts still say "several dispatches":
- the Markdown table intro at `audit-report.mjs:336`;
- `SHARED_NOTE` at :585;
- the section paragraph at :309.

`plugin/docs/AUDIT.md:310` is already accurate ("several dispatches or by any resume").

A related cosmetic inconsistency: for a lone resume with no row, the dispatch is `not_joined`, yet :715 still emits a shared entry for it with all-null values.

Fix: change the three texts to "used by several dispatches or by a resume". Optionally, skip a lone-resume entry when it has no row.

### Check results
Round 0 (5989fca3) failed with exit 1. The two failures were subprocess timeouts in `package.test.mjs` and `plugin.test.mjs`. Neither file is part of F001, and both passed when rerun alone. That makes the failure plausibly environmental, but it is not a passing full run. The gate needs a passing full check on the final snapshot.

### Not verified
- The 031 to 033 worker result files, the evidence logs, and the exact file diff (no shell).
- The round-1 full check, which is still running.
