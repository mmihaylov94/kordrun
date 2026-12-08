# Agent execution and token snapshot

Generated: 2026-12-08T09:02:44.337Z. Report: d87c9d9e-7b2e-4b36-bfa9-8c90587ad138. **Provisional.**

Follow-up: F001. Window [2026-12-08T08:01:05.714Z, 2026-12-08T08:59:20.914Z). Recorded elapsed: 3495200 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 185. Total tokens with all fields present: 30790942.

Observed event span: 3486042 ms. API-request time: 1626104 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:implementer | claude-opus-5-5 | high | 1257450 | 64 | 2477 | 47078 | 5374907 | 514629 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:docs-updater | claude-sonnet-5-5 | medium | 48459 | 9 | 22 | 4651 | 1503899 | 434587 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:test-writer | claude-sonnet-5-5 | high | 576014 | 29 | 3158 | 37351 | 5881671 | 736515 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 357636 | 20 | 46 | 28629 | 4218433 | 811108 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / coordinator | claude-opus-5-5 | high | unavailable | 63 | 152 | 41040 | 11055958 | 94631 | request_observations | sdk |

## Unidentified lifecycle observations

2 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a92afec2cdd5623a0 | 2026-12-08T08:28:54.001Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | aa01d15b3764e0703 | 2026-12-08T08:09:49.292Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a92afec2cdd5623a0: No per-request token telemetry captured; token values are unavailable.
- a92afec2cdd5623a0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa01d15b3764e0703: No per-request token telemetry captured; token values are unavailable.
- aa01d15b3764e0703: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
