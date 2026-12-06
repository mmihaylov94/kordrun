RT-15, RT-19 and RT-23 are fixed. `node --test tests/config-runtime.test.mjs` now passes: 100 tests, 0 failures, exit 0. I did not run the full suite.

**File changed:** `c:\Users\mmiha\Programming\kordrun\tests\config-runtime.test.mjs`. That is the only file edited in this pass.

**What each fix does**
- **New helper `recordDispatch(p, taskPath, {dispatch, worker, role})`:**
  - It runs the runtime's `dispatch-profile` for that task, role and worker.
  - It then records the dispatch with the output's `mode`, `runtime_id`, `reason` and `profile_evidence`, copied verbatim.
  - It asserts the decision is dispatchable, the `agent_type` is `kordrun:<role>`, and the fragment is present.
- **RT-15 and RT-19 (shared `followUpFlow`):** the implementer dispatch inside an active follow-up now goes through `recordDispatch`. It is still a `kordrun:implementer` dispatch, so no coverage is lost. All other assertions are unchanged. The record sequence `config-resolution, follow-up, dispatch, result, follow-up` still holds.
- **RT-23 (resume append during an active dispatch):** the dispatch uses `recordDispatch`. All original assertions are kept. I added two:
  - The stored dispatch keeps `profile_evidence.config_record === 1` after the later resolution.
  - The later resolution is record sequence 3.
