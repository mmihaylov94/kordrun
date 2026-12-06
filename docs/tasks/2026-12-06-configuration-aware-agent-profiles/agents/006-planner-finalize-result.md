# Final plan: configuration-aware agent profiles (roadmap step 5 slice)

This finalizes the draft in `agents/003-planner-resume-result.md`. It folds in the user's decisions D-01 to D-04 and the live evidence in `evidence/001-live-runtime-probes.md` (O1–O4).

## 1. Goal and exclusions

**Goal.** In configured tasks, every `kordrun:<role>` dispatch in the task, bug and follow-up workflows uses the role's resolved profile, but only through controls Claude Code actually supports.
- A role whose profile cannot be honored is **blocked before dispatch**, with a diagnostic.
- The audit records, per dispatch:
  - `configured_*`: from the verified config-resolution revision in use.
  - `requested_*`: what was sent as a parameter or supplied by the installed definition, with the mechanism named.
  - `observed_*`: only what hooks or telemetry establish.
- Unconfigured projects behave exactly as today.

**What the runtime supports.** Evidence: the tool schemas; the research result in `agents/001-runtime-research-result.md`; live observations O1–O4.

| Field | Fresh Agent call | Resume (SendMessage, no parameters) |
|---|---|---|
| Model alias (`sonnet`, `opus`, `haiku`, `fable`) | Agent `model` parameter, which overrides the definition (O3) | Persists from the original call (O4); cannot be changed |
| Full model ID or `inherit` | Cannot be sent. Only definition frontmatter supplies it | Cannot be changed |
| `effort` | Agent `effort` parameter (O3) | Persists (O4); cannot be changed |
| `max_turns` | Only the definition's `maxTurns` | Each resume is a new run under the same ID. Turns are not cumulative: the run went past 30 total requests (O2). A full fresh budget was not exercised |

**Turn-limit semantics.** These are observed, from one sample, and will be documented as such:
- One turn corresponds to one model request (O1: 30 requests at a 30-turn cap, with 50 tool uses).
- At the cap, the Agent returns a partial result through its completion notification ("SendMessage to continue").
- No hook carries a turn count, stop reason or cap flag, and no SubagentStop was captured at the cap.
- Overrides through `CLAUDE_CODE_EFFORT_LEVEL` or `CLAUDE_CODE_SUBAGENT_MODEL*` were not observed. The runtime only warns when they are present.

**Exclusions:**
- Persisting user-instruction overrides, including task-level profile overrides.
- Migrating the validator (`validate.mjs`) or the legacy `start-task.mjs`.
- Activating Dayflow.
- PostgreSQL.
- Changes to the collector event schema (`agent-audit.mjs:180-184`, unchanged) or to the collector store.
- Installing anything globally or as a service.
- Generating or installing agent definitions.
- Changing the plugin's own frontmatter values.

**Documented limitation.** Whether the running Claude session has reloaded a changed installed plugin definition cannot be verified. The installed artifact's `agents/<role>.md` file is the evidence used.

## 2. Design

### 2.1 Pure evaluator (new `tools/workflow/dispatch-profile.mjs`)

This module imports nothing from the loader or `project-context.mjs`, so the hook path stays loader-free (`plugin-runtime.mjs:16-18`).

`evaluateProfile({ role, configured, effective, installed, anchor, reuseContext })` is deterministic: no environment and no clock. It returns `{ decision, fields, diagnostics, agent_parameters, profile_evidence, fresh_* , reason, profile_change }`.

The fresh evaluation uses the **effective** profile (the configured profile plus any recorded task caps). Today they are equal, because profile overrides are not recorded. `configured` is recorded verbatim.

**Model:**
- Effective value in `SENDABLE_MODEL_ALIASES = ['sonnet','opus','haiku','fable']`, exact and case-sensitive → `{value, via:'parameter'}`. Sent always (D-04), whatever the installed value is.
- Otherwise (a full ID or `inherit`): if `installed.model === value` exactly, it is `{value, via:'definition'}` and nothing is sent (D-02).
- Otherwise the role is **blocked**:
  - `model.not-sendable`: the message names the configured value and the installed value and lists the sendable aliases (sonnet, opus, haiku, fable).
  - For `inherit`: `model.inherit-not-declared`.

**Effort:** always `{value, via:'parameter'}`. The loader already restricts it to the five levels (`config-loader.mjs:31,255`).

