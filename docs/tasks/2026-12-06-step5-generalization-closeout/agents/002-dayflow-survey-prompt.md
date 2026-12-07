Dayflow survey brief (READ ONLY; task 2026-12-06-step5-generalization-closeout)

You are a read-only investigator. Do not edit, create, stage or commit any file in any repository.
Do not run Gradle, Claude, collectors, installers or network commands other than reading git objects.

Purpose: before Kordrun activates a real kordrun.config.json in Dayflow, verify whether the inactive
example config still matches CURRENT Dayflow behaviour.

Sources:
- Kordrun example: c:/Users/mmiha/Programming/kordrun/docs/workflow-config/examples/dayflow.example.json
  and the contract mapping table, c:/Users/mmiha/Programming/kordrun/docs/WORKFLOW_CONFIG_CONTRACT.md
  section 12, plus validation cases E-01..E-10 and V-07 in
  c:/Users/mmiha/Programming/kordrun/docs/workflow-config/VALIDATION_CASES.md.
- Current Dayflow: the clean worktree c:/Users/mmiha/Programming/dayflow-kordrun-config (branch
  feat/2026-12-06-kordrun-config at origin/main 2885467). Read ONLY this worktree. Do NOT read or run
  git commands in c:/Users/mmiha/Programming/Dayflow (someone's in-progress checkout).
  The example was written against Dayflow 53f6178; compare with `git -C <worktree> diff 53f6178 HEAD --stat`
  and the relevant files.

Check and report, with file:line evidence for each:
E-01 tasks.root docs/tasks; E-02 scratch .dayflow ignored in .gitignore; E-03 host/default branch/remote/
slug (docs/CI.md, tools/workflow/start-task.mjs); E-04 prefixes feat/ bug/; E-05 every command token
in the example traces to README, the dayflow-test skill (.claude/skills/dayflow-test/SKILL.md), docs/CI.md
or .github/workflows; apps/mobile exists; ./gradlew.bat and ./gradlew exist (and the executable bit of
gradlew in git: `git ls-files -s apps/mobile/gradlew`); Gradle tasks named in the example still exist
in the Gradle build files (composeApp:testAndroidHostTest, checkSharedSources, androidApp
assembleDebug/installDebug); exclusive group; workflow-tests / workflow-validate argv vs
.github/workflows/workflow-tools.yml; E-06 the seven role profiles vs .claude/agents/*.md frontmatter
(model, effort, maxTurns) field by field; E-07 caps vs docs/WORKFLOW_EXECUTION.md; E-08 docs[] paths
exist and match AGENTS.md / CLAUDE.md requirements (list any new docs that guidance now requires,
e.g. docs/DESIGN.md conditions); E-09 manual acceptance covers UI review and the procedure path exists;
E-10 ci.required_checks equals docs/CI.md required names in order and the job names in .github/workflows.
V-07: list every hardcoded constant in Dayflow's tools/workflow/start-task.mjs, validate.mjs (profiles,
turn bounds), fingerprint.mjs, task-record.mjs that the config should equal.
Also report: verification rules in the dayflow-test skill vs the example's six rules; Dayflow's
.claude/settings.json hooks (legacy agent-audit.mjs hooks present?); .gitignore entries; any
kordrun/KORDRUN references; any Dayflow CLAUDE.md/AGENTS.md rule about workflow tooling changes or
config files that a PR adding kordrun.config.json must follow (task audit requirements, required
checks, delivery rules); whether Dayflow's own tools (fingerprint, validate, workflow.test) would treat a
new root kordrun.config.json neutrally; and the full list of .github/workflows files with triggers,
path filters, job names and matrices (needed for the CI inventory design).

Result: a concise table per E-case (pass / drifted with exact differences), then a proposed corrected
config delta (JSON fragments only, no file writes), then the other findings. Say plainly what you could
not verify.
