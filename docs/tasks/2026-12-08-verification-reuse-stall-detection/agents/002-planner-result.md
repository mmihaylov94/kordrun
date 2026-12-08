# D002 result (W-planner, completed)

Exact final report returned by the resumed planner, copied from its completion notification (the agent's output file
was empty when read). Reported usage: 50 tool uses, 463936 ms, 194546 subagent tokens (cumulative for the runtime).

---

I've drafted the plan below. Its main finding is a blocker: the project config schema is closed, so explicit coverage rules need a new config schema version. That is Q1 in section 7.

# Draft plan: verification route per snapshot, scoped device checks, stall detection

D001/D002, W-planner, read-only, worktree `c:\Users\mmiha\Programming\kordrun-verification` at base 1b76cfc.

## 0. Facts behind the plan

**In Kordrun:**
- **Selection repeats overlapping checks.** `verify select` builds the list from rule order, then extra verification, then extra commands, and only drops exact repeats (`computeSelection` in `tools/workflow/verification.mjs`). Nothing models one command covering another. `verify check` wants exactly one result per selected command.
- **Reuse today is all-or-nothing and needs a person.** It is one optional `reuse` entry with a written reason and a reviewer. Kordrun checks that decisions, selection and results are identical and that the recorded content delta is right. It never decides whether the change was prose-only.
- **The content manifest leaves out only the task audit folder** (`tasks.root`; see `tools/workflow/fingerprint.mjs`). Any other edit, prose included, makes evidence "stale".
- **The config schema cannot just gain a field.** It is closed (unknown keys are rejected everywhere, `docs/workflow-config/project-config.v1.schema.json`). The contract says any new field needs a new `schema_version` and schema file (`docs/WORKFLOW_CONFIG_CONTRACT.md` §8, line 178). The loader accepts only version 1 (`config-loader.mjs:17`).
- **The audit recorder rejects unknown record types.** It knows config-resolution, task-override, dispatch, result, follow-up, outcome, checkpoint and delivery; anything else fails with "Unknown audit event type" (`task-record.mjs:150-246`). New record types therefore need a newer runtime, and the runtime installed for this task (0.2.0-dev, `task.json`) would reject them.
- **Name collision to avoid.** `tests/kordrun-stall.test.mjs` is about step 7 collector waits, so new files must not use the name "stall".

**In Dayflow (read-only):**
- **`android-build` claims to cover two of the narrower checks.** Its description reads "Lint, release assemble, shared-code check, host tests and device-test APK compilation… does not run device tests". It does not mention the debug APK (`c:\Users\mmiha\Programming\Dayflow\kordrun.config.json:30-37`). So it covers `android-host-tests` and `android-shared-check`, but not `android-assemble-debug`.
- **Task Flows ran all four Gradle checks on every snapshot.** Evidence `006`, `010` and `012-verification.json` each ran host tests, shared check, debug assemble and full build in one sequence, with build added as an extra command. Recorded build times: "11m 36s" (006), "6m 4s" (010), "4m 44s" (012).
- **Task Flows 008 reused 006 by hand.** The written reason was "Only documentation prose changed after 006". 008 repeats 006's results, including the 11m 36s.
- **Task Flows 012 reran host tests after a docs-only commit.** Gradle reported the host-test task up to date "(docs-only change since)", so a forced `--rerun` ran: 1709 tests (`012-verification.json:186,236`).
- **Planner Shortcuts forced reruns too.** Evidence 005 and 006-f001 ran host tests and shared check with `--rerun`, plus the full build. Recorded: host tests "BUILD SUCCESSFUL in 1m 45s" (005); build "4m 59s" (005) and "5m 29s" (006-f001).
- **Navigation and Checklists F001 already did both things by hand.**
  - It ran the checks as one combined invocation: `checkSharedSources build assembleAndroidDeviceTest --rerun-tasks` (`follow-ups/F001/outcomes/001.md:36`).
  - It kept a build valid across a prose change, shown by a manual compare and a prose delta that changed only `docs/DATA_MODEL.md` (`follow-ups/F001/evidence/005-prose-delta.json`).