**max_turns.** Let `I` be the installed value, counted as verified only when the frontmatter value matches `^[1-9]\d*$`, and `E` the effective value.
- `I === E` → `{value:I, via:'definition'}`.
- `I < E` → `{value:I, via:'definition'}`, plus warning `max_turns.installed-lower` (configured E, cap in effect I) (D-01).
- `I > E` → **blocked**, `max_turns.installed-higher`.
- `I` unverifiable or missing → **blocked**, `max_turns.unverifiable`.

**Never recorded as requested:** a blocked or inapplicable value. A blocked decision has `profile_evidence: null` and no parameters.

### 2.2 Resume, replacement and per-run cap

The **anchor** is the worker's most recent `new` or `replacement` dispatch. The **current fresh evaluation** is F.

1. If F is blocked → `blocked`. Neither resume nor replacement is allowed.
2. If the existing reuse rules forbid a resume → `replacement-required`, with the existing reason text. These rules are: a follow-up resume needs a known runtime ID, and a reconstructed or different parent session cannot reuse an agent (`task-record.mjs:223,231-232`).
3. If the anchor has no `profile_evidence` (a legacy record, or a dispatch from before the configuration was adopted) → `replacement-required`, reason `settings in effect at <anchor> not recorded; reuse cannot be shown to honor the profile`. This is a planner choice: reuse is preserved only where honoring the profile can be shown.
4. Compare the anchor's `requested` with `F.requested`, field by field, on both `value` and `via`:
   - model alias or effort changed;
   - a definition-supplied model changed;
   - the cap changed, which means the installed `maxTurns` now differs from the cap recorded at the anchor. Each resumed run uses the definition's per-run cap, and that cap must equal the anchor's cap and still be ≤ the effective value; step 1 already enforces the second part.

   Any difference → `replacement-required` (D-03). The reason is generated from `profile_change: [{field, from, to}]`, for example `profile changed since D004 (config record 3→5): effort high→xhigh; a resume cannot change settings`.
5. Otherwise → `resume`. Nothing is sent. The settings in effect are copied from the anchor.

Profile-driven replacements never reset repair-round counts (D-03).

### 2.3 Runtime command

```
dispatch-profile <task-dir> --role <role> --worker <worker-id>
```

- `--role` accepts `planner` or `kordrun:planner`; any other value is a usage error.
- Wired through `consumer()` (`plugin-runtime.mjs:510-531`) with the dependencies `taskConfiguration`, `readTaskRecords`, the exported `workerState`, and `installedProfiles(agentsDirectory())`. `agentsDirectory()` points at the running artifact's own `agents/` (`plugin-runtime.mjs:113-116`).
- A `changed-unresolved` configuration state gives exit-3 precondition `config-changed-unresolved` ("run runtime resume first"). Other preconditions keep their existing F7 codes.
- If the environment has `CLAUDE_CODE_EFFORT_LEVEL` or a `CLAUDE_CODE_SUBAGENT_MODEL*` variable set, a warning `env.override-present` is added, naming the variable only. It appears in output only and is never part of `profile_evidence`.

**Settled interface: dispatch-profile JSON (stdout):**
```
{ "kind": "kordrun-dispatch-profile", "schema": 1, "configured": true|false,
  "task": "<task-dir>", "role": "planner", "agent_type": "kordrun:planner", "worker_id": "W-x",
  "decision": "dispatch" | "resume" | "replacement-required" | "blocked",
  "mode": "new" | "resume" | "replacement" | null,          // dispatch mode to record; null when blocked
  "call": "agent" | "send-message" | null,
  "runtime_id": "<recorded id>" | null,                    // resume only
  "agent_parameters": { "model"?: "<alias>", "effort"?: "<level>" },  // exact Agent params; {} for resume/blocked/unconfigured
  "profile_evidence": <fragment> | null,                   // copy verbatim into the dispatch input
  "fresh_agent_parameters": {...} | null,                  // for a replacement made for another reason
  "fresh_profile_evidence": <fragment> | null,
  "reason": "<generated>" | null,                          // replacement-required
  "config_record": { "sequence": n, "resolution_path": "config/NNN-resolution.json", "evidence_sha256": "<hex>" } | null,
  "fields": [ { "field": "model"|"effort"|"max_turns", "configured": v, "effective": v, "installed": v|null,
                "value": v|null, "via": "parameter"|"definition"|null,
                "status": "sent as parameter" | "definition-supplied" | "definition-supplied; installed cap lower (warning)" | "blocked" } ],
  "diagnostics": [ { "code": "...", "severity": "error"|"warning", "field": "...", "message": "..." } ] }
```

