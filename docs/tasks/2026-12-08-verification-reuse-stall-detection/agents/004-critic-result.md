# D004 result (W-critic, completed)

Exact final report returned by the resumed critic, copied from its completion notification. Reported usage: 49 tool
uses, 414574 ms, 137726 subagent tokens (cumulative for the runtime).

---

I found 3 blockers, 8 major issues and 7 minor ones. Each finding below gives what is wrong, the evidence (file:line) and a correction. All paths are under `c:\Users\mmiha\Programming\kordrun-verification` unless they start with `Dayflow\`, which means `c:\Users\mmiha\Programming\Dayflow`.

## Blockers

**B1. The answer to Q3 rests on collector data that does not exist.**
- **What's wrong:** The collector stores no general tool events. That makes the "Fewer false 'quiet' results during long tool work" benefit offered to the user false (`questions/001-design.md:42-45`).
  - The collector keeps only session start/end, subagent start/stop, and PostToolUse for the `Agent`/`Task` tools (`tools/workflow/agent-audit.mjs:21`, `:97-98`). From telemetry it keeps only `api_request` events (`:159`), and its saved-field allowlist is at `:185-189`.
  - So nothing is recorded while a Bash Gradle run is blocking.
  - The plan also says "Missing API-request telemetry is never used as an input" (§2.4), yet `api_request` is the main collector signal.
  - On Linux the collector service is not delivered (CLAUDE.md, step 9), so the source will often be missing there.
- **Correction:** Define the collector inputs exactly:
  - `api_request` events and subagent start/stop or completion count as positive activity.
  - Their absence is never evidence of a stall on its own.
  - The source is reported as `unavailable` when the store is missing, which is likely on Linux.

  Then disclose the narrower benefit to the user and ask them to re-confirm Q3. This is a material change, so it needs a new plan revision (`plan/002-final.md:16-17`).

**B2. Table row "Task Flows 008 → 0 runs, reused mechanically" contradicts the plan's own rule.**
- **What's wrong:** The recorded 008 change list includes `CLAUDE.md` (`Dayflow\docs\tasks\2026-12-07-task-flows\evidence\008-verification.json:249-257`). Under §2.2 rule 2, `CLAUDE.md` can never be neutral, so the plan's own route gives 2 runs (build and debug assemble). As written, AC 15 would either fail or push the implementer to weaken the rule.
- **Correction:**
  - Change the row to 2 runs, with a reason code naming `CLAUDE.md`.
  - Add Navigation and Checklists F001 as the mechanical-reuse example; its prose change touched only `docs/DATA_MODEL.md` (`follow-ups/F001/evidence/005-prose-delta.json`, as cited in the plan).

**B3. AC 1 and the test-writer rule "existing assertions are not edited" cannot both be met.**
- **What's wrong:**
  - The AT-12 static guard allows `verification.mjs` to import only `./config-loader.mjs` and `./command-render.mjs` (`tests/verification.test.mjs:969-991`, `:973`).
  - `tests/plugin-install.test.mjs:30-32`, `:286` and `:563` require the plugin file list to match exactly, so adding 3 modules and the v2 schema fails them.
  - `scripts/plugin-package.mjs:12-16` has fixed runtime and asset lists.
  - There is a hook-path isolation test (`verification.test.mjs:702-713`), and `task-record.mjs` loads on the hook path (`:978-979`). The planned `status.md` Progress section therefore must not pull in `config-loader` or `audit-store` through `progress.mjs`.
- **Correction:** The revision should name the existing assertions that may change, with an owner and a reason:
  - the AT-12 expected map, extended with the new modules and their allowed imports;
  - `RUNTIME_FILES` and `ASSET_FILES` in `plugin-install.test.mjs`.

  It should also require that `progress.mjs` is pure (thresholds and events passed in), and that `status.md` shows only the last recorded `progress-state`, never a live classification.

## Major

**M1. Neutral paths apply to every command, but commands do read "neutral" files.**
- **What's wrong:** Dayflow's `workflow-validate` reads `docs/CLAUDE_WORKFLOW.md`, `docs/WORKFLOW_EXECUTION.md` and others (`Dayflow\tools\workflow\validate.mjs:91`). Kordrun's own tests check doc text. Rule 3 on additions and removals just repeats rule 1, so deleting a file that a validator checks would count as neutral.
- **Correction:**
  - Add a per-command opt-out within v2, such as `commands.<id>.reads_neutral_paths: true`.
  - Add a test where a validator is rerun after a docs file is deleted.
  - Rewrite rule 3 accordingly.

**M2. The `classifyPaths(paths, …)` signature cannot see mode, type or link changes.**
- **What's wrong:** `compareManifests` returns only lists of paths. Its `changed` list lumps content, mode, type and link-target changes together (`tools/workflow/fingerprint.mjs:94-102`).
- **Correction:** Use `classifyDelta(beforeManifest, afterManifest, spec)`, which works on manifest entries.

**M3. Automatic reuse can accept stale evidence.**
- **What's wrong:**
  - Ignored files are not in the manifest (`fingerprint.mjs:45`, `--exclude-standard`). Examples: `local.properties`, the user's Gradle home, JDK and SDK versions.
  - `tools_unrecorded` only adds a flag.
  - In v1, reuse required a reviewer (`tools/workflow/verification.mjs:343-344`); v2 removes that requirement.
  - Results are also self-reported. Planner Shortcuts 005 records `extra_args: {}` (`005-verification.json:118`), yet host tests and the shared check actually ran with `--rerun` (`:186`, `:199`).
- **Correction:**
  - Allow automatic reuse only when the execution context, at least tool versions, is recorded and equal on both sides. Otherwise fall back to reuse with a reviewer, or rerun.
  - Document that a recorded argv hash does not prove what actually ran.

**M4. Gaps in the coverage rules.**
- **What's wrong:**
  - Only the covered command's extra arguments are checked. A covering command run with filters (for example `--tests` or `-x`) may skip what it claims to cover.
  - It is undefined whether C is `covered` or `reused` when the covering command K was reused rather than run. The verdict text says "covered by a passed run".
  - The ban on covering across exclusive groups has no stated reason. The group is only a concurrency lock (`tools/workflow/config-loader.mjs:1359`, `verification.mjs:187-189`).
- **Correction:**
  - K may cover only when K has no extra arguments.
  - K's action may be `run` or `reused`, and the entry records both `covered_by` and K's action.
  - Either justify the cross-group rule or drop it.

**M5. The device section cannot verify its own claims or represent the recorded runs.**
- **What's wrong:**
  - A `from_fingerprint` alone cannot produce a change list; that needs a manifest (compare `verification.mjs:498`).
  - The single `outcome` per run cannot represent Task Flows F001. Run 1 had 962 passes but 17 of 67 acceptance tests were invalid because of landscape mode. EditorValidation's "precondition failed, as expected outside its environment" fits none of the outcomes (`Dayflow\docs\tasks\2026-12-07-task-flows\follow-ups\F001\evidence\002-device-verification.md:99-109`).
- **Correction:**
  - `reused_cases[].from` must point to v2 evidence with a manifest; anything else goes through the reviewer path.
  - Add per-case or per-class results within a run, plus `invalid` and `precondition-unmet` outcomes.
  - A `targeted` scope must include at least one `reproduction` or `changed-behavior` case.

**M6. Whoever has stalled cannot record the stall.**
- **What's wrong:**
  - Only the coordinator writes `progress` records and runs `progress --record`. During a stall or a usage-limit pause it cannot run.
  - Nothing detects usage limits: no code in `tools/workflow` mentions usage or rate limits, and the collector saves no error or status field (`agent-audit.mjs:185-189`).
  - So the planned "probable-stall → active" recovery record would usually have no earlier stall state to come from.
- **Correction:**
  - On `runtime resume` and on the next `--record`, detect the gap after the fact. Record a `probable-stall` (or a coordinator-declared usage-limit pause, flagged as recorded after the fact, with `resets_at`) and then the recovery, keeping the detection time separate from the gap interval.
  - Document a user-run `runtime progress <task>` from a separate shell as the live view; the task lock exists (`tools/workflow/task-record.mjs:1090`).

**M7. The state precedence is ambiguous, and `long-running` is almost unreachable.**
- **What's wrong:**
  - During a blocking command nothing is observed, yet `long-running` requires "progress still observed".
  - The `probable-stall` conditions overlap with `usage-limit-pause` (after the reset) and with `waiting-ci`.
  - Default values for quiet, probable-stall, grace and CI thresholds are not given.
  - The measures count declared command time as "observed activity".
- **Correction:**
  - Fix an explicit precedence order and default values in the plan.
  - Define `long-running` as inside a declared wait, past the expected time but below the stall multiple, whether or not anything is observed.
  - Report declared command time as its own measure.

**M8. The split between installed runtimes is not handled.**
- **What's wrong:**
  - Older runtimes reject unknown record types when reading stored records (`task-record.mjs:245`, `:401`). One `progress` record makes the whole task unreadable for resume or render on an older plugin.
  - Older loaders refuse a v2 config (`config-loader.mjs:17`, `:476`). Dayflow opting in would break any machine still on an older plugin.
  - Older `verify check` refuses v2 evidence (`verification.mjs:279`).
  - `effective.schema_version` is hardcoded to 1 (`config-loader.mjs:1378`).
- **Correction:**
  - Document a minimum runtime and an upgrade order.
  - Require that v1 resolutions add no new keys to `resolved_commands` or `verification` (`:1354-1361`, `:1384`), and test that they stay byte-identical.
  - Decide what `effective.schema_version` records for v2 files.

## Minor

- **m1. Reason codes and this task's own evidence.** The reason codes for `run`, `covered` and `reused` are not listed, though AC 7 and the test writer need them. Decision C4 should also say that this task's own verification evidence stays v1, because the installed runtime rejects v2 evidence (`verification.mjs:279`).
- **m2. The Planner Shortcuts 005 "1m 45s saved" claim is not supported.** The build (sequence 4, `005-verification.json:211-215`) ran after the forced host-test run, so its host-test task was probably up to date. Removing the separate run moves that time into the build. Report run counts only and mark time savings "not established".
- **m3. Chained reuse.** Compare against the manifest of the evidence where the command actually ran, and keep the depth cap (`verification.mjs:488`).
- **m4. Result sequence numbers.** The `results-sequence` check (`verification.mjs:420-424`) needs a new definition when v2 results hold only the commands that ran.
- **m5. Privacy.** `progress-state` must not copy session IDs, agent IDs or models into the public audit. Collector timestamps that are only receipt times (`agent-audit.mjs:146`) should be labelled as such.
- **m6. Record frequency.** Limit `progress` records to phase changes and wait start/end. Tasks have a 10,000-record cap (`task-record.mjs:390`).
- **m7. Gradle caching.** State that a Kordrun-level `covered` or `reused` result does not require a tool-level rerun. Dayflow forced `--rerun` because Gradle reported tasks up to date (`012-verification.json:186`, `:236-239`).

## Scope and ownership

The single implementer slice is too large. I suggest two implementers with separate files:

- **Implementer A (verification and config):**
  - `config-loader.mjs`, and `config-schema.mjs` if it needs changes;
  - `project-config.v2.schema.json`, `verification-route.mjs`, `device-scope.mjs`, `verification.mjs`;
  - `scripts/plugin-package.mjs`, which lists all new modules and the v2 schema.
- **Implementer B (progress):** `progress.mjs`, `task-record.mjs`, `plugin-runtime.mjs` (the progress command and the resume gap check), `audit-report.mjs`.
- **Contract between them:** The setting names in the effective resolution: `effective.progress.thresholds` and `resolved_commands[id].expected_minutes`, both present only for v2.

The test writer can start in parallel only after the revision settles the open interfaces:
- the `classifyDelta` signature (M2);
- the reason codes (m1);
- the state precedence and default thresholds (M7);
- the exact v2 evidence fields;
- the device run shape (M5).

## Confirmed claims

- The build times 11m 36s, 6m 4s and 4m 44s (`006`, `010`, `012-verification.json:215`).
- The 1709 host tests in 012 (`012-verification.json:186`, `:236`).
- Planner Shortcuts 1m 45s, 4m 59s and 5m 29s.
- The Task Flows F001 device narrative (962/67).
- Task Flows F002 did not rerun device tests (`F002/outcomes/001.md:68`).
- The code references `task-record.mjs:150-246` and `config-loader.mjs:17`.

## Not checked (turn budget)

- `audit-report.mjs` beyond `collectSources`.
- `tests/historical-resume.test.mjs`.
- `docs/workflow-config/VALIDATION_CASES.md`.
- How `config-schema.mjs` would dispatch on schema version.
- The `metrics/summary.md` figures.
- The claim that Task Flows F001 touched shared paths.
- Whether `tests/plugin.test.mjs` asserts skill text.
