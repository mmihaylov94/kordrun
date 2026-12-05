# Agent execution and token snapshot

Generated: 2026-12-05T19:09:53.698Z. Report: 9a76f357-4b9d-4af3-a818-ad08fb2888e3. **Provisional.**

Observed API requests: 757. Total tokens with all fields present: 143375542.

Observed event span: 14361999 ms. API-request time: 8206993 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 27 | 56 | 36341 | 2627447 | 162716 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:planner | claude-opus-5-5 | high | 877133 | 33 | 68 | 84838 | 4267135 | 476508 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 102 | 3129 | 104473 | 18002006 | 1562751 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:implementer | claude-opus-5-5 | high | 769582 | 46 | 96 | 50749 | 4582560 | 272354 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:implementer | claude-opus-5-5 | high | 2235802 | 95 | 204 | 127248 | 17261194 | 1457039 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 158 | 4878 | 222028 | 30376331 | 1995131 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:docs-updater | claude-sonnet-5-5 | medium | 388231 | 28 | 62 | 63919 | 3055383 | 630700 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / compaction | claude-opus-5-5 | high | unavailable | 1 | 2160 | 9144 | 365430 | 0 | request_observations | compact |
| docs/tasks/2026-12-05-config-aware-startup / coordinator | claude-opus-5-5 | high | unavailable | 230 | 554 | 168992 | 46719451 | 509606 | request_observations | sdk |
| docs/tasks/2026-12-05-config-aware-startup / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 6594 | 44 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-05-config-aware-startup / unattributed | claude-opus-5-5 | high | unavailable | 35 | 19160 | 180 | 8139176 | 7707 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