- **Device runs mix product and environment failures.**
  - **Task Flows F001 ran the whole device suite** (962 non-acceptance tests plus 67 acceptance tests; `follow-ups/F001/evidence/002-device-verification.md:97-116`).
    - The first run was stuck in landscape, so 17 of 67 acceptance tests failed and it was discarded.
    - The second was invalid because a "Pixel Launcher isn't responding" dialog held focus.
    - After a cold boot one case was intermittent and is recorded as such.
  - **Task Flows F002 did not rerun device tests**, giving the reason "no UI layout or semantics change" in prose only (`F002/outcomes/001.md:68`).
  - **Planner Shortcuts F002 reran only the gesture classes**; the other classes are kept from an earlier green run, in prose (`F002/outcomes/001.md:39`).
- **Timing measures exist only as provisional exports.**
  - Task Flows: event span 40269107 ms, API-request time 23319815 ms (`metrics/summary.md`, generated 2026-12-07T22:16Z, before F002).
  - Planner Shortcuts: 29616318 ms span, 11433575 ms API-request time. Planner active 598628 ms, docs-updater 301476 ms; every other role is "unavailable".
  - These say "not summed agent/task wall time". No wait or stall split exists.
- **Not confirmed** (out of reading budget):
  - the exact changed paths between Task Flows manifests 004 and 007 (the 008 delta);
  - any recorded stall or usage-limit pause in the three audits (none seen in the files read);
  - how long any command other than the build took.

## 1. Goal and exclusions

**Goal.** Deliver three reusable, fixture-tested behaviours in one PR to `main`:
1. One explicit verification route per code snapshot, with coverage and per-command reuse or invalidation that Kordrun works out itself.
2. Structured, scoped device-check evidence, keeping environment failures apart from device failures, with a retry limit.
3. Stall classification and reporting with recorded state changes and three separate time measures.

**Exclusions:**
- Kordrun never ends, signals or restarts a process; stopping is the user's job.
- No live Dayflow Gradle or device run unless the user authorizes it (Q5).
- No change to the Dayflow repository or its `kordrun.config.json`.
- No npm publish, release or visibility change; `private: true` stays.
- No reuse across tasks, and no per-command input lists. Any change outside the neutral paths makes every command rerun.
- CI readiness is not changed. The required checks still must pass on the final PR head, and reuse never satisfies them.
- No change to the step 8 permission profiles.
- The new record types are not used in this task's own audit, because the installed runtime would reject them.
- Old evidence, records and Dayflow audits are not rewritten.

## 2. Design (works for any project)

### 2.1 Configuration: schema v2, version 1 still accepted (Q1)

Add `docs/workflow-config/project-config.v2.schema.json`. It is version 1 plus these optional fields:
- **`commands.<id>.covers`**: a list of command IDs. When this command passes, the listed commands' requirements count as met. Covers chain on (A covers B, B covers C, so A covers C). The loader rejects: an unknown ID, a command covering itself, a loop, and covering a command with a different `exclusive_group`. The last rule is an assumption.
- **`commands.<id>.expected_minutes`**: an integer from 1 to 1440. Used only to decide when a check counts as long-running.
- **`verification.neutral_paths`**: a list of `{path, kind: "file"|"directory", extensions?: [".md"]}`. Wildcard patterns stay forbidden, as for rules today.
- **`device_acceptance`**: `{shared_paths: [same entry shape], full_suite_policy?: text, environment_retry_limit?: 0–3}`.
- **`progress.thresholds`**: `{quiet_minutes, long_running_minutes, probable_stall_minutes, usage_limit_grace_minutes, ci_long_running_minutes}`, each an integer from 1 to 1440.

Other rules:
- The loader supports `[1, 2]`. A version 1 file resolves exactly as before.
- `config-defaults.v1.json` is not changed, so version 1 configurations resolve the same way.
- The default thresholds are constants in the new progress module (part of the versioned package) and are reported with the source `shared:<version>` or `project`.

### 2.2 One route per snapshot

**Route computation.** `computeRoute` runs after `computeSelection`. For each selected command it picks one action:
- **`covered`**: another selected command K covers this one, the covered command has no extra arguments, and it is in the same exclusive group. The entry records `covered_by: K` and the rules it satisfies.
- **`reused`**: a passed result exists in the `--prior` evidence, that evidence passes `inspect`, it has the same reuse key, and every changed path is neutral.
- **`run`**: everything else.

The route never adds a broader command on its own.

