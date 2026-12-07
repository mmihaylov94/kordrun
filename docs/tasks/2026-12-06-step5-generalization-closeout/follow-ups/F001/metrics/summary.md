# Agent execution and token snapshot

Generated: 2026-12-07T06:55:39.943Z. Report: e8a3d4f4-019b-4e3c-8f40-4e8dab6c8aba. **Provisional.**

Follow-up: F001. Window [2026-12-07T05:23:24.729Z, 2026-12-07T06:55:02.431Z). Recorded elapsed: 5497702 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 266. Total tokens with all fields present: 50889248.

Observed event span: 5440599 ms. API-request time: 2800252 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 101 | 208 | 96934 | 14644318 | 641692 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 571552 | 29 | 60 | 50650 | 6401796 | 528054 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:docs-updater | claude-sonnet-5-5 | medium | 94990 | 13 | 28 | 13375 | 2589696 | 489177 | stopped | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:implementer | claude-opus-5-5 | high | 321489 | 21 | 44 | 33330 | 4044788 | 456663 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / coordinator | claude-opus-5-5 | high | unavailable | 93 | 210 | 107022 | 18510328 | 213974 | request_observations | sdk |
| docs/tasks/2026-12-06-step5-generalization-closeout / unattributed | claude-opus-5-5 | high | unavailable | 9 | 4554 | 36 | 2060955 | 1356 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

8 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a14436337a830539a | 2026-12-07T05:52:49.447Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a202f64b31c078632 | 2026-12-07T06:29:53.698Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a3aa16912602e9f83 | 2026-12-07T06:16:39.487Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a68d8fcc259bb941d | 2026-12-07T05:35:28.217Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ab173e4250c511194 | 2026-12-07T05:51:45.490Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ab42ac84a5d2b6c06 | 2026-12-07T06:27:29.302Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ac4f453cbca831cc2 | 2026-12-07T06:17:47.888Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | afd12174f9ae42d80 | 2026-12-07T06:31:33.385Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a14436337a830539a: No per-request token telemetry captured; token values are unavailable.
- a14436337a830539a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a195a07764503dc3a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a202f64b31c078632: No per-request token telemetry captured; token values are unavailable.
- a202f64b31c078632: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3aa16912602e9f83: No per-request token telemetry captured; token values are unavailable.
- a3aa16912602e9f83: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a68d8fcc259bb941d: No per-request token telemetry captured; token values are unavailable.
- a68d8fcc259bb941d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab173e4250c511194: No per-request token telemetry captured; token values are unavailable.
- ab173e4250c511194: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab42ac84a5d2b6c06: No per-request token telemetry captured; token values are unavailable.
- ab42ac84a5d2b6c06: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac4f453cbca831cc2: No per-request token telemetry captured; token values are unavailable.
- ac4f453cbca831cc2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afd12174f9ae42d80: No per-request token telemetry captured; token values are unavailable.
- afd12174f9ae42d80: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
