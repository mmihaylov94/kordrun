# Agent execution and token snapshot

Generated: 2026-12-09T16:32:38.100Z. Report: d9829f3a-6ae2-432f-bc73-9193b338e4b2. **Provisional.**

Follow-up: F001. Window [2026-12-09T12:50:03.836Z, 2026-12-09T16:30:44.305Z). Recorded elapsed: 13240469 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 431. Total tokens with all fields present: 88748391.

Observed event span: 13234290 ms. API-request time: 3930105 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:test-writer | claude-sonnet-5-5 | high | 4074753 | 49 | 104 | 24314 | 4345393 | 289883 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 438570 | 30 | 3608 | 36781 | 7374628 | 756569 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:implementer | claude-opus-5-5 | high | unavailable | 108 | 2253 | 84475 | 16742585 | 758002 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:implementer | claude-opus-5-5 | high | 1245173 | 80 | 170 | 71587 | 16199530 | 741224 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / coordinator | claude-opus-5-5 | high | unavailable | 164 | 376 | 135423 | 40902844 | 278642 | request_observations | sdk |

## Unidentified lifecycle observations

2 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a532ee97d39df4672 | 2026-12-09T15:28:57.264Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | ab669cecb326c2e24 | 2026-12-09T13:09:09.971Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a47246cf4f36dc9d4: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a532ee97d39df4672: No per-request token telemetry captured; token values are unavailable.
- a532ee97d39df4672: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab669cecb326c2e24: No per-request token telemetry captured; token values are unavailable.
- ab669cecb326c2e24: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
