# Plan D001 for 2026-12-09-project-skills-agents-testing: project skill selection, project agent routing and test-writer efficiency

The plan is complete. Three questions for the user are at the end, each with a recommended default. Nothing was implemented or run.

## 1. Goal

Add three things in one PR:
1. **Skill selection.** A deterministic, audited way to pick project skills for a worker.
2. **Agent routing.** A deterministic, audited way to pick a project specialist agent for a logical workflow role.
3. **Cheaper testing.** A test writer with lower default effort that does not repeat checks.

Rules that hold throughout:
- Code does all eligibility filtering (manual-only skills, declared roles and tags, files present and unchanged).
- The coordinator's judgement is limited to choosing among eligible items. The recorder checks every choice against what the runtime can recompute.
- Everything is additive. Historical records replay unchanged, and views of tasks without the new fields stay byte-identical.
- Projects without a configuration get skill selection and built-in agents only.

## 2. Exclusions

- No personal (`~/.claude/skills`), plugin or nested-directory skills. Only `<repo>/.claude/skills/<name>/SKILL.md` and `<repo>/.claude/agents/<name>.md` at the repository root.
- No free-text relevance matching in code. Whether a skill's description fits the task is coordinator judgement. Tests cover eligibility, recording and reuse, not relevance quality.
- No task override for specialist routing. A user instruction such as "do not use specialist X" is followed by recording the built-in agent with a reason.
- No schema version 1 change, no new record type, no new bookkeeping file and no new verification evidence format.
- The recorder will not enforce the compact test-writer handoff. It is a protocol template only (see Q-none below).
- No live Dayflow or Claude acceptance, no npm publication, no change to `.claude/` of this repository, and no activation of templates.
- Implementers do not touch the PR #16 `evidence/ci/005/` folder. The coordinator commits it unchanged, as decision 001 says.
- This task's own audit is recorded by the installed runtime (`0.2.0-dev.0.acaec7beba6b`), which does not know the new fields. This task therefore cannot demonstrate them in its own records. The replay (section 8) is the evidence.

## 3. Interface decisions

### 3.1 Where the agent eligibility declaration lives

**Recommended: `kordrun.config.json` schema version 2, a new optional `agents.specialists`.** This is Q1. The alternative is a separate project file that unconfigured projects could use.

The declaration reuses the loader's existing machinery:
- the file must be committed;
- the resolution is immutable and hashed in the `config-resolution` record;
- resume re-resolves it;
- `dispatch-profile` and the recorder already read the latest resolution.

```json
"agents": {
  "profiles": { "...": "unchanged" },
  "specialists": [
    { "agent": "android-ui", "roles": ["implementer"], "tags": ["compose", "ui"], "description": "Compose UI changes" }
  ]
}
```

