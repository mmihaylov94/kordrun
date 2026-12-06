# Delta revision 3 to the final plan (`agents/006-planner-finalize-result.md`)

The settled plan is the 006 plan with this delta applied. Each item below replaces or adds text in one section of 006; anything not listed stays as written. The changes answer critic findings B1, M1–M5 and m1–m10, under decisions D-07 to D-14.

## §1, enforceability table: citation fix (m2)

Replace the citation in the "Model alias" row's fresh-call cell with:

> Agent `model` parameter overrides the definition: **documented** (research result `agents/001-runtime-research-result.md` :9, :15). It has not been observed live for `kordrun:` agents. O3 shows a parameter alias and effort reaching the runtime for a built-in agent that has no definition values. O4 shows they persist on resume.

The docs and the final outcome must cite it the same way.

Add to the §1 limitations:

> `via:'definition'` values are read from the installed artifact's definition file on disk. The plan treats them as installed-definition-file evidence, not as a confirmed supplied value (m3).

## §2.1: import graph (M5, D-12)

Add:

> `dispatch-profile.mjs` has **no local imports**: only `node:` built-ins, no `child_process`, no process APIs.
> - `task-record.mjs` and `project-context.mjs` import `evaluateProfile` from it.
> - `dispatch-profile.mjs` never imports `task-record.mjs`. It receives `workerState` and `readTaskRecords` through `consumer()` deps.
> - Because `plugin-runtime.mjs` imports `task-record.mjs` statically (`plugin-runtime.mjs:11-13`), the hook path now loads `dispatch-profile.mjs`. That is acceptable because it has no imports. The hook-isolation forbidden list (`tests/verification.test.mjs:701`) is unchanged and must still pass.

## §2.2: resume rules (m1, m7, m9)

Replace step 2 with:

> 2. Existing reuse rules, which also apply to **unconfigured** tasks:
>    - A worker with `runtime_id: null` cannot be resumed, because SendMessage has no target.
>    - A follow-up resume needs a known runtime ID (`task-record.mjs:223`).
>    - Reuse is refused in a reconstructed or different parent session (`:231-232`).
>
>    Any of these gives `replacement-required` with reason `runtime ID unknown; SendMessage has no target`, or the existing recorder text.

Replace step 3 with:

> 3. Anchor without `profile_evidence` → `replacement-required`. The reason names the case:
>    - Anchor recorded **before the first config-resolution record**: `D00x was dispatched before configuration was adopted (record n); the settings in effect cannot be shown to honor the profile`.
>    - Otherwise: `D00x is a legacy dispatch record without profile_evidence; the settings in effect were not recorded`.
>
>    This costs a replacement for every existing worker in in-flight configured tasks after the upgrade, and in same-session follow-ups of older configured tasks. `USER_WORKFLOWS.md` and `FOLLOW_UP.md` document that cost.

Add:

> **Anchor tracking.** `workerState` keeps each worker's anchor explicitly: the most recent `new` or `replacement` dispatch (`dispatch_id`, `sequence`, `profile_evidence`). A `resume` never moves the anchor, so `in_effect_from` stays the same across repeated resumes. Today `stateFor` keeps only the latest event per worker (`task-record.mjs:234`), so this is new state.

## §2.3: runtime command

**Unconfigured decision.** Replace the "Unconfigured task" sentence with:

> Unconfigured: `configured:false`, `agent_parameters:{}`, `profile_evidence:null`. The decision is:
> - `dispatch` for an unknown worker;
> - `resume` only when the worker is finished, its `runtime_id` is known and the step 2 reuse rules allow it;
> - otherwise `replacement-required` with the reason.

**Environment warnings (m4).** Replace the env bullet with the following warnings. All are non-blocking and are never part of `profile_evidence`:

> - `env.model-force-override`: `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` is set. It overrides both the parameter and the definition (documented, research :10, :16), so the model run may differ from the one prescribed.
> - `env.effort-override`: `CLAUDE_CODE_EFFORT_LEVEL` is set. It overrides the parameter and the definition (documented).
> - `env.subagent-model-default`: `CLAUDE_CODE_SUBAGENT_MODEL` is set. It ranks below the Agent parameter (documented), so a sent alias still wins. Its effect on a definition-supplied model is not established.
>
> Only the variable name is reported. Detection reads the runtime process environment, which is inherited from the shell Claude launched. A missing variable there does not prove it is absent from Claude's own process; the message says so.

**Deps.** Add:

