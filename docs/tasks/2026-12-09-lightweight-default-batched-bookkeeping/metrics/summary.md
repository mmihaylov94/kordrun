# Agent execution and token snapshot

Generated: 2026-12-09T17:19:45.408Z. Report: d632d90f-faab-4100-bb11-3a597c21a56f. **Provisional.**

Observed API requests: 1519. Total tokens with all fields present: 280340148.

Observed event span: 38025410 ms. API-request time: 14489015 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 28 | 58 | 25430 | 1598013 | 104644 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:test-writer | claude-sonnet-5-5 | high | unavailable | 330 | 5758 | 373150 | 58144728 | 2455719 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 136 | 3836 | 122872 | 21966636 | 2110387 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:implementer | claude-opus-5-5 | high | unavailable | 202 | 2445 | 168520 | 33084169 | 1516646 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:implementer | claude-opus-5-5 | high | 5920057 | 303 | 5261 | 286023 | 58006118 | 2418773 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:docs-updater | claude-sonnet-5-5 | medium | 66208 | 17 | 34 | 8296 | 549039 | 52978 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / kordrun:planner | claude-opus-5-5 | high | unavailable | 38 | 80 | 58239 | 4029143 | 350680 | stopped | agent:custom |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / compaction | claude-opus-5-5 | high | unavailable | 3 | 8561 | 18585 | 941266 | 1725 | request_observations | compact |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / coordinator | claude-opus-5-5 | high | unavailable | 460 | 1082 | 396272 | 90530783 | 990061 | request_observations | sdk |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 4083 | 55 | 0 | 0 | request_observations | generate_session_title |

## Unidentified lifecycle observations

8 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a082acdf8462b4e19 | 2026-12-09T09:58:51.914Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a16ca590d4d385573 | 2026-12-09T09:00:00.464Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a465ee2a84bd71a65 | 2026-12-09T07:30:34.262Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a532ee97d39df4672 | 2026-12-09T15:28:57.264Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a786a0a285a239ff7 | 2026-12-09T16:33:29.354Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | a84cc1f5063efa55a | 2026-12-09T10:54:56.381Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | ab669cecb326c2e24 | 2026-12-09T13:09:09.971Z | unavailable |
| docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping | 0a9d4844-2ae5-4de7-9643-2867b52ec73f | ab90502bb694e182b | 2026-12-09T12:49:00.357Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a082acdf8462b4e19: No per-request token telemetry captured; token values are unavailable.
- a082acdf8462b4e19: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0d947be55aac4e5b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a16ca590d4d385573: No per-request token telemetry captured; token values are unavailable.
- a16ca590d4d385573: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a39ceb39605385e8d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a41957c3dd5be2c52: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a465ee2a84bd71a65: No per-request token telemetry captured; token values are unavailable.
- a465ee2a84bd71a65: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a47246cf4f36dc9d4: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a532ee97d39df4672: No per-request token telemetry captured; token values are unavailable.
- a532ee97d39df4672: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a786a0a285a239ff7: No per-request token telemetry captured; token values are unavailable.
- a786a0a285a239ff7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a84cc1f5063efa55a: No per-request token telemetry captured; token values are unavailable.
- a84cc1f5063efa55a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab669cecb326c2e24: No per-request token telemetry captured; token values are unavailable.
- ab669cecb326c2e24: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab90502bb694e182b: No per-request token telemetry captured; token values are unavailable.
- ab90502bb694e182b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- abc10e57d1f908149: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
