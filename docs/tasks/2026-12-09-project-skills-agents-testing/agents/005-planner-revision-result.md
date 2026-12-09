# Plan revision 2 (W-planner, D005) — compact delta to agents/002-planner-result.md

Applies Q1 (v2 `agents.specialists`), Q2 (logical role's profile; specialist `maxTurns` within the cap) and every disposition in decisions/002 (B1–m5). Unchanged sections: 1, 2 (plus one addition below), 7 (replaced by 7a), 9 (answered), 10 (U2 resolved: the hook already captures `subagent_type`/`agent_type`; U3 moves to B's search; U4 is handled by fixture capture). Read for this revision: the D005 brief, the dispositions, the Q/A, the D004 critique, project-context.mjs 1-40 (`detectConfig`/`requireCommitted`), and plugin-runtime.mjs 585-609 (hook profile fill). Nothing was implemented or run.

Addition to section 2: test fixtures never commit `.claude/` directories. Skill and agent fixtures are generated in temporary git repositories.

## 3.1 Specialist declaration (replaces 3.1)

**Loader (document-only rules).**
- v2 schema `agents`: `required:["profiles"]` becomes `anyOf:[{required:["profiles"]},{required:["specialists"]}]`.
- `agents.specialists`: an array, `minItems 1`, of closed objects:
  - `agent`: `id` pattern;
  - `roles`: unique, at least 1, values from the seven `PROFILE_ROLES`;
  - `tags`: unique, 1–8, `id` pattern;
  - `description`: optional `text`.
- New `versionTwoRules` diagnostics:
  - `specialists.duplicate-agent`
  - `specialists.kordrun-prefix` (agent starts with `kordrun`)
  - `specialists.independence` (roles mix the writer set {planner, implementer, test-writer, docs-updater, bug-investigator} with the independent set {code-reviewer, plan-critic})
- No filesystem or git access is added; the loader's git allowlist is unchanged.
- v1 still rejects `specialists` as an unknown key.

**Effective resolution.**
- `effective.agents.specialists` is the declared values only: `[{agent, roles, tags, description|null}]`, no hash.
- It is present only when declared, so existing v2 resolutions stay byte-identical.
- `config-resolution` records are unchanged.

**Runtime checks** (at routing, dispatch-profile and record time). Definitions are checked live by `inspectAgentDefinition(root, name, git)` in routing.mjs, using the `detectConfig` pattern:
- presence by directory entry;
- tracked: `git ls-tree --name-only HEAD -- <path>` is non-empty;
- modified: `git status --porcelain=v1 -- <path>` is non-empty;
- frontmatter `name` must equal the agent name;
- `maxTurns` is parsed with the shared parser semantics (3.6).

Result: `{status: "ok"|"missing"|"untracked"|"modified"|"name-mismatch"|"frontmatter-unparsed", definition: ".claude/agents/<name>.md", definition_sha256, model, effort, max_turns, max_turns_raw}`. `definition_sha256` uses the sha256-utf8-lf-v1 rule on the working file, which equals HEAD when status is `ok`. The hash is stored only in the dispatch `agent` field and in `profile_evidence.installed`.

## 3.3 Helper output and dispatch-profile (replaces 3.3)

`runtime routing <task-dir> [--role <role>] [--tags <t1,t2>]` is read-only. Exits: 0; 2 `usage*`; 3 `config-changed-unresolved` or `task-invalid`.

```json
{ "kind": "kordrun-routing", "schema": 1, "configured": true, "task": "docs/tasks/<id>",
  "skills": {
    "eligible": [ { "name": "translate", "path": ".claude/skills/translate/SKILL.md", "purpose": "<description ≤200>",
                    "user_invocable": true, "sha256": "<hex64>" } ],
    "excluded": [ { "name": "release-notes", "path": ".claude/skills/release-notes/SKILL.md",
                    "reason": "manual-only|manual-only-unparsed|frontmatter-unparsed|name-mismatch|description-missing|untracked|modified" } ] },
  "agents": null,
  "recorded": [ { "worker_id": "W-impl", "role": "kordrun:implementer",
                  "agent": { "source": "project", "name": "android-ui", "definition": ".claude/agents/android-ui.md",
                             "definition_sha256": "<hex64>", "tags": ["compose"], "reason": null },
                  "agent_from": "D003", "skills": [ { "name": "translate", "path": "...", "purpose": "...", "sha256": "<hex64>" } ],
                  "skills_from": "D003",
                  "drift": [ { "kind": "skill|agent", "name": "translate", "reason": "changed|missing|untracked|modified|manual-only|name-mismatch" } ] } ] }
```

