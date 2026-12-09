# Agent execution and token snapshot

Generated: 2026-12-09T06:21:09.349Z. Report: ec6e8732-9b39-45ca-84e3-a27c8bb07529. **Provisional.**

Follow-up: F001. Window [2026-12-09T05:40:17.491Z, 2026-12-09T06:21:09.347Z). Recorded elapsed: 2451856 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 180. Total tokens with all fields present: 32472179.

Observed event span: 2446439 ms. API-request time: 1653558 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-sonnet-5-5 | medium | unavailable | 4 | 10 | 1339 | 548813 | 184177 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-sonnet-5-5 | high | unavailable | 58 | 2306 | 62949 | 9727899 | 783905 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | high | unavailable | 20 | 46 | 9773 | 5730087 | 1029631 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | xhigh | unavailable | 32 | 3406 | 36929 | 4008179 | 479040 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / coordinator | claude-opus-5-5 | high | unavailable | 66 | 160 | 60987 | 9671190 | 131353 | request_observations | sdk |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a3f239891a69707f8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7638048a2bc83986: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a93d32439d5d195f8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aad0f0d43146e9c98: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