> `consumer()` deps gain `readTaskRecords(taskPath, {tasksRoot})` and `workerState(records)`, both from `task-record.mjs`, and `installedProfiles: ctx.installedProfiles(agentsDirectory())`. `dispatch-profile.mjs` exports `dispatchProfileMain(args, deps)`, which returns `{output, exitCode}` like `verifyMain`.

**Settled interface: `workerState(records)`.** Exported by `task-record.mjs`:

```
{ workers: { "<worker_id>": { role, runtime_id, active, outcome, runtime_session_id,
               anchor: { dispatch_id, sequence, profile_evidence|null, legacy_profile|null } } },
  reuse_context: { follow_up_id|null, session_id|null, context_mode|null },
  config_records: [<sequence>...], latest_config_record: <sequence>|null }
```

## §2.4: where each check runs (M3, D-10)

Replace the "Validation in input mode" and "Validation in stored mode" paragraphs with:

> **`normalize`** (no record context; input and stored mode) validates shape only:
> - the fragment schema;
> - `role` equals the dispatch role without `kordrun:`;
> - `profile_evidence` is not allowed on non-`kordrun:` roles;
> - `profile_evidence` and `profile` are mutually exclusive;
> - for `mode: resume`: `requested: null` and non-null `in_effect_from` and `in_effect`;
> - for other modes: non-null `requested` and null `in_effect_from` and `in_effect`.
>
> **`stateFor`** (every replay: `readRecords` :315, `recordTask` :458, `--render`, report reads) checks structure only and never requires `profile_evidence`:
> - For a dispatch that carries `profile_evidence`, `config_record` must equal the latest config-resolution sequence before it, and a resume's `in_effect_from` must equal the worker's tracked anchor.
> - A legacy `profile` dispatch after a config-resolution record stays valid.
>
> **`recordTask`**, on the **new event only**, after `normalize` (`task-record.mjs:453`) and before the `stateFor` replay:
> - If the task has config-resolution records and the role is `kordrun:<one of 7>`, `profile_evidence` is required, and so is the `installedProfiles` option. Without it: "record configured-task dispatches through the plugin runtime".
> - The recorder recomputes with `evaluateProfile`, using:
>   - `resolutionEvidence` of the latest config-resolution record;
>   - `workerState(records)`, for the anchor and reuse context;
>   - `installedProfiles`.
> - It rejects the event when:
>   - the role is blocked;
>   - the supplied fragment is not deep-equal to the recomputed one;
>   - `mode` does not match the decision. A `replacement` is accepted with the fresh fragment whenever the decision is not `blocked`.
> - `profile_evidence` on a task without config-resolution records is rejected.
>
> Historical records are never subject to the requirement or the recomputation.

Add to the ledger labelling (M1, m3, D-08):

> The ledger keeps its header caveat that the act of sending is coordinator-reported (`task-record.mjs:379`), and adds: "hook-observed sent values are in the report". The dispatch detail format is:
>
> `config r<n> · to send (runtime-computed): model opus, effort xhigh · installed definition file: maxTurns 30[, model <id>] · <warnings> · <in effect from Dxxx | replacement reason>`
>
> A resume reads `nothing sent (resume); in effect from Dxxx`. Legacy dispatches read `profile (coordinator-reported, legacy): …`.

## §2.5

Unchanged, except that the status strings become "to send as parameter", "installed definition file", "installed definition file; cap lower (warning)" and "blocked".

## §2.6, report: replaces the report bullet (M1, M4, m5, m8, D-11)

