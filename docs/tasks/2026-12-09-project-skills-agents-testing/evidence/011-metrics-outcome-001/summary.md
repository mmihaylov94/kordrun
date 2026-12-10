# Agent execution and token snapshot

Generated: 2026-12-09T22:35:45.831Z. Report: d915c9e7-42fd-4415-9f31-e1fbc4498304. **Provisional.**

Observed API requests: 823. Total tokens with all fields present: 132797545.

Observed event span: 17338158 ms. API-request time: 7243878 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:implementer | claude-opus-5-5 | high | unavailable | 106 | 218 | 69742 | 14053077 | 601342 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 27 | 56 | 22902 | 1708592 | 105051 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:docs-updater | claude-sonnet-5-5 | medium | 82867 | 17 | 34 | 10811 | 612832 | 55567 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:planner | claude-opus-5-5 | high | unavailable | 38 | 80 | 46303 | 3222751 | 306208 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 214 | 2565 | 246477 | 34349192 | 1113601 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:implementer | claude-opus-5-5 | high | 3971774 | 196 | 3283 | 159587 | 33469364 | 1044204 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 63 | 128 | 43309 | 8284714 | 402628 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / compaction | claude-opus-5-5 | high | unavailable | 1 | 2273 | 7438 | 365455 | 1131 | request_observations | compact |
| docs/tasks/2026-12-09-project-skills-agents-testing / coordinator | claude-opus-5-5 | high | unavailable | 159 | 386 | 157272 | 31904921 | 420362 | request_observations | sdk |
| docs/tasks/2026-12-09-project-skills-agents-testing / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 3645 | 44 | 0 | 0 | request_observations | generate_session_title |

## Unidentified lifecycle observations

3 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-09-project-skills-agents-testing | a661f7a8-79b6-4e18-824c-66e9cbe5adb0 | a9efb37d4b8d3aabf | 2026-12-09T18:23:08.278Z | unavailable |
| docs/tasks/2026-12-09-project-skills-agents-testing | a661f7a8-79b6-4e18-824c-66e9cbe5adb0 | ab84ca5c82d3e7a35 | 2026-12-09T19:12:31.484Z | unavailable |
| docs/tasks/2026-12-09-project-skills-agents-testing | a661f7a8-79b6-4e18-824c-66e9cbe5adb0 | acc71e7d41dfeb26d | 2026-12-09T22:25:34.918Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a0581043508b389b9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a3f2acde63edc7485: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a620f619326e97818: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a644c2028fb617e5d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9efb37d4b8d3aabf: No per-request token telemetry captured; token values are unavailable.
- a9efb37d4b8d3aabf: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab84ca5c82d3e7a35: No per-request token telemetry captured; token values are unavailable.
- ab84ca5c82d3e7a35: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- acc71e7d41dfeb26d: No per-request token telemetry captured; token values are unavailable.
- acc71e7d41dfeb26d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afbffd5bad6775934: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