With `--role`, `agents` is:

```json
{ "role": "implementer", "tags": ["compose"], "vocabulary": ["compose", "ui"],
  "candidates": [ { "agent": "android-ui", "definition": ".claude/agents/android-ui.md", "definition_sha256": "<hex64>",
                    "roles": ["implementer"], "tags": ["compose", "ui"], "matched_tags": ["compose"],
                    "decision": "dispatch|blocked", "diagnostics": [] } ],
  "excluded": [ { "agent": "x", "reason": "missing|untracked|modified|name-mismatch|frontmatter-unparsed|no-tag-overlap|role-not-declared" } ],
  "selected": { "source": "project|builtin", "name": "android-ui|kordrun:implementer" },
  "fallback_reason": "unconfigured|no-specialists-declared|no-tags|no-eligible-specialist|candidates-blocked|null" }
```

**Skills.**
- Only root `.claude/skills/<dir>/SKILL.md` files are considered.
- Eligible means: tracked in HEAD, unmodified, `name` equals `<dir>`, `description` present, and `disable-model-invocation` absent or literally `false`.
- `user-invocable` is metadata only (true/false, or null when absent).
- Sorted by name.

**Candidates.**
- A candidate must declare the role, share at least one tag, and have definition status `ok`.
- Ranking: tag overlap descending, then declaration order.
- `decision` is `evaluateProfile` against the specialist definition.
- `selected` is the first `dispatch` candidate; otherwise the built-in agent, with `fallback_reason`.

**`recorded`** resolves inheritance through anchors (3.4). `drift` lists current check failures and is advisory only.

