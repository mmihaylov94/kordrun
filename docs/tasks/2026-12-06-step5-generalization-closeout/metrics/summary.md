# Agent execution and token snapshot

Generated: 2026-12-07T06:55:29.556Z. Report: 654b3493-0ef8-48af-839d-2ec3cce2e083. **Provisional.**

Observed API requests: 1841. Total tokens with all fields present: 367637059.

Observed event span: 57164621 ms. API-request time: 18552940 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 295 | 15576 | 371132 | 56367802 | 2076982 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 160 | 3998 | 190438 | 29946876 | 1918260 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:implementer | claude-opus-5-5 | high | 3965316 | 180 | 370 | 125509 | 32044356 | 1246557 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:planner | claude-opus-5-5 | high | unavailable | 42 | 90 | 73521 | 4123189 | 545618 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:docs-updater | claude-sonnet-5-5 | medium | 514342 | 46 | 96 | 81000 | 6447321 | 829648 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:implementer | claude-opus-5-5 | high | unavailable | 405 | 8494 | 350796 | 78036412 | 2307971 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / general-purpose | claude-opus-5-5 | high | 329682 | 43 | 86 | 27059 | 4366768 | 142746 | stopped | agent:builtin:general-purpose |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 24 | 50 | 27523 | 1578214 | 95350 | stopped | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout / kordrun:implementer | claude-opus-5-5 | high | unavailable | 114 | 232 | 119893 | 25861654 | 631787 | stopped | agent:custom |
| docs/tasks/2026-12-06-step5-generalization-closeout / compaction | claude-opus-5-5 | high | unavailable | 3 | 9946 | 20379 | 1024616 | 754 | request_observations | compact |
| docs/tasks/2026-12-06-step5-generalization-closeout / coordinator | claude-opus-5-5 | high | unavailable | 484 | 1092 | 509472 | 103360326 | 1384036 | request_observations | sdk |
| docs/tasks/2026-12-06-step5-generalization-closeout / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 5718 | 49 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-06-step5-generalization-closeout / unattributed | claude-opus-5-5 | high | unavailable | 43 | 22549 | 193 | 11325676 | 8879 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

