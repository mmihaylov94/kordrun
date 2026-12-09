My slice is complete: routing, batching, both-path locking and rendering in `task-record.mjs`, plus all assigned docs. Nothing was committed or published, and nothing outside my owned files was touched. There is one deviation from P1, a lock fallback for directories outside git, explained below.

**Focused checks:**
- **First run** of `node --test tools/workflow/workflow.test.mjs tests/outcome-record.test.mjs tests/progress-runtime.test.mjs tests/profile-record.test.mjs tests/profile-report.test.mjs`: 112 of 151 passed, 37 failed, 2 skipped. All 37 failures were in `tests/profile-record.test.mjs` (30 test locations; the higher count includes parent suites). Each one stopped at the plugin artifact build because `scripts/plugin-package.mjs` already listed B's `verify-run.mjs` and `ci-wait.mjs` before those files existed.
- **Rerun** of `tests/profile-record.test.mjs` once B's modules existed: 37 of 37 passed.
- **`npm run validate`**: passed.
- **Smoke scripts** (scratchpad, temporary git repositories) all passed. They covered:
  - batch recorded, already-recorded, completed-retry, superseded, conflict, non-next ID, `batch-dispatch-result`, and nothing written when an event is invalid;
  - lightweight refusals for feature and bug, escalation, the second- and third-route rules, and a user opt-in quote with CRLF;
  - follow-up scope rules, an unrestricted task without a workflow, and an unknown workflow refused;
  - a held lock refusing with `TASK_LOCKED`, and CLI batch output.
- The full suite was not run, as instructed.

**Deviation from P1 (needs your decision):** existing tests (for example `tests/outcome-record.test.mjs`) call `recordTask` on temporary directories that are not git repositories. The lock lives in the git directory, so locking every write broke those tests, which I'm not allowed to edit. `recordTask` therefore takes the lock whenever a git directory exists, which is always the case through the runtime and CLI. Only when git reports "not a git repository" for a direct API call does it write without the lock, as before. A held lock still throws the existing `TASK_LOCKED` code.
- Option A: keep this fallback.
- Option B: the test writer moves those fixtures into git repositories, and I remove the fallback.

**Interfaces as implemented:**
- **P2:** `recordTask(root, taskPath, input, { adoptLegacy, tasksRoot, installedProfiles, now, workflow })` and `main(argv, cwd, { tasksRoot, installedProfiles, workflow })`.
  - `workflow` may be `feature`, `bug`, or omitted/null (legacy, unrestricted). Any other value throws "Unknown task workflow".
- **P3:** a batch prints `{kind:"kordrun-record-batch", batch_id, status, appended, existing}`. Paths look like `docs/tasks/<id>/records/000001.json`.
  - `recordTask` returns that object as `result.batch`, plus `appended`, `records` and the views.
  - A single record keeps today's output line.
- **Batch identity:**
  - The envelope field `batch: {id, index, count, sha256}` uses a 1-based `index`; the plan didn't specify a base.
  - `sha256` is computed over `canonical(events)` on the raw input.
  - IDs must be `B001`, `B002` and so on in order.
  - A retry with every event present is `already-recorded` and regenerates the views.
- **Refusal messages** (all exit 1, message on stderr):
  - batches: `batch-conflict: ...`, `batch-superseded: ...` (kept from revision 1), `batch-dispatch-result: ...`, and `Batch Bnnn event k: <original message> Nothing was written.`
  - routes: `route lightweight: record an escalation to full before dispatching <role>` and `Record the follow-up route first: ...`.
- **Route schema:** `scope` must be present, and `triggers`, `reason` and `quote` default to empty/null.
  - A default route must cite `prompts/NNN.md` for the task. In a follow-up it must cite that follow-up's own recorded start or continuation prompt.
  - `reason` is at most 400 characters and `quote` at most 200.
  - `ROUTE_TRIGGERS` is exported for the tests.
- **Enforcement:** the lightweight rules are an allow-list per workflow, so a role not in the list (including non-`kordrun:` roles) is refused in a lightweight scope. Identities are counted per scope.
  - Enforcement runs at record time only, in this order: runtime identity, route, profile, configured rules.
- **Rendering:**
  - Status gets `Route: <scope> <route> (<source>; triggers; reason), record N: [evidence](...)` lines, with `; escalated from ...` when there was an earlier route.
  - The ledger gets `route` rows, and batched rows get a ` · batch B001 2/3` suffix.
  - Tasks without route or batch records render as before. The existing exact-render VIEW tests pass.
- **audit-report.mjs:** unchanged. It filters records by event type, so route rows and the batch field don't affect its metrics. Criterion 14 still needs the test writer's equivalence test to confirm.

**Docs:** the lightweight default and `--full` opt-in, routes with the trigger and enforcement tables, the lightweight feature and bug steps (root cause and failing regression kept), and batched recording are documented. So are `verify run`, including the two-step device flow and the approval boundary, and `ci wait`, including background-and-yield, no commits during a wait and `--once` before `gh pr ready`. The route and batch schemas, the minimum-runtime section, the per-follow-up route and B's commands in USER_WORKFLOWS.md (P6) are covered too. Everything is labelled fixture-tested only, with the live Dayflow pilot pending.

**Limitations:**
- The doc text for `verify run` and `ci wait` follows the plan, not B's actual output, which I haven't reviewed.
- USER_WORKFLOWS says the minimum runtime is one whose help lists `verify run` and `ci wait`. That depends on B adding them to the runtime help.

**Files changed:**
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md, AUDIT.md, FOLLOW_UP.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md, bug\SKILL.md, follow-up\SKILL.md, commit\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\agents\ (all seven definitions; one added line each)
- c:\Users\mmiha\Programming\kordrun\plugin\README.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
- c:\Users\mmiha\Programming\kordrun\README.md, AGENTS.md, CLAUDE.md
- c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md and WORKFLOW_CONFIG_CONTRACT.md ("never executed" statements only)
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md (new delivery note)
