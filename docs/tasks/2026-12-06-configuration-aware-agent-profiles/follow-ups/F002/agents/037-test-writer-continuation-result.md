The five F002 tests are written in `tests/profile-report.test.mjs`, and all of them fail on the unchanged production code. Every older test still passes. I changed no production code and no existing assertion.

**Command:** `node --test tests/profile-report.test.mjs`, which gave 40 tests, 31 pass, 9 fail, exit 1. The 9 failures are the 4 plain F002 tests plus the 5 subtests of (b) and (c). The log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\537373743181\scratchpad\f002-run1.txt`.

**Tests and actual failures**

All five carry the `(fixture)` tag in their names.

1. `F002 (a) ... an automatic continuation under one runtime ID is shared runtime telemetry, not the original dispatch's observation (JSON and Markdown)`
   - The fixture is one `new` planner dispatch with a `partial` result. It has two start/stop pairs for `agent-plan`, then the Agent call's PostToolUse with sonnet and low, then three requests that all come after the second start.
   - The failure is the main reproduction. D001's observed values are `[['claude-sonnet-5-5'], ['low'], ['medium'], 3]` where `[null, null, null, null]` is expected.
   - The per-dispatch assertions behind it are not reached yet. They expect:
     - `shared_runtime` attribution;
     - null `hook_configured`;
     - unknown comparisons;
     - `lifecycle_activations` 2;
     - sent values `{['sonnet'], ['low'], true}` with `sent as prescribed`;
     - exactly one `D001` dispatch, so no manufactured dispatch record.
   - The shared entry must be one for `agent-plan`, with `dispatch_ids` `['D001']`, `activations` 2, `observed.requests` 3 and a note matching `/continuation/i`.
   - In the Markdown, the D001 rows must hold `unknown (shared runtime telemetry)` and no model or `matches`. The shared table row must have cells `2` (activations) and `3` (requests), so the two counts can't be confused.
2. `F002 (b) ... a single activation stays attributable ...; without lifecycle evidence it stays attributable with a limitation note`
   - Subtest "one start/stop pair with requests": `lifecycle_activations` is `undefined`, expected 1. The existing values and the `consistent (alias family)` and `matches` comparisons are asserted to be kept.
   - Subtest "requests but no lifecycle hooks at all": `lifecycle_activations` is `undefined`, so `[0, null].includes(...)` fails (actual false, expected true). Later steps in this subtest: attribution stays `dispatch`, and a note matches `/lifecycle evidence/i`.
3. `F002 (c) ... a shared entry with a recorded resume carries the observed activation count, counting a continuation as well`
   - Subtest "one activation": entry `activations` is `undefined`, expected 1.
   - Subtest "a recorded resume and an automatic continuation": entry `activations` is `undefined`, expected 2.
   - The `lifecycle_activations` assertions (1/1 and 2/2) are not reached yet.
4. `F002 (d) ... a follow-up window cannot hide an earlier activation: sharing and the activation count are task-wide, request counts stay in the window`
   - D002 is `lifecycle_activations` `undefined`, expected 2 (task-wide). Expected failure: only the new field is missing. The sharing and the windowed request counts already work today.
5. `F002 (e) ... request counts are not counted twice next to an automatic continuation`
   - D001 `observed.requests` is 3, expected `null`. The `perDispatch + shared === rowTotal` check (total 4) is not reached yet.

**Fixture limitations**

- **Case (d) uses a resume recorded in the round.**
  - The in-scope dispatch is a resume (D002) recorded inside the round, as the brief allowed. A new dispatch cannot honestly be recorded in the round for an activation that ran before it, and I did not manufacture a dispatch for the continuation.
  - The first activation, with one request, falls before the round. The continuation falls inside it, with three requests.
  - Because D002 is a resume, it is already `shared_runtime` through the two recorded dispatches. So the test shows the task-wide activation count rather than a downgrade caused only by lifecycle evidence.
  - It asserts that the windowed agent row alone sees `activations` 1 and `api_request_count` 3, while the dispatch and the entry report `activations` 2.
  - The entry's `observed.requests` must be 3, and the shared table row must not contain `4`.
- **A window-hiding case with a single new dispatch can't be built.** I did not build the case where one new dispatch is the only user and only the task-wide count reveals the earlier activation. Case (a) covers the unwindowed form of that rule.
- **Round timing uses the real clock.** The window events use a live timestamp helper, as the F001 tests do.
- **Assertions that depend on wording or names the plan didn't fix:**
  - the entry's `note` mentioning "continuation";
  - the dispatch note matching "lifecycle evidence";
  - `lifecycle_activations` being `0` or `null` when there are no hooks;
  - `activations` being the name of the entry field.

File changed: `c:\Users\mmiha\Programming\kordrun\tests\profile-report.test.mjs`