> **When the section appears.** `dispatches` (JSON) and "Dispatch profiles" (Markdown) are added **only when at least one dispatch in the exported scope carries `profile_evidence`**. Unconfigured and legacy exports, and their `report_id`, are byte-identical to today. Pinned report IDs (`agent-audit.test.mjs:601,719`) must keep passing unchanged.
>
> **Scope.**
> - Single-task export: all dispatches.
> - `--follow-up Fnnn`: only dispatches whose record sequence lies after that round's `start` record and before its `finish` record (or the end, if the round is open), from `readFollowUp` (`audit-report.mjs:521`). The time-window telemetry for those dispatches keeps its existing caveats.
> - `--all` and `exportSaved`: no section.
>
> **Preserved snapshots.** The preserved-snapshot return (`:543`) is left exactly as it is. `snapshotWithHistory` (`:548`) does not merge `dispatches`: the section is regenerated from the current verified records on each export, because records are cumulative and authoritative. `readSnapshot` and `aggregateSaved` accept and ignore an optional top-level `dispatches`. `savedRow` and the CSV are unchanged.
>
> **Record verification failure: degrade with a note.** If `readTaskRecords` throws, the export still writes the telemetry report, omits `dispatches`, and adds the note `dispatch profiles unavailable: task records failed verification (<first line, root-scrubbed>); run record --render to investigate`. Reasoning: the report is an observation export and previously never depended on records. Integrity is already enforced, failing closed, by `record`, `--render`, `resume` and `verify`, so losing the telemetry snapshot would add nothing. The note is deterministic, so `report_id` stays reproducible. Follow-up exports still fail as today, because `readFollowUp` needs records.
>
> **Columns per dispatch.**
> - Configured: from `profile_evidence.configured`. If the agent row's hook `configured_models`/`configured_efforts` differ, add the note "hook configured values reflect the resolution at hook time" (m8).
> - To send (runtime-computed), with via.
> - Installed definition file values.
> - Sent (hook `requested_models`/`requested_efforts`, `audit-report.mjs:140-141`).
> - Observed models.
> - Observed request effort (`api_request.observed_effort`, `agent-audit.mjs:161`, aggregated at `audit-report.mjs:145`).
> - Stop-hook effort (`:146-147`).
> - Observed requests, labelled "not proof of cap enforcement".
> - Result outcome.
>
> **Comparisons.**
> - **Sent vs prescribed**, fresh or replacement only:
>   - parameter field: `sent as prescribed`, `sent differs from prescribed`, or `not observed` when there is no PostToolUse(Agent) event;
>   - definition-supplied model: hook `requested_model` null → `consistent (nothing sent)`; non-null → `sent differs from prescribed`.
>   - A resume shows `not applicable (resume sends nothing)`.
> - **Observed vs expected model**:
>   - alias: `consistent (alias family)` when the observed ID contains `-<alias>-`, otherwise `differs`;
>   - full ID: exact equality, `matches` or `differs`;
>   - `inherit`: `not comparable (inherit)`;
>   - missing side: `not observed`.
> - **Effort**: prescribed vs observed request effort, exact. The stop-hook effort is shown, never merged with it.

## §2.7: protocol, replacing the per-dispatch bullet (M2, m4, D-09)

> Order for every `kordrun:` dispatch in configured and unconfigured tasks:
> 1. Run `dispatch-profile`.
> 2. If any `env.*` warning or `max_turns.installed-lower` warning has not yet been shown to the user in this session, raise it **before dispatching**.
> 3. Record the dispatch with `mode` and `profile_evidence` from the output. This step is the gate: the recorder recomputes.
> 4. Make the Agent call (exact `agent_parameters`) or the SendMessage (`runtime_id`, no settings) **immediately**.
>
> Failure handling:
> - Record rejected → **do not dispatch**. Rerun `dispatch-profile`; if the configuration changed, run `resume` first. If it still fails, record a checkpoint with the error.
> - Call not made, or failed before the agent started → record a `cancelled` or `failed` result for that dispatch.
> - `blocked` (exit 1) → do not record and do not dispatch. Record a checkpoint whose open item quotes the diagnostic, then report it. The remedy is a committed configuration change followed by `resume`, or a user-installed plugin update. A gate that needs the role cannot pass.
>
> Never record a dispatch after the call.

## §2.8

Add:

> Unconfigured `dispatch-profile` applies the step 2 reuse rules (above). Report output for unconfigured tasks is unchanged (D-11).

## Documentation scope additions (m6, m10, D-14)

> - **m6:** `docs/workflow-config/examples/hypothetical-notes-cli.example.json:61` sets test-writer `max_turns: 40` while the installed value is 60. Under D-01 that role would be **blocked**. `CONFIG_LOADER.md` and `USER_WORKFLOWS.md` state this as a worked consequence. The example file stays byte-identical (contract §15, "The examples are byte-identical").
> - **m9:** `USER_WORKFLOWS.md` and `plugin/docs/FOLLOW_UP.md` document the legacy-anchor replacement cost.
> - **m10:** `CLAUDE.md` and `AGENTS.md` edits are limited to the factual consumer and status sentences: `CLAUDE.md` "other consumers are unmigrated", and `AGENTS.md:50-51` "Configured model profiles … are not migrated". The coordinator applies them.
> - **D-14:** a regression test asserts that `tools/workflow/config-defaults.v1.json` `values.agents.profiles` equals the `model`/`effort`/`maxTurns` frontmatter in `plugin/agents/*.md` for all seven roles. A divergence would block every configured project.

## §4: acceptance criteria changes

**Replacements:**

