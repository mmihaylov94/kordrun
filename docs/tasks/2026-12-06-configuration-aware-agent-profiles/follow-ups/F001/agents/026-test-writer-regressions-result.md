The F001 regressions are written. Eight of the ten new test entries fail on the unchanged production code, for the reported reasons, and the two that pass are compatibility guards. I changed no production code and no existing assertion.

**Command**
```
node --test tests/profile-record.test.mjs tests/profile-report.test.mjs
```
That run (`...\scratchpad\f001-run1.txt`) gave 62 tests, 49 pass, 13 fail, exit 1. The counts include subtests. Every failing entry is an F001 test, so all older tests still pass.

I then reordered the assertions inside `assertUnattributed` so a failure shows the copied telemetry first. I reran only the report file (`...\scratchpad\f001-run2.txt`): 28 tests, 19 pass, 9 fail. The evidence below comes from that rerun. Both logs are under `C:\Users\mmiha\AppData\Local\Temp\claude\s\537373743181\scratchpad\`.

I did not edit `tests/runtime-fixtures.mjs`; no helper was needed.

**F1 tests in `tests/profile-record.test.mjs`**

All go through the real runtime (`dispatch-profile` and `record`). Each commits a real planner effort change, runs `resume`, records the replacement D002 with the generated reason and no runtime ID.

1. `F001 F1 ... a replacement result carrying the previous runtime ID is rejected and the records, status and ledger are byte-identical` **fails**. It calls `h.reject`, which also compares every byte under the task directory. The failure is "record unexpectedly succeeded" (actual exit 0, expected non-zero), with output `Recorded audit views: work/audit/2026-12-06-profiles`.
2. `F001 F1 ... a corrected replacement result with its own runtime ID is recorded, the worker ID stays, and resumes follow the new ID only` **passes**. It is a compatibility guard. After the fix the same test must still pass.
3. `F001 F1 ... every runtime ID retired by earlier replacements stays refused ...` has two subtests, and both **fail**. Both use two replacements, with `agent-plan-1` retired first and `agent-plan-2` second.
   - The result subtest: a second replacement's result with `agent-plan-2` or `agent-plan-1` is accepted, exit 0 where non-zero is expected. A result with `agent-plan-3` must then be accepted.
   - The dispatch subtest: a second replacement dispatch that supplies `agent-plan-2` or `agent-plan-1` is accepted, exit 0 where non-zero is expected.
4. `F001 F1 ... a stored record set where a replacement result reused the old runtime ID is still read, rendered and reported` **passes**. It rewrites the stored D002 result to the pre-fix shape, then runs `record --render`, `readTaskRecords`, `workerState`, `report` and `dispatch-profile`. This is the historical-compatibility guard, and replay must not throw after the fix.

The rejection tests match the error text with `RETIRED = /(previous|retired|earlier|prior) ... runtime ID | runtime ID ... (previous|retired|earlier|prior|reuse)/i`. The existing message "A replacement must not reuse the previous runtime ID." satisfies it. W-impl-a's new message must contain "runtime ID" plus one of those words.

**F2 tests in `tests/profile-report.test.mjs`**

The seven F2 entries, (a) to (g), all fail on the unchanged code. Case (e) has two subtests, so the report file shows 8 failing F2 entries. The common failure is in `assertUnattributed`: `observed.*` is expected to be `null` but is copied from the original call.

| Test | Actual on unchanged code | Expected |
| --- | --- | --- |
| (a) a resume that never ran, D002 | `{models:['claude-sonnet-5-5'], request_efforts:['low'], stop_hook_efforts:['medium'], requests:2}` | all four `null` |
| (b) a completed resume, D002 | the same copied values | all four `null` |
| (c) attributable single dispatch | `observation_attribution` is `undefined` | `'dispatch'`. Its other values already match the old behavior, so this test locks them in. |
| (d) request counts | `observation_attribution` is `undefined` for D003 | `'dispatch'`, with the dispatch counts plus the shared counts equal to the agent-row total of 3 |
| (e) follow-up export, no in-window telemetry | `{models:[], request_efforts:[], stop_hook_efforts:[], requests:null}` | all `null` |
| (e) follow-up export, in-window telemetry | `{models:['claude-sonnet-5-5'], ..., requests:1, stop_hook_efforts:[]}` | all `null` |
| (f) historical shared ID, D001 | the copied sonnet, low and medium values with `requests:2` | all `null` |
| (g) no runtime ID or no row, D001 | `{models:[], request_efforts:[], stop_hook_efforts:[], requests:null}` | all `null` |

Beyond the table, the tests also check these points:
- The unattributed comparisons read `unknown (shared runtime telemetry)`, or `unknown (no attributable telemetry)` for (g).
- Both `shared_runtime` dispatches have `hook_configured` set to `null`.
- Tests (c), (d) and (g) expect `dispatch_shared_runtime` to be present, and an empty array when nothing is shared.
- The shared-telemetry Markdown section lists the runtime ID, `D001, D002` and the model.
- The resume's Markdown rows show no model, `matches` or `consistent (alias family)`.
- A resume's hook-sent values are empty. In (f), where two non-resume dispatches share an ID, the sent values are `null` and the sent comparisons start with `unknown`.

The reported defect, a resume showing the original call's model and an effort match, is already documented by the existing "a resume shares its worker row" test. It asserts exactly that copy today.

**Names W-impl-b must use**

The plan left these unspecified. The tests assume:
- `observation_attribution` is one of `dispatch`, `shared_runtime` or `not_joined`.
- `dispatch_shared_runtime[]` entries have the shape `{runtime_id, dispatch_ids, observed: {models, request_efforts, stop_hook_efforts, requests}}`.
- The Markdown heading matches `/^#{2,4} Shared runtime telemetry/m`, and the table row holds the runtime ID, the dispatch IDs joined by `, `, the model and the request count as its own cell.
- A missing-telemetry case with an empty shared set still emits `dispatch_shared_runtime: []`.

**Existing assertions that will conflict after the fix**

I left these unchanged because the brief says existing tests must still pass now. They assert the old shared-copy behavior on the shared D001/D002 scenario and on D004:
- "configured, to-send, installed-definition and sent values are separate columns", where D001 `observed.*` and `observed.requests === 2` are asserted.
- "sent, observed-model and effort comparisons ...", where D001 `observed_model` and `observed_effort` are asserted.
- "missing telemetry is 'not observed'", where D004 `comparisons` and `observed.models` are asserted. Per plan item (g) these become `unknown (no attributable telemetry)` and `null`.
- "a resume shares its worker row ...", which asserts that observations are not split and checks the "shared with" notes.
- "the hook-time configured values note ...", which asserts D001 `hook_configured.models` includes `opus`.

I will update these in the integrated-code step, as the plan's sequence has it. Say if you want me to do that now. `workerState`'s name for the retired IDs is also unspecified, so no test reads it.

Files changed:
- `c:\Users\mmiha\Programming\kordrun\tests\profile-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\profile-report.test.mjs`
