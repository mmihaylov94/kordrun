All patches below are exact old/new text. I changed nothing in the repository.

## 1. docs/WORKFLOW_CONFIG_CONTRACT.md

**1a. Status line (line 5).**

Old:
```
configured verification, delivery context and CI readiness consume it; other consumers not migrated.**
```
New:
```
configured verification, delivery context and CI readiness consume it; dispatch evaluates agent profiles; other consumers not migrated.**
```

**1b. Same paragraph (line 5).**

Old:
```
the validator profiles and the legacy start-task CLI do not read it. The imported tools
```
New:
```
its `dispatch-profile` command evaluates `agents.profiles` before each `kordrun:` dispatch (section 15); the validator profiles and the legacy start-task CLI do not read it. The imported tools
```

**1c. Section 3, after the paragraph that starts "`<role>` is one of the fixed seven" (line 85). Append:**
```

The plugin runtime's `dispatch-profile` command evaluates `model`, `effort` and `max_turns` for configured tasks (section 15). `model` and `effort` are sent as Agent parameters when sendable; `max_turns` is supplied by the installed agent definition and can be verified but not sent. A configured value that cannot be shown to apply blocks the role.
```

**1d. Section 10 (lines 198-200). Replace the three bullets.**

Old:
```
- **`configured_*`**: the resolved project and shared value before any task override. Today this is agent frontmatter (`:73`); after migration the frontmatter or plugin is generated from the same resolved value.
- **`requested_*`**: what the dispatch actually sent (`:99-100`).
- **`observed_*`**: from telemetry or hooks (`:101,114,116`); null when unknown, reported as "not observed".
```
New:
```
- **`configured_*`**: the resolved project and shared value before any task override, read from the config record the dispatch was evaluated against (the latest verified `config-resolution` record, or null). The frontmatter of the installed definition is not generated from it.
- **`requested_*`**: for the hook, what the call actually sent (`:99-100`). In `profile_evidence.requested` it is runtime-computed: the value to send as an Agent parameter (`via: parameter`) or a value supplied by the installed definition file (`via: definition`). The runtime cannot observe the call, so the report compares these values with the hook-sent ones.
- **`observed_*`**: from telemetry or hooks (`:101,114,116`); null when unknown, reported as "not observed". Environment overrides (`CLAUDE_CODE_*`) appear only here and as non-blocking warnings.
```

**1e. Section 13 progress note (line 269).**

Old:
```
Not migrated: the legacy start-task CLI, validator profiles, applying configured model, effort and `max_turns`, recording of user-instruction overrides,
```
New:
```
Configured agent profiles are consumed by dispatch (`runtime dispatch-profile`; section 15). That path is covered by fixture tests only: no run has dispatched a configured task through it. Not migrated: the legacy start-task CLI, validator profiles, recording of user-instruction overrides,
```