- **Exit codes:** 0 for dispatch, resume or replacement-required; 1 for blocked; 2 for usage or invalid input (unknown role, a worker that holds another role, a worker with an active dispatch); 3 for a precondition.
- **Unconfigured task:** `configured:false`, `agent_parameters:{}`, `profile_evidence:null`. The decision is `resume` for an existing finished worker, otherwise `dispatch`, so today's behaviour is unchanged.

### 2.4 Recorder schema and enforcement (`task-record.mjs`)

**Settled interface: the `profile_evidence` fragment.** It is an optional key on the dispatch input, added to the allowlist at `task-record.mjs:105`.
```
{ "schema": 1, "role": "planner", "config_record": <sequence of latest config-resolution>,
  "configured": { "model", "effort", "max_turns" },            // configured_profiles[role] verbatim
  "effective":  { "model", "effort", "max_turns" },
  "installed":  { "model": str|null, "effort": str|null, "max_turns": int },
  "requested":  { "model": {"value","via":"parameter"|"definition"},
                  "effort": {"value","via":"parameter"},
                  "max_turns": {"value","via":"definition"} } | null,     // null on resume
  "in_effect_from": "<dispatch_id>" | null,                    // resume only
  "in_effect": <same shape as requested> | null,               // resume only, copied from the anchor
  "warnings": [ { "code": "max_turns.installed-lower", "configured": n, "in_effect": n } ],
  "profile_change": [ { "field", "from", "to" } ] | null }     // replacement made for a profile change
```

**Validation in input mode**, for coordinator-supplied events:
- In a task with config-resolution records, a dispatch whose role is `kordrun:<one of the 7>` **requires** `profile_evidence`.
- `profile_evidence` and the legacy `profile` key are mutually exclusive.
- `profile_evidence` is rejected on unconfigured tasks and on non-kordrun roles.
- The recorder **recomputes** the fragment with `evaluateProfile` from:
  - the latest verified config-resolution evidence (`resolutionEvidence`, `task-record.mjs:319-333`; `configured_profiles` plus `effective.profiles.effective`);
  - the worker's anchor from the records;
  - `installedProfiles`, which `plugin-runtime.mjs` passes into `record` from `agentsDirectory()` (`plugin-runtime.mjs:553`).
- It rejects the dispatch when:
  - the role is blocked;
  - `config_record` is not the latest resolution;
  - the fragment differs from the recomputed one;
  - the mode does not match the decision (for example `resume` when a replacement is required). A `replacement` is accepted with the fresh fragment.
- Without `installedProfiles`, for example when `task-record.mjs` is run directly, such a dispatch fails with: "record configured-task dispatches through the plugin runtime".
- How tests supply the installed definitions:
  - Library tests pass `recordTask(root, taskPath, input, { tasksRoot, installedProfiles })`.
  - Integration tests edit `agents/<role>.md` in a relocated artifact copy.
  - There is no environment-variable injection.

**Validation in stored mode:** shape only, and `config_record` must name an earlier config-resolution record. There is no recomputation, because installed definitions legitimately change later. Historical records, including legacy `profile: {model, effort}` (D002–D005 of this task, explained by D-06), stay valid and are never rewritten.

`task-record.mjs` exports `workerState(records)`, which returns the worker map, the anchor and the reuse context through the existing `stateFor`, for use by `dispatch-profile.mjs`.

### 2.5 Pre-dispatch visibility (`project-context.mjs`)

- `installedProfiles` (`project-context.mjs:299-309`) parses the frontmatter block only. It returns `max_turns` as an integer, or null when unverifiable, with the raw text kept in `max_turns_raw`.
- `summary().profiles` (`:332-340`) changes from the "not applied; installed value used" list to a per-role object, built with `evaluateProfile` (fresh evaluation):
  `{ "<role>": { "decision": "dispatch"|"blocked", "fields": { model|effort|max_turns: {configured, installed, value, via, status} }, "diagnostics": [...] } }`
  plus `blocked_roles: []`.
- A blocked role does not fail start or resume.
- Unconfigured tasks print no `configuration` summary change (`plugin-runtime.mjs:408-411`).

### 2.6 Hook and report