**dispatch-profile `--agent <name>`.**
- On `new`: the agent must be a specialist declared for the role in the latest resolution, otherwise exit 2 `usage.agent`.
- On a worker with an anchor: the flag is optional and must equal the anchor's agent, otherwise exit 2 `usage.agent-anchor`.
- `installed` is evaluated from the given or anchor specialist definition when the source is `project`; otherwise from `installedProfiles[role]` (today's behaviour).
- A definition status other than `ok` makes the decision `blocked`, with diagnostic `agent.definition-<status>`.
- Output additions:
  - `agent: {source, name, definition, definition_sha256}`, or null for built-in;
  - `agent_type` becomes `<name>` for a project agent;
  - for a project agent, `profile_evidence.installed` becomes `{model, effort, max_turns, definition, definition_sha256}`; the built-in shape is unchanged.
- Without a project agent the output is byte-identical.

## 3.4 Record fields (replaces 3.4)

**"Absent" means the same for both fields (M2).**
- On new or replacement: absent `agent` means built-in; absent `skills` means none.
- On resume: an absent field is inherited from the worker's anchor; a present field must canonically equal the anchor's.
- Stored events omit absent keys, so records without the new fields keep their exact stored shape.

**Dispatch `agent`** (optional):

```json
{ "source": "project", "name": "android-ui", "definition": ".claude/agents/android-ui.md", "definition_sha256": "<hex64>", "tags": ["compose"], "reason": null }
{ "source": "builtin", "name": "kordrun:implementer", "definition": null, "definition_sha256": null, "tags": [], "reason": "no-eligible-specialist" }
```

- `project`: tags 1–8; `reason` null or text ≤400.
- `builtin`: tags 0–8; `name === role`; `reason` required (a fallback code or text ≤400).

**Dispatch `skills`** (optional): 0–8 entries of `{name, path, purpose, sha256}`, with unique names, `path === .claude/skills/<name>/SKILL.md` and `purpose` ≤200. `[]` records "evaluated, none selected".

**Result `reported_application`** (optional): 1–8 entries of `{skill, status: "applied"|"not-applied", note: null|text≤200}`. Each skill must be in the dispatch's effective skills, inherited ones included. These entries are worker-reported and labelled so.

**Anchor and workerState (M1).**
- The anchor becomes `{dispatch_id, sequence, profile_evidence, legacy_profile, agent, skills}`, holding the stored values from that new or replacement dispatch, or null.
- `workerState().workers[id]` gains:
  - `agent`: effective, i.e. the anchor's value; null means the built-in role;
  - `skills`: effective, or null;
  - `agent_from` and `skills_from`: the anchor dispatch ID.
- `evaluationInput` passes `anchor.agent` through.

**Recorder rules** (new events only, never on replay).
- New or replacement with a `project` agent requires all of:
  - a configured task;
  - the specialist declared for the bare role in the latest resolution;
  - tags that are a subset of the declared tags, with at least one overlap;
  - `repository.agent(name).status === "ok"` and an equal hash.
- `builtin` requires `name === role`.
- Each skill requires `repository.skill(name)` eligible with an equal hash, and its `path` occurring in the dispatch prompt file text (m4). "Only path and purpose" beyond that is protocol, documented as not enforced.
- `enforceProfile` uses the agent definition (the event's agent, or the anchor's on resume) as `installed`.
- A replacement may change agent or skills. If dispatch-profile decided `replacement-required`, the generated reason is still required verbatim (m2).
- Resume: no repository checks, only equality with the anchor (M6).
- Fail closed: a new or replacement event carrying a `project` agent or a non-empty `skills`, recorded without a `repository` dependency, is refused with `record dispatches with project agents or skills through the plugin runtime`. This includes the legacy `main` CLI.

**Recorder dependency.** `newRecord`/`recordTask` options gain `repository: {agent(name), skill(name)}`, built by the plugin runtime from routing.mjs with the root and the git helper.

**Views** (rendered only when the fields are present).
- Ledger dispatch detail, agent: `agent project:android-ui (tags compose)`, `agent built-in (<reason>)` or `agent inherited from D003`.
- Ledger dispatch detail, skills: `skills: translate`, `skills: none selected` or `skills inherited from D003`.
- Ledger result detail: `applied: a; not applied: b (worker-reported)`.
- Status table: an `Agent` column (`project:<name>` or `built-in`), only when some dispatch carries `agent`.

**Report (M3).**
- `agents.json` gains `routing`: `[{dispatch_id, worker_id, role, agent_source, agent_name, agent_from, skills, skills_from, reported_application, observed_agent_types, agent_match}]`.
- `observed_agent_types` comes from the existing runtime-ID join and its attribution rules. For shared-runtime or not-joined rows it is `null`, and `agent_match` is `unknown`; otherwise `agent_match` is `match` or `differs`.
- `summary.md` gains an "Agent routing and skills" section.
- Both appear only when some dispatch carries `agent`, `skills` or `reported_application`.

**Hook (M3).** In `captureHook`, for a configured task whose event has a non-`kordrun:` `agent_type` declared as a specialist in exactly one role in the latest resolution, `configured_model`/`configured_effort` come from `recordedProfile(role)`. Otherwise they stay null and the existing report note applies. This is documented and tested.

**Older runtimes (M8).** One record with `agent`, `skills` or `reported_application` makes an older runtime fail verification for the whole task: resume, report, dispatch-profile `task-invalid` and hook profile lookup. This is documented next to the minimum runtime.

## 3.5 Test writer (unchanged)

Except: the shared-defaults change moves to B's checked search (section 6).

## 3.6 Shared frontmatter parser (new, m1)

`tools/workflow/frontmatter.mjs` has no local imports.

`parseFrontmatter(source)` returns `{ok: true, values}` or `{ok: false, reason}`:
- strips a BOM and accepts CRLF;
- requires an opening `---` on line 1 and a closing `---`;
- reads `key: value` lines (`^[A-Za-z][A-Za-z0-9_-]*:`), first occurrence wins;
- values are trimmed raw text, with empty meaning null: exactly today's `project-context.frontmatter` behaviour;
- `>` and `|` block scalars (indented continuation lines) are joined for any key, folded with spaces or literal with `\n`;
- quoted values stay raw. Only `scalarText()` unquotes, and only for skill descriptions and names, because the existing installed-definition comparison is literal (a quoted value fails closed).

`maxTurnsOf(values)` returns `{max_turns, max_turns_raw}` with the existing `^[1-9]\d*$` safe-integer rule.

Users:
- `project-context.installedProfiles` switches to it; byte-identical output is asserted by test.
- routing.mjs uses it for skills and agents.
- agent-audit.mjs keeps its own parser: it is a frozen extraction with Dayflow equality tests, and reuse is not shown to be safe.

## 4. Acceptance criteria

Changed:
- **AC1.** Skill eligibility as in 3.3, including `untracked` and `modified` exclusions (M7). `user-invocable: false` stays eligible.
- **AC3.** The loader:
  - accepts a valid `agents.specialists`;
  - reports `duplicate-agent`, `kordrun-prefix` and `independence`;
  - keeps v1 `specialists` an unknown-key error;
  - resolves v2 without `specialists` byte-identically;
  - puts no hash in effective values.
- **AC4.** Routing ranking and every `fallback_reason` are covered. Definitions that are `missing`, `untracked`, `modified` or `name-mismatch` are excluded with their reason. A missing or higher `maxTurns` gives a `blocked` candidate. `no-tags` is covered.
- **AC5.** dispatch-profile:
  - `--agent` on new: undeclared → exit 2;
  - resume without `--agent` evaluates the anchor's specialist definition, with no false `replacement-required`;
  - `--agent` ≠ anchor → exit 2;
  - `installed` carries definition and hash;
  - output is byte-identical without a project agent.
- **AC6.** The 3.4 recorder rules on new and replacement events:
  - resume inherits; an equal restatement is accepted; a different value is refused;
  - a skill path missing from the prompt is refused;
  - the fail-closed path without `repository` is covered.
- **AC8.** `routing.recorded` reproduces agent and skills after `runtime resume`, and for a follow-up. A definition or skill edited after dispatch shows in `drift`, and a resume is still accepted.
- **AC9.** Views and report as in 3.4. Historical fixtures and the PR #16 records render byte-identically.
- **AC11.** Replay per section 8.

New:
- **AC14.** Stored shape: records written without the new fields are byte-identical to what the current runtime writes (M8).
- **AC15.** A batch containing `agent`/`skills` dispatches is recorded; an exact retry gives `already-recorded` and an interrupted prefix gives `completed-retry` (m3).
- **AC16.** A profile-driven replacement that also changes the agent records the generated reason verbatim; other text is refused (m2).
- **AC17.** Hook: a specialist declared in exactly one role gets the role's recorded `configured_*`; a specialist with several roles, or undeclared, keeps null plus the note (M3).
- **AC18.** `installedProfiles` output is byte-identical with the shared parser; block-scalar descriptions parse; malformed frontmatter fails closed.
- **AC19.** B's result contains its shared-defaults search report: every pinned hash or label found, and whether historical-resume re-resolves. No historical fixture is edited.
- **AC20.** USER_WORKFLOWS states:
  - root-only discovery of `.claude/skills` and `.claude/agents` (m5);
  - that "path and purpose only" is not enforced (m4);
  - the older-runtime failure mode (M8).

## 5. Code map (changed and added rows)

| File | Owner |
| --- | --- |
| `tools/workflow/frontmatter.mjs` (new) | A1 |
| `tools/workflow/routing.mjs` (new): `scanSkills(root, git)`, `inspectAgentDefinition(root, name, git)`, `inspectSkill(root, name, git)`, `rankSpecialists({specialists, role, tags, inspect, evaluate})`, `routingMain(args, deps)`, `repositoryDeps(root, git)` | A1 |
| `tools/workflow/project-context.mjs` (`installedProfiles`/`frontmatter` only) | A1 |
| `tools/workflow/dispatch-profile.mjs` | A1 |
| `tools/workflow/plugin-runtime.mjs`: routing consumer, deps `inspectAgent`/`scanSkills`, `--agent` wiring (A1); record `repository` deps and `captureHook` specialist mapping (A2) | A1, then A2 |
| `scripts/plugin-package.mjs` `runtimeFiles` (+ `package.json` files list if explicit): `frontmatter.mjs`, `routing.mjs` | A1 |
| `tools/workflow/task-record.mjs` | A2 |
| `tools/workflow/audit-report.mjs` | A2 |
| `tools/workflow/config-loader.mjs`, `project-config.v2.schema.json`, `config-defaults.v1.json` | B |
| `scripts/test-shards.mjs`, new tests and fixtures | W-tests |

## 6. Ownership (replaces 6; all file sets disjoint)

**Scheduling.** A1, B and W-tests run concurrently: 3 active agents, 2 implementers. A2 is a resume of W-impl-runtime, dispatched only after A1 and B have joined, behind a checkpoint, so A2 sees the new defaults.

**A1 (W-impl-runtime, first dispatch).**
- Files:
  - `frontmatter.mjs` (new) and `routing.mjs` (new);
  - `project-context.mjs` (the `installedProfiles`/`frontmatter` region only);
  - `dispatch-profile.mjs`;
  - `plugin-runtime.mjs` (routing command, consumer deps, dispatch-profile `--agent`);
  - `scripts/plugin-package.mjs` and `package.json` (files list only, if explicit).
- Exposes 3.3 and 3.6. It reads `workerState().workers[id].anchor.agent`, defaulting to null when absent, so it works before A2.
- Existing tests it fixes and lists: `tests/dispatch-profile.test.mjs`, `tests/package.test.mjs`, `tests/plugin-install.test.mjs`, and any others its change breaks.
- Scoped command: `node --test tests/dispatch-profile.test.mjs tests/package.test.mjs tests/plugin-install.test.mjs tests/config-runtime.test.mjs`, plus `tests/routing-skills.test.mjs` and `tests/routing-agents.test.mjs` once delivered.

**A2 (same worker, resumed).**
- Files: `task-record.mjs`, `audit-report.mjs`, `plugin-runtime.mjs` (record `repository` deps, `captureHook`).
- Exposes 3.4.
- Existing tests it fixes and lists: `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs`, `tests/batch-record.test.mjs`, `tests/route-record.test.mjs`, `tests/historical-resume.test.mjs`, `tools/workflow/agent-audit.test.mjs`, and `tests/dispatch-profile.test.mjs` for failures caused by B's default change (same worker's file).
- Scoped command: `node --test tests/profile-record.test.mjs tests/profile-report.test.mjs tests/batch-record.test.mjs tests/route-record.test.mjs tests/historical-resume.test.mjs tests/dispatch-profile.test.mjs tools/workflow/agent-audit.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs`.

