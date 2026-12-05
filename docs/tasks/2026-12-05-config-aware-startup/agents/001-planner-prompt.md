# D001 — planner (new) — draft plan

Task: docs/tasks/2026-12-05-config-aware-startup (feature workflow, branch
feat/2026-12-05-config-aware-startup, base origin/main 7f7f36a). Original request:
docs/tasks/2026-12-05-config-aware-startup/prompts/001.md. Read all of it; it is authoritative for
scope, exclusions, verification and delivery.

Role: kordrun:planner, read-only. Draft the plan; do not implement. Return the plan text in full as
your final report: the coordinator saves it as plan.md.

## Read

- AGENTS.md, CLAUDE.md, README.md, docs/USER_WORKFLOWS.md
- docs/CONFIG_LOADER.md; docs/WORKFLOW_CONFIG_CONTRACT.md §2, §4–§6, §10, §13, §15;
  docs/workflow-config/VALIDATION_CASES.md (L-01–L-06, A-01–A-07, AT-06, section 18);
  docs/WORKFLOW_PLATFORM_ROADMAP.md step 5; docs/WORKFLOW_AUDIT_RECORDS.md
- plugin/docs/{WORKFLOW,FOLLOW_UP,AUDIT}.md, plugin/skills/{task,bug,follow-up,commit,test,ci}/SKILL.md
- Code: tools/workflow/{plugin-runtime,start-task,task-record,agent-audit,audit-report,audit-store,
  fingerprint,config-loader,config-schema,config-json}.mjs, config-defaults.v1.json,
  scripts/{plugin-package,pack}.mjs, package.json, tests/{plugin,package,config-loader,config-fixtures}.test.mjs
  (and tests/config-fixtures.mjs), tools/workflow/workflow.test.mjs for legacy expectations,
  .github/workflows/*.yml.

## Coordinator observations to resolve in the plan (not decisions)

1. Hardcoded consumers today: plugin-runtime `taskPattern` (docs/tasks), `prepare()` scratch paths
   (.kordrun, .dayflow/agent-audit), `origin` fetch/set-head/symbolic-ref, the config refusal at
   :72 and `forbiddenBasePaths`; start-task `docs/tasks/`, `feat/`/`bug/`, `origin/` refusal; plus
   whatever task-record, agent-audit bindTask/readBindings, audit-report and fingerprint assume
   (fingerprint excludes `docs/tasks/`). Map each to configured inputs and say which are migrated
   in this slice and which stay unmigrated (legacy start-task CLI main/launchSpec, collector, etc.).
2. Base/branch configuration difference: the current checkout's config may differ from the config at
   the selected base commit or reused branch. The loader reads the filesystem at repositoryRoot.
   Design the ordering: what is validated before any mutation (current tree, and/or the base blob),
   what is re-resolved after switching, and how a failure after the switch is recovered without
   stash/reset/force (e.g. a just-created branch with no commits) and without leaving a task that
   looks initialized (e.g. no task.json, or a non-initialized state, until resolution evidence is
   written). Also: unconfigured checkout but configured base, and vice versa.
3. task.json additions: raw launch arguments (contract §4/§13), project identity, configured
   marker. Check whether the loader's task-record validation rejects unknown task.json fields and
   whether `launch-argument` evidence verification needs loader changes; the loader may be
   extended, but keep its existing tests passing and its rules reused, not duplicated.
4. `config-resolution` records: extend task-record.mjs as a new record type written by the runtime
   (start/resume), with immutable evidence (saved safe resolution JSON, hashed). Define content per
   contract §10, "changed sources" diagnostic on resume, append-only, and how generated views show
   it. Confirm the loader's `resolution` is safe (no absolute paths/machine values); never write
   `config`.
5. Resume semantics: re-resolve every `resume` (follow-up enters via resume); append only when a
   source hash differs; stop on invalid config / fixed-field conflict / task outside tasks.root with
   the exact contract diagnostic. Configured task whose config file disappears must fail, not
   degrade. Historical bootstrap tasks (no config-resolution) in an unconfigured repo: unchanged
   behavior plus "configuration not recorded" reporting. Historical task in a now-configured repo:
   decide (append first record from now on without backfilling, or refuse) — flag if this is a
   material user question.
6. Effective settings to the coordinator: what `start`/`resume` print (safe summary, consumed vs
   unmigrated settings). Model provenance: captureHook derives configured_* from installed agent
   frontmatter; with project `agents.profiles` decide whether configured_* comes from the task's
   latest resolution or stays unmigrated (and say so honestly).
7. Packaging: loader imports `../../package.json` and the schema under docs/; plugin-package
   `runtimeFiles` allowlist. Decide the installed layout so the loader finds defaults, schema and
   version metadata inside the artifact, without the source checkout. Installed-artifact acceptance
   test in a temp Claude home and an unrelated temp repo; never touch the user's ~/.claude.
8. Machine-local inputs are deferred: the runtime passes no file; decide whether env/defaults are
   passed (audit data dir via defaultMachineLocal) and confirm they stay redacted.
9. Plugin docs/skills text currently says the bootstrap refuses config; plan the doc updates
   (WORKFLOW.md, FOLLOW_UP.md, AUDIT.md, CONFIG_LOADER.md, contract progress note, roadmap,
   README/USER_WORKFLOWS, AGENTS.md/CLAUDE.md consistency). The Kordrun repo itself stays
   unconfigured; Dayflow untouched.
10. Test plan per the request's verification list, with file ownership split so an implementer and
    a test writer can overlap (settled interfaces first). Identify the scoped commands and the single
    full `npm run check` point.

Return: goal, exclusions, numbered acceptance criteria, code map, ordered design (init sequence,
resume sequence, record schema), ownership split with settled interfaces, verification plan, and a
compact list of material questions for the user (only those that change behavior or safety), each
with your recommended answer.