50 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a07cef5e3e390645c | 2026-12-06T17:22:16.158Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a0933c515144412a5 | 2026-12-06T22:46:27.270Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a14436337a830539a | 2026-12-07T05:52:49.447Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a1915728979a37556 | 2026-12-06T20:26:31.425Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a1ab26348f3892961 | 2026-12-06T19:38:33.636Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a1d3376523f65fb75 | 2026-12-06T20:36:40.193Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a202f64b31c078632 | 2026-12-07T06:29:53.698Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a22fdb6dab6ef2075 | 2026-12-06T16:16:19.503Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a23a460c6d418e033 | 2026-12-06T16:56:57.361Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a24352503a9ef53f0 | 2026-12-06T16:35:26.266Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a2620383aa4f0b20a | 2026-12-06T17:19:24.244Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a2e841d461ee4f064 | 2026-12-06T20:54:10.830Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a38bf4a4d15b9b321 | 2026-12-06T16:20:36.953Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a3aa16912602e9f83 | 2026-12-07T06:16:39.487Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a3e791169f03e0932 | 2026-12-06T17:49:14.297Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a44d2b1f42be5cf4f | 2026-12-06T19:57:06.315Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a53028b31457a0823 | 2026-12-06T18:20:34.884Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a68d8fcc259bb941d | 2026-12-07T05:35:28.217Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a6e939dd8209d408d | 2026-12-06T20:28:13.950Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a7345db1cf4740d31 | 2026-12-06T19:20:48.590Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a767309759ded15cc | 2026-12-06T20:30:18.508Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a782a0315fc629dfe | 2026-12-06T18:48:59.880Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a7db136d93f095419 | 2026-12-06T21:51:56.273Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a88c9a237bf93f498 | 2026-12-06T18:07:46.129Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a93a730f6da704ed8 | 2026-12-06T21:39:32.301Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a95f718a1b219f5cf | 2026-12-06T17:49:50.348Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a97558a259faac503 | 2026-12-06T19:27:23.118Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a97af1d2ec51e6259 | 2026-12-06T21:35:49.423Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a99898c5dc22c028a | 2026-12-06T18:25:40.160Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a9a9c9102606ab5a2 | 2026-12-06T16:55:15.294Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | a9cf9e127672dc165 | 2026-12-06T18:54:39.874Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | aa3f8726c6bf0bca5 | 2026-12-06T17:16:35.432Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | aa513699139b7a313 | 2026-12-06T21:40:52.990Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | aac13c43a0e3cf685 | 2026-12-06T20:48:33.962Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ab173e4250c511194 | 2026-12-07T05:51:45.490Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ab42ac84a5d2b6c06 | 2026-12-07T06:27:29.302Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ab4984ce5b190fb47 | 2026-12-06T16:52:10.752Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | aba4b0f4b2cfb3aea | 2026-12-06T21:27:07.942Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ac019b1a1baa47a9f | 2026-12-06T19:59:16.941Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ac4f453cbca831cc2 | 2026-12-07T06:17:47.888Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | acc9aadd0e8e44e7d | 2026-12-06T16:50:32.834Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ad04df53f356f6602 | 2026-12-06T21:25:36.727Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ad8b30ea3de3b36be | 2026-12-06T16:28:27.675Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | add0917d87c0253cc | 2026-12-06T17:55:57.514Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ae344d0b570568e0d | 2026-12-06T20:50:50.608Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ae3ff932f7b88a049 | 2026-12-06T19:34:19.533Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | ae69a3c067812e32b | 2026-12-06T21:34:59.027Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | afae55351e2367c93 | 2026-12-06T21:13:27.005Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | afbe2b9df96a4277f | 2026-12-06T20:49:10.323Z | unavailable |
| docs/tasks/2026-12-06-step5-generalization-closeout | 9b88d481-c668-4ac1-bf87-883ca459a126 | afd12174f9ae42d80 | 2026-12-07T06:31:33.385Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a07cef5e3e390645c: No per-request token telemetry captured; token values are unavailable.
- a07cef5e3e390645c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0933c515144412a5: No per-request token telemetry captured; token values are unavailable.
- a0933c515144412a5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a14436337a830539a: No per-request token telemetry captured; token values are unavailable.
- a14436337a830539a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1915728979a37556: No per-request token telemetry captured; token values are unavailable.
- a1915728979a37556: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a195a07764503dc3a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1ab26348f3892961: No per-request token telemetry captured; token values are unavailable.
- a1ab26348f3892961: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1d3376523f65fb75: No per-request token telemetry captured; token values are unavailable.
- a1d3376523f65fb75: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a202f64b31c078632: No per-request token telemetry captured; token values are unavailable.
- a202f64b31c078632: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a22fdb6dab6ef2075: No per-request token telemetry captured; token values are unavailable.
- a22fdb6dab6ef2075: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a23a460c6d418e033: No per-request token telemetry captured; token values are unavailable.
- a23a460c6d418e033: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a24352503a9ef53f0: No per-request token telemetry captured; token values are unavailable.
- a24352503a9ef53f0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2620383aa4f0b20a: No per-request token telemetry captured; token values are unavailable.
- a2620383aa4f0b20a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2e841d461ee4f064: No per-request token telemetry captured; token values are unavailable.
- a2e841d461ee4f064: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2e96a86f60ceb697: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a38bf4a4d15b9b321: No per-request token telemetry captured; token values are unavailable.
- a38bf4a4d15b9b321: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3aa16912602e9f83: No per-request token telemetry captured; token values are unavailable.
- a3aa16912602e9f83: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3e791169f03e0932: No per-request token telemetry captured; token values are unavailable.
- a3e791169f03e0932: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a44d2b1f42be5cf4f: No per-request token telemetry captured; token values are unavailable.
- a44d2b1f42be5cf4f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a52c14ace903440ba: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a53028b31457a0823: No per-request token telemetry captured; token values are unavailable.
- a53028b31457a0823: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a68d8fcc259bb941d: No per-request token telemetry captured; token values are unavailable.
- a68d8fcc259bb941d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a6e939dd8209d408d: No per-request token telemetry captured; token values are unavailable.
- a6e939dd8209d408d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7345db1cf4740d31: No per-request token telemetry captured; token values are unavailable.
- a7345db1cf4740d31: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a767309759ded15cc: No per-request token telemetry captured; token values are unavailable.
- a767309759ded15cc: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a782a0315fc629dfe: No per-request token telemetry captured; token values are unavailable.
- a782a0315fc629dfe: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a7db136d93f095419: No per-request token telemetry captured; token values are unavailable.
- a7db136d93f095419: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a88c9a237bf93f498: No per-request token telemetry captured; token values are unavailable.
- a88c9a237bf93f498: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a93a730f6da704ed8: No per-request token telemetry captured; token values are unavailable.
- a93a730f6da704ed8: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a95f718a1b219f5cf: No per-request token telemetry captured; token values are unavailable.
- a95f718a1b219f5cf: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a97558a259faac503: No per-request token telemetry captured; token values are unavailable.
- a97558a259faac503: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a97af1d2ec51e6259: No per-request token telemetry captured; token values are unavailable.
- a97af1d2ec51e6259: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a99898c5dc22c028a: No per-request token telemetry captured; token values are unavailable.
- a99898c5dc22c028a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9a9c9102606ab5a2: No per-request token telemetry captured; token values are unavailable.
- a9a9c9102606ab5a2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9cf9e127672dc165: No per-request token telemetry captured; token values are unavailable.
- a9cf9e127672dc165: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa3f8726c6bf0bca5: No per-request token telemetry captured; token values are unavailable.
- aa3f8726c6bf0bca5: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa513699139b7a313: No per-request token telemetry captured; token values are unavailable.
- aa513699139b7a313: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aac13c43a0e3cf685: No per-request token telemetry captured; token values are unavailable.
- aac13c43a0e3cf685: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab173e4250c511194: No per-request token telemetry captured; token values are unavailable.
- ab173e4250c511194: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab42ac84a5d2b6c06: No per-request token telemetry captured; token values are unavailable.
- ab42ac84a5d2b6c06: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab4984ce5b190fb47: No per-request token telemetry captured; token values are unavailable.
- ab4984ce5b190fb47: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aba4b0f4b2cfb3aea: No per-request token telemetry captured; token values are unavailable.
- aba4b0f4b2cfb3aea: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac019b1a1baa47a9f: No per-request token telemetry captured; token values are unavailable.
- ac019b1a1baa47a9f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac4f453cbca831cc2: No per-request token telemetry captured; token values are unavailable.
- ac4f453cbca831cc2: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- acc9aadd0e8e44e7d: No per-request token telemetry captured; token values are unavailable.
- acc9aadd0e8e44e7d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ace882df8a2414fab: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad04df53f356f6602: No per-request token telemetry captured; token values are unavailable.
- ad04df53f356f6602: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad8b30ea3de3b36be: No per-request token telemetry captured; token values are unavailable.
- ad8b30ea3de3b36be: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- add0917d87c0253cc: No per-request token telemetry captured; token values are unavailable.
- add0917d87c0253cc: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae344d0b570568e0d: No per-request token telemetry captured; token values are unavailable.
- ae344d0b570568e0d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae3ff932f7b88a049: No per-request token telemetry captured; token values are unavailable.
- ae3ff932f7b88a049: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae69a3c067812e32b: No per-request token telemetry captured; token values are unavailable.
- ae69a3c067812e32b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae85e8e489bea993a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae8ac6eb77bc9157f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afae55351e2367c93: No per-request token telemetry captured; token values are unavailable.
- afae55351e2367c93: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afbe2b9df96a4277f: No per-request token telemetry captured; token values are unavailable.
- afbe2b9df96a4277f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afd12174f9ae42d80: No per-request token telemetry captured; token values are unavailable.
- afd12174f9ae42d80: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
