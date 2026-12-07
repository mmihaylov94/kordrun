Implementer brief: Workstream D (Dayflow activation and hook migration)
Task 2026-12-06-step5-generalization-closeout (audit lives in the Kordrun checkout
c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/). Worker W-dayflow.

Work ONLY in the Dayflow worktree c:/Users/mmiha/Programming/dayflow-kordrun-config (branch
feat/2026-12-06-kordrun-config at origin/main 2885467). Never read, run git in, or modify
c:/Users/mmiha/Programming/Dayflow (someone's in-progress checkout; it shares the git object store, so
also do not run git gc/prune/worktree/remote/fetch commands). Do not push. Do not touch app code
(apps/**) or anything under docs/tasks/.

Read in the Kordrun task directory: prompts/001.md (user request), clarifications.md (C1: migrate
Dayflow's hooks now), decisions.md (D-01: no Dayflow task record; D-02; D-03), agents/002-dayflow-survey-
result.md (facts and the proposed config delta), agents/007-planner-revision-result.md (section 2 row D
and section 6 "D"; plus the store rule in section 1: Dayflow keeps .dayflow/agent-audit).
Kordrun sources: docs/workflow-config/examples/dayflow.example.json (start from it; do not edit it),
docs/workflow-config/project-config.v1.schema.json, tools/workflow/config-loader.mjs.

Deliver in the Dayflow worktree:
1. kordrun.config.json at the root: the example with the survey's required deltas ($schema
   "docs/workflow-config/project-config.v1.schema.json" — verify that path exists in Dayflow, else drop
   $schema; an active $comment; android-build description; docs/ROADMAP.md, docs/DATA_MODEL.md and
   docs/ARCHITECTURE.md in docs[] with accurate `when` text from AGENTS.md). Validate it with the
   CURRENT Kordrun candidate loader from the Kordrun checkout, e.g.
   node -e "import('file:///c:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs').then(m=>{const r=m.loadConfig({repositoryRoot:'C:/Users/mmiha/Programming/dayflow-kordrun-config',platform:'windows'});console.log(JSON.stringify({ok:r.ok,diagnostics:r.diagnostics,warnings:r.warnings},null,1))})"
   and also with platform 'linux' (the loader only reads; note the file must be committed for the
   runtime later, not for loadConfig). Report the effective values for V-07/E-01..E-10.
2. .claude/settings.json becomes {"autoMemoryEnabled": false} (no hooks; keep any other existing
   non-hook keys if present).
3. tools/workflow/validate.mjs: require autoMemoryEnabled false; reject a `hooks` key and any
   agent-audit.mjs reference in .claude/settings.json / settings.local.json if tracked, with a message
   like "legacy hooks; Dayflow captures through the user-level Kordrun plugin"; export PROFILES; all
   other checks unchanged.
4. tools/workflow/workflow.test.mjs: a test that reintroducing the legacy hooks fails validation, and a
   test that validate.mjs PROFILES equal the effective profiles of the root kordrun.config.json (model,
   effort; and max_turns equal to .claude/agents frontmatter maxTurns). Keep it dependency-free: parse
   kordrun.config.json with JSON.parse (Dayflow does not ship the loader). Adjust agent-audit.test.mjs
   only if it fails because of the settings change.
5. Guidance: AGENTS.md, CLAUDE.md, README.md, docs/CLAUDE_WORKFLOW.md, docs/AGENT_AUDIT.md,
   docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/WORKFLOW_CONFIG_CONTRACT.md (status note only): new full
   workflows use /kordrun:task and /kordrun:bug from the user-level Kordrun plugin (installed per
   Kordrun docs/USER_WORKFLOWS.md, version from the linked Kordrun PR or later); /dayflow-* and
   tools/workflow/start-task.mjs remain only to finish in-flight historical tasks, captured through
   the Kordrun plugin hook after `bind` (events before bind are not captured: documented gap); the
   collector service is unchanged; correct statements that become false on activation (survey list).
   Keep wording factual; do not claim behaviour of the unmerged Kordrun PR as merged.
6. Checks: in the worktree run
   node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/collector.test.mjs
   (set DAYFLOW_REQUIRE_OVERRIDES=1 and a temp DAYFLOW_AUDIT_HOME for collector tests if the suite
   expects it — check docs/CI.md) and node tools/workflow/validate.mjs, on Windows. Then the same on
   Linux via WSL from a scratch copy, NOT from the Windows worktree (shared git dir): e.g.
   wsl -d Ubuntu -- bash -lc 'rm -rf /tmp/dfk && git clone --no-local --branch feat/2026-12-06-kordrun-config "/mnt/c/Users/mmiha/Programming/dayflow-kordrun-config" /tmp/dfk && cd /tmp/dfk && mise exec node@22.23.5 -- node --test ... && mise exec node@22.23.5 -- node tools/workflow/validate.mjs'
   (this requires committing first; see 7). Do not run Gradle (the coordinator runs it later).
7. Commit locally on feat/2026-12-06-kordrun-config with explicit paths (git add <paths>), message
   "Activate Kordrun configuration and migrate Dayflow to plugin hooks", using the existing git
   identity, no hook bypass. Confirm `git diff origin/main --stat -- docs/tasks` is empty. Do not push.

If you approach your turn limit, stop at a consistent state (commit what is complete only if checks
pass) and report precisely.
Return: diff summary, loader results for both platforms, effective values vs E-01..E-10, check
commands and results on Windows and WSL, commit SHA, any doubt about wording or behaviour.
