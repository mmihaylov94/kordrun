I found 1 blocker, 5 major and 9 minor issues. The decisions (D-01 to D-04) are applied faithfully, and the legacy-anchor rule in 2.2 step 3 is defensible. Most problems are gaps where the plan touches real code: packaging, which function runs which check, how the audit labels requested values, and what the report does for unconfigured tasks.

## Blocker

**B1. The new module is missing from the plugin package, which would break the installed hook.**
- The package script copies a fixed list of runtime files (`scripts/plugin-package.mjs:11-12`). `dispatch-profile.mjs` is not on it, and no owner in the plan touches that file.
- Under 2.4, `task-record.mjs` imports `evaluateProfile` from `dispatch-profile.mjs`. `plugin-runtime.mjs` imports `task-record.mjs` statically, on the hook path too (`plugin-runtime.mjs:11-13`).
- So in the installed artifact, every command fails when modules load, including `hook`. The try/catch at `:535-539` only runs after imports succeed, so hook events would stop being captured. Acceptance criterion 15 (relocated artifact) would also fail.
- Tests with fixed file lists also need updating, and the plan doesn't own them: `tests/plugin.test.mjs:60`, `tests/verification.test.mjs:929-939` (AC14 artifact check) and `:908-923` (static import guard).
- **Fix:** give `scripts/plugin-package.mjs` to Implementer A. Give the three test files to the test writer. Add `'dispatch-profile.mjs': []` to the static guard (no local imports, no `child_process`), and keep the hook-isolation list at `verification.test.mjs:701` passing.

## Major

**M1. `requested_*` describes what the runtime told the coordinator to send, not what was sent.**
- The recorder recomputes what should be sent; it never sees the Agent call. Only the hook's `requested_model`/`requested_effort` (read from `tool_input`) shows what was actually sent.
- Even so, the plan's ledger text (`model opus (parameter)`) and report columns present `profile_evidence.requested` as sent.
- The ledger header at `task-record.mjs:379` says "profiles … are coordinator-reported". That is still true of the act of sending and must not be dropped.
- **Fix:**
  - In the ledger, label these values as "to send (runtime-computed)".
  - In the report, compare `profile_evidence.requested` with the hook's `requested_models`/`requested_efforts` (already in the row, `audit-report.mjs:569-570`). Show "sent differs from prescribed" or "not observed".
  - A definition-supplied model is expected to show a hook `requested_model` of null; that is consistent, not a difference.

**M2. Call/record order is not stated, and recording after the call can make a real dispatch unrecordable.**
- 2.7 says "call Agent … and record the dispatch" without an order.
- If the record happens after the call, a `resume` that appends a resolution (allowed during active work, `task-record.mjs:261`) or a plugin update in between makes the recorder reject a dispatch that already happened. There is then no way to record it truthfully.
- **Fix:** require this order: `dispatch-profile` → `record` the dispatch (the recorder recomputes; this is the gate) → Agent/SendMessage straight away. If the call is then not made, record a `cancelled` result. Add a protocol line for a record failure: do not dispatch.

