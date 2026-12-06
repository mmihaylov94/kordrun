Test writer brief (task 2026-12-06-configuration-aware-agent-profiles; feature workflow)

Repository c:\Users\mmiha\Programming\kordrun, branch feat/2026-12-06-configuration-aware-agent-profiles.
Settled plan = docs/tasks/2026-12-06-configuration-aware-agent-profiles/agents/006-planner-finalize-result.md
with the delta agents/008-planner-revision-result.md (the delta wins). Decisions: decisions.md
D-01..D-14. Implementers A (dispatch-profile.mjs, task-record.mjs, plugin-runtime.mjs,
project-context.mjs, scripts/plugin-package.mjs) and B (audit-report.mjs, plugin docs/skills) work in
parallel; write tests against the settled interfaces (006 §2.3/§2.4 and delta: dispatch-profile JSON,
profile_evidence fragment, workerState shape, evaluateProfile signature, dispatchProfileMain(args,deps),
recordTask(..., {installedProfiles})) and adjust to the integrated code when it lands.

You OWN exactly these files (edit nothing else):
- new tests/dispatch-profile.test.mjs (evaluator units + CLI through the runtime)
- new tests/profile-record.test.mjs (recorder enforcement, legacy compatibility, views)
- new tests/profile-report.test.mjs (report section)
- tests/config-runtime.test.mjs (RT-24/RT-25 summary expectations, relocated artifact case incl. a
  `hook` invocation and dispatch-profile/record from an unrelated repo with edited agent frontmatter)
- tests/plugin.test.mjs (fixed runtime file list) and tests/verification.test.mjs (AT-12 static guard
  entry 'dispatch-profile.mjs': [], AC14 artifact list; hook isolation test unchanged)
- package.json (test script entries only)
Reuse existing fixtures (tests/config-fixtures.mjs, runtime-fixtures.mjs) rather than duplicating; if a
fixture helper must change, report it instead of editing a file you don't own.

Coverage required (request + plan ACs 1–25): roles with different settings; unconfigured project
unchanged (summary, recorder, report byte-identical/pinned report_id); every blocked case (full ID not
declared, inherit not declared, installed cap higher, cap unverifiable/missing) and the allowed cases
(full ID exact match, inherit declared, cap equal, cap lower with warning); always-send aliases/effort;
fresh, resume, resume-after-resume (anchor stable), replacement for changed alias/effort/
definition-supplied model/installed cap; legacy anchor reasons (before adoption vs legacy record);
unconfigured reuse rules (no runtime_id, session/follow-up rules); config-changed-unresolved exit 3;
recorder rejections (blocked, stale config_record, mismatched fragment, mode mismatch, profile+
profile_evidence, evidence on unconfigured/non-kordrun roles, missing installedProfiles); legacy
configured task with a legacy profile dispatch after config-resolution still renders/reports/verifies;
a dispatch keeps its config_record after a later resolution; env warnings (FORCE/EFFORT_LEVEL vs
SUBAGENT_MODEL) absent from profile_evidence; report: section only with profile_evidence, follow-up
filtering, degrade-with-note, missing telemetry -> "not observed", observed model/effort differing from
request -> flagged, definition-supplied model with null hook requested_model -> consistent, inherit not
comparable, stop-hook effort separate, requests "not proof of cap enforcement"; D-14 shared defaults ==
plugin/agents frontmatter for all seven roles; package/relocated artifact contains dispatch-profile.mjs.
Name tests so fixture coverage is clearly distinguishable from live behaviour (all of these are
fixture tests; no real Claude sessions, services, credentials or network).

While implementers are still writing, do not run the shared full suite; run only your new test files
once the code they target exists. Report: files changed, tests per acceptance criterion, scoped
commands and results (with any failures attributed to code vs test), helper/fixture changes needed in
files you don't own. Turn budget is limited (60); if running low, stop and report what remains.
