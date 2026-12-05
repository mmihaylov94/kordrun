# Agent execution and token snapshot

Generated: 2026-12-05T19:09:54.749Z. Report: 7b4b3e59-d494-4db0-9104-123a5e556a67. **Provisional.**

Follow-up: F001. Window [2026-12-05T18:05:57.111Z, 2026-12-05T19:09:46.441Z). Recorded elapsed: 3829330 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 244. Total tokens with all fields present: 42526898.

Observed event span: 3758981 ms. API-request time: 2270868 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 495942 | 32 | 2983 | 45264 | 5311096 | 794679 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:implementer | claude-opus-5-5 | high | 537591 | 33 | 76 | 27448 | 7870557 | 824482 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:test-writer | claude-sonnet-5-5 | high | 1986087 | 60 | 4672 | 73420 | 8263014 | 484347 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-aware-startup / kordrun:docs-updater | claude-sonnet-5-5 | medium | 46287 | 8 | 20 | 6782 | 1100660 | 376198 | stopped | unavailable |
| docs/tasks/2026-12-05-config-aware-startup / compaction | claude-opus-5-5 | high | unavailable | 1 | 2160 | 9144 | 365430 | 0 | request_observations | compact |
| docs/tasks/2026-12-05-config-aware-startup / coordinator | claude-opus-5-5 | high | unavailable | 94 | 220 | 70067 | 13956915 | 187136 | request_observations | sdk |
| docs/tasks/2026-12-05-config-aware-startup / unattributed | claude-opus-5-5 | high | unavailable | 16 | 8813 | 99 | 2736990 | 4226 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

19 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a01bd52d7eb911b8e | 2026-12-05T18:21:51.105Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a1005b3d72a72ad45 | 2026-12-05T18:27:03.190Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a1d43ec2e5907ac03 | 2026-12-05T18:30:03.167Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a41d467d612e7b073 | 2026-12-05T18:07:22.164Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a432aee06b078e0ba | 2026-12-05T18:50:32.789Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a49906ef70497b25b | 2026-12-05T18:36:19.471Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a4a16b4b83f865861 | 2026-12-05T18:15:35.535Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a5c1b52771cbe538c | 2026-12-05T19:01:37.388Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a732f21f995697d3e | 2026-12-05T18:26:37.672Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a7a893936fe601297 | 2026-12-05T18:12:59.259Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a8bf5c85983004b3b | 2026-12-05T18:34:54.176Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | a92eddb40bb63399d | 2026-12-05T18:50:58.797Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aaa079f37e3951222 | 2026-12-05T18:53:41.712Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aacac8ca437e66838 | 2026-12-05T18:58:31.650Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aaee8eb452682566a | 2026-12-05T18:11:25.677Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | ae54062c7b5fcb3dd | 2026-12-05T18:52:43.234Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | aed2dd60ff689d567 | 2026-12-05T18:39:08.823Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af4e641961424e89f | 2026-12-05T18:39:51.987Z | unavailable |
| docs/tasks/2026-12-05-config-aware-startup | 9110ab9c-7a8c-42c8-b96d-ee0237a172c6 | af65f870b4221699d | 2026-12-05T18:59:36.849Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a01bd52d7eb911b8e: No per-request token telemetry captured; token values are unavailable.
- a01bd52d7eb911b8e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1005b3d72a72ad45: No per-request token telemetry captured; token values are unavailable.
- a1005b3d72a72ad45: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1d43ec2e5907ac03: No per-request token telemetry captured; token values are unavailable.
- a1d43ec2e5907ac03: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a41d467d612e7b073: No per-request token telemetry captured; token values are unavailable.
- a41d467d612e7b073: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a432aee06b078e0ba: No per-request token telemetry captured; token values are unavailable.
- a432aee06b078e0ba: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a49906ef70497b25b: No per-request token telemetry captured; token values are unavailable.
- a49906ef70497b25b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4a16b4b83f865861: No per-request token telemetry captured; token values are unavailable.
- a4a16b4b83f865861: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5c1b52771cbe538c: No per-request token telemetry captured; token values are unavailable.
- a5c1b52771cbe538c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a732f21f995697d3e: No per-request token telemetry captured; token values are unavailable.
- a732f21f995697d3e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7a893936fe601297: No per-request token telemetry captured; token values are unavailable.
- a7a893936fe601297: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8bf5c85983004b3b: No per-request token telemetry captured; token values are unavailable.
- a8bf5c85983004b3b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a92eddb40bb63399d: No per-request token telemetry captured; token values are unavailable.
- a92eddb40bb63399d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aaa079f37e3951222: No per-request token telemetry captured; token values are unavailable.
- aaa079f37e3951222: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aacac8ca437e66838: No per-request token telemetry captured; token values are unavailable.
- aacac8ca437e66838: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aaee8eb452682566a: No per-request token telemetry captured; token values are unavailable.
- aaee8eb452682566a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae54062c7b5fcb3dd: No per-request token telemetry captured; token values are unavailable.
- ae54062c7b5fcb3dd: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aed2dd60ff689d567: No per-request token telemetry captured; token values are unavailable.
- aed2dd60ff689d567: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af4e641961424e89f: No per-request token telemetry captured; token values are unavailable.
- af4e641961424e89f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af65f870b4221699d: No per-request token telemetry captured; token values are unavailable.
- af65f870b4221699d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
