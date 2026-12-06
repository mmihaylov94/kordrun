# Agent execution and token snapshot

Generated: 2026-12-06T11:26:29.380Z. Report: 7bb6bc0c-6999-4124-b4b6-0919aba1b630. **Provisional.**

Follow-up: F002. Window [2026-12-06T10:23:45.117Z, 2026-12-06T11:26:29.379Z). Recorded elapsed: 3764262 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 93. Total tokens with all fields present: 19624029.

Observed event span: 3753260 ms. API-request time: 919749 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:test-writer | claude-sonnet-5-5 | high | 402399 | 11 | 26 | 15866 | 1513369 | 355514 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 168526 | 14 | 34 | 11704 | 3010152 | 854531 | stopped | agent:custom |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / kordrun:implementer | claude-opus-5-5 | high | 275591 | 15 | 34 | 10478 | 2918387 | 469940 | stopped | unavailable |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / compaction | claude-opus-5-5 | high | unavailable | 1 | 2345 | 6535 | 365071 | 2887 | request_observations | compact |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles / coordinator | claude-opus-5-5 | high | unavailable | 52 | 126 | 44560 | 9907052 | 135418 | request_observations | sdk |

## Unidentified lifecycle observations

1 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-06-configuration-aware-agent-profiles | 34f0a834-8c80-41b5-abb1-e3b71874b97c | af2ab014fa10e576e | 2026-12-06T10:46:13.703Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F002: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- af2ab014fa10e576e: No per-request token telemetry captured; token values are unavailable.
- af2ab014fa10e576e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
