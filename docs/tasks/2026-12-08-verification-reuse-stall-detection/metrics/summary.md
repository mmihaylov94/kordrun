# Agent execution and token snapshot

Generated: 2026-12-09T06:21:08.356Z. Report: 2b4e99f0-1cf3-4781-bbbd-97e4e74ebd62. **Provisional.**

Observed API requests: 1060. Total tokens with all fields present: 191828281.

Observed event span: 39052203 ms. API-request time: 10683899 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-sonnet-5-5 | medium | unavailable | 52 | 110 | 41454 | 5091211 | 669881 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | xhigh | unavailable | 31 | 64 | 37008 | 2311818 | 120393 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-sonnet-5-5 | high | unavailable | 309 | 4897 | 378776 | 53791934 | 2304956 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | high | unavailable | 144 | 306 | 137426 | 33477767 | 2244095 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | high | unavailable | 52 | 108 | 75794 | 6577081 | 405890 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | xhigh | unavailable | 117 | 3582 | 103168 | 22403678 | 1755011 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-sonnet-5-5 | medium | unavailable | 17 | 34 | 9890 | 389591 | 40541 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / agent | claude-opus-5-5 | high | unavailable | 75 | 152 | 100551 | 13011360 | 444015 | lifecycle_missing | agent:custom |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / compaction | claude-opus-5-5 | high | unavailable | 2 | 169905 | 10976 | 388467 | 3216 | request_observations | compact |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / coordinator | claude-opus-5-5 | high | unavailable | 259 | 632 | 273364 | 44372195 | 672726 | request_observations | sdk |
| docs/tasks/2026-12-08-verification-reuse-stall-detection / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 4203 | 55 | 0 | 0 | request_observations | generate_session_title |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a3f239891a69707f8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4d177fd67f0f4166: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7638048a2bc83986: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a93d32439d5d195f8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a95f213ec9f348d5a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aad0f0d43146e9c98: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab32aae73857adb6b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab9bbf0424ff442ca: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