**B (W-impl-config-docs).**
- Files:
  - `tools/workflow/config-loader.mjs`, `docs/workflow-config/project-config.v2.schema.json`, `tools/workflow/config-defaults.v1.json`;
  - `plugin/agents/test-writer.md`, `implementer.md`, `code-reviewer.md`, `docs-updater.md`;
  - `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`;
  - `plugin/skills/{task,bug,follow-up,test}/SKILL.md`;
  - `docs/WORKFLOW_CONFIG_CONTRACT.md` (§17), `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md`, `docs/USER_WORKFLOWS.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`.
- B writes the docs against the 3.3 and 3.4 shapes. The verify-wave docs updater is a read-only drafter of corrections.
- Before editing `config-defaults.v1.json`, B searches and reports:
  - the current file's `sourceHash`, the label `shared:` and the `shared_defaults` key, across `tests/**` (fixtures included) and `tools/workflow/*.test.mjs`;
  - `effort.{0,6}high` near `test-writer`;
  - whether `tests/historical-resume.test.mjs` / `tests/fixtures/historical-resume` re-resolve against current defaults;
  - `tools/workflow/validate.mjs` for a pinned test-writer effort.
- If the change would require editing `tests/fixtures/historical-resume/**` or any immutable fixture, B stops and reports through a checkpoint; it does not rewrite the fixture.
- Existing tests it fixes and lists: `tests/config-loader.test.mjs`, `tests/config-contract.test.mjs`, `tests/config-v2.test.mjs`, `tests/validator-profiles.test.mjs`, `tests/legacy-capture.test.mjs`, `tests/plugin.test.mjs`, `tests/step5-fixtures.mjs`, `tests/kordrun-fixtures.mjs`. Default-caused failures in A-owned files are left to A2.
- Scoped command: `node --test tests/config-loader.test.mjs tests/config-contract.test.mjs tests/config-v2.test.mjs tests/validator-profiles.test.mjs tests/legacy-capture.test.mjs tests/plugin.test.mjs`, plus `tests/config-specialists.test.mjs` once delivered.

