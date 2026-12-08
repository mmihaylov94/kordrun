# Agent execution and token snapshot

Generated: 2026-12-08T19:03:16.703Z. Report: 041204a4-e88f-4b5d-a3e1-6f2e3d3b4565. **Provisional.**

Observed API requests: 720. Total tokens with all fields present: 120796613.

Observed event span: 33792021 ms. API-request time: 8168124 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:implementer | claude-opus-5-5 | high | 2314337 | 94 | 196 | 148140 | 19114485 | 1077380 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 31 | 64 | 41165 | 2813573 | 137213 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:planner | claude-opus-5-5 | high | 570640 | 28 | 58 | 56296 | 1960681 | 257565 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:docs-updater | claude-sonnet-5-5 | medium | 285452 | 35 | 82 | 38474 | 2964225 | 461032 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 82 | 172 | 70070 | 11390373 | 845485 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / kordrun:test-writer | claude-sonnet-5-5 | high | 2681711 | 110 | 2292 | 226272 | 19537503 | 970626 | stopped | agent:custom |
| docs/tasks/2026-12-08-step8-permission-profiles / claude-code-guide | claude-haiku-5-5 | medium | 86213 | 12 | 113898 | 20471 | 611607 | 117138 | stopped | agent:builtin:claude-code-guide |
| docs/tasks/2026-12-08-step8-permission-profiles / compaction | claude-opus-5-5 | high | unavailable | 2 | 4805 | 16772 | 569668 | 1474 | request_observations | compact |
| docs/tasks/2026-12-08-step8-permission-profiles / coordinator | claude-opus-5-5 | high | unavailable | 324 | 722 | 280426 | 56213538 | 728942 | request_observations | sdk |
| docs/tasks/2026-12-08-step8-permission-profiles / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 3449 | 281 | 0 | 0 | request_observations | generate_session_title |

## Unidentified lifecycle observations

3 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-08-step8-permission-profiles | 2692fed8-20ac-4015-84c9-cb5445db7532 | a175392e7a4b2d2e9 | 2026-12-08T13:12:59.924Z | unavailable |
| docs/tasks/2026-12-08-step8-permission-profiles | 2692fed8-20ac-4015-84c9-cb5445db7532 | a6ed23c6aa562faf5 | 2026-12-08T11:25:28.106Z | unavailable |
| docs/tasks/2026-12-08-step8-permission-profiles | 2692fed8-20ac-4015-84c9-cb5445db7532 | aa08a49d6a01f5ef4 | 2026-12-08T11:06:34.352Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a175392e7a4b2d2e9: No per-request token telemetry captured; token values are unavailable.
- a175392e7a4b2d2e9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2b352b1c39201ff0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a6ed23c6aa562faf5: No per-request token telemetry captured; token values are unavailable.
- a6ed23c6aa562faf5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a706421b23f9961ee: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa08a49d6a01f5ef4: No per-request token telemetry captured; token values are unavailable.
- aa08a49d6a01f5ef4: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
