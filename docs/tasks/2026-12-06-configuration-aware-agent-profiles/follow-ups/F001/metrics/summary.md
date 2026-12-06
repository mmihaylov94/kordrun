# Agent execution and token snapshot

Generated: 2026-12-06T09:59:56.525Z. Report: 1ea80fb5-9ade-48e1-af39-6dc2e88d15f2. **Provisional.**

Follow-up: F001. Window [2026-12-06T07:54:00.657Z, 2026-12-06T09:59:56.522Z). Recorded elapsed: 7555865 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 219. Total tokens with all fields present: 40040309.

Observed event span: 7509927 ms. API-request time: 2071893 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:test-writer | claude-sonnet-5-5 | high | 1874431 | 57 | 5711 | 78525 | 5933392 | 740314 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:implementer | claude-opus-5-5 | high | 648334 | 15 | 34 | 9122 | 2576159 | 397717 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 23 | 52 | 20078 | 4413998 | 734053 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:implementer | claude-opus-5-5 | high | 816920 | 29 | 64 | 24223 | 4702122 | 590737 | stopped | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / coordinator | claude-opus-5-5 | high | unavailable | 95 | 224 | 84243 | 19548347 | 181194 | request_observations | sdk |

## Unidentified lifecycle observations

1 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles | 34f0a834-8c80-41b5-abb1-e3b71874b97c | a0d7d1a0fd76e65d7 | 2026-12-06T07:58:55.901Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a0d7d1a0fd76e65d7: No per-request token telemetry captured; token values are unavailable.
- a0d7d1a0fd76e65d7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aab9f6d584c52ab38: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