**M3. The plan doesn't say where each check runs, and the obvious place breaks historical records.**
- `stateFor` runs when stored records are replayed: in `readRecords` (`:315`), in `recordTask` (`:458`), in `--render` and in report reads.
- If "configured `kordrun:` dispatches require `profile_evidence`" or the recomputation lands in `stateFor`, existing configured or adopted tasks fail verification. That covers any task with a legacy `profile` dispatch after a `config-resolution` record (#5/#7-era tasks).
- Separately, the stored-mode check "`config_record` names an earlier resolution" cannot live in `normalize`, which has no record context.
- **Fix:** run the requirement and the recomputation in `recordTask` on the new event only, after `normalize` (`:453`). Put the stored `config_record` ordering check in `stateFor`. Add a fixture: a configured task with `config-resolution` followed by a legacy `profile` `kordrun:` dispatch must still pass `--render`, `report` and `verify`.

**M4. The report change contradicts "unconfigured unchanged" and leaves three paths undefined.**
- 2.6 adds `dispatches` to every single-task export built from `readTaskRecords`. That changes unconfigured tasks' `agents.json` and its `report_id`, which is a content hash (`audit-report.mjs:533-534`). This conflicts with acceptance criterion 13 and 2.8. Tests pin `report_id` (`agent-audit.test.mjs:601,719`).
- Not defined:
  - follow-up exports (`--follow-up`, `:521,536`): which dispatches belong to the round;
  - the preserved-snapshot path (`:543`) and `snapshotWithHistory` (`:548`);
  - the report's behaviour when record verification fails, since reports did not read records before.
- **Fix:** add `dispatches` only for configured tasks (or only when any dispatch carries `profile_evidence`), or change acceptance criterion 13 explicitly. Filter follow-up exports to the dispatches recorded inside the round. State that preserved snapshots stay as they are. Pick fail or degrade-with-note for verification failures, and test it.

**M5. Circular-import risk.**
- `dispatch-profile.mjs` needs `workerState`; `task-record.mjs` needs `evaluateProfile`.
- **Fix:** state that `dispatch-profile.mjs` never imports `task-record.mjs` (inject `workerState` through `consumer()` deps, as 2.3 implies), and enforce it with the static guard from B1.

## Minor

- **m1. Unconfigured `resume` ignores the reuse rules.** 2.3 returns `resume` for any finished worker in an unconfigured task. The recorder refuses reuse in a reconstructed or different parent session (`task-record.mjs:231-232`) and refuses a follow-up resume without a runtime ID (`:223`). Apply 2.2 step 2 to unconfigured tasks too. Also, a `resume` with `runtime_id: null` (allowed outside follow-ups, `:228`) gives SendMessage no target: return `replacement-required` or a usage error.
- **m2. Wrong citation for the override claim.** The table cites O3 for "the model parameter overrides the definition". O3 was a built-in general-purpose agent with no definition values (`evidence/001:47`). For `kordrun:` agents the override is documented (research `:9,:15`), not seen live. Cite it that way in the docs and the final outcome.
- **m3. Definition-supplied values come from the file on disk.** `via:'definition'` uses the installed file's value, and whether the session reloaded it cannot be verified (plan §1). Label it as installed-definition-file evidence in the ledger and report, not as a confirmed supplied value.
- **m4. The env-override warning only goes to stdout.**
  - Per research `:10,:16`, only `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` and `CLAUDE_CODE_EFFORT_LEVEL` actually beat the parameter. Plain `CLAUDE_CODE_SUBAGENT_MODEL` ranks below it.
  - Make the warning name which kind is present.
  - In 2.7, have the coordinator raise it to the user before dispatching, as the request asks for diagnostics before dispatch.
- **m5. The model comparison only covers aliases.** Add: full ID compared exactly; `inherit` shown as "not comparable".
- **m6. A shipped example would be blocked.** `docs/workflow-config/examples/hypothetical-notes-cli.example.json:61` sets test-writer `max_turns` 40, below the installed 60, so D-01 blocks it. The docs should say so.
- **m7. The anchor isn't tracked today.** `stateFor` keeps only each worker's latest event (`:234`). `workerState` needs explicit tracking of the most recent `new`/`replacement` dispatch so `in_effect_from` survives repeated resumes. Add a test for resume-after-resume.
- **m8. Hook `configured_*` uses the latest resolution when the hook fires** (`plugin-runtime.mjs:445-450`). After a mid-run `resume` append, an active dispatch's events carry the newer revision. The report's configured column should come from `profile_evidence.configured`, and note when the hook's `configured_models` differ.
- **m9. The legacy-anchor rule (2.2 step 3) is acceptable but costly.** It forces replacement of every existing worker in in-flight configured tasks after the plugin upgrade, and in same-session follow-ups of older configured tasks. The generated reason should say which case applies (legacy `profile` record vs. dispatched before configuration was adopted), and USER_WORKFLOWS/FOLLOW_UP should mention the cost.
- **m10. Docs scope.** Edits to `CLAUDE.md` and `AGENTS.md` should stay limited to the factual consumer and status sentences (CLAUDE.md "other consumers are unmigrated"), applied by the coordinator.

Ownership is otherwise disjoint, and starting B and the test writer in parallel is feasible once the gaps in B1 and M5 are assigned. Coverage matches the request's list, except for the fixtures named in M3 and M4 and the follow-up export case.

Relevant files:
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-report.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verification.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\examples\hypothetical-notes-cli.example.json`
