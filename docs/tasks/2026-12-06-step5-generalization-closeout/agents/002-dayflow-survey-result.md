Actual result of D002 (W-dayflow-survey, general-purpose, read-only), as returned in the completion
notification. The harness noted that it neutralized control tags in the text; content is otherwise as
returned. Usage reported: 46 tool uses, 330204 ms.

---

I've run every check in the brief. The example config still matches current Dayflow on everything that matters at runtime, but four things need attention before activation:

- **The example wouldn't actually be used yet.** Dayflow's `.claude/settings.json` still has the old `agent-audit.mjs` hooks, and Kordrun refuses to start or bind tasks in any project that has them.
- **Line references are out of date.** The mapping table's line numbers for `docs/CI.md`, `README.md` and `AGENTS.md` have shifted (fixes below).
- **Two docs gaps.** `AGENTS.md` now links `docs/ROADMAP.md` for scope, and the `android-build` description no longer covers everything `build` does.
- **Dayflow's own docs say the config is not active.** Adding `kordrun.config.json` would make those statements false.

I edited nothing. All git commands ran in the worktree only, which is clean at 2885467 (`HEAD` = `origin/main`).

Since 53f6178, 29 files changed outside app source and `docs/tasks` (plus 899 new task-audit files). Nothing under `tools/workflow/`, `.claude/`, `.github/workflows/`, `.gitignore`, `docs/WORKFLOW_EXECUTION.md` or `docs/CLAUDE_WORKFLOW.md` changed, so the mapping table's references to those files still hold. The workflow-relevant changes are in `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/CI.md`, `docs/AGENT_AUDIT.md`, the composeApp and androidApp Gradle files, and `libs.versions.toml`.

Dayflow's copy of `dayflow.example.json` is identical to Kordrun's apart from line endings. Its copy of the schema differs only in `$comment` and `title`.

In the evidence below, D = `c:/Users/mmiha/Programming/dayflow-kordrun-config`.

## E-cases