**Reuse key, per command.** The key is a hash of:
- the command's argv hash, cwd and extra arguments;
- platform and shell;
- the project hash and shared-defaults hash of the referenced resolution;
- tool versions reported by the runner (`--context <file>`, `{tools:{name:version}}`). If neither side recorded them, the result is flagged `tools_unrecorded`, not hidden.

Source, tests and build configuration enter through the content delta: the prior evidence's manifest is compared with the current one.

**Which paths count as neutral (`classifyPaths`).** A path is neutral only if all of these hold:
1. It matches a declared neutral entry, including the extension if one is given.
2. It is not on the built-in list of instruction and config files, which are never neutral:
   - `AGENTS.md` and `CLAUDE.md` at any depth;
   - `.claude/`, `.github/`, `kordrun.config.json`, `.gitattributes`, `.gitignore`;
   - any `manual_acceptance[].procedure` file;
   - any change of file type, mode or symlink.
3. It is a change, not an addition or removal of a file the build reads. Additions and removals are neutral only under a neutral entry, as above.

Projects that declare no neutral paths, including every version 1 project, get no neutral paths. Their task audit folder stays outside the manifest as today.

**Evidence version 2** (`schema_version: 2`). Version 1 evidence keeps its exact checks; the existing tests must pass unchanged. Additions:
- `route`: a list of `{command_id, action, covered_by, satisfies_rules, reuse: {from, from_sequence, from_evidence_sha256, delta_classification}|null, reason_code}`;
- `execution_context`;
- `results` only for commands with action `run`;
- `reused_results`, copied from the prior evidence and checked byte-for-byte against it;
- the whole-evidence `reuse` field is `null` in version 2.

**Verdict.** A passed run, a passed reused result and a command covered by a passed run all count as passed. A route with zero runs that is entirely reused gives `passed (reused)`, never `review-only`.

**Duplicate routes.** `verify select` lists the existing evidence for the current fingerprint and warns when a second route is computed without `--prior`.

### 2.3 Scoped device checks (Q2)

Add a `device` section to version 2 evidence (`null` when not applicable):
```
{ scope: targeted|expanded|full|none, reason_codes: [reproduces-issue|covers-changed-behavior|shared-behavior-changed|
  evidence-invalidated|project-policy|user-instruction], reason, selected_cases: [{id, purpose: reproduction|changed-behavior|
  regression|policy}], reused_cases: [{id, from, from_fingerprint, delta_classification, reason, reviewer|null}],
  runs: [{run_id, device_label, fingerprint, cases, outcome: passed|failed|environment-failure|intermittent,
  environment_issue: emulator-unresponsive|device-offline|boot-timeout|display-state|install-failed|host-crash|other|null,
  note, retry_of|null}] }
```

What `verify check` enforces:
- **Expansion.** If the delta since the reused case's fingerprint touches any `device_acceptance.shared_paths` entry, a `targeted` scope fails with `device.expansion-required`.
- **Reused cases.** A neutral-only delta is reusable automatically. A delta that changes code needs both a reason and a reviewer.
- **Environment failures** need an `environment_issue` code (`other` also needs a note). They never count as passes or as product failures.
- **Retries.** A retry chain longer than `environment_retry_limit` (default 2, Q4) gives `device.retry-limit` and the status `blocked-environment`, which tells the user to act.
- **Intermittent results** never count as passed.
- **Case IDs** are free text, such as a class or test name. Kordrun never infers them.

### 2.4 Stall detection (Q3)

**Pure function.** `classifyProgress({observations, waits, activeDispatches, thresholds, now})` returns `{state, phase, last_progress, reason_code, reason, recovery_action, measures}`.

**Observations** are timestamped:
- task records (`recorded_at`);
- new `progress` records;
- optionally, the task-bound tool events in the local collector store when it can be resolved (Q3).

Missing API-request telemetry is never used as an input.

**States:**

| State | When |
| --- | --- |
| `active` | Progress observed within the quiet threshold |
| `quiet` | Nothing observed for longer than the quiet threshold, but not enough to call a stall |
| `long-running` | Inside a declared command or device wait, past `expected_minutes` or the default, with progress still observed |
| `probable-stall` | No progress from any source for at least the probable-stall threshold, outside any user, CI or usage-limit wait. Or a declared command wait past twice its expected time (or the threshold) with no progress. Or a usage limit that reset more than the grace period ago with no progress since |
| `usage-limit-pause` | A declared usage-limit wait |
| `waiting-user` | A declared wait for user input; never a stall |
| `waiting-ci` | A declared CI wait; becomes `long-running` past the CI threshold, never a stall |
| `idle` | No work pending |

