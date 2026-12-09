# D001 planner brief (W-planner, kordrun:planner, new)

Task: docs/tasks/2026-12-09-project-skills-agents-testing (feature, branch
feat/2026-12-09-project-skills-agents-testing from origin/main 69d000c). Exact request:
prompts/001.md. Route: full by escalation (decisions/001-route-escalation.md: risk-audit,
risk-config-contract, scope-breadth). The repository has no active kordrun.config.json.

Read AGENTS.md, CLAUDE.md, README.md, then only what the plan needs: plugin/docs/WORKFLOW.md (Dispatch
profiles, Routes, workflows), plugin/docs/AUDIT.md (dispatch/result/batch), plugin/skills/task|bug|follow-up
SKILL.md, plugin/agents/*.md, tools/workflow/dispatch-profile.mjs, task-record.mjs (route roles, dispatch
validation), config-schema.mjs / config-loader.mjs / config-defaults.v1.json and
docs/workflow-config/project-config.v2.schema.json (agents section), docs/WORKFLOW_CONFIG_CONTRACT.md,
docs/USER_WORKFLOWS.md, plugin artifact build/inclusion list (scripts/, package.json), and the tests that
cover these (tests/, tools/workflow/*.test.mjs). Do not read historical task audits except as noted below.

## Deliverables in one PR

1. Project skill selection. During scoping the coordinator selects relevant project skills from the
   descriptions Claude Code already discovers (project `.claude/skills/<name>/SKILL.md` frontmatter
   `name`/`description`) and the project's standing guidance (AGENTS.md/CLAUDE.md). Only the selected
   skill's path and one-line purpose go into the brief of the worker that needs it; the worker reads the
   skill on demand; a resume reuses the recorded selection without re-selecting. Manual-only skills
   (`disable-model-invocation: true`; check also `user-invocable`) are never auto-selected. Coverage must
   include a translation skill, a copywriting skill, and an unrelated task that selects neither.
2. Project agent routing. A project declares which local agents (`.claude/agents/<name>.md`) are
   eligible for which logical workflow roles and kinds of work. The coordinator picks a matching
   specialist automatically, using an existing worker slot (the logical role still counts against
   caps and route limits: lightweight feature = one implementer identity + reviewer, etc.), keeps the
   reviewer/critic independent of the writers, and falls back to the built-in `kordrun:` agent when no
   eligible specialist matches. The existing audit (dispatch/result records, generated execution
   ledger/status, report) shows the logical role, the actual agent identity, the skill selection and
   what the worker reported applying, using the existing handoff (dispatch) and result batches; no new
   parallel bookkeeping files. Additive and backward compatible: historical records replay unchanged.
3. Test-writer efficiency. Routine lightweight feature tests stay with the implementer. When a
   dedicated test writer is needed, one compact handoff carries: changed behavior, relevant files,
   existing coverage, scoped test command. Routine default model/effort Sonnet/medium
   (plugin/agents/test-writer.md currently says effort high); project `agents.profiles.test-writer`
   overrides remain for harder work. Repairs resume the same test-writer worker. Bugs keep
   failing-first regression coverage where practical. Existing verification evidence (fingerprint
   manifest, `verify run` already-verified / reuse) is used so the same snapshot is not checked twice.
4. Focused tests: skill matching (incl. manual-only exclusion), agent matching and fallback, resume
   reuse of selections/agent identity, audit attribution (role vs agent, skills, reported application,
   replay of old records), test-writer routing (lightweight stays with implementer; compact handoff;
   Sonnet/medium default and override; same-worker repairs).
5. One bounded replay comparing dispatch counts and repeated verification before/after. A suitable
   "before" input exists: the PR #16 task records under
   docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/records (read-only; 36 dispatches, the
   test writer doubled as check runner on several snapshots). Propose how to replay it (or a bounded
   synthetic scenario) deterministically, what is measured, and where the result evidence lives. Token
   usage only if actually captured (runtime report); never estimated.
6. User guide (docs/USER_WORKFLOWS.md) plus the contract/protocol docs the change touches; keep
   AGENTS.md/CLAUDE.md/README consistent and honest (fixture-tested only, no live acceptance).

## What I need from you

A bounded plan: goal, exclusions, acceptance criteria (numbered, testable), code map with exact files,
interface decisions (where the agent eligibility declaration lives: kordrun.config.json v2 schema vs. a
separate project file, and how unconfigured projects behave; new optional record fields and their
validation; whether a deterministic runtime helper lists eligible skills/agents for the coordinator and
what "matching" means in code vs. coordinator judgment — prefer deterministic eligibility filtering and
declared tags over free-text heuristics), ownership in at most two implementer slices plus one test-writer
slice with disjoint files, checks (scoped node tests and `npm run check`), the replay design, and only
material questions for the user (with your recommended default for each). Note that this task's own
audit is recorded by the installed runtime, not the repository copy. Report what you read; do not
implement.
