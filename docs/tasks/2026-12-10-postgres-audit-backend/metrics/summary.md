# Agent execution and token snapshot

Generated: 2026-12-10T20:39:30.592Z. Report: a060c831-84bf-41bf-b0cc-25a12f85dbb9. **Provisional.**

Observed API requests: 1307. Total tokens with all fields present: 250206808.

Observed event span: 41577482 ms. API-request time: 12600512 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | 1427502 | 93 | 192 | 123948 | 15140336 | 918812 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:planner | claude-opus-5-5 | high | 1180647 | 36 | 76 | 121006 | 3492958 | 529831 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | unavailable | 247 | 3382 | 248200 | 49170491 | 1622138 | stopped | compact |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:test-writer | claude-sonnet-5-5 | medium | unavailable | 244 | 4847 | 250191 | 40250735 | 1781504 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 26 | 54 | 37426 | 2204306 | 120250 | stopped | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 165 | 2371 | 134242 | 31146743 | 2080480 | stopped | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:docs-updater | claude-sonnet-5-5 | medium | 423603 | 43 | 96 | 64064 | 5607776 | 1104827 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / compaction | claude-opus-5-5 | high | unavailable | 2 | 4918 | 17482 | 730096 | 401 | request_observations | compact |
| docs/tasks/2026-12-10-postgres-audit-backend / coordinator | claude-opus-5-5 | high | unavailable | 410 | 956 | 261142 | 82797236 | 877711 | request_observations | sdk |
| docs/tasks/2026-12-10-postgres-audit-backend / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 4499 | 60 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-10-postgres-audit-backend / unattributed | claude-opus-5-5 | high | unavailable | 39 | 19734 | 375 | 9323700 | 7216 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