**1f. Section 15. Append after the last bullet ("**A-03 is deferred.**..."):**
```

Choices made when dispatch consumed agent profiles (task `2026-12-06-configuration-aware-agent-profiles`):

- **Model (D-02).** A sendable alias (`sonnet`, `opus`, `haiku`, `fable`) is sent as the Agent `model` parameter. A full model ID or `inherit` is used only when the installed definition declares exactly that value. Otherwise the role is blocked and the diagnostic lists the sendable aliases.
- **Effort (D-04).** Configured tasks always send the configured effort on fresh and replacement dispatches.
- **Cap (D-01).** `max_turns` cannot be sent. The installed definition's `maxTurns` is used only when it is a positive integer no higher than the configured cap. A lower installed cap is a warning, and the cap in effect is recorded. A higher or unverifiable one blocks the role. The cap applies per run, including each resumed run.
- **Blocking.** A blocked role gets no record and no dispatch (exit 1). Start and resume are not blocked; they list blocked roles. The remedy is a committed configuration change followed by `resume`, or an updated installed plugin.
- **Resume and replacement (D-03).** A resume sends nothing and keeps its anchor's settings. If the sendable settings (model alias, effort) or the installed cap differ from the anchor's recorded `requested`, an automatic replacement with a recorded reason is required. Identities stay distinct and repair limits are not reset. Reuse across parent sessions is refused as before.
- **Legacy anchors.** A worker whose anchor dispatch has no `profile_evidence` (recorded before this change, or before configuration was adopted) is replaced, with a reason that names the case. This costs one replacement per such worker in in-flight configured tasks after the upgrade.
- **Record before call.** The order is `dispatch-profile`, then the dispatch record, then the Agent or SendMessage call. The recorder recomputes the evidence on the new event only and rejects a blocked role, a mismatch or a wrong mode. A failed record means no dispatch.
- **Report.** `dispatches` (JSON) and "Dispatch profiles" (Markdown) appear only when at least one exported dispatch carries `profile_evidence`, so unconfigured and legacy exports and their `report_id` are unchanged. If the task records fail verification, the section is omitted with a note.
- **Environment warnings.** `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, `CLAUDE_CODE_EFFORT_LEVEL` and `CLAUDE_CODE_SUBAGENT_MODEL` produce non-blocking warnings that name only the variable. Detection reads the runtime's inherited environment, so absence there does not prove absence in Claude's own process.
- **Session reload.** Whether the running session reloads a changed installed definition cannot be verified. The installed artifact's `agents/<role>.md` is the evidence used.
- **Documented, not observed.** That the Agent `model` parameter overrides the definition for kordrun agents is documented, not live-observed. Live samples (turn cap, resume) are in the task evidence.
- **Defaults (D-14).** A test keeps the shared default profiles equal to the plugin frontmatter for all seven roles; a divergence would block every configured project.
- **Example unchanged.** The hypothetical Python CLI example sets test-writer `max_turns: 40` while the installed value is 60. Under D-01 that role would be blocked. The example file is unchanged.
```

## 2. docs/CONFIG_LOADER.md

**2a. Line 121.**

Old:
```
- `start` and `resume` print a summary of enforced settings, guidance, profile values that are not applied and the unmigrated list ([protocol](../plugin/docs/WORKFLOW.md)).
```
New:
```
- `start` and `resume` print a summary of enforced settings, guidance, the per-role profile evaluation with blocked roles, and the unmigrated list ([protocol](../plugin/docs/WORKFLOW.md)).
- `dispatch-profile <task-dir> --role <role> --worker <id>` evaluates `agents.profiles` of the latest verified `config-resolution` record against the installed agent definitions before each `kordrun:` dispatch. It prints the decision (`dispatch`, `resume`, `replacement-required` or `blocked`), the Agent parameters to send and the `profile_evidence` to record. Exit 1 means blocked, 2 invalid input, 3 a precondition. The evaluator `tools/workflow/dispatch-profile.mjs` imports no local module. Rules: [contract section 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions).
```

**2b. Line 123.**

Old:
```
- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record.
```
New:
```
- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record and records what the call sent.
```

**2c. Line 124.** Add `tests/dispatch-profile.test.mjs`, `tests/profile-record.test.mjs` and `tests/profile-report.test.mjs` to the coverage list. These cover fixtures only; no live configured dispatch ran through this path.

Old:
```
`tests/ci-readiness.test.mjs` and [validation cases section 18]
```
New:
```
`tests/ci-readiness.test.mjs`, `tests/dispatch-profile.test.mjs`, `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs` (fixtures only: no live configured dispatch ran through the new path) and [validation cases section 18]
```

**2d. "Not delivered" (line 141).**

Old:
```
- Applying configured model, effort or `max_turns` to dispatches. Differing values are listed as "not applied; installed value used".
```
New:
```
- Changing the installed agent definitions from the configuration. `max_turns` cannot be sent as a parameter: the installed `maxTurns` is used only when it is no higher than the configured cap, otherwise the role is blocked. A full model ID or `inherit` works only when the installed definition declares it. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60) would block that role; the example is unchanged. Turn counts and stop reasons are not carried by any hook.
```

## 3. docs/USER_WORKFLOWS.md

**3a. Replace the "Not enforced or not migrated" bullet (lines 125-129).**

Old:
```
- Not enforced or not migrated: concurrency, delivery mode and the configured model, effort and
  `max_turns` (listed as not applied); the runtime never executes a configured command. User-instruction
