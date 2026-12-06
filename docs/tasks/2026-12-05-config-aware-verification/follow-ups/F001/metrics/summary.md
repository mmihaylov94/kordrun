# Agent execution and token snapshot

Generated: 2026-12-06T05:05:08.547Z. Report: a56cedfa-202a-4eae-9cd3-34b4923cb635. **Provisional.**

Follow-up: F001. Window [2026-12-06T04:06:52.158Z, 2026-12-06T05:05:08.546Z). Recorded elapsed: 3496388 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 196. Total tokens with all fields present: 49804121.

Observed event span: 3479295 ms. API-request time: 2026912 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:implementer | claude-opus-5-5 | high | 59458 | 6 | 14 | 4619 | 1407755 | 285952 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:docs-updater | claude-sonnet-5-5 | medium | 53901 | 7 | 16 | 8133 | 767472 | 139491 | stopped | unavailable |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:implementer | claude-opus-5-5 | high | 715888 | 20 | 44 | 27102 | 3876806 | 731313 | stopped | unavailable |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 290149 | 25 | 54 | 21766 | 7645825 | 700486 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / kordrun:test-writer | claude-sonnet-5-5 | high | 1216977 | 41 | 90 | 52047 | 11266956 | 935014 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-verification / compaction | claude-opus-5-5 | high | unavailable | 1 | 2382 | 7973 | 365860 | 131 | request_observations | compact |
| docs/tasks/2026-12-05-config-aware-verification / coordinator | claude-opus-5-5 | high | unavailable | 96 | 212 | 87161 | 21260489 | 208958 | request_observations | sdk |

## Unidentified lifecycle observations

1 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-aware-verification | 372808f5-afb4-4ce9-8ff1-d1416d6bdf1d | a5076bb8380a8bd62 | 2026-12-06T04:42:22.734Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a5076bb8380a8bd62: No per-request token telemetry captured; token values are unavailable.
- a5076bb8380a8bd62: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
