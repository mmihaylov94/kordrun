Both repair-round changes are in `tests/profile-report.test.mjs`. The run `node --test tests/profile-report.test.mjs` gave 41 tests, 41 pass, 0 fail, exit 0. The log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\537373743181\scratchpad\f002-run2.txt`. I changed no production code, no docs and no other assertion.

**Changes**

1. **D-47 (f1)**, `tests/profile-report.test.mjs:967`. In F002 (b), case "requests but no lifecycle hooks at all", I replaced the `[0, null].includes(...)` assertion with `assert.equal(item.lifecycle_activations, null, 'no lifecycle evidence is null, not zero')`.
2. **D-48 (f2)**, import at `:14` and new test at `:1061`. `dispatchProfiles` is added to the existing `audit-report.mjs` import. The new test is `F002 (f) (fixture) dispatchProfiles takes its activation count from the unwindowed lifecycle input, not from the windowed events or a constant`.
   - **Inputs:**
     - `records` come from the real recorder through `readTaskRecords`: one configured `new` planner dispatch D001, and its result carrying `agent-plan`. There is no resume.
     - `agents` is a single windowed row for `agent-plan` with `activations: 1`, `api_request_count: 3`, and observed, configured and requested values.
     - `events` has one SubagentStart (`event_id: 'start-first'`), and `bindings` is the bound session.
   - **Task-wide input:** `lifecycleEvents` has two distinct starts (`start-first`, `start-second`) in the bound session. The test asserts:
     - D001 is `shared_runtime` with `lifecycle_activations` 2.
     - The observed values, requests and `hook_configured` are null.
     - Both observed comparisons are `unknown (shared runtime telemetry)`.
     - Exactly one shared entry exists, for `agent-plan`, with `dispatch_ids` `['D001']`, `activations` 2 and `observed.requests` 3, the windowed count.
   - **Lifecycle set equal to the windowed set:** D001 is `dispatch` with `lifecycle_activations` 1 and its observed model and 3 requests, and `shared` is `[]`. This pins the task-wide input rather than a constant.
   - **Extra assertions I added, which you didn't ask for:**
     - Omitting `lifecycleEvents` and `lifecycleBindings` falls back to the windowed set (1 activation).
     - A start delivered twice with the same `event_id` counts once.
     - A start from an unbound session is not counted.

**Limitations**

- The row and events are handwritten, so the test pins `dispatchProfiles`' input contract. It does not prove what `exportReport` passes in; the F002 (a) and (d) tests cover that.
- The function's `lifecycleEvents` and `lifecycleBindings` parameter names are the ones from your brief and the source, and I didn't change them.
- The duplicate-delivery case relies on `event_id` being present, as in the production code.

File changed: `c:\Users\mmiha\Programming\kordrun\tests\profile-report.test.mjs`
