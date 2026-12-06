Implementer A brief (task 2026-12-06-configuration-aware-agent-profiles; feature workflow)

Repository c:\Users\mmiha\Programming\kordrun, branch feat/2026-12-06-configuration-aware-agent-profiles.
Settled plan = docs/tasks/2026-12-06-configuration-aware-agent-profiles/agents/006-planner-finalize-result.md
with the delta agents/008-planner-revision-result.md (the delta wins where they differ). User decisions:
clarifications.md / decisions.md D-01..D-14 in the same folder. Read those; do not re-plan.

Your slice: evaluator, runtime and recorder. You OWN exactly these files (edit nothing else):
- new tools/workflow/dispatch-profile.mjs: pure `evaluateProfile({role, configured, effective, installed,
  anchor, reuseContext})`, `SENDABLE_MODEL_ALIASES`, env-warning helper, `dispatchProfileMain(args, deps)`
  -> {output, exitCode}; NO local imports (only node: built-ins), no child_process/process APIs except
  what deps inject (env must be injected, not read from process.env inside the module).
- tools/workflow/task-record.mjs: optional `profile_evidence` on dispatch (normalize shape checks;
  stateFor structural checks incl. config_record = latest preceding resolution and in_effect_from =
  tracked anchor; never require it on replay); recordTask new-event-only requirement and recomputation
  with `{installedProfiles}` option; exported `workerState(records)` with explicit anchor tracking;
  ledger/status rendering per the delta (runtime-computed "to send", installed definition file, legacy
  label, coordinator-reported caveat kept).
- tools/workflow/plugin-runtime.mjs: `dispatch-profile` command via consumer() with deps
  (taskConfiguration, readTaskRecords, workerState, installedProfiles of agentsDirectory(), env);
  pass installedProfiles into record; usage/help text; exit codes 0/1/2/3 as settled.
- tools/workflow/project-context.mjs: installedProfiles frontmatter-only parsing with max_turns integer
  or null (+ max_turns_raw); summary().profiles per-role object + blocked_roles using evaluateProfile.
- scripts/plugin-package.mjs: add dispatch-profile.mjs to runtimeFiles.

Constraints: unconfigured tasks and the hook path behave exactly as today (hook event schema unchanged;
hook isolation forbidden list in tests/verification.test.mjs:701 must still pass); historical records
(including legacy `profile` dispatches after a config-resolution record) must still verify and render;
tools/workflow/workflow.test.mjs must pass unchanged. Check existing tests that assert summary.profiles
or ledger text (e.g. tests/config-runtime.test.mjs RT-24/RT-25) and REPORT which expectations change;
do not edit test files — the test writer owns them and runs in parallel.

Verification: run only scoped tests relevant to your files (e.g. `node --test tools/workflow/workflow.test.mjs
tests/outcome-record.test.mjs`), not `npm run check` (a single runner does that later). Report: files
changed, exact interface as implemented (any deviation from the settled shapes, with reason), scoped
test commands and results, expected test-expectation changes for the test writer, limitations.
Your turn budget is limited (80): finish code first, then report; if you are running low, stop and report
what remains rather than ending without a report.
