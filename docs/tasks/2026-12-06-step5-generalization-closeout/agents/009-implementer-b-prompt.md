Implementer brief: Workstream B (machine-local resolution and Kordrun rename; packaging)
Task 2026-12-06-step5-generalization-closeout, Kordrun checkout c:/Users/mmiha/Programming/kordrun,
branch feat/2026-12-06-step5-generalization-closeout. Worker W-impl-b.

Authoritative plan: revision 3 (agents/007-planner-revision-result.md, section 1 entirely, section 2
row B, section 6 "B"), read with revisions 2/1 (agents/004-..., agents/003-...) and decisions.md
D-01..D-03 and clarifications.md C2. The user request is prompts/001.md.

You own, exclusively in P1: new tools/workflow/machine-local.mjs, config-loader.mjs, config-json.mjs
(only if needed), agent-audit.mjs, audit-store.mjs, audit-report.mjs, collector.mjs,
collector-windows.mjs, claude-settings.mjs, tools/workflow/{agent-audit,collector,collector-lifecycle}
.test.mjs, tests/config-loader.test.mjs, package.json, scripts/*.mjs (pack / plugin build inclusion),
tests/package.test.mjs. Add tools/workflow/machine-local.mjs and tools/workflow/ci-inventory.mjs (A is
creating the latter) to every packaged-artifact inclusion list (npm pack files and the plugin
artifact build) and to the package test expectations.
Do NOT edit: plugin-runtime.mjs, project-context.mjs, start-task.mjs, validate.mjs, task-record.mjs,
delivery.mjs, ci-readiness.mjs, verification.mjs, plugin/** (owner A, parallel), new test files listed
for T (owner T, parallel), docs/**, README, AGENTS.md, CLAUDE.md. If a change in A's files is needed
(for example plugin-runtime's hardcoded '.dayflow/agent-audit' store_dir), list it for J1 instead.

Deliver exactly the signatures in revision 3 section 1 (or report a justified deviation):
machine-local.mjs (POINTERS, ENV_NAMES, requireOverridesGuard OR, machineFileLocation with
KORDRUN_MACHINE_FILE / %APPDATA%\Kordrun\machine.json / $XDG_CONFIG_HOME/kordrun/machine.json, strict
readMachineFile via config-json, resolveMachineLocal with loaderInput, resolveAuditDataDir with split
guard); agent-audit store constants, projectStoreDir conflict rule, storeDir parameters on
writeEvent/readEvents/readBindings/bindTask/startServer, userStoreDir via machine-local (env
KORDRUN_* before DAYFLOW_*, equal -> warning, different -> machine.env-conflict, legacy default wins
when only it exists, both defaults exist -> ERR_KORDRUN_STORE_CONFLICT, ERR_KORDRUN_STORE_SPLIT);
audit-report store paths and user store; collector hookDataDir/hookMismatch messages naming both
variables, install refusal on mismatch/coded errors and when a legacy-named scheduled task exists
(injected scheduler only), health accepting both service identities, DAYFLOW_CLAUDE_BIN legacy name;
the guard as OR everywhere it is read; config-loader ENVS/source order/conflict rule/labels and
KORDRUN_CLAUDE_EXECUTABLE (contract section 15 amendment), with updated M-01..M-04/A-03 golden tests.
Canonical service identity `kordrun-agent-audit`; existing installs and the live collector are never
touched; nothing is copied or moved.

Rules: never start, stop, install or query a real service/scheduled task, never bind a real port,
never read or write the real user audit store; collector tests run under the override guard with
temporary dirs. Keep machine values and credentials out of diagnostics (labels only, `<redacted>`).
Do not commit. Run only your scoped tests (node --test on the files you own; collector tests with the
guard). If you approach your turn limit, stop and report progress precisely.

Return: changed files, exported signatures as built, scoped test commands and results, the list of
changes A must make at J1 (callers in plugin-runtime/project-context/start-task, shared tests).
