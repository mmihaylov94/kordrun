Implementer brief: Workstream A (config consumers, plugin/**; J1 integrator)
Task 2026-12-06-step5-generalization-closeout, Kordrun checkout c:/Users/mmiha/Programming/kordrun,
branch feat/2026-12-06-step5-generalization-closeout. Worker W-impl-a.

Authoritative plan: revision 3 (agents/007-planner-revision-result.md, sections 1-3 and the "A" outline
in section 6), read with revisions 2/1 (agents/004-..., agents/003-...) and decisions.md D-01..D-03.
The user request is prompts/001.md. Read those first; do not reload unrelated specs.

You own, exclusively in phase P1 (revision 3 section 2 table, row A): tools/workflow/start-task.mjs,
validate.mjs, task-record.mjs, project-context.mjs, plugin-runtime.mjs, delivery.mjs, ci-readiness.mjs,
new ci-inventory.mjs, verification.mjs, dispatch-profile.mjs (expected unchanged), all of plugin/**
(hooks.json, manifest, every skill SKILL.md, plugin/docs/*), and the existing tests tests/plugin,
config-runtime, verification, delivery-context, ci-readiness, dispatch-profile, profile-record,
profile-report, command-render, outcome-record (+ their fixture files ci-fixtures.mjs,
runtime-fixtures.mjs, verification-fixtures.mjs, config-fixtures.mjs only if you must, coordinate by
reporting).
Do NOT edit in P1: machine-local.mjs, config-loader.mjs, config-json.mjs, agent-audit.mjs,
audit-store.mjs, audit-report.mjs, collector*.mjs, claude-settings.mjs, package.json, scripts/,
tests/package.test.mjs, tests/config-loader.test.mjs (owner B, running in parallel), nor any new test
file listed for T (owner T, running in parallel), nor docs/** outside plugin/, README, AGENTS.md,
CLAUDE.md (docs phase later).

Deliver (revision 3 section 6 "A"):
1. Legacy start-task hand-off in configured repos (pinned output/launch/failure behaviour, unconfigured
   byte-identical; workflow.test.mjs must pass unchanged).
2. validate.mjs validator profiles (pinned API/CLI; Kordrun CLI output unchanged without a config).
3. `runtime override` command, `task-override` stored-only record, `config-resolution` phase
   `override`, `task-overrides` source, taskOverrides() applied on start/resume/bind/record paths,
   evidence-hash precondition, blocked_roles feedback (C3 blocking unchanged).
4. Recorder concurrency (configured tasks, new events only) and local-commit delivery rule;
   delivery-context `delivery_mode` + local-commit shape; ci-readiness local-commit blocked.
5. ci-inventory.mjs (revision 3 section 3, including literal matrix expansion; no YAML dependency;
   git through the existing allowlisted read-only pattern used elsewhere in the runtime) and its
   ci-readiness integration (`decisions[]` replaces `inventory`; old bundles exit 2
   `bundle-inventory-replaced`). Update the ci skill text accordingly.
6. captureHook: legacy bindings path, coded-conflict propagation, store dir via projectStoreDir;
   prepare excludes both /.kordrun/ and /.dayflow/.
7. Skills: override step (task, bug, follow-up as applicable), local-commit stop line in commit/ci/test
   skills ("committed locally; CI not run; not ready"), updated plugin/docs WORKFLOW/AUDIT for the new
   command/records/inventory; UNMIGRATED list updated in project-context.
B's interfaces (revision 3 section 1: projectStoreDir, storeDir params, userStoreDir, machine-local
resolveMachineLocal/loaderInput) are being built in parallel: code against the pinned signatures and
use a minimal local shim only if needed to run your tests; remove shims at J1. Report any interface
change you need instead of making it in B's files.

Rules: no real services, ports, user audit store, Claude sessions, network or credentials in tests;
temporary directories only. Keep historical records valid (replay never applies new checks). No
child_process in new pure modules except where the runtime already shells out to git through its
existing helpers. Do not commit. Run only your scoped tests (node --test on the files you own); do
not run the full suite. If you approach your turn limit, stop and report progress precisely
(done / not done / failing tests) rather than leaving files half-edited.

Return: changed files, scoped test commands and results, deviations from the pinned interfaces, open
items for J1.
