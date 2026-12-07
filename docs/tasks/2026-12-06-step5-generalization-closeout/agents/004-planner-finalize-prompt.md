Resume (W-planner): FINALIZE the plan. Same task; your draft is agents/003-planner-resume-result.md.

New facts since your draft:
1. User answers (clarifications.md in the task directory; read it): C1 = MIGRATE Dayflow's hooks now
   (remove the legacy agent-audit.mjs hooks from Dayflow's .claude/settings.json, switch Dayflow to the
   user-level Kordrun plugin hooks, change Dayflow's validator/tests and guidance in the Dayflow PR).
   C2 = old store wins until explicit step 9 migration, both present = refusal, KORDRUN_* read before
   DAYFLOW_*, both set and different = error naming variables only, nothing copied, live collector
   untouched. C3 = keep PR #9 blocking for lowered max_turns. C4 = CLI flow plus one short live
   /kordrun:task Claude session from the relocated artifact (startup, resume, one profile check).
   Coordinator defaults: Q5(a) legacy start-task delegates to runtime start when configured; machine
   file per your design (d).
2. Dayflow survey (agents/002-dayflow-survey-result.md; read its E-case table, "Proposed config delta"
   and "Other findings" only): example still accurate at runtime; required changes: root `$schema`
   path and active `$comment`, `android-build` description, add docs/ROADMAP.md to docs[]; optional
   DATA_MODEL/ARCHITECTURE docs and an assemble-device-test command. Dayflow validate.mjs:74-77
   requires the exact legacy hooks; Dayflow task-record.mjs rejects `outcome` events; Dayflow's own
   tools treat a root kordrun.config.json neutrally; Dayflow CI: android-ci.yml ("Android checks", no
   matrix) and workflow-tools.yml (matrix-named "Workflow tooling checks (Linux|Windows)"), both
   pull_request to main, no path filters. Dayflow's legacy agent-audit.mjs uses the same bindings store
   format/dir as Kordrun's (.dayflow/agent-audit/bindings).
3. Local environment (coordinator-checked): WSL Ubuntu with Node 22.23.5 via mise is available for a
   local Linux run (`wsl -d Ubuntu -- bash -lc 'mise exec node@22.23.5 -- ...'`); no Java there, so
   Linux Gradle stays hosted-CI only. Windows has Java + Android SDK for Dayflow's gradlew.bat.

Do NOT re-explore broadly; at most a handful of targeted reads (e.g. plugin/hooks, Dayflow
tools/workflow/validate.mjs hook section and workflow.test.mjs hook assertions in
c:/Users/mmiha/Programming/dayflow-kordrun-config) needed to settle the C1 migration design.

Return the FINAL plan (no file writes): the checklist (updated rows for C1-C4 and the survey), the
design deltas only where your draft changes (especially (e) store selection per C2, (g) Dayflow
migration per C1: exact Dayflow files, what happens to the /dayflow-* workflow and Dayflow's
legacy start-task/bind after hook removal, capture continuity via plugin hooks, merge order and the
user-level plugin reinstall step), the workstream ownership table, interfaces, sequencing, the
verification plan with fixture/live labels, and remaining risks/contract amendments. Keep it compact.
