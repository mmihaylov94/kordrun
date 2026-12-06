I hit the 30-turn limit before writing anything. This draft is built from the files I had already read plus the facts in your resume brief. It is read-only and I wrote no files. Anything that depends on the research result (`agents/001-runtime-research-result.md`) or on how this resume behaves is marked **provisional**.

# DRAFT plan: configuration-aware agent profiles (roadmap step 5 slice)

## 1. Goal and exclusions

**Goal.** For configured tasks, every dispatch in the task, bug and follow-up workflows uses the role's resolved profile through the controls Claude Code actually supports. Anything that can't be enforced gets a diagnostic before dispatch. Each dispatch's audit records, as separate facts:
- `configured_*`: from the verified `config-resolution` revision in use at that time.
- `requested_*`: only what was actually sent.
- `observed_*`: only what hooks or telemetry establish.

Projects without a config file behave exactly as they do today.

**What Claude Code can enforce** (my code reading plus your brief and the research result):

| Field | Fresh Agent call | Resume (SendMessage) | Only other mechanism |
|---|---|---|---|
| `model`, alias (`sonnet`, `opus`, `haiku`, `fable`) | Agent `model` parameter, which overrides the definition | Kept from the original call; cannot be changed | Plugin definition frontmatter (`plugin/agents/*.md:5`), installed once per user |
| `model`, full ID or `inherit` | Cannot be sent | Cannot be changed | Frontmatter only. A project `.claude/agents/` file cannot shadow `kordrun:<role>` because names cannot contain `:` |
| `effort` | Agent `effort` parameter, which overrides the definition | A value sent on the original call stays in effect; cannot be changed | Frontmatter. `CLAUDE_CODE_EFFORT_LEVEL` overrides both, and we can only observe it |
| `max_turns` | No parameter | No parameter | Frontmatter `maxTurns` (`plugin/agents/*.md:7`) |

**Turn-limit semantics** (to document as observed and provisional):
- One turn appears to equal one model request. You saw 30 API requests at a 30-turn limit; that is a single observation.
- At the limit the Agent returns output marked partial, and the agent can be continued with SendMessage.
- No hook payload carries a turn count or stop reason, and no SubagentStop was captured at the limit.
- Whether a resume gets a fresh budget, a cumulative one or none: **open**, pending your observation of this resume (D003).

**Exclusions:**
- Persisting user-instruction overrides, including task-level profile overrides (`applied_overrides` stays launch-argument only, contract §15 at `docs/WORKFLOW_CONFIG_CONTRACT.md:340`).
- Validator (`validate.mjs`) and legacy `start-task.mjs` migration.
- Dayflow template activation.
- PostgreSQL.
- Changes to the collector or store event schema (`sanitizeEvent` allowlist, `agent-audit.mjs:180-184`), and any global or service installation.
- Generating or installing per-project agent definitions.
- Changing installed plugin frontmatter values.

## 2. Design

### (a) New read-only runtime command: `dispatch-profile`

Usage: `dispatch-profile <task-dir> --role <role> [--worker <id>] [--mode new|resume|replacement]`

- New module `tools/workflow/dispatch-profile.mjs`. It is dynamically imported from `consumer()` like `verify` (`plugin-runtime.mjs:510-531`), so the hook path never loads it.
- It uses `taskConfiguration()` (`plugin-runtime.mjs:287-314`).
  - `state: 'changed-unresolved'` → precondition `config-changed-unresolved`, exit 3: "run runtime resume first".
  - Other preconditions keep the existing F7 codes: 0 ok, 2 usage, 3 precondition.
- Inputs:
  - `configured`: `latest.resolution.configured_profiles[role]` (`config-loader.mjs:1388`).
  - `effective`: `resolution.effective.profiles.effective[role]`.
  - `installed`: `installedProfiles(agentsDirectory())` (`project-context.mjs:299-309`).
- Classification per field:
  - **model**: an alias in `SENDABLE_MODEL_ALIASES = ['sonnet','opus','haiku','fable']` (one documented constant, provisional) → `enforcement: 'parameter'`, put into `send.model`. Anything else → `'definition-only'`. If it differs from the installed value, status `not applied; installed value used` plus a diagnostic; if equal, status `installed definition`.
  - **effort**: one of the five levels → `'parameter'`, put into `send.effort`.
  - **max_turns**: always `'definition-only'`. Equal to installed → `enforced by installed definition (maxTurns N)`. Different → `not applied; installed cap N used` plus a diagnostic that includes the documented limit semantics.
