Test writer resume (same worker W-tests; task 2026-12-06-configuration-aware-agent-profiles)

Implementer A's report is agents/009-implementer-a-result.md (read its "Expectation changes" section).
Coordinator scoped run on the integrated tree: `node --test tests/config-runtime.test.mjs` -> exit 1 with
exactly three failures: RT-15 (followUpFlow at :704), RT-19 (:884), RT-23 (:1128, recordEvent at :1134).
Cause: these record configured-task `kordrun:implementer` dispatches without profile_evidence, which the
recorder now rejects (intended, AC7).

Fix them in tests/config-runtime.test.mjs (your file) by exercising the normal workflow path: obtain the
fragment from the runtime `dispatch-profile` command for that task/role/worker and record the dispatch
with its `mode` and `profile_evidence` (do not switch to a non-kordrun role, which would drop coverage).
Keep each test's original intent (RT-23: a resume append during an active dispatch leaves the worker
state and the later result is accepted; the dispatch keeps its original config_record). Do not weaken
assertions. Then run `node --test tests/config-runtime.test.mjs` once and report the result. Do not
run the full suite. Report files changed, what each fix does, and the command/result.