**Three time measures:**
- **elapsed**: the span from the first observation to now or to the last one;
- **wait**: the union of declared user, CI and usage-limit wait intervals;
- **observed activity**: the union of observation gaps no longer than the quiet threshold, plus command and device wait intervals, minus wait time;
- the rest is reported as `unobserved`, not assigned to anything.

**Clock.** Every function takes `now` or a clock. Records stay real-time: the recorder gains an optional `now`, used only in tests.

**New record types** (`task-record.mjs`; old records are untouched):
- **`progress`**, written by the coordinator through `runtime record`: `{type, phase, step, counter: {done,total}|null, wait: null|{kind: command|device|agent|user|ci|usage-limit, action: start|end, ref|null, expected_minutes|null, resets_at|null}, note|null}`.
- **`progress-state`**, written only by the runtime: `{type, state, previous_state, phase, last_progress_sequence, last_progress_at, reason_code, reason, recovery_action, thresholds_source, measures: {elapsed_ms, observed_activity_ms, wait_ms, unobserved_ms}}`. Recovery shows up as a change from `probable-stall` to `active`, with the gap recorded.

**Where it is visible:**
- `runtime progress <task-dir> [--record] [--now <iso>]` prints JSON. `--now` is refused together with `--record`. `--record` appends `progress-state` only when the state has changed, so repeating it is safe.
- The generated `status.md` gets a "Progress (as of <recorded_at>)" section.
- `audit-report` gets a "Progress measures" section, labelled "derived from recorded observations; not agent active time".

**Recovery and resume.** `recovery_action` is text, for example "inspect <command/dispatch>; if you stop it, run `runtime resume <task>`". The existing resume path continues the task, and the next progress record shows the recovery.

## 3. Acceptance criteria

1. Version 1 configurations load and resolve byte-identically. All existing tests pass unmodified, including `tests/verification.test.mjs` and `tests/historical-resume.test.mjs`.
2. Version 2 loads. The loader rejects `covers` with an unknown ID, a self-reference, a loop or a different exclusive group, and rejects bad neutral-path, device or threshold values, each with a contract-style diagnostic.
3. If K covers C and both are selected, the route runs K once, marks C `covered_by: K` with the rules it satisfies, and `verify check` accepts a result only for K.
4. Coverage never comes from a command's name or description: with no `covers`, nothing is collapsed.
5. A covered command that has extra arguments is run, not covered.
6. With `--prior` and only neutral changes, every passed command is `reused`, nothing runs, and the verdict is `passed`.
7. Each of these invalidates reuse and forces `run`, with a reason code: a changed source, test or build file; an instruction or config file (even under a neutral directory); a mode or link change; a different platform or shell; a changed argv hash; changed config source hashes; different reported tool versions.
8. `verify check` rejects version 2 evidence with a wrong route: a forged `covered`, a reuse whose delta is not neutral, or `reused_results` that differ from the prior evidence.
9. Version 1 evidence, including evidence with whole-evidence reuse, checks exactly as before.
10. Device scope:
    - a `targeted` scope with a reused case whose delta touches `shared_paths` fails with `device.expansion-required`;
    - `expanded` with `shared-behavior-changed` passes;
    - reusing a case across a code change without a reason and reviewer is rejected.
11. An `environment-failure` without an issue code is rejected. More retries than the limit gives `device.retry-limit` and `blocked-environment`. `intermittent` never counts as passed.
12. With a fixed clock, `classifyProgress` returns each of the eight states for constructed inputs. A long silence inside a declared command, user, CI or usage-limit wait is never `probable-stall`, and missing API telemetry has no effect.
13. `runtime progress --record` only appends when the state changes. A recovery is recorded with the gap. The runtime never signals a process (checked by a static test: no `process.kill`/`spawn` in the new modules).
14. The three time measures add up to elapsed (activity + wait + unobserved = elapsed) on fixtures, with overlapping waits counted once.
15. On the Dayflow-shaped fixture, run counts per snapshot match the expected table in section 5.
16. `npm run check` passes locally. Both required GitHub checks pass on the final PR head.

