# Agent execution and token snapshot

Generated: 2026-12-10T05:37:50.829Z. Report: ef421361-56d8-4ec7-94ef-de39c3fd9151. **Provisional.**

Follow-up: F001. Window [2026-12-10T04:08:55.790Z, 2026-12-10T05:37:50.826Z). Recorded elapsed: 5335036 ms. **Observed window only; not exact round attribution or active time.**

Observed API requests: 119. Total tokens with all fields present: 25253352.

Observed event span: 5322861 ms. API-request time: 1161894 ms. These are not summed agent/task wall time.

| Task / role | Runtime models | Request effort | Active ms | Requests | Input | Output | Cache read | Cache write | State | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:implementer | claude-opus-5-5 | high | 2642350 | 62 | 128 | 50638 | 10496243 | 613078 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / kordrun:code-reviewer | claude-opus-5-5 | xhigh | 302572 | 17 | 40 | 25935 | 3488495 | 798384 | stopped | agent:custom |
| docs/tasks/2026-12-09-project-skills-agents-testing / coordinator | claude-opus-5-5 | high | unavailable | 40 | 96 | 29564 | 9696324 | 54427 | request_observations | sdk |

## Progress measures

From recorded progress-state records only; this is not a live classification. Times are recording and evaluation times, not measured work time.

| Record | Evaluated at | State | Previous | Reason | After the fact | Supersedes | Collector |
| ---: | --- | --- | --- | --- | --- | ---: | --- |
| 64 | 2026-12-10T04:04:54.688Z | idle | none | no-pending-work | no | — | available |

Measures of record 64 (evaluated 2026-12-10T04:04:54.688Z): elapsed 37065723 ms = wait 1031194 + declared work 12611986 + observed activity 850112 + unobserved 22572431 ms.

Missing token fields remain unavailable; known fields can be partial subtotals. See JSON/CSV for per-field coverage and configured/requested profiles.

- Provisional snapshot: late, dropped or disabled telemetry may be missing; a stop hook does not prove complete capture.
- Tokens are sums of observed API requests, including cache tokens. Agent-result final-request token counts are not used.
- Request effort is separate from stop-hook effort settings. Configured/requested profiles are not proof of runtime selection.
- Agent active time, observed event span and API-request time are different measures. Parallel durations are not task wall time.
- Stopped means a lifecycle/result event was observed, not that review or task acceptance passed.
- Follow-up F001: observed requests in the recorded window for explicitly bound parent sessions. This is not exact per-round attribution or active work time.
- Entry requests, boundary-crossing calls, clock differences and delayed/missing telemetry limit this window. Late observations use their event timestamp; missing timestamps are excluded. Cumulative task totals remain authoritative observed totals.

Re-export after work and telemetry delivery finish. Keep snapshot IDs together when comparing JSON, CSV and Markdown.