- **Send policy** (decision, open to critic challenge): configured tasks always send the sendable effective values, even when they equal the installed ones. The configuration then controls the dispatch rather than matching it by coincidence, and `requested_*` reflects real parameters.
- Environment diagnostics: if `CLAUDE_CODE_EFFORT_LEVEL` or `CLAUDE_CODE_SUBAGENT_MODEL*` is set in the runtime's environment, warn `environment override present; requested value may not be the value run`. Report the variable name only.
- Output JSON (`kind: 'kordrun-dispatch-profile'`):
  - `configured` (boolean), `role`
  - `config_record: {sequence, resolution_path, evidence_sha256}`
  - `configured_profile`, `effective_profile`, `installed_profile`
  - `fields[]`: `{field, value, enforcement, status}`
  - `send`: the exact Agent parameters
  - `diagnostics[]`
  - `resume` (see b)
  - `record_fragment`: the `profile_evidence` object for the dispatch input (see c), so the coordinator copies it instead of reconstructing it.
- Unconfigured task: `{configured:false, send:{}, record_fragment:null, diagnostics:[]}`. Today's behaviour is unchanged.

### (b) Deciding between resume and replacement

With `--worker`, the runtime reads the task records (`readTaskRecords`, verified), finds the worker's most recent `new`/`replacement` dispatch (the "fresh anchor"), and takes the settings in effect from it:
- the anchor's `profile_evidence.requested` if present;
- otherwise, for legacy records, `unknown (legacy record)`.

Decision:
- `resume` when every sendable field in the current `send` equals what was in effect at the anchor (sent vs sent, or absent vs absent), or when the only differences are in definition-only fields. Those cannot change through any route, so reuse is preserved.
- `replacement-required` when a sendable field differs. The reason is generated, e.g. `profile changed since D004 (config record 3→5): effort high→xhigh; resume cannot change settings`.
- A legacy anchor whose settings are unknown gives `resume` with a note `settings in effect unknown (legacy record)`. It never forces a replacement.

A profile-driven replacement does not reset repair-round counts; this is stated in the protocol. The final policy depends on Q3.

### (c) Recorder schema: additive, backward compatible

The `dispatch` input gains an optional `profile_evidence` (`task-record.mjs:105-117`):
```
{ config_record: <sequence>|null, role_key: "<role>",
  configured: {model, effort, max_turns}|null,
  requested: {model|null, effort|null},          // only values actually sent
  installed: {model, effort, max_turns},
  not_applied: [{field, value, reason}],
  in_effect_from: "<dispatch_id>"|null }          // resume: the fresh anchor
```

Recorder checks (`normalize` and `stateFor`):
- `config_record` must be the latest `config-resolution` record at the time of recording.
- `configured` must equal that record's verified evidence `configured_profiles[role_key]` (read via the existing `resolutionEvidence`, `task-record.mjs:319`).
- `role_key` must match `role` without the `kordrun:` prefix.
- `mode: resume` requires `requested` to be `{null, null}` and requires `in_effect_from` to name the worker's anchor.
- When `profile_evidence` is present, `profile` must equal `requested`. This fixes the current ambiguity: today D002 recorded `{opus, high}` although nothing was sent (`records/000002.json:12-15`).
- `profile_evidence` is not allowed on tasks without `config-resolution` records.

Historical records without `profile_evidence` stay valid and render as `profile (coordinator-reported, legacy)`. No backfill, and `schema_version` stays at 1. A later config change cannot relabel earlier dispatches, because each one stores its own record sequence.

### (d) Hook and report

- **Hook:** no event-schema change. `requested_*` from `tool_input`, `observed_model` from `resolvedModel` and `observed_effort` from SubagentStop `effort.level` keep working as they do (`agent-audit.mjs:99-114`). `configured_*` keeps coming from `recordedProfile` (`plugin-runtime.mjs:445-450`). No turn or stop-reason fields are invented.
- **Report:** `audit-report.mjs` gains a `dispatches` section in `agents.json` and `summary.md`. It reads verified task records and joins each dispatch to agent rows by runtime ID (from the dispatch, or from its result). Per dispatch it shows:
  - mode and role;
  - the config record;
  - configured m/e/t, requested m/e, installed cap;
  - observed models, observed request effort (OTLP) and stop-hook effort as separate columns;
  - observed API requests, labelled "observed requests, not proof of cap enforcement";
  - the result outcome (partial is shown as reported, not as "cap reached").