**W-tests.**
- Files:
  - `tests/routing-fixtures.mjs`: temporary git repositories with root `.claude/skills/{translate,copywriting,release-notes(manual-only),broken}` and `.claude/agents/{android-ui,ui-reviewer,no-maxturns}`, and v2 configurations with and without `specialists`;
  - `tests/fixtures/capture-routing-replay.mjs` (generator);
  - `tests/fixtures/routing-replay/work-items.json` and `tests/fixtures/routing-replay/source.json`;
  - `tests/routing-skills.test.mjs` (AC1, AC2, AC18);
  - `tests/config-specialists.test.mjs` (AC3);
  - `tests/routing-agents.test.mjs` (AC4, AC5, AC7);
  - `tests/routing-record.test.mjs` (AC6, AC8, AC9, AC14–17);
  - `tests/test-writer-routing.test.mjs` (AC10);
  - `tests/routing-replay.test.mjs` (AC11);
  - `scripts/test-shards.mjs` (add the six files, with estimated timings marked `'estimated'`).
- It starts immediately on this revision: fixtures, replay capture, and tests written against the 3.3, 3.4 and 3.6 shapes.
- When it runs what:
  - routing, agent and parser tests after A1 joins;
  - config-specialists after B joins;
  - record, view, report, hook and replay tests after A2 joins;
  - never `npm run check`.