## 4. Code map and ownership

**Implementer:**
- **New files:**
  - `tools/workflow/verification-route.mjs`: `NEVER_NEUTRAL`, `classifyPaths(paths, neutralSpec, {procedures})`, `coverageClosure(resolvedCommands)` (throws `ERR_KORDRUN_COVERS_CYCLE`), `executionContext({reference, shell, selection, tools})`, `reuseKey(entry, context)`, `computeRoute({selection, decisions, prior, delta, context, neutralSpec})`.
  - `tools/workflow/device-scope.mjs`: `ENVIRONMENT_ISSUES`, `validateDeviceScope(device, {delta, sharedPaths, retryLimit, deps})`, `retryChains(runs)`.
  - `tools/workflow/progress.mjs`: `DEFAULT_THRESHOLDS`, `classifyProgress(input)`, `progressMeasures(observations, waits, {start, end, quietMs})`, `progressMain(args, deps)`.
  - `docs/workflow-config/project-config.v2.schema.json`.
- **Changed files:**
  - `tools/workflow/config-loader.mjs`: versions `[1,2]` and the version 2 rules.
  - `tools/workflow/verification.mjs`: evidence version 2 shape and checks; `computeSelection(..., {evidenceVersion})`; `verify select` gains `--prior <file>` and `--context <file>`; the `verify check` output gains `route_summary` and `explanations`.
  - `tools/workflow/task-record.mjs`: the `progress` and `progress-state` types, the Progress section in `status.md`, and a `now` option.
  - `tools/workflow/plugin-runtime.mjs`: the `progress` command and help text.
  - `tools/workflow/audit-report.mjs`: the measures section.
  - `scripts/plugin-package.mjs`, only if it has a fixed file list.
- **To check:** whether `delivery.mjs` and `ci-readiness.mjs` read evidence fields directly; they should only use `checkEvidence`.

**Test writer:**
- New: `tests/verification-route.test.mjs`, `tests/device-scope.test.mjs`, `tests/progress-classifier.test.mjs`, `tests/verification-dayflow-shape.test.mjs`, `tests/verification-fixtures.mjs`.
- `package.json`, `scripts.test` list only.
- New cases may be added to existing test files only in new `describe` blocks. Existing assertions are not edited.

**Docs updater (after review):** the files in section 6.

**Interfaces to fix before work starts:** the function signatures above; the CLI shapes `verify select <task> --decisions <f> --shell powershell|posix [--prior <evidence>] [--context <file>]` and `progress <task> [--record] [--now <iso>]`; progress exit codes (0 classified, 1 `probable-stall`, 2 invalid input, 3 precondition); the record and evidence shapes in section 2.

## 5. Verification

**Tests:**
- **Overlapping checks:** covered, not covered, chained covers, loops, extra arguments.
- **Reuse and invalidation:** each AC 7 trigger, neutral-only reuse, the never-neutral list.
- **Device scope:** targeted vs expanded, reuse across a code change, retry limit, intermittent results.
- **Stall classifier:** fixed clock and all states, the "API silence" case, idempotent `--record`, recovery, time measures.
- **Old evidence:** version 1 regression.

**Dayflow-shaped fixture.** A temporary git repo with Dayflow's commands in a version 2 config:
- `android-build.covers: ["android-host-tests","android-shared-check"]` (debug assemble deliberately not covered);
- `neutral_paths: [{path:"docs", kind:"directory", extensions:[".md"]}, {path:"README.md", kind:"file"}]`.

It replays snapshot shapes taken from the recorded runs. Expected route `run` counts compared with the recorded runs:

| Recorded run | Recorded | Expected route | Saving shown only where a duration was recorded |
| --- | --- | --- | --- |
| Task Flows 006 (code change) | 4 Gradle runs | 2 (build, debug assemble) | Host tests and shared check covered; their duration was not recorded |
| Task Flows 008 (prose only) | 0 runs, but manual whole reuse with a reviewer | 0, reused mechanically | Removes the manual judgment |
| Task Flows 010 (code change) | 4 | 2 | — |
| Task Flows 012 (docs-only after code) | 4 plus a forced host-test rerun (1709 tests) | 0 if evidence for the code-equal snapshot exists, otherwise 2 | Kordrun evidence for c10f4b0 is not in the record, so this is labelled conditional |
| Planner Shortcuts 005 | 4, host tests forced (1m 45s recorded) | 2 | 1m 45s of recorded host-test time covered |

