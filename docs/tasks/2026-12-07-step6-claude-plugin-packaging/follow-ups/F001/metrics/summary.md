# Agent execution and token snapshot

Generated: 2026-12-07T13:13:41.204Z. Report: 239dc7d8-548e-497e-9b13-9787b72f7955. **Provisional.**

Follow-up: F001. Window [2026-12-07T12:13:46.591Z, 2026-12-07T13:13:28.557Z). Recorded elapsed: 3581966 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 143. Total tokens with all fields present: 25869800.

Observed event span: 3543240 ms. API-request time: 1582897 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 27 | 58 | 22968 | 6666412 | 858703 | incomplete | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:implementer | claude-opus-5-5 | high | 287455 | 15 | 34 | 12243 | 2507963 | 390806 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 506524 | 21 | 16222 | 50177 | 1616922 | 526688 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / compaction | claude-opus-5-5 | high | unavailable | 1 | 5164 | 8857 | 365795 | 690 | request_observations | compact |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / coordinator | claude-opus-5-5 | high | unavailable | 79 | 170 | 62541 | 12603422 | 153965 | request_observations | sdk |

## Unidentified lifecycle observations

2 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a2642577eb69a878a | 2026-12-07T12:26:00.718Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a88cb843f9b4c88ec | 2026-12-07T12:38:28.645Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a045273d0a08e99b7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2642577eb69a878a: No per-request token telemetry captured; token values are unavailable.
- a2642577eb69a878a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a88cb843f9b4c88ec: No per-request token telemetry captured; token values are unavailable.
- a88cb843f9b4c88ec: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