- **AC7:** the requirement and recomputation run only in `recordTask`, on the new event, with the listed rejections. `normalize` checks shape only. `stateFor` checks structure only: `config_record` equals the latest preceding resolution, and `in_effect_from` equals the tracked anchor.
- **AC9:** `requested` contains only runtime-computed values to send or values from the installed definition file. Blocked or inapplicable values never appear. A resume has `requested: null` plus the anchor's `in_effect`. Ledger and report label these as runtime-computed and installed-definition-file values, distinct from hook-observed sent values and from observed values.
- **AC12:** report behaviour per revised §2.6:
  - the section appears only when `profile_evidence` exists;
  - follow-up filtering by record sequence;
  - preserved snapshots untouched;
  - degrade-with-note on record verification failure;
  - the sent/prescribed/observed comparisons, including null hook `requested_model` for a definition-supplied model, exact full-ID comparison and `inherit` "not comparable";
  - configured column from `profile_evidence.configured`, with the hook-difference note.
- **AC13:** unconfigured behaviour is unchanged: hook, summary, recorder and report (byte-identical `agents.json` and pinned `report_id`). The hook event schema is unchanged.
- **AC15:** the built artifact contains `tools/workflow/dispatch-profile.mjs`. The relocated installed artifact runs `hook`, `dispatch-profile` and `record` from an unrelated repository, using the artifact's own `agents/`.

**New criteria:**

- **AC18:** `scripts/plugin-package.mjs` `runtimeFiles` (`:11-12`) includes `dispatch-profile.mjs`. The fixed lists in `tests/plugin.test.mjs:60` and `tests/verification.test.mjs:929-939` include it. The AT-12 static guard (`:908-923`) has `'dispatch-profile.mjs': []`, meaning no local imports and no process APIs. The hook-isolation test (`:701`) still passes.
- **AC19:** `dispatch-profile.mjs` imports no local module. `workerState` and `readTaskRecords` are injected through `consumer()` deps.
- **AC20:** recording happens before the call, as a gate. A rejected record means no dispatch. A call not made gets a `cancelled` result. `blocked` means a checkpoint and no record.
- **AC21:** a configured task with a config-resolution record followed by a legacy `profile` `kordrun:` dispatch still passes `record --render`, `report` and `verify`.
- **AC22:** unconfigured `dispatch-profile` refuses `resume` without a `runtime_id` and mirrors the session and follow-up reuse rules.
- **AC23:** after resume, then resume again, `in_effect_from` names the original anchor. The legacy-anchor reason distinguishes "dispatched before configuration was adopted" from "legacy dispatch record".
- **AC24:** environment warnings name FORCE/EFFORT_LEVEL as overriding the parameter and plain SUBAGENT_MODEL as ranking below it. They are non-blocking, absent from `profile_evidence`, and raised to the user before dispatch.
- **AC25:** the D-14 test checks that shared-default profiles equal the plugin frontmatter for all seven roles. Docs state that the m6 example would be blocked, and the example file is unchanged.

## §5: ownership changes

| Owner | Change |
|---|---|
| Implementer A | Add `scripts/plugin-package.mjs` (`runtimeFiles` entry). `workerState` export and anchor tracking in `task-record.mjs`. `dispatchProfileMain` and the deps wiring in `plugin-runtime.mjs`. |
| Implementer B | Unchanged files. Adds report scope and filtering, degrade-with-note, labels and comparisons, plus the protocol order and failure handling, env-warning surfacing and legacy-cost text in `plugin/docs/*` and the skills. |
| Test writer | Add `tests/plugin.test.mjs` (fixed list :60) and `tests/verification.test.mjs` (AT-12 guard, AC14 list; hook isolation unchanged), alongside the files already assigned. Fixtures: legacy configured task (AC21), resume-after-resume (AC23), unconfigured reuse refusal (AC22), report section absent for unconfigured or legacy tasks with byte-identical `report_id`, follow-up filtering, degrade-with-note, sent/prescribed comparisons, env warnings, D-14 equality. |
| Docs drafter → coordinator | Unchanged list. `CLAUDE.md` and `AGENTS.md` limited per m10. Plus the m6, m9 and m2 citation wording. |

**Settled interfaces for parallel start** (006 §2.3 and §2.4, plus this delta):
- the dispatch-profile JSON;
- the `profile_evidence` fragment;
- the `workerState(records)` shape above;
- `evaluateProfile({role, configured, effective, installed, anchor, reuseContext})`;
- `dispatchProfileMain(args, deps)` → `{output, exitCode}`;
- `recordTask(..., { installedProfiles })`.

## §6: verification additions

Add `tests/verification.test.mjs` to the scoped test command. The relocated-artifact run must include a `hook` invocation, so a package omission (B1) is caught.

Live evidence stays limited to O1–O4, which recorded runtime behaviour and not the new code path. The parameter-over-definition override for `kordrun:` agents is documented, not live-observed (m2). The final outcome must state both points.