- Scoped command: `node --test tests/routing-skills.test.mjs tests/config-specialists.test.mjs tests/routing-agents.test.mjs tests/routing-record.test.mjs tests/test-writer-routing.test.mjs tests/routing-replay.test.mjs`.

### 7a. Full check (adds to 7)

After all writers join: freeze writes, capture `runtime fingerprint --manifest`, then one check runner runs `npm run check`.

## 8. Replay design (replaces 8; M4, M5)

**Capture.** W-tests runs `tests/fixtures/capture-routing-replay.mjs` once. It reads `docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping` through `readTaskRecords` (hash-verified, writes nothing there) and writes:
- `work-items.json`: per dispatch `{dispatch_id, worker_id, role, mode, phase, snapshot, scope, check_runner, classification: "field"|"table"}`, plus the source task's recorded routes and workflow;
- `source.json`: `{task_id, record_count, records: [{sequence, file_sha256}], dispatch_count, per_role}`.

Where `phase`/`snapshot` do not decide `check_runner`, an explicit table keyed by dispatch ID in the generator is used, and it is committed. The fixture records the actual dispatch count, whether or not it is 36. The test reads only the fixture.

**Harness.** The bookkeeping-replay counter pattern: a temporary repository, the real runtime, and a v2 fixture configuration whose single check command is a trivial node script.

- **Before:** replay the work items as recorded. Where a scope's route is lightweight, the test asserts the recorder refuses each pattern the rules forbid: a test writer in a lightweight feature, a second implementer identity, a resume that changes skills. These are counted as "refused by new rules".
- **After:** each outcome comes from a runtime decision, not a script:
  - `runtime routing` gives agent and skills (fixture specialists and skills tagged from the work items' roles);
  - dispatch-profile gives `resume` or `replacement-required` for repairs, so the same worker is reused;
  - a refused test-writer item becomes the implementer's resume;
  - each check-running item becomes a `verify run`; a repeat on an unchanged fingerprint must return `already-verified` with 0 command executions.

**Measured (counts only):**
- worker dispatches total and per logical role;
- distinct identities per role;
- test-writer dispatches;
- check-running dispatches;
- verify invocations;
- command executions;
- repeated executions on an unchanged fingerprint;
- recorder refusals;
- record calls.

**Output.** Printed as "structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)". The coordinator saves the check runner's output as this task's `evidence/NNN-routing-replay.md`, with the fingerprint. Tokens are reported only from `runtime report` for this task, if captured.

## Open items for the coordinator

- No questions remain.
- Turn budget: A2's scope (task-record.mjs, audit-report.mjs, hook) is the largest. If it returns partial, resume the same worker; do not split the files.
