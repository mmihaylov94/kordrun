# Agent execution and token snapshot

Generated: 2026-12-08T09:02:38.782Z. Report: 3c78f565-902d-4a01-be5a-0dca08e469ea. **Provisional.**

Observed API requests: 1749. Total tokens with all fields present: 325403939.

Observed event span: 65668243 ms. API-request time: 17015082 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:implementer | claude-opus-5-5 | high | unavailable | 337 | 7544 | 337019 | 57764929 | 3519968 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:docs-updater | claude-sonnet-5-5 | medium | 471104 | 58 | 128 | 62302 | 7540589 | 1276338 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:planner | claude-opus-5-5 | high | 700627 | 28 | 58 | 67566 | 2211711 | 302668 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 474 | 8096 | 519979 | 87802180 | 5218462 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 26 | 54 | 38155 | 2006327 | 126371 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:implementer | claude-opus-5-5 | high | 2590650 | 93 | 188 | 109750 | 15023042 | 407727 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 153 | 3013 | 171855 | 22961279 | 2317200 | stopped | agent:custom |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / compaction | claude-opus-5-5 | high | unavailable | 3 | 8569 | 25751 | 1013571 | 768 | request_observations | compact |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / coordinator | claude-opus-5-5 | high | unavailable | 558 | 1278 | 413627 | 109201137 | 1570595 | request_observations | sdk |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / unattributed | claude-haiku-5-5 | medium | unavailable | 1 | 2101 | 24 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-07-step7-cli-collector-packaging / unattributed | claude-opus-5-5 | high | unavailable | 18 | 10484 | 168 | 3348082 | 3286 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

28 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a051c28c126effbc5 | 2026-12-07T17:14:01.417Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a0902571778347f9e | 2026-12-07T20:29:25.004Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a1d970251915a3565 | 2026-12-07T17:34:47.336Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a26be55cefd340ff8 | 2026-12-08T07:07:04.536Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a2b006711d675005d | 2026-12-07T17:19:06.105Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a32cf0feb4d088c19 | 2026-12-07T20:26:19.228Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a382cdaeb5321e0e1 | 2026-12-07T21:51:39.228Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a3eb933b6744e53c1 | 2026-12-07T20:32:28.337Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a5022fefeadd4c5df | 2026-12-07T21:45:29.863Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a57ff9d0d7a396b13 | 2026-12-07T17:48:23.199Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a5cc5c854ae4460e6 | 2026-12-07T21:40:40.502Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a75d8c98f4c254692 | 2026-12-07T15:41:36.587Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a761f6a45249d69b1 | 2026-12-07T18:07:20.875Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a8f6e0986a4276a22 | 2026-12-07T18:05:50.869Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a92afec2cdd5623a0 | 2026-12-08T08:28:54.001Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a9847beec90be1fc5 | 2026-12-07T20:47:03.090Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a9d614fbb67f85cb2 | 2026-12-07T15:45:14.234Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | a9fac0ee3634cdd5e | 2026-12-07T21:42:34.579Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | aa01d15b3764e0703 | 2026-12-08T08:09:49.292Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | ac8e71143b5a62404 | 2026-12-07T20:28:19.893Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | acb88e8a034dbcd1e | 2026-12-07T21:08:41.837Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | acf0825a679f390ed | 2026-12-07T17:31:01.264Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | ad0fde340ccd3b971 | 2026-12-07T23:05:33.871Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | ad47bede624b7dd93 | 2026-12-07T20:54:43.184Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | ae14a0f8edced4373 | 2026-12-07T17:42:28.104Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | ae1b3c7a9d6296781 | 2026-12-07T21:58:16.929Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | af7c6341a175c89a6 | 2026-12-07T21:50:31.449Z | unavailable |
| docs/tasks/2026-12-07-step7-cli-collector-packaging | 68b5e097-6477-48fa-98bf-9cf668513273 | af9bbb657e79dc9a6 | 2026-12-07T17:45:13.135Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a051c28c126effbc5: No per-request token telemetry captured; token values are unavailable.
- a051c28c126effbc5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0902571778347f9e: No per-request token telemetry captured; token values are unavailable.
- a0902571778347f9e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0cf44189ed0267df: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1d970251915a3565: No per-request token telemetry captured; token values are unavailable.
- a1d970251915a3565: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a26be55cefd340ff8: No per-request token telemetry captured; token values are unavailable.
- a26be55cefd340ff8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2b006711d675005d: No per-request token telemetry captured; token values are unavailable.
- a2b006711d675005d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a32cf0feb4d088c19: No per-request token telemetry captured; token values are unavailable.
- a32cf0feb4d088c19: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a382cdaeb5321e0e1: No per-request token telemetry captured; token values are unavailable.
- a382cdaeb5321e0e1: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3eb933b6744e53c1: No per-request token telemetry captured; token values are unavailable.
- a3eb933b6744e53c1: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5022fefeadd4c5df: No per-request token telemetry captured; token values are unavailable.
- a5022fefeadd4c5df: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a52b689e5a54f7158: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a57ff9d0d7a396b13: No per-request token telemetry captured; token values are unavailable.
- a57ff9d0d7a396b13: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5cc5c854ae4460e6: No per-request token telemetry captured; token values are unavailable.
- a5cc5c854ae4460e6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a75d8c98f4c254692: No per-request token telemetry captured; token values are unavailable.
- a75d8c98f4c254692: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a761f6a45249d69b1: No per-request token telemetry captured; token values are unavailable.
- a761f6a45249d69b1: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8f6e0986a4276a22: No per-request token telemetry captured; token values are unavailable.
- a8f6e0986a4276a22: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9166d80c1fdd8256: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a92afec2cdd5623a0: No per-request token telemetry captured; token values are unavailable.
- a92afec2cdd5623a0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9847beec90be1fc5: No per-request token telemetry captured; token values are unavailable.
- a9847beec90be1fc5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9d614fbb67f85cb2: No per-request token telemetry captured; token values are unavailable.
- a9d614fbb67f85cb2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9fac0ee3634cdd5e: No per-request token telemetry captured; token values are unavailable.
- a9fac0ee3634cdd5e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa01d15b3764e0703: No per-request token telemetry captured; token values are unavailable.
- aa01d15b3764e0703: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac345056d4cfbc572: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac8e71143b5a62404: No per-request token telemetry captured; token values are unavailable.
- ac8e71143b5a62404: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- acb88e8a034dbcd1e: No per-request token telemetry captured; token values are unavailable.
- acb88e8a034dbcd1e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- acf0825a679f390ed: No per-request token telemetry captured; token values are unavailable.
- acf0825a679f390ed: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad0fde340ccd3b971: No per-request token telemetry captured; token values are unavailable.
- ad0fde340ccd3b971: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad47bede624b7dd93: No per-request token telemetry captured; token values are unavailable.
- ad47bede624b7dd93: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae14a0f8edced4373: No per-request token telemetry captured; token values are unavailable.
- ae14a0f8edced4373: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae1b3c7a9d6296781: No per-request token telemetry captured; token values are unavailable.
- ae1b3c7a9d6296781: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af7c6341a175c89a6: No per-request token telemetry captured; token values are unavailable.
- af7c6341a175c89a6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af9bbb657e79dc9a6: No per-request token telemetry captured; token values are unavailable.
- af9bbb657e79dc9a6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