39 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a01bd52d7eb911b8e | 2026-12-05T18:21:51.105Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a1005b3d72a72ad45 | 2026-12-05T18:27:03.190Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a1d43ec2e5907ac03 | 2026-12-05T18:30:03.167Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a337b9303bd30eb9b | 2026-12-05T16:21:15.980Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a3d749ec5caab4170 | 2026-12-05T17:09:27.345Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a41d467d612e7b073 | 2026-12-05T18:07:22.164Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a432aee06b078e0ba | 2026-12-05T18:50:32.789Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a49906ef70497b25b | 2026-12-05T18:36:19.471Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a4a16b4b83f865861 | 2026-12-05T18:15:35.535Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a4f88933f6ec287e5 | 2026-12-05T17:14:03.033Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a5a5131d9fb17b96d | 2026-12-05T17:17:01.551Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a5c1b52771cbe538c | 2026-12-05T19:01:37.388Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a5d20fc3e61a37c3b | 2026-12-05T17:41:30.083Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a63f0967a699c1889 | 2026-12-05T17:29:30.895Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a732f21f995697d3e | 2026-12-05T18:26:37.672Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a79663cae1e925b05 | 2026-12-05T16:51:01.884Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a7a893936fe601297 | 2026-12-05T18:12:59.259Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a7b7a2d418d5987b8 | 2026-12-05T17:37:02.398Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a8bf5c85983004b3b | 2026-12-05T18:34:54.176Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a92eddb40bb63399d | 2026-12-05T18:50:58.797Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a9a4050bbdbbb2193 | 2026-12-05T17:09:03.299Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a9e47374caeb0b8b5 | 2026-12-05T16:53:18.924Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aa49e8cc0f14ca2b9 | 2026-12-05T17:45:59.420Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aaa079f37e3951222 | 2026-12-05T18:53:41.712Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aacac8ca437e66838 | 2026-12-05T18:58:31.650Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aaee8eb452682566a | 2026-12-05T18:11:25.677Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aafdfc843bfb1a8ba | 2026-12-05T17:23:50.310Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ab6d8ec1e440cd24a | 2026-12-05T16:44:25.036Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | abea22a793022e454 | 2026-12-05T16:53:53.310Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ad03415e55cdf2a7e | 2026-12-05T16:46:55.724Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ad1a639551b8a688f | 2026-12-05T17:06:44.995Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | adf7123b0a40d94c6 | 2026-12-05T16:49:33.397Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | adf812cab591e74e8 | 2026-12-05T16:57:13.014Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ae0174c07d3504e19 | 2026-12-05T16:42:02.751Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ae54062c7b5fcb3dd | 2026-12-05T18:52:43.234Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aed2dd60ff689d567 | 2026-12-05T18:39:08.823Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af4e641961424e89f | 2026-12-05T18:39:51.987Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af65f870b4221699d | 2026-12-05T18:59:36.849Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af9f15d36efa35102 | 2026-12-05T16:38:18.942Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a01bd52d7eb911b8e: No per-request token telemetry captured; token values are unavailable.
- a01bd52d7eb911b8e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1005b3d72a72ad45: No per-request token telemetry captured; token values are unavailable.
- a1005b3d72a72ad45: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1d43ec2e5907ac03: No per-request token telemetry captured; token values are unavailable.
- a1d43ec2e5907ac03: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2d42b2bb8609afa9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a337b9303bd30eb9b: No per-request token telemetry captured; token values are unavailable.
- a337b9303bd30eb9b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3d749ec5caab4170: No per-request token telemetry captured; token values are unavailable.
- a3d749ec5caab4170: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a41d467d612e7b073: No per-request token telemetry captured; token values are unavailable.
- a41d467d612e7b073: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a432aee06b078e0ba: No per-request token telemetry captured; token values are unavailable.
- a432aee06b078e0ba: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a49906ef70497b25b: No per-request token telemetry captured; token values are unavailable.
- a49906ef70497b25b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4a16b4b83f865861: No per-request token telemetry captured; token values are unavailable.
- a4a16b4b83f865861: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4f88933f6ec287e5: No per-request token telemetry captured; token values are unavailable.
- a4f88933f6ec287e5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5a5131d9fb17b96d: No per-request token telemetry captured; token values are unavailable.
- a5a5131d9fb17b96d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5c1b52771cbe538c: No per-request token telemetry captured; token values are unavailable.
- a5c1b52771cbe538c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5d20fc3e61a37c3b: No per-request token telemetry captured; token values are unavailable.
- a5d20fc3e61a37c3b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a63f0967a699c1889: No per-request token telemetry captured; token values are unavailable.
- a63f0967a699c1889: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a732f21f995697d3e: No per-request token telemetry captured; token values are unavailable.
- a732f21f995697d3e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a79663cae1e925b05: No per-request token telemetry captured; token values are unavailable.
- a79663cae1e925b05: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7a893936fe601297: No per-request token telemetry captured; token values are unavailable.
- a7a893936fe601297: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7b7a2d418d5987b8: No per-request token telemetry captured; token values are unavailable.
- a7b7a2d418d5987b8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7d304b32d27b6884: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8bf5c85983004b3b: No per-request token telemetry captured; token values are unavailable.
- a8bf5c85983004b3b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a92eddb40bb63399d: No per-request token telemetry captured; token values are unavailable.
- a92eddb40bb63399d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9a4050bbdbbb2193: No per-request token telemetry captured; token values are unavailable.
- a9a4050bbdbbb2193: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9e47374caeb0b8b5: No per-request token telemetry captured; token values are unavailable.
- a9e47374caeb0b8b5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa49e8cc0f14ca2b9: No per-request token telemetry captured; token values are unavailable.
- aa49e8cc0f14ca2b9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aaa079f37e3951222: No per-request token telemetry captured; token values are unavailable.
- aaa079f37e3951222: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aacac8ca437e66838: No per-request token telemetry captured; token values are unavailable.
- aacac8ca437e66838: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aaee8eb452682566a: No per-request token telemetry captured; token values are unavailable.
- aaee8eb452682566a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aafdfc843bfb1a8ba: No per-request token telemetry captured; token values are unavailable.
- aafdfc843bfb1a8ba: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab6d8ec1e440cd24a: No per-request token telemetry captured; token values are unavailable.
- ab6d8ec1e440cd24a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- abea22a793022e454: No per-request token telemetry captured; token values are unavailable.
- abea22a793022e454: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac6b821b5b5864ede: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad03415e55cdf2a7e: No per-request token telemetry captured; token values are unavailable.
- ad03415e55cdf2a7e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad1a639551b8a688f: No per-request token telemetry captured; token values are unavailable.
- ad1a639551b8a688f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf7123b0a40d94c6: No per-request token telemetry captured; token values are unavailable.
- adf7123b0a40d94c6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf812cab591e74e8: No per-request token telemetry captured; token values are unavailable.
- adf812cab591e74e8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae0174c07d3504e19: No per-request token telemetry captured; token values are unavailable.
- ae0174c07d3504e19: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae54062c7b5fcb3dd: No per-request token telemetry captured; token values are unavailable.
- ae54062c7b5fcb3dd: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aed2dd60ff689d567: No per-request token telemetry captured; token values are unavailable.
- aed2dd60ff689d567: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af4e641961424e89f: No per-request token telemetry captured; token values are unavailable.
- af4e641961424e89f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af65f870b4221699d: No per-request token telemetry captured; token values are unavailable.
- af65f870b4221699d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af9f15d36efa35102: No per-request token telemetry captured; token values are unavailable.
- af9f15d36efa35102: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
