# Agent execution and token snapshot

Generated: 2026-12-07T11:22:37.062Z. Report: ba86960d-dae5-402b-a291-f60332a1f304. **Provisional.**

Observed API requests: 522. Total tokens with all fields present: 98711952.

Observed event span: 12163593 ms. API-request time: 6682011 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:test-writer | claude-sonnet-5-5 | high | 1133893 | 65 | 140 | 141410 | 10687209 | 698078 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:implementer | claude-opus-5-5 | high | 829519 | 45 | 94 | 80005 | 4749949 | 433253 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:plan-critic | claude-opus-5-5 | xhigh | 622937 | 25 | 50 | 61070 | 1987381 | 142592 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:docs-updater | claude-sonnet-5-5 | medium | 107758 | 12 | 28 | 17276 | 251150 | 112253 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:planner | claude-opus-5-5 | high | 468677 | 17 | 36 | 46314 | 907473 | 161443 | stopped | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 1144548 | 74 | 156 | 99009 | 14740061 | 1098262 | stopped | agent:custom |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / compaction | claude-opus-5-5 | high | unavailable | 1 | 2551 | 9677 | 365348 | 2760 | request_observations | compact |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / coordinator | claude-opus-5-5 | high | unavailable | 271 | 622 | 246693 | 58211653 | 593602 | request_observations | sdk |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / unattributed | claude-haiku-5-5 | medium | unavailable | 1 | 2504 | 25 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging / unattributed | claude-opus-5-5 | high | unavailable | 11 | 5566 | 263 | 2855042 | 954 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

12 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a076d3676c3f1205c | 2026-12-07T09:57:42.190Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a177d3a6997c1dfe2 | 2026-12-07T08:22:10.886Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a2c604a6d0ed78397 | 2026-12-07T09:02:02.764Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a494031436294b7e7 | 2026-12-07T09:13:35.800Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a4f11c7e0179f21dc | 2026-12-07T08:53:54.010Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a6827367d473bf3f9 | 2026-12-07T08:10:44.764Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a6c712f21922ceac6 | 2026-12-07T08:03:04.999Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a816fff30dbdbda06 | 2026-12-07T08:45:23.592Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | a8e23532be5ae2028 | 2026-12-07T08:36:58.663Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | aab670fb392231b83 | 2026-12-07T09:25:53.421Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | ae3c02269c029d26b | 2026-12-07T09:03:43.882Z | unavailable |
| docs/tasks/2026-12-07-step6-claude-plugin-packaging | 30a9f125-d418-45fe-9365-5c18d42c0193 | af90077c6e382d916 | 2026-12-07T09:05:25.556Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a076d3676c3f1205c: No per-request token telemetry captured; token values are unavailable.
- a076d3676c3f1205c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a177d3a6997c1dfe2: No per-request token telemetry captured; token values are unavailable.
- a177d3a6997c1dfe2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2c604a6d0ed78397: No per-request token telemetry captured; token values are unavailable.
- a2c604a6d0ed78397: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a494031436294b7e7: No per-request token telemetry captured; token values are unavailable.
- a494031436294b7e7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4f11c7e0179f21dc: No per-request token telemetry captured; token values are unavailable.
- a4f11c7e0179f21dc: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a6827367d473bf3f9: No per-request token telemetry captured; token values are unavailable.
- a6827367d473bf3f9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a6c712f21922ceac6: No per-request token telemetry captured; token values are unavailable.
- a6c712f21922ceac6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a816fff30dbdbda06: No per-request token telemetry captured; token values are unavailable.
- a816fff30dbdbda06: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8e23532be5ae2028: No per-request token telemetry captured; token values are unavailable.
- a8e23532be5ae2028: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aab670fb392231b83: No per-request token telemetry captured; token values are unavailable.
- aab670fb392231b83: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae3c02269c029d26b: No per-request token telemetry captured; token values are unavailable.
- ae3c02269c029d26b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af90077c6e382d916: No per-request token telemetry captured; token values are unavailable.
- af90077c6e382d916: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