| Case | Result | Evidence and differences |
|---|---|---|
| E-01 `tasks.root` | pass | `docs/tasks` is hardcoded in D/tools/workflow/start-task.mjs:69, task-record.mjs:60, fingerprint.mjs:17,42 and agent-audit.mjs:209. |
| E-02 `scratch_dir` | pass | `.gitignore:9` has `.dayflow/`, and `git check-ignore` confirms it. Also used at agent-audit.mjs:13. |
| E-03 host, default branch, remote, slug | pass; line refs moved | Remote is `https://github.com/mmihaylov94/dayflow.git`, and `origin/HEAD` points to `origin/main`. The ruleset URL is now `docs/CI.md:68` (was :66). start-task.mjs:81,82-84,117 has fetch `origin`, the main/master refusal and `origin/main`. Both workflows have `branches: [main]` at line 5. task-record.mjs:106 accepts only github.com PR URLs. dayflow-commit/SKILL.md:52 uses `--base main`. |
| E-04 prefixes | pass | start-task.mjs:59 (`bug/` or `feat/`) and :63 (bug work must use `bug/`). |
| E-05 commands | pass; one stale description | **Gradle tokens:** `.\gradlew.bat` for assembleDebug, installDebug, build and checkSharedSources at README.md:84-88 (was 78-90). testAndroidHostTest at README.md:91,158-160. Commands run from `apps/mobile` (README.md:81, android-ci.yml:25, dayflow-test SKILL.md:26). `./gradlew` at android-ci.yml:57. The skill lists the same commands at :29-33 and the `--tests` filters (which justify `extra_args`) at :29-30. |
| | | **Files:** `apps/mobile` exists. `gradlew` and `gradlew.bat` exist, and the index has `100755 apps/mobile/gradlew` and `100644 gradlew.bat`. |
| | | **Gradle tasks:** settings.gradle.kts:36-37 includes `:composeApp` and `:androidApp`. composeApp/build.gradle.kts:27 has `withHostTest {}` (gives testAndroidHostTest) and :118 registers checkSharedSources. androidApp/build.gradle.kts:3 applies the application plugin (gives assembleDebug and installDebug). |
| | | **Exclusive group:** the skill says not to run Gradle concurrently (:39). |
| | | **Tooling argv:** `workflow-tests` and `workflow-validate` match workflow-tools.yml:58,61 exactly. They also match CI.md:56-57, the skill at :44-45 and CLAUDE_WORKFLOW.md:272-273. |
| | | **Stale description:** `build` now also compiles the device-test APK (composeApp/build.gradle.kts:129-133, README.md:87, CI.md:29-31). The example says only "Lint, release assemble, shared-code check and host tests." |
| E-06 seven profiles | pass, all 21 fields | planner opus/high/30, plan-critic opus/xhigh/25, implementer opus/high/80, test-writer sonnet/high/60, code-reviewer opus/xhigh/40, docs-updater sonnet/medium/30, bug-investigator opus/xhigh/50. Each matches its D/.claude/agents/dayflow-*.md frontmatter (lines 5-7) and validate.mjs:10-15. |
| E-07 caps | pass | 3 agents and 2 implementers at WORKFLOW_EXECUTION.md:76 and AGENTS.md:35. |
| E-08 docs[] | paths pass; one new required doc | All 12 paths exist. Conditions still match: AGENTS.md:5 (README and the specs always) and :7 (DESIGN for UI/UX work, now also "check its implementation status"). WORKFLOW_EXECUTION.md:62,71-72 says tooling tasks don't load DESIGN. Further evidence: AGENTS.md:25 (IMPLEMENTATION_PLAN), :27 (CI), :33 (CLAUDE_WORKFLOW), :35 (WORKFLOW_EXECUTION, WORKFLOW_AUDIT_RECORDS), :37 (AGENT_AUDIT). AGENTS.md lines after 19 moved down by one (old 24/26/34/36 are now 25/27/35/37). |
| | | **New since 53f6178:** AGENTS.md:11 links `docs/ROADMAP.md` as the definition of the active v1.1 scope, and it is not in docs[]. |
| | | **Older, unchanged gap:** AGENTS.md:29 says to update "scope, model and architecture documents", but `docs/DATA_MODEL.md` and `docs/ARCHITECTURE.md` are not listed. |
| | | **Validator-only file:** validate.mjs:79 requires `docs/WORKFLOW_SOURCES.md` to exist. It isn't reading guidance. |
| E-09 manual acceptance | pass | `.claude/skills/dayflow-ui-review/SKILL.md` exists; screenshots are required at :18. Also AGENTS.md:27 ("Hosted CI does not replace required device/manual acceptance"), dayflow-test:66-67 and WORKFLOW_EXECUTION.md:62-69. A new manual device-acceptance harness exists at README.md:170-185 and isn't represented. That's optional, since the UI review covers the requirement. |
| E-10 CI names | pass; line refs moved | `docs/CI.md:71-73` (was 69-71) lists the three names in the same order, and AGENTS.md:27 repeats them. android-ci.yml:19 names `Android checks`. workflow-tools.yml:20 names `Workflow tooling checks (${{ matrix.label }})` with labels Linux (:27) and Windows (:29), and the comment at :19 spells out both resulting names. |

## Proposed config delta

These are fragments only; nothing was written.

1. Required for an active root file:
```json
{ "$schema": "docs/workflow-config/project-config.v1.schema.json",
  "$comment": "Active Kordrun project configuration for Dayflow; sources in Kordrun docs/WORKFLOW_CONFIG_CONTRACT.md section 12." }
```
The current `$schema` is `../project-config.v1.schema.json`, which is wrong at the repository root. The current `$comment` says "INACTIVE EXAMPLE … not implemented".

2. Fix the stale description:
```json
"android-build": { "description": "Lint, release assemble, shared-code check, host tests and device-test APK compilation (assembleAndroidDeviceTest); does not run device tests." }
```

3. Add the doc that `AGENTS.md` now requires:
```json
{ "path": "docs/ROADMAP.md", "when": "Scope or version-allocation questions; defines the active v1.1 milestone (AGENTS.md:11)" }
```

