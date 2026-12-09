# D012 implementer A2 (W-impl-runtime, resume)

Your A1 work has joined (agents/006-impl-a1-result.md), and so has B (agents/011-impl-b-default-result.md:
shared test-writer default is now medium; the docs describe revision 2 §3.4). Now implement A2: plan
revision 2 §3.4 (agents/005-planner-revision-result.md), plus decision 004 items 3 and 4
(decisions/004-wave1-join.md).

Owned files (edit nothing else):
- tools/workflow/task-record.mjs: dispatch `agent`/`skills`, result `reported_application`, the
  absent/inherit rule, anchor/workerState additions, the recorder rules (new events only), the
  `repository` dependency and fail-closed refusal, views.
- tools/workflow/audit-report.mjs: the `routing` list and the summary section, observed agent types
  through the existing join, `agent_match`.
- tools/workflow/plugin-runtime.mjs: record `repository` deps via routing.repositoryDeps, and the
  captureHook specialist mapping (exactly one declared role).
- tools/workflow/dispatch-profile.mjs and tools/workflow/routing.mjs: decision 004 item 3 only. A
  differing `--agent` gives `replacement-required` with a generated reason; `--agent kordrun:<role>`
  selects the built-in.
- Existing tests your changes or the default change break: tests/profile-record.test.mjs,
  tests/profile-report.test.mjs, tests/batch-record.test.mjs, tests/route-record.test.mjs,
  tests/historical-resume.test.mjs (decision 003 item 5; never edit tests/fixtures/historical-resume/**),
  tests/dispatch-profile.test.mjs, tools/workflow/agent-audit.test.mjs, and tests/plugin.test.mjs (add the
  two runtime files to its list). List every test edit and why. Never weaken an assertion just to pass it.

The W-tests worker is running the routing-skills, routing-agents and config-specialists tests
concurrently. It does not edit your files. Its record and replay tests (tests/routing-record.test.mjs,
tests/test-writer-routing.test.mjs, tests/routing-replay.test.mjs) are written against §3.4. Read them
for the exact expectations, but do not edit them. Report any mismatch you believe is a test error.

Acceptance: AC6, AC8, AC9, AC14–AC17 (revision 2 §4), with historical records and views byte-identical
when the new fields are absent.

Checks (scoped only, never `npm run check`):
`node --test tests/profile-record.test.mjs tests/profile-report.test.mjs tests/batch-record.test.mjs tests/route-record.test.mjs tests/historical-resume.test.mjs tests/dispatch-profile.test.mjs tools/workflow/agent-audit.test.mjs tests/plugin.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs`

Report: files changed, interfaces, test edits and why, actual results, any test-side mismatches,
limitations. If you approach the turn limit, stop and report what is done and what remains. Do not
commit.
