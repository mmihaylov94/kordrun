# Agent execution and token snapshot

Generated: 2026-12-10T13:46:52.327Z. Report: f165a033-0768-4764-b7ca-5e873487fbf2. **Provisional.**

Observed API requests: 900. Total tokens with all fields present: 174659475.

Observed event span: 16819457 ms. API-request time: 8932988 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | 1217156 | 80 | 164 | 114303 | 12126043 | 667258 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:planner | claude-opus-5-5 | high | 1180647 | 36 | 76 | 121006 | 3492958 | 529831 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:implementer | claude-opus-5-5 | high | unavailable | 165 | 3208 | 158596 | 37815467 | 1071943 | incomplete | compact |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:test-writer | claude-sonnet-5-5 | medium | unavailable | 176 | 4699 | 191976 | 29855951 | 845093 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:plan-critic | claude-opus-5-5 | xhigh | unavailable | 26 | 54 | 37426 | 2204306 | 120250 | stopped | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:code-reviewer | claude-opus-5-5 | xhigh | unavailable | 106 | 222 | 58055 | 23011777 | 1222577 | stopped | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend / kordrun:docs-updater | claude-sonnet-5-5 | medium | 315135 | 24 | 52 | 50668 | 2404871 | 476325 | stopped | agent:custom |
| docs/tasks/2026-12-10-postgres-audit-backend / compaction | claude-opus-5-5 | high | unavailable | 1 | 2200 | 10138 | 364936 | 401 | request_observations | compact |
| docs/tasks/2026-12-10-postgres-audit-backend / coordinator | claude-opus-5-5 | high | unavailable | 271 | 620 | 177926 | 54468875 | 547740 | request_observations | sdk |
| docs/tasks/2026-12-10-postgres-audit-backend / unattributed | claude-haiku-5-5 | medium | unavailable | 2 | 4499 | 60 | 0 | 0 | request_observations | generate_session_title |
| docs/tasks/2026-12-10-postgres-audit-backend / unattributed | claude-opus-5-5 | high | unavailable | 13 | 6578 | 91 | 2488511 | 1745 | request_observations | prompt_suggestion |

## Unidentified lifecycle observations

16 stop-only rows have no role, start, completed-call evidence or captured API requests. They do not establish additional dispatched workers. Token usage and active duration are unavailable, not zero. The original agent rows remain in JSON/CSV; agent_rows is an observation count, not a workflow worker count.

| Task | Session | Observed agent ID | Last observed | Tokens / active duration |
| --- | --- | --- | --- | --- |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a012d25a90fcb23be | 2026-12-10T13:11:39.920Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a0a6a93cbf3de7b0b | 2026-12-10T12:04:28.124Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a10db1cb87972886f | 2026-12-10T13:37:07.108Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a52037326f3d16559 | 2026-12-10T12:09:50.479Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a59930a4a4229911e | 2026-12-10T13:38:40.597Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a843201aff9a988db | 2026-12-10T12:28:45.952Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8a311d41b242f722 | 2026-12-10T12:15:40.973Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8c1bd1551e1cc8ae | 2026-12-10T12:01:50.537Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a8df4c934b4e5e35a | 2026-12-10T13:33:12.680Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | a96f1ab4b4efd4da0 | 2026-12-10T11:39:09.648Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ad82126bec2f6ca69 | 2026-12-10T12:30:34.012Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | addb88aa62d9d52ff | 2026-12-10T12:09:21.058Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ae21649e8f8fdf36d | 2026-12-10T11:35:47.282Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | ae67310c397492759 | 2026-12-10T13:30:58.525Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | aec028d8afad6761d | 2026-12-10T10:39:38.179Z | unavailable |
| docs/tasks/2026-12-10-postgres-audit-backend | 3fb06192-fbbf-4cff-b1ca-340a9d26bfc3 | afef9922437311d9b | 2026-12-10T12:08:03.112Z | unavailable |

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- a012d25a90fcb23be: No per-request token telemetry captured; token values are unavailable.
- a012d25a90fcb23be: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a0a6a93cbf3de7b0b: No per-request token telemetry captured; token values are unavailable.
- a0a6a93cbf3de7b0b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a10db1cb87972886f: No per-request token telemetry captured; token values are unavailable.
- a10db1cb87972886f: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a11c4649bd42adf78: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a52037326f3d16559: No per-request token telemetry captured; token values are unavailable.
- a52037326f3d16559: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a59930a4a4229911e: No per-request token telemetry captured; token values are unavailable.
- a59930a4a4229911e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a76a8f0178b46b03e: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a843201aff9a988db: No per-request token telemetry captured; token values are unavailable.
- a843201aff9a988db: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8a311d41b242f722: No per-request token telemetry captured; token values are unavailable.
- a8a311d41b242f722: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8c1bd1551e1cc8ae: No per-request token telemetry captured; token values are unavailable.
- a8c1bd1551e1cc8ae: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a8df4c934b4e5e35a: No per-request token telemetry captured; token values are unavailable.
- a8df4c934b4e5e35a: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a93669e5b5507b19b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a96f1ab4b4efd4da0: No per-request token telemetry captured; token values are unavailable.
- a96f1ab4b4efd4da0: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- a9dcbcfba87b8efe9: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ad82126bec2f6ca69: No per-request token telemetry captured; token values are unavailable.
- ad82126bec2f6ca69: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- addb88aa62d9d52ff: No per-request token telemetry captured; token values are unavailable.
- addb88aa62d9d52ff: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae21649e8f8fdf36d: No per-request token telemetry captured; token values are unavailable.
- ae21649e8f8fdf36d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- ae67310c397492759: No per-request token telemetry captured; token values are unavailable.
- ae67310c397492759: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- aec028d8afad6761d: No per-request token telemetry captured; token values are unavailable.
- aec028d8afad6761d: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- afef9922437311d9b: No per-request token telemetry captured; token values are unavailable.
- afef9922437311d9b: Lifecycle timing is incomplete or ambiguous; no complete active-duration total is claimed.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.
- unattributed: No agent ID or recognized coordinator source; usage is not assigned by timing.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