4. Optional:
```json
{ "path": "docs/DATA_MODEL.md", "when": "Repository, schema or storage changes" },
{ "path": "docs/ARCHITECTURE.md", "when": "Architecture or module-boundary changes" },
"android-assemble-device-test": { "description": "Compiles the manual device-acceptance test APK.", "cwd": "apps/mobile",
  "platforms": { "windows": { "argv": ["./gradlew.bat", ":composeApp:assembleAndroidDeviceTest"] },
                 "linux": { "argv": ["./gradlew", ":composeApp:assembleAndroidDeviceTest"] } },
  "exclusive_group": "gradle" }
```
The device-test command traces to README.md:175.

5. Mapping-table line fixes if the table is re-pinned to 2885467:
   - `CI.md:66` becomes `:68`
   - `CI.md:69-71` becomes `:71-73`
   - `README.md:78-90` becomes `:81-91`
   - `AGENTS.md:24,26,34,36` becomes `:25,27,35,37`

## V-07: hardcoded constants the config should equal

- **start-task.mjs:**
  - `bug/` and `feat/` (:59) and the bug-needs-`bug/` rule (:63) map to `branch_prefixes`.
  - `docs/tasks/` (:69) maps to `tasks.root`.
  - `origin` (:81, :82-83, :89, :143) maps to `repository.remote`.
  - `main`, `master` and the origin default (:84) map to the shared rule, `default_branch` and `protected_branches: []`.
  - `origin/main` (:117) maps to `new_task.base`.
  - Not config fields: the refs/origin/HEAD refusal (:53), the slug pattern and 60-character limit (:43), the UTC-date task ID (:58), the entrypoints (:122-128), `delivery: 'pull-request'` (:157), the launcher `claude.exe`/`claude` with `/dayflow-*` commands and `CLAUDE_CODE_DISABLE_AUTO_MEMORY` (:33-35).
- **validate.mjs:**
  - Model and effort for the seven profiles (:10-15) map to `agents.profiles`.
  - **It does not hardcode turn limits.** It only checks that `maxTurns` is a positive integer (:41), so `max_turns` can only be compared against the agent frontmatter.
  - Shared, not config: the `dayflow-` prefix (:16), the seven skills (:17), allowed frontmatter keys (:36), the read-only tools rule for planner, critic and reviewer (:43-44), the exact audit hooks on six events (:60-69), `autoMemoryEnabled: false` and the allowed settings keys (:74-76), and the required-files list (:79-84).
- **fingerprint.mjs:** `docs/tasks/` in `safePath` (:17) and in the skip (:42) should be derived from `tasks.root`. Ignored files drop out via `--exclude-standard` (:37), which is how `.dayflow/` stays excluded.
- **task-record.mjs:** the `docs/tasks/<id>` regex (:60) maps to `tasks.root`. The github.com PR-URL pattern (:106) maps to `repository.host`. The marker `dayflow-generated-task-record:1` (:10), the 2 MiB size limit, the evidence algorithm (:11-12) and the delivery states (:104) are shared, not config.

## Other findings

- **Verification rules:** the dayflow-test skill table (SKILL.md:17-24) maps one-to-one to the example's six rules: shared-kotlin, storage, shared-ui (the real UI flow is covered by manual acceptance), gradle-config (`build` runs the host tests), workflow-tooling, and prose `[]`.
  - Gap 1: the skill says config files are not automatically prose-only (:64), and dayflow-commit:35 says the same. No rule covers a `kordrun.config.json` change, and Dayflow's own tests don't read that file.
  - Gap 2: the CI and local Room schema-consistency step (android-ci.yml:59-66, CI.md:88) has no matching command.
- **Legacy hooks:** `.claude/settings.json:4-101` has all six `agent-audit.mjs hook` entries plus `autoMemoryEnabled: false`.
  - Kordrun refuses entry when they are present (`kordrun/tools/workflow/plugin-runtime.mjs:101-112`, plugin/docs/WORKFLOW.md:259-261).
  - Dayflow's validator requires exactly these hooks (validate.mjs:74-77), so removing them is a workflow-tooling change in its own right.
  - The trial-readiness audit recorded both refusals: decisions.md S-01 and S-13. S-13 also notes that Dayflow's `task-record.mjs` rejects `outcome` events.
