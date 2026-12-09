# Agent execution and token snapshot

Generated: 2026-12-09T17:19:49.488Z. Report: b6039391-7bac-4e49-9c4e-ffda3569ff5a. **Provisional.**

Follow-up: F002. Window [2026-12-09T16:56:07.895Z, 2026-12-09T17:19:41.140Z). Recorded elapsed: 1413245 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 88. Total tokens with all fields present: 15735115.

Observed event span: 1395074 ms. API-request time: 817485 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 287059 | 25 | 56 | 25254 | 1899389 | 107861 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:implementer | claude-opus-5-5 | high | 353768 | 32 | 72 | 23369 | 9107944 | 312572 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / coordinator | claude-opus-5-5 | high | unavailable | 31 | 82 | 26317 | 4183615 | 48584 | request_observations | sdk |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F002: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
