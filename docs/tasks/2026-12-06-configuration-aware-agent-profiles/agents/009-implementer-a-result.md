Implementer A's slice is done, but `tests/config-runtime.test.mjs` currently has 5 failures, all caused by intended behaviour changes in my files. Its expectations need updating by the test writer. All other scoped runs pass.

## Files changed
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\dispatch-profile.mjs` (new). It imports only `node:util`, has no local imports, and reads nothing from `process`.
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs`
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs` (`dispatch-profile.mjs` added to `runtimeFiles`)

## Interface as implemented
**`dispatch-profile.mjs` exports:**
- `SENDABLE_MODEL_ALIASES`, plus helper constants (`EFFORT_LEVELS`, `PROFILE_ROLES`, `PROFILE_FIELDS`, `STATUS`, `NO_TARGET`, `CROSS_SESSION`).
- `environmentWarnings(env)`.
- `evaluateProfile({role, configured, effective, installed, anchor, reuseContext})`.
- `evaluationInput(workerState, workerId)` → `{anchor, reuseContext}`.
- `dispatchProfileMain(args, deps)` → `{output, exitCode}`.

**`task-record.mjs`:**
- New export `workerState(records)`, in the settled shape.
- `recordTask(..., {installedProfiles})`, and `main(argv, cwd, {tasksRoot, installedProfiles})`.

**Where I filled gaps or departed from the settled shapes:**
1. **Where `config_record` comes from.** The evaluator gets the latest and first config-record sequences through `reuseContext`: `{worker, follow_up_id, session_id, context_mode, config_record, first_config_record}`. `evaluationInput()` builds this from `workerState`. An unconfigured task is signalled by `effective` being null.
2. **Extra fields in the output.** The evaluator result and the CLI JSON also include `mode`, `call`, `runtime_id` and a top-level `profile_change`. Environment diagnostics carry an extra `variable` key.
3. **Status strings.** These use the delta §2.5 wording everywhere, including the CLI `fields[].status`: "to send as parameter", "installed definition file", "installed definition file; cap lower (warning)", "blocked". 006 §2.3 used older wording.
4. **`fresh_*` values:**
   - `replacement-required`: `fresh_profile_evidence` equals `profile_evidence`, including `profile_change`.
   - `resume`: it is the fresh fragment with `profile_change: null`.
   - New worker and unconfigured tasks: `null`.
5. **What the recorder accepts.** A `replacement` must deep-equal `fresh_profile_evidence`; `new` and `resume` must equal `profile_evidence`. So a replacement made because of a profile change must carry the computed `profile_change`.
6. **Null evidence.** `profile_evidence: null` on input is treated as absent and left out of the stored event. This keeps unconfigured and historical records byte-identical and lets unconfigured output be copied verbatim.
7. **Recorder shape checks:**
   - `profile_change` is allowed only on `replacement`.
   - The only warning code is `max_turns.installed-lower`.
   - `installed.max_turns` must be an integer.
   - On replay, a resume's `in_effect` must also deep-equal the anchor's `requested`, in addition to the settled `in_effect_from` check.
8. **Where enforcement runs.** It runs in `recordTask` before the replay. If the worker is active or holds another role, it steps aside so the existing replay error is reported.
9. **`blocked_roles` placement.** It is a top-level key of `summary()`, next to `profiles`. `profiles` is now `{<role>: {decision, fields: {model|effort|max_turns: {configured, installed, value, via, status}}, diagnostics}}`.
10. **Views change only for configured tasks** (tasks with a config-resolution record). These get the extended ledger caveat, the per-dispatch profile detail, the legacy label and the "Settings in effect" column. Unconfigured ledger and status are unchanged.
11. **Errors from `dispatch-profile`:**
    - A record verification failure is reported as precondition `task-invalid` (exit 3), not as a raw exit 1.
    - `config-changed-unresolved` gives exit 3 with `details.changed_sources`.

## Scoped verification
- `node --test tools/workflow/workflow.test.mjs tests/outcome-record.test.mjs`: 58 pass, 0 fail, 2 skipped. The skips are existing platform skips at lines 771/786/893.
- `node --test tests/profile-record.test.mjs tests/verification.test.mjs tests/plugin.test.mjs`: 75/76 pass, including AT-07 hook isolation, AT-12 and AC14. The one failure was the plugin CRLF test, while the test writer was adding `dispatch-profile.mjs` to its fixed list; rerun on its own, it passes.
- `node --test tests/dispatch-profile.test.mjs`: all pass on rerun. The first run had 3 failures while that test file was still being edited; I reran both affected groups and they pass.
- I also ran smoke scripts in the scratchpad for every evaluator case and the main recorder rejections.

## Expectation changes for the test writer (`tests/config-runtime.test.mjs`)
- **RT-24 (:1123):** `configuration.profiles` is now a per-role object, not an array. In that fixture, `planner` is blocked (`max_turns.installed-higher`: installed 30 is above configured 12), and `blocked_roles` is `['planner']`. `planner.fields.model` is `{configured:'sonnet', installed:'opus', value:'sonnet', via:'parameter', status:'to send as parameter'}`. Every role is now listed, so the assertion that `implementer` does not appear no longer holds. The hook assertions are unaffected.
- **RT-25 (:1198):** `/not applied; installed value used/` no longer appears. Match on `to send as parameter`, for example.
- **RT-15 (:709) via `followUpFlow` (:704), RT-19 (:884), and RT-23 (:1079):** these record configured-task `kordrun:implementer` dispatches without `profile_evidence`, which are now rejected. Either use `dispatch-profile` output in the events or switch to a non-`kordrun:` role.
- `tests/plugin.test.mjs:164` is not affected, because that task is unconfigured.

## Limitations
- I did not run `npm run check`, as the brief instructed. `tools/workflow/agent-audit.test.mjs` and `tests/profile-report.test.mjs` (Implementer B's area) were not run.
- Unknown frontmatter value forms, such as quoted YAML values, are compared exactly. A quoted model or a non-integer `maxTurns` therefore blocks the role.
- The new code path is covered by fixtures only. I did not observe it in a live Claude session.
