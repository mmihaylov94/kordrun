# Decision 006: review and docs-draft dispositions (repair round 1)

Inputs: the reviewer's report (agents/018-reviewer-result.md; no blockers), the docs draft
(agents/017-docs-draft-result.md) and the npm run check result on f09a835a (recorded separately in
evidence/002-check-s1.md).

| Finding | Disposition | Owner | Fix |
| --- | --- | --- | --- |
| M1 replay attribution | Accept | W-tests (header), coordinator (evidence, PR, outcome) | The printed header and the evidence state three things: the after side forces the lightweight route on every scope (PR #16's main scope used the full route); check runs become `verify run` (PR #15); the before executions are a re-enactment determined by the fixture. The PR text and the outcome never present 53→40 or 14→12 as gains of this PR alone. They attribute them to the combined rules, and name this PR's own contribution: refusing a lightweight test writer, no test-writer or check-runner dispatches, and resume reuse of skills. |
| m1 replay cost per dispatch | Accept | A (W-impl-runtime) | Return early in enforceRouting when the event carries neither `agent` nor `skills` and its mode is new or resume. |
| m2 git pathspec globs | Accept | A | Restrict skill names to ID_PATTERN in both routing.mjs and task-record.mjs, and pass literal pathspecs (`--literal-pathspecs`) to git. Add a test in routing-skills (W-tests): a glob-like name is excluded or refused. |
| m3 undeclared anchored specialist | Accept | A + W-tests test | dispatch-profile returns `blocked` with `agent.not-declared`, pointing to `--agent kordrun:<role>`. |
| m4 CLI help | Accept | A | Update the help text in plugin-runtime.mjs and the dispatch-profile USAGE string. |
| m5 asBeforeDefaultsChange breadth | Accept | W-tests (takes over tests/config-v2.test.mjs from B, which has finished) | Before mapping, assert that Dayflow's effective test-writer effort is high, and restrict the rewrite to nodes without a project value. |
| m6 vague refusal regexes | Accept | W-tests | Match specific message fragments. |
| m7 fixture never checked against the source | Accept | W-tests | When the source records exist, compare their hashes. |
| m8 empty routing key | Accept | A | Use `if (routing?.length)`. |
| m9 skill line in only four agents | Accept | Coordinator (prose) | Add the same skill line to bug-investigator.md, planner.md and plan-critic.md. |
| m10 shard weights | Accept | W-tests | Measure the four files alone and set the measured weights. |
| Docs patches 1–4 | Accept as drafted | Coordinator | Apply them verbatim (WORKFLOW.md 1a/1b, AUDIT.md 2a–2c, USER_WORKFLOWS 3a/3b, VALIDATION_CASES 4). |
| Docs uncertainty (USER_WORKFLOWS 647-651) | Verified | — | HR-02..04 (A2) assert that one shared resolution is appended on the first resume, so the docs claim matches the tests. |

Repair round 1 of at most 2. A and W-tests run in parallel with disjoint files. The coordinator
applies the prose. Then: refreeze, one full npm run check, and a targeted re-review by the same reviewer.