- **.gitignore:** the root file has `.idea/`, `*.iml`, `.claude/settings.local.json` and `.dayflow/`. `apps/mobile/.gitignore` covers Gradle, Kotlin and build output plus `*.db*`. `/.kordrun/` is ignored only by the local `.git/info/exclude:9` in the shared git dir (seen via `check-ignore`), not by any committed file. `kordrun.config.json` is not ignored.
- **Kordrun references:**
  - `docs/WORKFLOW_CONFIG_CONTRACT.md:17,169,203,213,214,257,261`
  - `docs/WORKFLOW_PLATFORM_ROADMAP.md:4,36`
  - `README.md:47` ("not an activated replacement")
  - 12 task-audit files
  - Several of these would become false on activation: contract :17 ("no consumer reads this file until step 5"), :255 ("step 5 … not delivered") and :261 ("Activate … only once it is consumed"), README.md:35 ("Design only, not implemented"), and roadmap :4.
- **Rules a PR adding `kordrun.config.json` must follow:**
  - A full task with an audit under `docs/tasks/` (AGENTS.md:33).
  - Update affected docs and never report unimplemented behaviour as delivered (AGENTS.md:29).
  - Config changes are not prose-only and need relevant checks (AGENTS.md:35, dayflow-test:64, dayflow-commit:35).
  - Branch checks go through the launcher, and the agent audit is exported before delivery (AGENTS.md:37).
  - Commit, push and PR to `main` are allowed under a full workflow; never merge, and return a reused PR to draft (AGENTS.md:39, CLAUDE_WORKFLOW.md:247-256, :262-265).
  - All three required checks always run, because there are no path filters (CI.md:9-12). The branch must be up to date and there are no bypass actors (CI.md:75-77).
  - Because of the hooks, this task would have to run on Dayflow's local workflow, as trial-readiness did.
- **Dayflow's tools treat a root `kordrun.config.json` neutrally:**
  - `fingerprint.mjs` includes it as ordinary content, so it changes the fingerprint.
  - `validate.mjs` only lists `.claude/agents` and `.claude/skills` (:55-58).
  - `workflow.test.mjs` uses temporary fixture repos and copies only `.claude` and named files (:273, :538).
  - `start-task.mjs` only needs it committed, because it refuses a dirty tree (:66).
- **CI inventory** (exactly two files; both trigger on `pull_request` to `branches: [main]` with `types: [opened, synchronize, reopened]`, no path filters, `permissions: contents: read`, check out the head SHA and use bash):
  - `android-ci.yml` ("Dayflow CI"): concurrency `dayflow-ci-pr-<n>` with cancel-in-progress. One job, `android`, named "Android checks", on ubuntu-24.04 with a 40-minute timeout and working directory `apps/mobile`. Steps: Java 21, SDK `platforms;android-37.1 build-tools;36.0.0`, setup-gradle with wrapper validation, `./gradlew --no-daemon --stacktrace --continue build`, the Room schema diff check, and report upload (7 days). No matrix.
  - `workflow-tools.yml` ("Workflow tooling CI"): concurrency `dayflow-tooling-pr-<n>`. One job, `tooling`, named `Workflow tooling checks (${{ matrix.label }})` with a 15-minute timeout and `fail-fast: false`. Matrix: Linux on ubuntu-24.04 and Windows on windows-2025. The Windows leg sets `core.autocrlf false` and TEMP/TMP. Steps: Node 22, then the `node --test` line (:58) and `validate.mjs` (:61). `collector-lifecycle.test.mjs` is required by the validator (validate.mjs:83) but is opt-in and not run in CI.

## Could not verify

- That the Gradle task names (testAndroidHostTest, assembleDebug, installDebug) really exist in the task graph. I didn't run Gradle; the evidence is the build files, README and CI.
- The live GitHub ruleset and the check names that actually appear at runtime. I had no network; `docs/CI.md` says they were verified on 2026-12-05.
- Real Kordrun behaviour against Dayflow. The hook refusal comes from reading Kordrun's code and the trial audit, not from running it.
- The full contents of `.git/info/exclude`. I didn't read it because it sits in the in-progress Dayflow checkout's git dir.