- **Hook:** unchanged. `requested_*` comes from the Agent `tool_input`, `observed_model` from `resolvedModel`, and `observed_effort` from SubagentStop `effort.level` (`agent-audit.mjs:99-114`). `configured_*` comes from `recordedProfile` (`plugin-runtime.mjs:445-450`).
- **Report** (`audit-report.mjs`): adds an optional top-level `dispatches` array to `agents.json` and a "Dispatch profiles" section to `summary.md`. These appear for single-task exports only, built from verified `readTaskRecords`.
  - Joins happen by runtime ID: from the dispatch, else from its result.
  - Columns:
    - dispatch, worker, mode, role;
    - config record;
    - configured m/e/t;
    - requested m/e/t with via (resume shows "nothing sent; in effect from Dxxx");
    - warnings and replacement reason;
    - observed models (`observed_model` plus `models_used`);
    - observed request effort, from the OTLP `api_request` `observed_effort` (`agent-audit.mjs:161`), already aggregated as `observed_request_efforts` (`audit-report.mjs:145`);
    - stop-hook effort (`stop_hook_effort_settings`, `:146-147`), kept separate;
    - observed requests (`api_request_count`), labelled "observed requests; not proof of cap enforcement";
    - result outcome ("partial (reported); cap reach not established by hooks").
  - Comparisons are shown only where both sides exist:
    - effort: exact;
    - model: an alias against a runtime ID is `consistent (alias family)` when the ID contains `-<alias>-`, otherwise `differs`;
    - a missing side is `not observed`.
  - Resumes share one runtime row; the report notes this and does not split by time.
  - `savedRow` and the CSV columns are unchanged (`:561-608`, `:266-279`). Older snapshots without `dispatches` still load. Provisional and partial notes are kept.
- **Ledger and status** (`task-record.mjs:383`, `:416-417`):
  - The dispatch detail appends `config r<n> · model opus (parameter) · effort xhigh (parameter) · cap 30 (definition)`, plus warnings, `in effect from Dxxx` and the replacement reason.
  - The worker table gains "Settings in effect".
  - Legacy dispatches render as `profile (coordinator-reported, legacy): …`.
  - `workflow.test.mjs` must pass unchanged. A checks its assertions before changing the format.

### 2.7 Protocol and skills

These go in `plugin/docs/WORKFLOW.md:111-115,155-158`, `AUDIT.md:30-54`, `FOLLOW_UP.md:37-42`, `plugin/skills/task/SKILL.md:26-28`, `bug/SKILL.md:27` and `follow-up/SKILL.md:20-22`.

- Read `configuration.profiles` at start and resume. Bring blocked roles and lower-cap warnings to the user at clarification.
- Before **every** `kordrun:` Agent call or SendMessage resume in a configured task, run `dispatch-profile`:
  - `dispatch` or `replacement-required`: call Agent with exactly `agent_parameters`, and record the dispatch with `mode` and `profile_evidence` (a replacement records `reason`).
  - `resume`: call SendMessage to `runtime_id` with no settings, and record mode `resume` with `profile_evidence`.
  - `blocked`: do not dispatch. Record a checkpoint whose open item quotes the diagnostic, and report it. The remedy is a committed configuration change followed by `resume`, or a user-installed plugin update. A gate that needs the blocked role cannot pass.
- Document the turn-limit semantics and the session-reload limitation. A capped partial result is recorded with outcome `partial` and continued by resume, under the rules in 2.2.

### 2.8 Unconfigured projects

`dispatch-profile` returns `configured:false`. The recorder rules, summary and hook are unchanged, and all existing tests pass unchanged.

## 3. Resolved questions

C1 → D-01, C2 → D-02, C3 → D-03, C4 → D-04, as applied above. One planner choice remains for the critic: the legacy-anchor replacement (2.2, step 3).

## 4. Acceptance criteria

1. `dispatch-profile` emits the settled JSON for each role. Roles with different configured settings produce different `agent_parameters` and `fields`.
2. A configured alias and effort are always sent as parameters on fresh and replacement dispatches (D-04).
3. A full ID or `inherit` is definition-supplied only when the installed definition matches exactly. Otherwise the role is blocked, exit 1, and the diagnostic lists sonnet, opus, haiku and fable (D-02).
4. `max_turns` behaves as follows (D-01): equal to the installed value → definition-supplied; installed lower → warning and the cap in effect is recorded; installed higher, non-integer or missing → blocked.
5. Resume and replacement decisions follow 2.2:
   - unchanged → `resume` with nothing sent and `in_effect` copied;
   - a changed alias, effort, definition-supplied model or installed cap → `replacement-required`, with a generated reason and `profile_change`;
   - a legacy anchor → `replacement-required`;
   - the existing session and runtime-ID reuse rules are mirrored;
   - blocked takes precedence.
6. A changed-unresolved configuration gives exit 3 (`config-changed-unresolved`). An unconfigured task gives `configured:false` and empty parameters.
7. The recorder requires and recomputes `profile_evidence` for configured `kordrun:` dispatches. It rejects:
   - blocked roles;
   - a non-latest or wrong `config_record`;
   - a mismatched fragment;
   - a mode that does not match the decision;
   - `profile` together with `profile_evidence`;
   - evidence on unconfigured tasks or non-kordrun roles;
   - recording without runtime-supplied installed definitions.
