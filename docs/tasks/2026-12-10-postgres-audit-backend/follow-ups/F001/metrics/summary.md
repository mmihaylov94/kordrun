# Agent execution and token snapshot

Generated: 2026-12-10T20:39:34.337Z. Report: 55b3ce5e-bc6f-4e40-a641-33bc6a7fa13f. **Provisional.**

Follow-up: F001. Window [2026-12-10T14:16:01.089Z, 2026-12-10T20:39:21.893Z). Recorded elapsed: 23000804 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 375. Total tokens with all fields present: 66781172.

Observed event span: 22990410 ms. API-request time: 3374115 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | 210346 | 13 | 28 | 9645 | 3014293 | 251554 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | 1917178 | 82 | 174 | 89604 | 11355024 | 550195 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:test-writer | claude-sonnet-5-5 | medium | 3447804 | 68 | 148 | 58215 | 10394784 | 936411 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 871576 | 59 | 2149 | 76187 | 8134966 | 857903 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:docs-updater | claude-sonnet-5-5 | medium | 108468 | 19 | 44 | 13396 | 3202905 | 628502 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / compaction | claude-opus-5-5 | high | unavailable | 1 | 2718 | 7344 | 365160 | 0 | request_observations | compact |
| docs/tasks/2026-12-10-postgres-audit-backend / coordinator | claude-opus-5-5 | high | unavailable | 109 | 272 | 59121 | 20161721 | 282299 | request_observations | sdk |
| docs/tasks/2026-12-10-postgres-audit-backend / unattributed | claude-opus-5-5 | high | unavailable | 24 | 12144 | 270 | 6310076 | 3920 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

26 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a00f8d01bf157b32c | 2026-12-10T14:16:23.956Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0453aec8cf8aa5c0 | 2026-12-10T15:35:50.255Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0ec6f7266113e21d | 2026-12-10T15:36:05.360Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a1d50359e81440001 | 2026-12-10T16:50:49.502Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a22b83275252aa983 | 2026-12-10T14:39:36.981Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a25f72a24b0c8fdcb | 2026-12-10T14:51:09.973Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a2673ad818c361635 | 2026-12-10T14:38:11.677Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a2f67868accd74d49 | 2026-12-10T15:46:25.526Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a340dbe4b20fda43c | 2026-12-10T14:34:43.999Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a35cc0816f0c5856a | 2026-12-10T15:41:59.178Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a4906cf95a7365b34 | 2026-12-10T15:46:17.250Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a4bb42a31f70d49fc | 2026-12-10T15:21:58.483Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a60bb8e29c058b57d | 2026-12-10T15:28:22.043Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a690de2f58d69e38c | 2026-12-10T14:23:06.125Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a80691c179bf36962 | 2026-12-10T15:03:55.826Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a83117ebac4381db7 | 2026-12-10T14:19:58.383Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8feb0c78aa6eb3de | 2026-12-10T17:08:41.773Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aa0d07d38434a9c8a | 2026-12-10T15:08:56.611Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aaa15bade24df0e45 | 2026-12-10T20:31:42.954Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aadba24e9483366a1 | 2026-12-10T15:09:56.860Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ab0c3210bc2c5d570 | 2026-12-10T14:40:08.200Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ab43691a8d12ba061 | 2026-12-10T15:25:41.897Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ac7a0636c0c6b2503 | 2026-12-10T14:46:46.715Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | add6819ca8912b80d | 2026-12-10T17:16:02.415Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | adf53e05cbb82c11e | 2026-12-10T14:53:22.401Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | afb32cbabd335ed13 | 2026-12-10T15:13:57.915Z | unavailable |

## Progress measures

From recorded progress-state records only; this is not a live classification. Times are recording and evaluation times, not measured work time.

| Record | Evaluated at | State | Previous | Reason | After the fact | Supersedes | Collector |
| ---: | --- | --- | --- | --- | --- | ---: | --- |
| 95 | 2026-12-10T14:12:41.486Z | idle | none | no-pending-work | no | — | available |

Measures of record 95 (evaluated 2026-12-10T14:12:41.486Z): elapsed 18183695 ms = wait 3352404 + declared work 11086033 + observed activity 1143526 + unobserved 2601732 ms.

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.
- a00f8d01bf157b32c: No per-request token telemetry captured; token values are unavailable.
- a00f8d01bf157b32c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0453aec8cf8aa5c0: No per-request token telemetry captured; token values are unavailable.
- a0453aec8cf8aa5c0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0ec6f7266113e21d: No per-request token telemetry captured; token values are unavailable.
- a0ec6f7266113e21d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a1d50359e81440001: No per-request token telemetry captured; token values are unavailable.
- a1d50359e81440001: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a22b83275252aa983: No per-request token telemetry captured; token values are unavailable.
- a22b83275252aa983: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a25f72a24b0c8fdcb: No per-request token telemetry captured; token values are unavailable.
- a25f72a24b0c8fdcb: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2673ad818c361635: No per-request token telemetry captured; token values are unavailable.
- a2673ad818c361635: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a2f67868accd74d49: No per-request token telemetry captured; token values are unavailable.
- a2f67868accd74d49: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a340dbe4b20fda43c: No per-request token telemetry captured; token values are unavailable.
- a340dbe4b20fda43c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a35cc0816f0c5856a: No per-request token telemetry captured; token values are unavailable.
- a35cc0816f0c5856a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4906cf95a7365b34: No per-request token telemetry captured; token values are unavailable.
- a4906cf95a7365b34: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a4bb42a31f70d49fc: No per-request token telemetry captured; token values are unavailable.
- a4bb42a31f70d49fc: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a60bb8e29c058b57d: No per-request token telemetry captured; token values are unavailable.
- a60bb8e29c058b57d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a690de2f58d69e38c: No per-request token telemetry captured; token values are unavailable.
- a690de2f58d69e38c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a80691c179bf36962: No per-request token telemetry captured; token values are unavailable.
- a80691c179bf36962: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a83117ebac4381db7: No per-request token telemetry captured; token values are unavailable.
- a83117ebac4381db7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8feb0c78aa6eb3de: No per-request token telemetry captured; token values are unavailable.
- a8feb0c78aa6eb3de: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aa0d07d38434a9c8a: No per-request token telemetry captured; token values are unavailable.
- aa0d07d38434a9c8a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aaa15bade24df0e45: No per-request token telemetry captured; token values are unavailable.
- aaa15bade24df0e45: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aadba24e9483366a1: No per-request token telemetry captured; token values are unavailable.
- aadba24e9483366a1: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab0c3210bc2c5d570: No per-request token telemetry captured; token values are unavailable.
- ab0c3210bc2c5d570: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ab43691a8d12ba061: No per-request token telemetry captured; token values are unavailable.
- ab43691a8d12ba061: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ac7a0636c0c6b2503: No per-request token telemetry captured; token values are unavailable.
- ac7a0636c0c6b2503: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- add6819ca8912b80d: No per-request token telemetry captured; token values are unavailable.
- add6819ca8912b80d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf53e05cbb82c11e: No per-request token telemetry captured; token values are unavailable.
- adf53e05cbb82c11e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afb32cbabd335ed13: No per-request token telemetry captured; token values are unavailable.
- afb32cbabd335ed13: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