Schema (`project-config.v2.schema.json`):
- `agents.required: ["profiles"]` becomes `anyOf: [{required:[profiles]}, {required:[specialists]}]`.
- `specialists`: an array with `minItems 1`, each item a closed object:
  - `agent`: `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, must not start with `kordrun`;
  - `roles`: unique array of the seven `PROFILE_ROLES`, at least 1;
  - `tags`: unique array of `id`-pattern tokens, 1 to 8;
  - `description`: optional text.
- Only keywords the schema-subset validator already supports are used.

New loader rules in `versionTwoRules` (each yields a diagnostic, in the section 8 format):
- `specialists.duplicate-agent`
- `specialists.definition-missing`: `.claude/agents/<agent>.md` does not exist at the root or is not tracked.
- `specialists.definition-name`: the frontmatter `name` differs from `agent`.
- `specialists.independence`: one specialist lists both a writer role (implementer, test-writer, docs-updater, bug-investigator, planner) and an independent role (code-reviewer, plan-critic).

Effective resolution:
- `effective.agents.specialists` holds the declared list, plus `definition_sha256` read at load time. It is present only when declared, so existing version 2 resolutions stay byte-identical.
- Version 1 is unchanged: `specialists` remains an unknown-key error there.

Projects without a configuration and configured projects without `specialists`:
- routing returns no candidates;
- every dispatch uses the built-in `kordrun:<role>`;
- nothing changes in their records unless the coordinator chooses to record the fallback explicitly (optional).

### 3.2 Specialist profiles

**Recommended (Q2):** the logical role's resolved profile applies. The model alias and effort are sent as Agent parameters, exactly as today. `max_turns` is verified against the specialist's own frontmatter `maxTurns`. A specialist without a readable `maxTurns`, or with one higher than the cap, makes that specialist blocked for the role.

On a block, the coordinator falls back to `kordrun:<role>` and records the reason, or raises it with the user. In unconfigured tasks no specialist is possible (3.1), so nothing changes.

### 3.3 Deterministic helper: `runtime routing`

Command: `runtime routing <task-dir> [--role <role>] [--tags <t1,t2>]`

- Read-only. It writes no records and executes nothing.
- Exit codes: 0 ok, 2 invalid input, 3 precondition (`config-changed-unresolved`, `task-invalid`).

Output `kordrun-routing`, schema 1:

- `skills.eligible`: list of `{name, path, purpose, user_invocable, sha256}`.
  - The source is `.claude/skills/*/SKILL.md` files that are not Git-ignored.
  - `purpose` is the frontmatter `description`, truncated to 200 characters.
- `skills.excluded`: list of `{name|null, path, reason}`, where `reason` is one of:
  - `manual-only` (`disable-model-invocation: true`);
  - `manual-only-unparsed` (that key has a value other than literal `true`/`false`);
  - `frontmatter-unparsed`;
  - `name-mismatch` (frontmatter `name` differs from the folder name);
  - `description-missing`.
- `user-invocable: false` does not exclude a skill. It only hides the skill from the slash menu, and the model can still invoke it. It is reported as metadata only.
- `agents`: present when `--role` is given.
  - `configured`
  - `candidates`: specialists whose `roles` include the role and whose `tags` intersect `--tags`. Ordered by overlap count (descending), then declaration order. Each carries `{agent, definition, definition_sha256, matched_tags, profile}`, where `profile` is the dispatch-profile evaluation against that specialist's definition.
  - `selected`: the first unblocked candidate, or `kordrun:<role>`.
  - `fallback_reason`: one of `unconfigured`, `no-specialists-declared`, `no-eligible-specialist`, `candidates-blocked`, or null.
  - `vocabulary`: the union of declared tags, so the coordinator picks tags from a closed list.
- `recorded`: per worker, the recorded agent and skills from existing records. Resume uses this to reuse selections without re-selecting.

Split between code and judgement:
- **Code decides:** eligibility, the tag-overlap ranking and `selected`.
- **The coordinator decides:** the work-item tags (from `vocabulary`), which eligible skills fit (from their descriptions and AGENTS.md/CLAUDE.md), and an explicit, reasoned override of `selected`, recorded as built-in with a reason.

Frontmatter parser (new pure module, no local imports, safe on the hook path):
- accepts `key: value`, single- and double-quoted scalars, and `>` / `|` block scalars for `description`;
- anything else fails closed (the skill is excluded).

`dispatch-profile` gains `--agent <name>`:
- It is valid only when that name is a declared specialist for the role in the latest resolution; otherwise exit 2 `usage.agent`.
- The output's `agent_type` becomes `<name>`.
- The evaluation uses the specialist's definition as `installed`.
- Without `--agent`, behaviour is byte-identical.

### 3.4 New optional record fields

Dispatch input gains two optional fields. Absent means the historical meaning: the actual agent equals `role`, and no skills were selected.

```json
"agent": { "source": "project", "name": "android-ui", "definition": ".claude/agents/android-ui.md",
           "definition_sha256": "<hex>", "tags": ["compose"], "reason": null },
"skills": [ { "name": "translate", "path": ".claude/skills/translate/SKILL.md",
              "purpose": "<=200 chars>", "sha256": "<hex>" } ]
```

`agent` validation:
- `source` is `project` or `builtin`.
- For `builtin`: `name` must equal `role`, `definition` and its hash are null, and `reason` is required when tags were given (this records the fallback).
- For `project`: `role` stays the logical role (`kordrun:implementer`), so the route identity limits (`LIGHTWEIGHT_ROLES`) and the `IMPLEMENTER` concurrency cap apply unchanged.

`skills` validation: 0 to 8 unique names, paths matching `.claude/skills/<name>/SKILL.md`, and purpose text of at most 200 characters.

Result input gains an optional `reported_application`: a list of `{skill, status: "applied"|"not-applied", note?}` with each note at most 200 characters. Each skill must appear in the dispatch's skills. It is worker-reported and labelled as such.

Recorder checks on new events only (never on replay):
1. A `project` agent requires a configured task, the specialist declared for the bare role in the latest resolution, `tags` included in the specialist's tags with at least one overlap, and the definition present with a matching hash. `enforceProfile` recomputes the evidence against the specialist's definition instead of `installedProfiles[role]`.
2. Every selected skill must currently be eligible (present, not ignored, not manual-only, hash matches). Selecting a manual-only skill is refused with `skill <name> is manual-only (disable-model-invocation: true)`.
3. A resume must not change the agent (`a resume must retain its agent`). Its `skills` must be omitted (inherited from the anchor) or exactly equal to the anchor's (`a resume reuses the recorded skill selection; record a replacement to change it`).
4. A replacement may change agent or skills. It still needs its reason. Route identity counts are unchanged, because the worker ID is the same.

Hashes are stored for both fields. Repository files are not re-verified on replay, because they may legitimately change later.

Views:
- Ledger dispatch detail appends `agent project:android-ui (tags compose)` and `skills: translate`; result detail appends `applied: translate`. Both appear only when the fields exist.
- The status worker table gains an `Agent` column only when some dispatch carries `agent`.
- Report (`agents.json` / `summary.md`) adds a `routing` list and an "Agent routing and skills" section only when some dispatch carries `agent` or `skills`. Each row shows the logical role, the recorded agent, the skills and the reported application. An `observed_agent_type` comes from captured lifecycle telemetry if it carries the agent type; otherwise it is `unknown`. I have not checked whether the hook captures it (uncertainty U2).

### 3.5 Test writer

- `plugin/agents/test-writer.md`: `effort: high` becomes `effort: medium` (`model: sonnet` and `maxTurns: 60` are kept).
- `tools/workflow/config-defaults.v1.json`: the test-writer effort `high` becomes `medium` (Q3). A project's `agents.profiles.test-writer` and `runtime override` still raise it.
- Protocol (WORKFLOW.md and test-writer.md):
  - A lightweight feature never dispatches a test writer. This is already enforced; it is kept and documented.
  - A dedicated test-writer brief has exactly four headed parts: Changed behaviour, Relevant files, Existing coverage, Scoped test command.
  - Repairs resume the same test-writer worker (dispatch-profile `resume`).
  - Bugs keep failing-first regression coverage, or a recorded reason why it is impractical.
  - The test writer is never also the check runner on a snapshot that already has current passed evidence. Before any check-running dispatch the coordinator uses:
    - `verify run` (`already-verified`) for version 2 configurations;
    - `fingerprint --compare` against the saved manifest otherwise.

## 4. Acceptance criteria

1. `runtime routing` lists eligible project skills with name, path, purpose, `user_invocable` and sha256. It excludes `disable-model-invocation: true` as `manual-only`, a non-boolean value as `manual-only-unparsed`, and unparseable, nameless or descriptionless files with their reason codes. `user-invocable: false` stays eligible.
2. Fixture project with skills `translate`, `copywriting` and a manual-only `release-notes`:
   - a translation task dispatch recording `skills:[translate]` is accepted;
   - a copywriting dispatch with `skills:[copywriting]` is accepted;
   - an unrelated task with no `skills` field is accepted and renders byte-identically to today;
   - `skills:[release-notes]` is refused with the manual-only message;
   - an unknown skill, or one whose hash changed, is refused.
3. The loader accepts a valid version 2 `agents.specialists`. It reports each rule in 3.1 with its code: duplicate, missing or untracked definition, name mismatch, independence violation, and a `kordrun` prefix. A version 1 document with `specialists` is an unknown-key error. A version 2 document without `specialists` resolves byte-identically to today.
4. `runtime routing --role implementer --tags compose` returns the matching specialist first, ordered by overlap then declaration order. It returns `selected: kordrun:implementer` with the correct `fallback_reason` for:
   - an unconfigured task;
   - no declaration;
   - no tag overlap;
   - all candidates blocked (a missing `maxTurns`, or one higher than the cap).
5. `dispatch-profile --agent <name>` gives `agent_type: <name>` and evidence computed against the specialist definition. An undeclared agent is exit 2. Without `--agent`, output is byte-identical.
6. The recorder:
   - accepts a `project` agent dispatch only under the checks in 3.4 (1);
   - refuses a resume that changes the agent or the skills;
   - refuses `reported_application` naming a skill that was not dispatched;
   - in a lightweight feature scope, refuses a second implementer identity even when it is a specialist;
   - in a configured task, counts a specialist implementer against `max_implementers`.
7. Independence: a specialist declared for both a writer and a reviewer role fails to load. A reviewer dispatch keeps a different worker identity from the writers; the existing rule that a worker retains its role is regression-tested with specialists.
8. Resume reuse:
   - after `runtime resume`, `routing.recorded` reproduces each worker's agent and skills from records;
   - a resume dispatch that omits `skills` renders "inherited from Dxxx";
   - the follow-up path behaves the same way.
9. Audit attribution: the ledger, status and report show the logical role, the actual agent, the skills and the worker-reported application. All historical fixtures render byte-identically:
   - `tests/fixtures/historical-resume`;
   - the existing route and batch fixtures;
   - the read-only PR #16 records.
10. Test writer:
    - the installed definition has `effort: medium`, and the shared defaults resolve test-writer to sonnet/medium;
    - a project profile `effort: high` makes dispatch-profile send `effort: high`;
    - a repair of an existing test-writer worker yields `resume` with the same runtime ID;
    - a lightweight feature refuses `kordrun:test-writer`;
    - a lightweight bug allows exactly one test-writer identity;
    - test-writer.md and WORKFLOW.md carry the four-part compact handoff.
11. The replay (section 8) runs deterministically under `node --test` and prints before/after counts. Its saved output exists in this task's `evidence/`. No token figures appear unless they come from `runtime report` of this task.
12. Docs are consistent and honest: USER_WORKFLOWS, WORKFLOW.md, AUDIT.md, the contract §17, CONFIG_LOADER, VALIDATION_CASES, README, AGENTS.md, CLAUDE.md and the task/bug/follow-up SKILL.md files. Each says "fixture-tested only; no live acceptance" and lists the minimum runtime for the new fields.
13. The new module is in the explicit runtime inclusion list. Every new test file is assigned in `scripts/test-shards.mjs`. `npm run check` passes on the frozen snapshot.

## 5. Code map

| File | Change |
| --- | --- |
| `tools/workflow/routing.mjs` (new) | Frontmatter parser, skill scan and eligibility, specialist candidate ranking, `routingMain`; pure, no local imports |
| `tools/workflow/task-record.mjs` | Dispatch `agent`/`skills` and result `reported_application` normalisation; new-event checks; agent-aware `enforceProfile`; ledger, status and report hooks (conditional) |
| `tools/workflow/dispatch-profile.mjs` | `--agent` option; installed definition from the specialist |
| `tools/workflow/plugin-runtime.mjs` | `routing` consumer command; deps for project agent and skill reading at record time; `--agent` wiring |
| `tools/workflow/audit-report.mjs` | Conditional `routing` section (I have not read this file; I am assuming it builds the `dispatches` section — U1) |
| `tools/workflow/config-loader.mjs` | Version 2 `specialists` rules and effective output |
| `docs/workflow-config/project-config.v2.schema.json` | `specialists` definition; `agents` `anyOf` |
| `tools/workflow/config-defaults.v1.json` | Test-writer effort `medium` |
| `plugin/agents/test-writer.md` | `effort: medium`; compact handoff; same-worker repairs |
| `plugin/agents/implementer.md`, `code-reviewer.md` | One line each: read the listed skills on demand and report application |
| `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md` | Skill and agent selection at scoping; dispatch and result fields; minimum runtime |
| `plugin/skills/{task,bug,follow-up}/SKILL.md` | One sentence each: run `runtime routing`, pass only the selected skills, reuse recorded selections on resume |
| `scripts/plugin-package.mjs` (`runtimeFiles`), `package.json` files list if explicit | Add `routing.mjs` |
| `scripts/test-shards.mjs` | Assign the new test files with estimated timings |
| Docs | `docs/WORKFLOW_CONFIG_CONTRACT.md` (§17), `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md`, `docs/USER_WORKFLOWS.md`, `README.md`, `AGENTS.md`, `CLAUDE.md` |

## 6. Ownership (disjoint files)

The interfaces in section 3 are settled, so the slices can run in parallel.

**Implementer A (W-impl-runtime): runtime and records.**
- `routing.mjs`, `task-record.mjs`, `dispatch-profile.mjs`, `plugin-runtime.mjs`, `audit-report.mjs`
- `scripts/plugin-package.mjs`, `package.json` (files list only), `scripts/test-shards.mjs`
- A consumes `effective.agents.specialists` with the shape in 3.1. Until B lands, A uses a resolution fixture.

**Implementer B (W-impl-config-docs): configuration, defaults, protocol and docs.**
- `config-loader.mjs`, `project-config.v2.schema.json`, `config-defaults.v1.json`
- `plugin/agents/*.md`, `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`, `plugin/skills/{task,bug,follow-up}/SKILL.md`
- All docs in section 5
- The existing test files that pin the test-writer default. Grep candidates: `tests/dispatch-profile.test.mjs`, `profile-record.test.mjs`, `profile-report.test.mjs`, `config-loader.test.mjs`, `validator-profiles.test.mjs`, `plugin.test.mjs`, `batch-record.test.mjs`, `legacy-capture.test.mjs`, `step5-fixtures.mjs`, `kordrun-fixtures.mjs`. B updates only the assertions caused by the default change and lists each edit.
- B also checks `tools/workflow/validate.mjs` for a pinned test-writer effort (U3).
- B never edits the immutable `tests/fixtures/historical-resume/**`.

**Test writer (W-tests): new files only.**
- `tests/routing-fixtures.mjs`
- `tests/routing-skills.test.mjs` (criteria 1, 2)
- `tests/config-specialists.test.mjs` (criterion 3)
- `tests/routing-agents.test.mjs` (criteria 4, 5, 7)
- `tests/routing-record.test.mjs` (criteria 6, 8, 9, including replay of old records)
- `tests/test-writer-routing.test.mjs` (criterion 10)
- `tests/routing-replay.test.mjs` (criterion 11)

Joins: the writers run only scoped tests on their own files. After both implementers join, the test writer finishes integrated runs. Then writes are frozen, the manifest is captured, and one check runner runs `npm run check`. The reviewer and the read-only docs drafter work in parallel with the check runner.

## 7. Checks

- **Scoped, per writer:**
  `node --test tests/routing-skills.test.mjs tests/config-specialists.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs tests/routing-replay.test.mjs`
  Plus the affected existing files: `dispatch-profile`, `profile-record`, `profile-report`, `batch-record`, `route-record`, `historical-resume`, `config-v2`, `config-loader`, `config-contract`, `plugin`, `package`, `validator-profiles`, `bookkeeping-replay`.
- **Full:** `npm run check`, once on the frozen snapshot, with `runtime fingerprint --manifest` saved first. This repository has no `kordrun.config.json`, so `verify run` returns `configured: false` and project guidance applies. After a prose-only delta, reuse goes through `fingerprint --compare` plus reviewer inspection, not a second full suite.
- **CI:** both required checks on the final head, using `ci wait --timeout-minutes 45`.

## 8. Replay design (bounded and deterministic)

- **Input, read-only:** `docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/records`. It is read through `readTaskRecords`, so hashes are verified and nothing is written.
- **Fixture:** `tests/routing-replay.test.mjs` derives a work-item script from those records: the ordered dispatches with logical role, worker, phase and snapshot, and which dispatches ran checks.
  - The check-running classification uses dispatch `phase` and `snapshot` fields where they suffice.
  - Otherwise it uses an explicit, committed mapping table keyed by dispatch ID.
  - The test asserts that the table covers exactly the recorded dispatch IDs and that the derived totals equal the records: 36 dispatches and the per-role counts. If the records disagree with 36, the test reports the actual number; it is never adjusted.
- **Two policies replayed in the same harness**, using the counter pattern of `tests/bookkeeping-replay.test.mjs` with a temporary repository, the real runtime and a version 2 fixture configuration whose check command is a trivial node script:
  - **Before:** reproduce the recorded pattern, with the test writer as check runner on each listed snapshot.
  - **After:** the new rules. The implementer keeps routine tests. A dedicated test writer gets one compact handoff only for the slice that needed it. Repairs resume the same worker. One `verify run` per stable snapshot; a repeated request on the same fingerprint must report `already-verified` with 0 command executions.
- **Measured (counts only):**
  - worker dispatches total and per logical role;
  - distinct identities per role;
  - test-writer dispatches;
  - check-running dispatches;
  - verification invocations;
  - command executions;
  - repeated executions on an unchanged fingerprint;
  - record calls.
- **Evidence:** the test prints the table. The check runner's output is saved by the coordinator as this task's `evidence/NNN-routing-replay.md`, with the test file's path and the fingerprint. It is a structural comparison, not a benchmark, and contains no timings.
- **Tokens:** reported only from `runtime report` of this task if captured; otherwise "not captured".

## 9. Questions for the user

- **Q1. Where specialists are declared.** `kordrun.config.json` version 2 `agents.specialists` (validated, committed, hashed into the configuration evidence), or a separate project file usable without configuration?
  **Recommended:** version 2 configuration. Unconfigured projects then get built-in agents only, while skill selection still works for them.
- **Q2. A specialist's model and effort.** Send the logical role's resolved profile and require the specialist to declare `maxTurns` within the cap, or use the specialist's own frontmatter and send nothing?
  **Recommended:** the role's profile, which keeps one profile and evidence path.
- **Q3. Lower the shared test-writer default.** Change it to sonnet/medium in `config-defaults.v1.json` as well as the definition?
  **Recommended:** yes. One-time cost for in-flight configured tasks:
  - resume appends a `shared` config-resolution;
  - an existing test-writer worker gets a required replacement;
  - verification evidence becomes stale and needs one re-run.

Q-none (decided without asking): the recorder does not enforce the four-part test-writer handoff. Reason: prompts are not parsed, and enforcement would add a new gate.

## 10. Uncertainty and blockers

- **U1:** I have not read `audit-report.mjs` or the package `files` list in `package.json`.
- **U2:** I do not know whether hook lifecycle capture records the agent type.
- **U3:** whether `validate.mjs` pins the test-writer effort is unknown.
- **U4:** I have not counted the PR #16 records myself (the coordinator's figure is 36). The fixture checks the actual number.
- No blockers.

## Files read

- `C:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-09-project-skills-agents-testing\agents\001-planner-prompt.md`, `002-planner-resume-prompt.md`, `prompts\001.md`, `decisions\001-route-escalation.md`, `task.json`
- `C:\Users\mmiha\Programming\kordrun\AGENTS.md`, `CLAUDE.md`, `README.md`
- `C:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`, `plugin\docs\AUDIT.md`
- `plugin\skills\task|bug|follow-up\SKILL.md`, `plugin\agents\test-writer.md`, `implementer.md`
- `tools\workflow\dispatch-profile.mjs`
- `tools\workflow\task-record.mjs` (route, normalize, dispatch replay, enforcement, views)
- `config-defaults.v1.json`
- `config-loader.mjs` (asset loading, `versionTwoRules`, `buildResult`), `config-schema.mjs` (supported keywords)
- `project-context.mjs` (`frontmatter`, `installedProfiles`)
- `plugin-runtime.mjs` (consumer wiring)
- `docs\workflow-config\project-config.v2.schema.json` (lines 1-240)
- `docs\WORKFLOW_CONFIG_CONTRACT.md` (section 16 and the agents rows)
- `docs\USER_WORKFLOWS.md` (Run and resume through Configured projects)
- Grep only: `scripts\plugin-package.mjs` (inclusion list), `scripts\test-shards.mjs` (explicit file list), `tests\bookkeeping-replay.test.mjs` (harness pattern), and the test files that pin `effort: high`