**Device fixture:**
- Task Flows F001: environment failures from display state and an unresponsive emulator, then a cold-boot pass and an intermittent case. Shared paths changed, so expansion is legitimately required.
- Task Flows F002: targeted, with the reason "no UI change".
- Planner Shortcuts F002: gesture classes rerun, other classes reused with a reason and reviewer.

**Comparison record.** The comparison table lives in the task evidence and cites the Dayflow files read-only. Tests stay self-contained and do not read Dayflow. Whether an optional Dayflow-present comparison should follow `tests/dayflow-live.test.mjs` is for the implementer to confirm.

**Final checks:** `npm run check`, then push, one PR, and both required tooling checks (Linux and Windows) on the final head.

## 6. Documentation

- `docs/USER_WORKFLOWS.md`: diagnostics and recovery. How to read `verify check` explanations; `verify select --prior`; `runtime progress`, what each state means and what to do; stopping a process yourself, then `runtime resume`.
- `docs/WORKFLOW_CONFIG_CONTRACT.md` (version 2 fields, the never-neutral rule), `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md`, the audit-records doc the contract references.
- `plugin/docs/AUDIT.md` (new record types), `WORKFLOW.md`, `FOLLOW_UP.md`.
- `plugin/skills/test` (route, `--prior`, device section), `follow-up` (scoped device checks), `task` and `ci` (progress and wait records). Check whether `tests/plugin.test.mjs` asserts skill text.
- README, AGENTS and CLAUDE status lines: "verification route, device scope and progress classification: fixture-tested; live acceptance not done". Plus a roadmap note that this is an unnumbered delivery.

## 7. Questions for the user

1. **Where the coverage rules live.**
   - (a) Config schema v2 adds optional `covers`, neutral paths, device and progress fields; version 1 is still accepted. **Recommended.**
   - (b) Keep version 1 and declare coverage per task in the decisions file. This is weaker: it relies on the coordinator's judgment.
   - (c) A separate project file.
2. **Device evidence.**
   - (a) A structured, validated `device` section. **Recommended.**
   - (b) Guidance in the skills only, with free-text extra checks.
3. **What counts as observed activity for stalls.**
   - (a) Task records, plus the local collector's task-bound tool events when available. **Recommended:** fewer false "quiet" results.
   - (b) Task records only.
4. **Emulator retry limit.** Default 2 retries (3 attempts), configurable from 0 to 3. **Recommended.** Or a fixed 1.
5. **Dayflow comparison.**
   - (a) Fixture plus the committed Dayflow evidence, read-only, with no live run. **Recommended.**
   - (b) Authorize a live Dayflow run. That would need a Dayflow version 2 config change, which is currently excluded.

**Risks to note:** changing the shared defaults or the package version already triggers "configuration changed" on resume in configured repos; this plan avoids touching `config-defaults.v1.json`. The default threshold values are untested guesses; the 15-minute long-running default sits above the longest recorded build (11m 36s).

**Files referred to:**
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\verification.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\fingerprint.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun-verification\docs\workflow-config\project-config.v1.schema.json
- c:\Users\mmiha\Programming\kordrun-verification\docs\WORKFLOW_CONFIG_CONTRACT.md
- c:\Users\mmiha\Programming\Dayflow\kordrun.config.json
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-07-task-flows\evidence\006-verification.json, 008, 010, 012
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-07-task-flows\follow-ups\F001\evidence\002-device-verification.md
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-07-task-flows\follow-ups\F002\outcomes\001.md
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-08-planner-shortcuts\evidence\005-verification.json, 006-f001-verification.json
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-08-planner-shortcuts\follow-ups\F001\outcomes\001.md, F002\outcomes\001.md
- c:\Users\mmiha\Programming\Dayflow\docs\tasks\2026-12-06-navigation-task-checklists\follow-ups\F001\outcomes\001.md, evidence\005-prose-delta.json
- the two metrics\summary.md files (Task Flows, Planner Shortcuts)