- **Comparisons**, only with evidence:
  - effort: `requested` vs `observed request effort`, exact match;
  - model: an alias vs a runtime ID is `consistent (alias family)` when the observed ID contains `-<alias>-`, otherwise `differs`; a missing side is `not observed`.
- Resumes share one runtime agent row. The report says so ("observations are per runtime agent and shared across its resumes") and does not split by time.
- CSV columns and `savedRow` (`audit-report.mjs:561-608`) stay unchanged. The new section is optional when reading older snapshots. Provisional and partial-capture notes (`audit-report.mjs:225-234`) are kept.

### (e) Views

The `views()` ledger detail (`task-record.mjs:383`) appends, for example:
- `config r3 · requested model opus, effort xhigh · installed cap 30 · not applied: max_turns 12`
- for a resume: `in effect from D004 (resume sends no settings)`
- for a replacement: its reason.

The status worker table gains a "Settings in effect" column, with `legacy: coordinator-reported` for old records. The ledger header keeps its "coordinator-reported" caveat, narrowed to legacy profiles. **Risk:** `workflow.test.mjs` must pass unchanged, so the implementer checks that it asserts no exact dispatch ledger text before changing formats.

### (f) Protocol and skill text

- **`plugin/docs/WORKFLOW.md:111-115`:** replace "Dispatch with the installed profile" with: before each Agent call or resume in a configured task, run `dispatch-profile`; pass exactly `send` (nothing on SendMessage); record the dispatch with `record_fragment`; on `replacement-required`, follow the resolved Q3 policy; bring `not applied` diagnostics to the user at clarification. Add a turn-limit paragraph.
- **`plugin/docs/AUDIT.md:30-54`:** the new schema and legacy semantics.
- **`plugin/docs/FOLLOW_UP.md:37-42`:** the same, applied to reuse.
- **Skills:** `plugin/skills/task/SKILL.md:26-28`, `plugin/skills/bug/SKILL.md:27`, `plugin/skills/follow-up/SKILL.md:20-22`.
- **`project-context.mjs` `summary()`** (`:332-340`): sendable fields get the status `sent at dispatch (Agent parameter)`; others keep `not applied; installed value used`.

### (g) Unconfigured projects

No summary change, no `send`, no `profile_evidence`. Hook `configured_*` still comes from the installed frontmatter (`plugin-runtime.mjs:471-475`), and existing tests pass unchanged.

## 3. Material questions for the user

1. **`max_turns` that differs from the installed `maxTurns`** (higher or lower) cannot be enforced.
   - (a) Non-blocking diagnostic before dispatch; the installed cap is used and recorded as not applied. **Recommended.**
   - (b) Block dispatch for that role until the config equals the installed value.
   - (c) Generate project agent definitions. Not possible for the `kordrun:` names, and it would write into the project; out of scope.
2. **A full model ID (or `inherit`) in the config** cannot be sent.
   - (a) Non-blocking diagnostic; the installed model is used and the observed model is compared. **Recommended.**
   - (b) Blocking error.
   - (c) Map the ID to an alias. Rejected: it fabricates precision.
3. **A sendable profile change on a worker that would be resumed.**
   - (a) Replace it automatically with the recorded reason, keeping identities distinct. **Recommended.**
   - (b) Keep reusing it with the old settings and record "change not applied to this worker".
   - (c) Ask the user each time.
4. **Send policy** (lower stakes). Always send the sendable effective values for configured tasks (**recommended**), or send only values that differ from the installed definition.

## 4. Acceptance criteria