44 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a00f8d01bf157b32c | 2026-12-10T14:16:23.956Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a012d25a90fcb23be | 2026-12-10T13:11:39.920Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a03fac75fd9d492b3 | 2026-12-10T13:47:16.934Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0453aec8cf8aa5c0 | 2026-12-10T15:35:50.255Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0a6a93cbf3de7b0b | 2026-12-10T12:04:28.124Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0ec6f7266113e21d | 2026-12-10T15:36:05.360Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a10db1cb87972886f | 2026-12-10T13:37:07.108Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a1d50359e81440001 | 2026-12-10T16:50:49.502Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a22b83275252aa983 | 2026-12-10T14:39:36.981Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a25f72a24b0c8fdcb | 2026-12-10T14:51:09.973Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a2673ad818c361635 | 2026-12-10T14:38:11.677Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a2f67868accd74d49 | 2026-12-10T15:46:25.526Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a340dbe4b20fda43c | 2026-12-10T14:34:43.999Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a35cc0816f0c5856a | 2026-12-10T15:41:59.178Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a4906cf95a7365b34 | 2026-12-10T15:46:17.250Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a4bb42a31f70d49fc | 2026-12-10T15:21:58.483Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a52037326f3d16559 | 2026-12-10T12:09:50.479Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a59930a4a4229911e | 2026-12-10T13:38:40.597Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a60bb8e29c058b57d | 2026-12-10T15:28:22.043Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a690de2f58d69e38c | 2026-12-10T14:23:06.125Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a80691c179bf36962 | 2026-12-10T15:03:55.826Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a83117ebac4381db7 | 2026-12-10T14:19:58.383Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a843201aff9a988db | 2026-12-10T12:28:45.952Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8a311d41b242f722 | 2026-12-10T12:15:40.973Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8c1bd1551e1cc8ae | 2026-12-10T12:01:50.537Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8df4c934b4e5e35a | 2026-12-10T13:33:12.680Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8feb0c78aa6eb3de | 2026-12-10T17:08:41.773Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a96f1ab4b4efd4da0 | 2026-12-10T11:39:09.648Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aa0d07d38434a9c8a | 2026-12-10T15:08:56.611Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aaa15bade24df0e45 | 2026-12-10T20:31:42.954Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aadba24e9483366a1 | 2026-12-10T15:09:56.860Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ab0c3210bc2c5d570 | 2026-12-10T14:40:08.200Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ab43691a8d12ba061 | 2026-12-10T15:25:41.897Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ac7a0636c0c6b2503 | 2026-12-10T14:46:46.715Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ad82126bec2f6ca69 | 2026-12-10T12:30:34.012Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | add6819ca8912b80d | 2026-12-10T17:16:02.415Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | addb88aa62d9d52ff | 2026-12-10T12:09:21.058Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | adf53e05cbb82c11e | 2026-12-10T14:53:22.401Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ae21649e8f8fdf36d | 2026-12-10T11:35:47.282Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ae67310c397492759 | 2026-12-10T13:30:58.525Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aec028d8afad6761d | 2026-12-10T10:39:38.179Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aed55a165f57c1c1c | 2026-12-10T13:56:39.893Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | afb32cbabd335ed13 | 2026-12-10T15:13:57.915Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | afef9922437311d9b | 2026-12-10T12:08:03.112Z | unavailable |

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
- a00f8d01bf157b32c: No per-request token telemetry captured; token values are unavailable.
- a00f8d01bf157b32c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a012d25a90fcb23be: No per-request token telemetry captured; token values are unavailable.
- a012d25a90fcb23be: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a03fac75fd9d492b3: No per-request token telemetry captured; token values are unavailable.
- a03fac75fd9d492b3: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0453aec8cf8aa5c0: No per-request token telemetry captured; token values are unavailable.
- a0453aec8cf8aa5c0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0a6a93cbf3de7b0b: No per-request token telemetry captured; token values are unavailable.
- a0a6a93cbf3de7b0b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0ec6f7266113e21d: No per-request token telemetry captured; token values are unavailable.
- a0ec6f7266113e21d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a10db1cb87972886f: No per-request token telemetry captured; token values are unavailable.
- a10db1cb87972886f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a11c4649bd42adf78: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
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
- a52037326f3d16559: No per-request token telemetry captured; token values are unavailable.
- a52037326f3d16559: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a59930a4a4229911e: No per-request token telemetry captured; token values are unavailable.
- a59930a4a4229911e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a60bb8e29c058b57d: No per-request token telemetry captured; token values are unavailable.
- a60bb8e29c058b57d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a690de2f58d69e38c: No per-request token telemetry captured; token values are unavailable.
- a690de2f58d69e38c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a76a8f0178b46b03e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a80691c179bf36962: No per-request token telemetry captured; token values are unavailable.
- a80691c179bf36962: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a83117ebac4381db7: No per-request token telemetry captured; token values are unavailable.
- a83117ebac4381db7: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a843201aff9a988db: No per-request token telemetry captured; token values are unavailable.
- a843201aff9a988db: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8a311d41b242f722: No per-request token telemetry captured; token values are unavailable.
- a8a311d41b242f722: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8c1bd1551e1cc8ae: No per-request token telemetry captured; token values are unavailable.
- a8c1bd1551e1cc8ae: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8df4c934b4e5e35a: No per-request token telemetry captured; token values are unavailable.
- a8df4c934b4e5e35a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8feb0c78aa6eb3de: No per-request token telemetry captured; token values are unavailable.
- a8feb0c78aa6eb3de: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a93669e5b5507b19b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a96f1ab4b4efd4da0: No per-request token telemetry captured; token values are unavailable.
- a96f1ab4b4efd4da0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9dcbcfba87b8efe9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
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
- ad82126bec2f6ca69: No per-request token telemetry captured; token values are unavailable.
- ad82126bec2f6ca69: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- add6819ca8912b80d: No per-request token telemetry captured; token values are unavailable.
- add6819ca8912b80d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- addb88aa62d9d52ff: No per-request token telemetry captured; token values are unavailable.
- addb88aa62d9d52ff: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- adf53e05cbb82c11e: No per-request token telemetry captured; token values are unavailable.
- adf53e05cbb82c11e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae21649e8f8fdf36d: No per-request token telemetry captured; token values are unavailable.
- ae21649e8f8fdf36d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae67310c397492759: No per-request token telemetry captured; token values are unavailable.
- ae67310c397492759: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aec028d8afad6761d: No per-request token telemetry captured; token values are unavailable.
- aec028d8afad6761d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aed55a165f57c1c1c: No per-request token telemetry captured; token values are unavailable.
- aed55a165f57c1c1c: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afb32cbabd335ed13: No per-request token telemetry captured; token values are unavailable.
- afb32cbabd335ed13: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afef9922437311d9b: No per-request token telemetry captured; token values are unavailable.
- afef9922437311d9b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