8. Historical records, including legacy `profile` and this task's D002–D005, still verify and render as coordinator-reported/legacy. A dispatch keeps its original `config_record` after a later resolution is appended.
9. `requested` never contains a blocked or inapplicable value. `via` distinguishes parameter from definition. A resume records `requested: null` plus `in_effect_from`.
10. The start and resume summary shows the per-role, per-field status (sent as parameter, definition-supplied, lower-cap warning, blocked) and `blocked_roles`.
11. The ledger and status show configured, requested and via values, the cap in effect, warnings, the resume anchor and the replacement reason per dispatch.
12. The report's `dispatches` section shows observed model, request effort (`api_request.observed_effort`), stop-hook effort and observed requests separately. Missing values are "not observed". Differences are flagged only by the stated rules. CSV and older snapshots are unchanged, and provisional and partial warnings are preserved.
13. The hook event schema is unchanged. Unconfigured behaviour is unchanged.
14. Protocol and skills implement 2.7, including blocked handling, the turn-limit semantics and the reload limitation.
15. The relocated installed artifact runs `dispatch-profile` and `record` from an unrelated repository and uses the artifact's own `agents/`.
16. The contract (§10, §13, §15), `CONFIG_LOADER.md` ("Not delivered", lines 140-142), `USER_WORKFLOWS.md:126`, the roadmap (`:58`), README, `AGENTS.md:50-51`, `CLAUDE.md` and `plugin/README.md` describe the delivered behaviour and its limits consistently.
17. `npm run check` passes. The required Linux and Windows checks pass on the final PR head.

## 5. Code map and ownership

| Owner | Files (disjoint) |
|---|---|
| **Implementer A** (evaluator, runtime, recorder) | new `tools/workflow/dispatch-profile.mjs`; `tools/workflow/plugin-runtime.mjs` (command, help, passing `installedProfiles` to `record`); `tools/workflow/project-context.mjs` (`installedProfiles` hardening, `summary.profiles`); `tools/workflow/task-record.mjs` (schema, recomputation, `workerState` export, views) |
| **Implementer B** (report, protocol) | `tools/workflow/audit-report.mjs`; `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`, `plugin/docs/FOLLOW_UP.md`; `plugin/skills/task/SKILL.md`, `plugin/skills/bug/SKILL.md`, `plugin/skills/follow-up/SKILL.md` |
| **Test writer** | new `tests/dispatch-profile.test.mjs` (evaluator units plus CLI); new `tests/profile-record.test.mjs` (recorder enforcement, legacy compatibility, views); new `tests/profile-report.test.mjs`; `tests/config-runtime.test.mjs` (RT-24 expectations at `:1123-1157`, RT-25 summary at `:1198-1215`, relocated artifact case); `package.json` (test script entries only) |
| **Docs drafter** (read-only) → coordinator applies | `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/CONFIG_LOADER.md`, `docs/USER_WORKFLOWS.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `plugin/README.md` |

B and the test writer can start in parallel with A, coding against:
- the dispatch-profile JSON in 2.3;
- the `profile_evidence` fragment in 2.4;
- `evaluateProfile({role, configured, effective, installed, anchor, reuseContext})`;
- `workerState(records)`;
- the `recordTask(..., { installedProfiles })` option.

## 6. Verification plan

**Scoped tests during repairs:**
```
node --test tests/dispatch-profile.test.mjs tests/profile-record.test.mjs tests/profile-report.test.mjs tests/config-runtime.test.mjs tests/plugin.test.mjs tests/outcome-record.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/workflow.test.mjs
```

**Fixture coverage:**
- roles with different settings;
- an unconfigured project;
- each blocked case: full ID, `inherit`, cap higher, cap unverifiable;
- the lower-cap warning;
- fresh, resume and replacement dispatches;
- a changed profile and a changed installed cap between runs;
- a legacy anchor;
- missing telemetry;
- an observed model or effort that differs from the request;
- legacy records;
- the relocated artifact, using the `installed(p)` pattern (`tests/config-runtime.test.mjs:954-962`) with edited agent frontmatter.

Then one `npm run check` on stable content, and the Linux and Windows CI checks on the PR head.

**Live Claude evidence** is limited to O1–O4, which recorded runtime behaviour and not the new code. The new runtime path is covered by fixtures only, unless the user installs the new build; this plan does not install it. The final outcome must state this distinction, along with the fact that a full fresh per-run turn budget was never exercised.
