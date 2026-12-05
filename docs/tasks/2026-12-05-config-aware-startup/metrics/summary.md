# Agent execution and token snapshot

Generated: 2026-12-05T17:41:12.962Z. Report: 9fd9f3d3-1e20-4480-972d-9907460ef761. **Provisional.**

Observed API requests: 499. Total tokens with all fields present: 95976158.

Observed event span: 9040193 ms. API-request time: 5838598 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 27 | 56 | 36341 | 2627447 | 162716 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:planner | claude-opus-5-5 | high | 877133 | 33 | 68 | 84838 | 4267135 | 476508 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 70 | 146 | 59209 | 12690910 | 768072 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:implementer | claude-opus-5-5 | high | 769582 | 46 | 96 | 50749 | 4582560 | 272354 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:implementer | claude-opus-5-5 | high | 1698211 | 62 | 128 | 99800 | 9390637 | 632557 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 98 | 206 | 148608 | 22113317 | 1510784 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:docs-updater | claude-sonnet-5-5 | medium | 341944 | 20 | 42 | 57137 | 1954723 | 254502 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / coordinator | claude-opus-5-5 | high | unavailable | 124 | 306 | 90881 | 28604842 | 307189 | request_observations | sdk |
| docs/tasks/2026-12-05-config-aware-startup / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 6594 | 44 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-05-config-aware-startup / unattributed | claude-opus-5-5 | high | unavailable | 17 | 9335 | 72 | 4713305 | 1944 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

18 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a337b9303bd30eb9b | 2026-12-05T16:21:15.980Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a3d749ec5caab4170 | 2026-12-05T17:09:27.345Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a4f88933f6ec287e5 | 2026-12-05T17:14:03.033Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a5a5131d9fb17b96d | 2026-12-05T17:17:01.551Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a63f0967a699c1889 | 2026-12-05T17:29:30.895Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a79663cae1e925b05 | 2026-12-05T16:51:01.884Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a7b7a2d418d5987b8 | 2026-12-05T17:37:02.398Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a9a4050bbdbbb2193 | 2026-12-05T17:09:03.299Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a9e47374caeb0b8b5 | 2026-12-05T16:53:18.924Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aafdfc843bfb1a8ba | 2026-12-05T17:23:50.310Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ab6d8ec1e440cd24a | 2026-12-05T16:44:25.036Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | abea22a793022e454 | 2026-12-05T16:53:53.310Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ad03415e55cdf2a7e | 2026-12-05T16:46:55.724Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ad1a639551b8a688f | 2026-12-05T17:06:44.995Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | adf7123b0a40d94c6 | 2026-12-05T16:49:33.397Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | adf812cab591e74e8 | 2026-12-05T16:57:13.014Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ae0174c07d3504e19 | 2026-12-05T16:42:02.751Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af9f15d36efa35102 | 2026-12-05T16:38:18.942Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a2d42b2bb8609afa9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a337b9303bd30eb9b: No per-request token telemetry captured; token values are unavailable.
- a337b9303bd30eb9b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3d749ec5caab4170: No per-request token telemetry captured; token values are unavailable.
- a3d749ec5caab4170: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4f88933f6ec287e5: No per-request token telemetry captured; token values are unavailable.
- a4f88933f6ec287e5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5a5131d9fb17b96d: No per-request token telemetry captured; token values are unavailable.
- a5a5131d9fb17b96d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a63f0967a699c1889: No per-request token telemetry captured; token values are unavailable.
- a63f0967a699c1889: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a79663cae1e925b05: No per-request token telemetry captured; token values are unavailable.
- a79663cae1e925b05: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7b7a2d418d5987b8: No per-request token telemetry captured; token values are unavailable.
- a7b7a2d418d5987b8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7d304b32d27b6884: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9a4050bbdbbb2193: No per-request token telemetry captured; token values are unavailable.
- a9a4050bbdbbb2193: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9e47374caeb0b8b5: No per-request token telemetry captured; token values are unavailable.
- a9e47374caeb0b8b5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aafdfc843bfb1a8ba: No per-request token telemetry captured; token values are unavailable.
- aafdfc843bfb1a8ba: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab6d8ec1e440cd24a: No per-request token telemetry captured; token values are unavailable.
- ab6d8ec1e440cd24a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- abea22a793022e454: No per-request token telemetry captured; token values are unavailable.
- abea22a793022e454: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac6b821b5b5864ede: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad03415e55cdf2a7e: No per-request token telemetry captured; token values are unavailable.
- ad03415e55cdf2a7e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad1a639551b8a688f: No per-request token telemetry captured; token values are unavailable.
- ad1a639551b8a688f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf7123b0a40d94c6: No per-request token telemetry captured; token values are unavailable.
- adf7123b0a40d94c6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf812cab591e74e8: No per-request token telemetry captured; token values are unavailable.
- adf812cab591e74e8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae0174c07d3504e19: No per-request token telemetry captured; token values are unavailable.
- ae0174c07d3504e19: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af9f15d36efa35102: No per-request token telemetry captured; token values are unavailable.
- af9f15d36efa35102: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
