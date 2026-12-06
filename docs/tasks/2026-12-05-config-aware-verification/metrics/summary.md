# Agent execution and token snapshot

Generated: 2026-12-06T00:02:24.433Z. Report: 2c904d4e-2a96-48f7-9128-4ce097a42b4b. **Provisional.**

Observed API requests: 777. Total tokens with all fields present: 135282991.

Observed event span: 13534682 ms. API-request time: 8274155 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 26 | 54 | 45997 | 1944666 | 125901 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:implementer | claude-opus-5-5 | high | unavailable | 104 | 214 | 112563 | 19346603 | 1225832 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:planner | claude-opus-5-5 | high | unavailable | 40 | 84 | 65551 | 4453809 | 368866 | stopped | unavailable |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:docs-updater | claude-sonnet-5-5 | medium | 228557 | 25 | 52 | 35843 | 1460411 | 194937 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:implementer | claude-opus-5-5 | high | 1238990 | 61 | 126 | 84305 | 7890285 | 534512 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 89 | 186 | 64686 | 15536927 | 1005699 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 204 | 2596 | 295378 | 34374309 | 1316854 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / compaction | claude-opus-5-5 | high | unavailable | 1 | 2195 | 8648 | 363720 | 4957 | request_observations | compact |
| docs/tasks/2026-12-05-config-aware-verification / coordinator | claude-opus-5-5 | high | unavailable | 211 | 496 | 208459 | 39913359 | 536631 | request_observations | sdk |
| docs/tasks/2026-12-05-config-aware-verification / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 7580 | 54 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-05-config-aware-verification / unattributed | claude-opus-5-5 | high | unavailable | 14 | 7084 | 58 | 3740919 | 1585 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

16 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a01c8ea3ce920fb93 | 2026-12-05T22:04:50.140Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a1280ea210f08053d | 2026-12-05T22:54:31.019Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a246bd301270003ce | 2026-12-05T21:49:35.350Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a2d7bf27becdb11d9 | 2026-12-05T22:54:12.744Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a37fee47584ec5e1d | 2026-12-05T21:28:52.340Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a4fbe7fa46b2ae980 | 2026-12-05T23:07:40.033Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a57ff1d98a7e4b96d | 2026-12-05T22:12:49.929Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a61bd6963d5c7591d | 2026-12-05T22:46:49.038Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a61cc6f52fe132450 | 2026-12-05T22:35:50.633Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a97e53d61e21cc468 | 2026-12-05T22:44:24.184Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | aa91605e2bafdd56c | 2026-12-05T21:24:29.570Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | aa993d3de11cb40b4 | 2026-12-05T21:53:07.777Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | ab32a2dd08eaf3294 | 2026-12-05T23:08:25.181Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | ac42ec05f8f70bf11 | 2026-12-05T22:48:56.632Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | adc4994a695ee6811 | 2026-12-05T22:19:03.217Z | unavailable |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | afb3f4cce2b5e7806 | 2026-12-05T22:10:00.819Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a01c8ea3ce920fb93: No per-request token telemetry captured; token values are unavailable.
- a01c8ea3ce920fb93: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0b3f9d00972c3e5b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0f860c0249e6208a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1280ea210f08053d: No per-request token telemetry captured; token values are unavailable.
- a1280ea210f08053d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1e94221a0365e4ff: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a246bd301270003ce: No per-request token telemetry captured; token values are unavailable.
- a246bd301270003ce: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2d7bf27becdb11d9: No per-request token telemetry captured; token values are unavailable.
- a2d7bf27becdb11d9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a37fee47584ec5e1d: No per-request token telemetry captured; token values are unavailable.
- a37fee47584ec5e1d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4fbe7fa46b2ae980: No per-request token telemetry captured; token values are unavailable.
- a4fbe7fa46b2ae980: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a57ff1d98a7e4b96d: No per-request token telemetry captured; token values are unavailable.
- a57ff1d98a7e4b96d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a61bd6963d5c7591d: No per-request token telemetry captured; token values are unavailable.
- a61bd6963d5c7591d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a61cc6f52fe132450: No per-request token telemetry captured; token values are unavailable.
- a61cc6f52fe132450: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a97e53d61e21cc468: No per-request token telemetry captured; token values are unavailable.
- a97e53d61e21cc468: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa91605e2bafdd56c: No per-request token telemetry captured; token values are unavailable.
- aa91605e2bafdd56c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa993d3de11cb40b4: No per-request token telemetry captured; token values are unavailable.
- aa993d3de11cb40b4: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab32a2dd08eaf3294: No per-request token telemetry captured; token values are unavailable.
- ab32a2dd08eaf3294: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac42ec05f8f70bf11: No per-request token telemetry captured; token values are unavailable.
- ac42ec05f8f70bf11: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adc4994a695ee6811: No per-request token telemetry captured; token values are unavailable.
- adc4994a695ee6811: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aef8e03c2e36eda2b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af5bd8e22fce47edd: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afb3f4cce2b5e7806: No per-request token telemetry captured; token values are unavailable.
- afb3f4cce2b5e7806: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