```
New:
```
- Agent profiles (configured tasks): before every `kordrun:` dispatch the coordinator runs
  `runtime dispatch-profile`, records the dispatch with its `profile_evidence`, and only then calls
  Agent or SendMessage. The configured model alias and effort are sent as Agent parameters. `max_turns`
  cannot be sent, so the installed definition's `maxTurns` applies when it is no higher than the
  configured cap (lower is a warning with the cap in effect recorded). A role is blocked when its
  configured model is a full ID or `inherit` that the installed definition does not declare exactly,
  or when the installed cap is higher than the configured one or cannot be read. A blocked role gets no
  dispatch and no record; a gate that needs it cannot pass. Remedy: change the committed
  configuration (for example set a sendable alias or a cap at or above the installed one) and
  `resume`, or install an updated plugin. Start and resume do not stop for a blocked role; they list
  it for clarification. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60)
  would be blocked, and the example file is unchanged. A changed model alias, effort or installed cap
  on a worker that would be resumed causes an automatic replacement with a recorded reason.
  A worker whose last dispatch has no `profile_evidence` (recorded before this change or before
  configuration was adopted) is also replaced once; expect that cost in in-flight configured tasks and
  older follow-ups. Environment overrides (`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, `CLAUDE_CODE_EFFORT_LEVEL`,
  `CLAUDE_CODE_SUBAGENT_MODEL`) produce warnings only.
- Turn limit: observed in two live samples, one turn is about one model request. At the cap the
  Agent returns a partial result through its completion notification; no hook carries a turn count
  or stop reason, so record outcome `partial` and continue by resume. The cap applies per run,
  including each resumed run and each automatic continuation. Whether a resumed run gets a full fresh
  budget was not exercised. That the Agent `model` parameter overrides a definition for kordrun agents
  is documented, not live-observed; whether a running session reloads a changed installed definition is
  not verified. The profile path is covered by fixture tests only.
- Not enforced or not migrated: concurrency and delivery mode; the runtime never executes a configured command. User-instruction
```

**3b. Line 149.**

Old:
```
requested and observed profiles stay separate. Reports retain missing/partial capture warnings.
```
New:
```
requested and observed profiles stay separate. When a task has profile evidence, the report adds a "Dispatch profiles" section comparing to-send, installed, hook-sent and observed values. Reports retain missing/partial capture warnings.
```

## 4. docs/WORKFLOW_PLATFORM_ROADMAP.md

**4a. Insert after the verification progress paragraph (line 56).**
```
   *Progress (agent profile slice).* Delivered in the plugin runtime, skills and protocol: `dispatch-profile` evaluates each `kordrun:` dispatch against the configured model, effort and `max_turns` and the installed definition. Sendable model aliases and effort go in as Agent parameters; the installed `maxTurns` is used only when it is no higher than the configured cap, and unsatisfiable roles are blocked. The dispatch record is written before the call (a recorder gate). A changed profile or legacy anchor triggers an automatic replacement with a recorded reason. The report adds a "Dispatch profiles" comparison of to-send, hook-sent and observed values only when evidence exists. The new path is covered by fixture tests only; live runtime samples (turn cap, resume) are in the task evidence. Full-budget behaviour of resumed runs, reload of changed definitions and the `model` parameter override for kordrun agents are not established. Tests: `tests/dispatch-profile.test.mjs`, `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs`; hosted results belong to the pull request.
```

**4b. Line 58.**

Old:
```
applying configured model, effort or `max_turns` to dispatches; recording
```
New:
```
changing installed agent definitions from the configuration (a configured `max_turns` below the installed cap blocks the role); recording
```

## 5. README.md (lines 12-13)

Old:
```
the delivery remote, branches and slug, and evaluates exact-head CI readiness. Remaining consumer migration (validator profiles,
the legacy start-task CLI), applying configured model profiles, user-instruction override recording, YAML-based workflow discovery, the
```
New:
```
the delivery remote, branches and slug, and evaluates exact-head CI readiness. Dispatch also evaluates the configured agent profiles
(model alias and effort sent as parameters, installed `maxTurns` verified against the configured cap, unsatisfiable roles blocked); that path is covered by fixture tests only.
Remaining consumer migration (validator profiles, the legacy start-task CLI), user-instruction override recording, YAML-based workflow discovery, the
```

The status heading on line 6 can append ", and configuration-aware agent profiles". That is optional.

## 6. AGENTS.md (lines 14-17 and 50-51)

**6a. Old:**
```
delivery-context and ci-readiness commands (test, commit and ci skills) also consume it; they render
commands but never execute them. The legacy
```
New:
```
delivery-context and ci-readiness commands (test, commit and ci skills) also consume it; they render
commands but never execute them. Its dispatch-profile command evaluates configured agent profiles
before each kordrun: dispatch (fixture-tested only). The legacy
```

**6b. Old:**
```
Configured model profiles, user-instruction overrides, machine-local inputs,
validator profiles and the legacy start-task CLI are not migrated.
```
New:
```
User-instruction overrides, machine-local inputs,
validator profiles and the legacy start-task CLI are not migrated. Configured profiles apply only through dispatch-profile (installed maxTurns cannot be sent).
```

## 7. CLAUDE.md (line 15)

Old:
```
for configured tasks (commands are rendered, never executed); other consumers are unmigrated. Do not
```
New:
```
for configured tasks (commands are rendered, never executed), and by the runtime's dispatch-profile command for kordrun: agent dispatches (fixture-tested only); other consumers are unmigrated. Do not
```

## 8. plugin/README.md

No patch. A grep for "profile" returned no matches, so it does not describe profiles.

## Statements I could not verify from the code

I read dispatch-profile.mjs fully. For the rest I relied on the plugin/docs text and the task notes.

- **Recorder behaviour.** I did not read task-record.mjs. The claims that it recomputes evidence on the new event only, rejects blocked roles, mismatches and wrong modes, and keeps legacy `profile` dispatches valid come from WORKFLOW.md and the planner notes (D-09, D-10).
- **Report code.** I did not read audit-report.mjs. The claims that the section appears only with evidence, the follow-up filtering, the omission note and the unchanged `report_id` come from AUDIT.md and D-11.
- **Replacement triggers.** The code replaces on a changed model, effort or installed `maxTurns` (`PROFILE_FIELDS`), not only model alias and effort as D-03 states. I wrote it per the code.
- **Start and resume summary.** I did not read project-context.mjs for the summary change. The `profiles` and `blocked_roles` wording comes from WORKFLOW.md.
- **Live evidence.** I read only evidence/002, which shows two live turn-cap samples. I did not read evidence/001, so "observed twice" and "one turn is about one model request" rest on that addendum and WORKFLOW.md. The addendum shows a continuation that was not refused by the earlier 60-request count, so "per run including automatic continuations" is an inference from it. It also says a full fresh budget was not exercised.
- **Git-ignored `.kordrun/` wording.** I did not touch it.
- **Contract section 1, line 19.** "no other consumer does" is already stale after earlier tasks. I left it alone as out of scope.
