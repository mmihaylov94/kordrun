# Agent execution and token snapshot

Generated: 2026-12-05T14:41:26.447Z. Report: 56e4cb09-84e7-47c8-b37d-a461e8054cfc. **Provisional.**

Observed API requests: 821. Total tokens with all fields present: 114784721.

Observed event span: 12122297 ms. API-request time: 10275711 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-05-config-loader / kordrun:docs-updater | claude-sonnet-5-5 | medium | 32894 | 6 | 12 | 4970 | 117382 | 37670 | stopped | unavailable |
| docs/tasks/2026-12-05-config-loader / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 26 | 54 | 36713 | 1631514 | 104222 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:implementer | claude-opus-5-5 | high | 159488 | 16 | 32 | 12355 | 671471 | 59285 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:planner | claude-opus-5-5 | high | 210465 | 17 | 34 | 17258 | 624413 | 53594 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 461387 | 43 | 88 | 40869 | 2988429 | 217349 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:test-writer | claude-sonnet-5-5 | high | 241379 | 22 | 46 | 28364 | 1437202 | 101352 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / coordinator | claude-opus-5-5 | high | unavailable | 99 | 222 | 81879 | 17747525 | 231823 | request_observations | sdk |
| docs/tasks/2026-12-05-config-loader / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 5533 | 44 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-05-config-loader / unattributed | claude-opus-5-5 | high | unavailable | 4 | 2024 | 59 | 819084 | 748 | request_observations | prompt_suggestion |
| docs/tasks/2026-12-05-config-loader / kordrun:docs-updater | claude-haiku-5-5, claude-sonnet-5-5 | low, medium | 292483 | 30 | 7974 | 43220 | 2444323 | 284689 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:plan-critic | claude-haiku-5-5, claude-opus-5-5 | low, xhigh | 560863 | 30 | 11533 | 56347 | 1761882 | 138309 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:code-reviewer | claude-haiku-5-5, claude-opus-5-5 | low, xhigh | unavailable | 114 | 33892 | 108583 | 12804400 | 1260017 | stopped | agent:custom |
| docs/tasks/2026-12-05-config-loader / kordrun:planner | claude-haiku-5-5, claude-opus-5-5 | high, low | 778128 | 32 | 9396 | 80841 | 1972084 | 303031 | stopped | agent_summary |
| docs/tasks/2026-12-05-config-loader / kordrun:implementer | claude-haiku-5-5, claude-opus-5-5 | high, low | 1933988 | 125 | 78588 | 205738 | 22050890 | 1725712 | stopped | agent_summary |
| docs/tasks/2026-12-05-config-loader / kordrun:test-writer | claude-haiku-5-5, claude-sonnet-5-5 | high, low | unavailable | 144 | 87295 | 288059 | 17700385 | 889753 | stopped | agent_summary |
| docs/tasks/2026-12-05-config-loader / compaction | claude-opus-5-5 | high | unavailable | 1 | 2160 | 8576 | 322964 | 59 | request_observations | compact |
| docs/tasks/2026-12-05-config-loader / coordinator | claude-opus-5-5 | high | unavailable | 105 | 248 | 151431 | 21561007 | 465913 | request_observations | repl_main_thread |
| docs/tasks/2026-12-05-config-loader / unattributed | claude-opus-5-5 | high | unavailable | 1 | 96 | 73 | 160571 | 2350 | request_observations | away_summary |
| docs/tasks/2026-12-05-config-loader / unattributed | claude-haiku-5-5 | medium | unavailable | 1 | 2973 | 25 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-05-config-loader / unattributed | claude-opus-5-5 | high | unavailable | 3 | 1518 | 148 | 683881 | 168 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

13 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-05-config-loader | 077cfc3c-c0c1-4930-918d-584dd49f4a04 | a4e799a23b5bbd471 | 2026-12-05T14:01:04.200Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 077cfc3c-c0c1-4930-918d-584dd49f4a04 | a71bd012bb60a1ad1 | 2026-12-05T14:38:54.940Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 077cfc3c-c0c1-4930-918d-584dd49f4a04 | a804c381d0d10d6d2 | 2026-12-05T14:23:49.696Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 077cfc3c-c0c1-4930-918d-584dd49f4a04 | abb954493cf878443 | 2026-12-05T14:23:00.189Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a303fa84708fb2e73 | 2026-12-05T12:13:46.234Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a4883026fe5878892 | 2026-12-05T12:58:40.508Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a5ea9c8090e6599de | 2026-12-05T11:45:08.390Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a6e3eaa98d629e7c3 | 2026-12-05T11:52:14.873Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a85c94c16dddc428d | 2026-12-05T12:41:55.392Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | a8aefe0e475409fb4 | 2026-12-05T12:43:21.223Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | ab6de7636426330fd | 2026-12-05T13:13:48.496Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | ae3319611f9e68945 | 2026-12-05T12:51:43.678Z | unavailable |
| docs/tasks/2026-12-05-config-loader | 9d907218-8ee6-49fa-b588-01d242ea2d56 | afffc1447146b03a6 | 2026-12-05T12:15:24.677Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a19051d500203cad0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4e799a23b5bbd471: No per-request token telemetry captured; token values are unavailable.
- a4e799a23b5bbd471: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a71bd012bb60a1ad1: No per-request token telemetry captured; token values are unavailable.
- a71bd012bb60a1ad1: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a804c381d0d10d6d2: No per-request token telemetry captured; token values are unavailable.
- a804c381d0d10d6d2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- abb954493cf878443: No per-request token telemetry captured; token values are unavailable.
- abb954493cf878443: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- a303fa84708fb2e73: No per-request token telemetry captured; token values are unavailable.
- a303fa84708fb2e73: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4883026fe5878892: No per-request token telemetry captured; token values are unavailable.
- a4883026fe5878892: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a5ea9c8090e6599de: No per-request token telemetry captured; token values are unavailable.
- a5ea9c8090e6599de: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a6e3eaa98d629e7c3: No per-request token telemetry captured; token values are unavailable.
- a6e3eaa98d629e7c3: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a85c94c16dddc428d: No per-request token telemetry captured; token values are unavailable.
- a85c94c16dddc428d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8aefe0e475409fb4: No per-request token telemetry captured; token values are unavailable.
- a8aefe0e475409fb4: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9c807c532bcd5ad8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab6de7636426330fd: No per-request token telemetry captured; token values are unavailable.
- ab6de7636426330fd: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae3319611f9e68945: No per-request token telemetry captured; token values are unavailable.
- ae3319611f9e68945: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- af5f78855932d6a1b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afffc1447146b03a6: No per-request token telemetry captured; token values are unavailable.
- afffc1447146b03a6: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