1. For a configured task, `dispatch-profile` returns the `configured`/`effective`/`installed` profiles, field classifications, exact `send`, diagnostics and `config_record` (sequence and evidence hash) per role. Different roles give different results.
2. Alias models and efforts go into `send`. Full IDs and differing `max_turns` produce a diagnostic and status `not applied`, per Q1 and Q2.
3. A changed-unresolved configuration gives exit 3, `config-changed-unresolved`. An unconfigured task returns `configured:false` with an empty `send`.
4. Resume decisions: an unchanged profile gives `resume`; a changed sendable field gives `replacement-required` with a reason; changes in definition-only fields only give `resume`; a legacy anchor gives `resume` with an "unknown" note.
5. The recorder accepts `profile_evidence` and rejects:
   - a stale or non-latest config record;
   - a `configured` that doesn't match the verified evidence;
   - requested values on a resume;
   - a wrong `in_effect_from`;
   - `profile` ≠ `requested`;
   - `profile_evidence` on an unconfigured task.

   Historical records, including old `profile: {model, effort}`, still read and render.
6. A dispatch recorded before a config change keeps its original config record after resume appends a new one.
7. The ledger and status show configured, requested and installed values, not-applied fields, the resume anchor and the replacement reason per dispatch. Legacy dispatches are labelled coordinator-reported.
8. The report's `dispatches` section shows observed values separately: model, request effort, stop-hook effort, requests vs cap. Missing values show as "not observed". Differences are flagged only under the stated comparison rules. Provisional and partial warnings are kept. Older saved snapshots still load, and CSV is unchanged.
9. The summary statuses distinguish sent parameters from not-applied values. Hook output is unchanged for unconfigured tasks and keeps the current semantics for configured ones.
10. Protocol and skill text tell the coordinator to use `dispatch-profile` for task, bug and follow-up dispatches and document the turn-limit semantics, including the resume budget as observed or open.
11. The relocated installed artifact runs `dispatch-profile` from an unrelated repository.
12. The contract (§10, §13, §15), `CONFIG_LOADER.md`, `USER_WORKFLOWS.md`, the roadmap, README, `AGENTS.md` and `CLAUDE.md` describe the delivered behaviour consistently.
13. `npm run check` passes, and the Linux and Windows required checks pass on the final PR head.

## 5. Code map and ownership

| Owner | Files (disjoint) |
|---|---|
| Implementer A (runtime and recorder) | new `tools/workflow/dispatch-profile.mjs`; `tools/workflow/plugin-runtime.mjs` (command wiring and help); `tools/workflow/project-context.mjs` (summary statuses, alias constant); `tools/workflow/task-record.mjs` (schema, validation, views) |
| Implementer B (report and protocol) | `tools/workflow/audit-report.mjs`; `plugin/docs/WORKFLOW.md`, `AUDIT.md`, `FOLLOW_UP.md`; `plugin/skills/{task,bug,follow-up}/SKILL.md` |
| Test writer | new `tests/dispatch-profile.test.mjs`; `tests/config-runtime.test.mjs` (RT-24 expectations, relocated artifact case); a new or existing report test file (`tools/workflow/agent-audit.test.mjs`, report section); `package.json` (`test` script entry only) |
| Docs drafter (read-only), applied by the coordinator | `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/CONFIG_LOADER.md`, `docs/USER_WORKFLOWS.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `plugin/README.md` |

**Interfaces to settle before parallel work:** the `dispatch-profile` output shape and the `profile_evidence` schema (sections a and c). B and the test writer code against them.

## 6. Verification plan

**Scoped tests during repairs:**
```
node --test tests/dispatch-profile.test.mjs tests/config-runtime.test.mjs tests/plugin.test.mjs tests/outcome-record.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/workflow.test.mjs
```

**Fixture coverage:** roles with different settings, unconfigured project, unsupported values (full ID, differing `max_turns`), fresh vs resumed vs replacement dispatches, profile changed between config records, missing telemetry, observed values differing from requested, legacy records, relocated artifact (`installed(p)` pattern, `tests/config-runtime.test.mjs:954-962`). Then `npm run check` once on stable content, followed by the Linux and Windows CI checks on the PR head.

**Live Claude verification**, reported separately from fixtures and limited to what is actually observed:
- A fresh dispatch in this task's own session with explicit `effort` and model alias parameters, checking hook `requested_*` against observed `resolvedModel` and `effort.level`.
- The resume-budget observation from D003.
- Nothing about `max_turns` enforcement beyond what is observed.

**Remaining uncertainty:** the alias list and resume-budget behaviour are provisional until you confirm them. Q1 to Q4 need your answers before finalization.
