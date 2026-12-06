# Agent execution and token snapshot

Generated: 2026-12-06T09:59:54.622Z. Report: 5badccde-80e8-477d-b911-bb34c1223d34. **Provisional.**

Observed API requests: 745. Total tokens with all fields present: 124256433.

Observed event span: 16285565 ms. API-request time: 7366512 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:docs-updater | claude-sonnet-5-5 | medium | 68917 | 6 | 12 | 9877 | 172460 | 63102 | stopped | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 144 | 5895 | 222684 | 27203939 | 2102112 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / general-purpose | claude-haiku-5-5 | low | 3338 | 2 | 6 | 11 | 19430 | 57100 | stopped | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:planner | claude-opus-5-5 | high | unavailable | 39 | 84 | 49867 | 3216269 | 435837 | stopped | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:implementer | claude-opus-5-5 | high | 2527357 | 83 | 174 | 68702 | 11295797 | 750800 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 87 | 186 | 66154 | 11465507 | 1236084 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:implementer | claude-opus-5-5 | high | 1286020 | 75 | 160 | 65792 | 9100163 | 1000595 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:plan-critic | claude-opus-5-5 | xhigh | 269160 | 20 | 40 | 24767 | 1098426 | 84533 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / claude-code-guide | claude-haiku-5-5 | medium | 78461 | 11 | 224801 | 25159 | 142065 | 49246 | stopped | web_fetch_apply |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / compaction | claude-opus-5-5 | high | unavailable | 2 | 4201 | 12944 | 497297 | 1641 | request_observations | compact |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / coordinator | claude-opus-5-5 | high | unavailable | 274 | 646 | 257172 | 52533183 | 686735 | request_observations | sdk |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 4726 | 52 | 0 | 0 | request_observations | generate_session_title |

## Unidentified lifecycle observations

3 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles | 34f0a834-8c80-41b5-abb1-e3b71874b97c | a0d7d1a0fd76e65d7 | 2026-12-06T07:58:55.901Z | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles | 34f0a834-8c80-41b5-abb1-e3b71874b97c | a3c41b1d8acfba638 | 2026-12-06T07:15:31.087Z | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles | 34f0a834-8c80-41b5-abb1-e3b71874b97c | a528381b04d8d575a | 2026-12-06T07:53:01.651Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a0d7d1a0fd76e65d7: No per-request token telemetry captured; token values are unavailable.
- a0d7d1a0fd76e65d7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3c41b1d8acfba638: No per-request token telemetry captured; token values are unavailable.
- a3c41b1d8acfba638: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a43ece68445bb4717: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a528381b04d8d575a: No per-request token telemetry captured; token values are unavailable.
- a528381b04d8d575a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a899487db97019639: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aab9f6d584c52ab38: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
