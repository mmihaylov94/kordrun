# D017 result (W-docs, DRAFT, completed)

Exact final report returned by the resumed docs drafter, copied from its completion notification. Reported usage:
67 tool uses cumulative, 187192 ms, 142523 subagent tokens.

---

D016/D017 report (W-docs, DRAFT, nothing edited). Item 1 and item 4 are full patches. Items 2 and 3 are one-line change lists. I ran no checks, and every patch documents behavior as fixture-tested only. No live Dayflow or Claude acceptance was done.

## Item 1: `docs/USER_WORKFLOWS.md`

Insert this as a new `##` section immediately before `## Audit and telemetry`. That is after the last bullet of "Configured and unconfigured projects", which ends "...(steps 6 and 10)."

````markdown
## Diagnostics and recovery

This section covers verification routes (configuration schema version 2), device acceptance evidence and progress
and stall detection. All of it is fixture-tested. No live Dayflow or Claude acceptance has been done.

### Minimum runtime and upgrade order

The minimum runtime is one whose `runtime help` lists `progress` and `verify select ... --prior`. The package
version is not bumped. Upgrade in this order:

1. Update the plugin and runtime on every machine that works on the project.
2. Only then commit a version 2 `kordrun.config.json`, write version 2 evidence or record `progress` records.

An older runtime refuses a version 2 configuration (`version.unsupported`, which stops start and resume) and
version 2 evidence (`evidence.schema-version`). It cannot read a task that contains `progress` or
`progress-state` records ("Unknown audit event type"), which breaks resume, render and report. There is no
rollback for such a task, so keep the newer runtime until the task is finished. Version 1 configurations and
evidence behave as before.

### Reading the verification route (version 2 configurations)

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>]
    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify check <task-dir> --evidence <file>

`--prior` and `--context` with a version 1 configuration are refused (`usage.v2-only`, exit 2).

`verify select` and `verify check` print `route`, `route_summary` and `explanations` (one fixed sentence per
reason code). Each selected command gets one action:

- **run**: the command must run. The printed run lines contain only `run` entries.
- **covered**: another selected command declares it in `covers` (transitively), and neither has extra arguments.
  Reasons: `covered-by-run`, `covered-by-reused`. The covering command must pass for the covered one to count.
  Without `covers`, nothing is collapsed, whatever the names say.
- **reused**: an earlier passing result is carried over. Reasons: `unchanged-snapshot`, `neutral-delta`,
  `reviewed-reuse`.

`route_summary` reads like `{run, covered, reused_automatic, reused_reviewed}`, for example "2 run, 2 covered,
0 reused". A non-empty route with no runs has verdict `passed`, never `review-only`.

Reasons for `run`: `no-prior`, `prior-not-passed`, `content-affecting`, `instruction-changed`,
`mode-or-link-changed`, `reads-neutral-paths`, `argv-changed`, `platform-changed`, `shell-changed`,
`config-sources-changed`, `tools-changed`, `tools-unrecorded` (the tool versions are missing on either side),
and `coverage-blocked-extra-args` (informational, beside the primary code).

`--prior <evidence>` is one task-relative `evidence/*.json`. It must pass full inspection and be version 2 for
automatic reuse. An invalid prior stops select with `prior.invalid` (exit 2). Automatic reuse needs all of:

- the earlier result is `passed`;
- argv, cwd and extra arguments are equal;
- platform, shell and configuration sources are equal;
- tool versions are recorded on both sides and equal;
- the only changes since the run are declared neutral paths (`verification.neutral_paths`);
- the change list is empty, if the command has `reads_neutral_paths: true`.

Reuse follows chains back to where the command actually ran. Every prior hop counts toward a depth limit of 10,
so a task with about 12 or more chained verify rounds must pick an earlier prior or none (`evidence.reuse-depth`).
`--context <file>` is `{"tools": {"<name>": "<version>"}}` (at most 50 entries). It records runner-reported
tool versions, which automatic reuse needs.

Never-neutral paths can never be declared neutral: `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md` and `SKILL.md`
at any depth; `.claude`, `.claude-plugin` and `.github` folders; the root `kordrun.config.json`; `.gitattributes`,
`.gitignore`, `.gitmodules` and `.editorconfig`; manual-acceptance procedure files; and any mode, type or link
change. Matching is case-insensitive. Adding or removing a file is classified like a content change.

**Reviewed reuse.** In decisions version 2, `reuse_reviews: [{command_id, reviewer, rationale}]` can override only
`tools-unrecorded`, `content-affecting` and `reads-neutral-paths`. Any other reason is refused with
`decisions.reuse-review-not-allowed`. A version 1 prior can be used only through a review.

`select` warns `existing-evidence-for-snapshot` when evidence already records the current content fingerprint.
Consider `--prior` instead of running again.

`verify check` recomputes the route from the evidence and rejects a forged one (`evidence.route-mismatch`,
`evidence.prior-mismatch`, `evidence.reused-result-mismatch`, `evidence.results-coverage`,
`evidence.results-sequence`, `evidence.execution-context`, `evidence.reuse-depth`, `evidence.reuse-cycle`).
Result `sequence` numbers count `run` entries only.

**Limits.** Recorded argv, extra arguments and tool versions are reported by the runner. They do not prove what
ran. Tool-level caching needs no forced rerun: a command marked `covered` or `reused` is not run, and for a command
that runs Kordrun counts its exit status even if the tool reported tasks as up to date.

### Device acceptance evidence

Version 2 evidence has a `device` section: a scope (`none`, `targeted`, `expanded`, `full`) with reason codes,
cases, reused cases and runs. `verify check` prints `device_status`:

- `not-applicable`: no `device` section, or scope `none`.
- `passed`: every selected case's last valid outcome is `passed`.
- `incomplete`: a case is `intermittent`, `precondition-unmet` or `not-run`, or has no valid result. `intermittent`
  never counts as passed.
- `failed`: a case's last valid outcome is `failed`.
- `blocked-environment`: a retry chain of environment failures reached the retry limit (default 2,
  `device_acceptance.environment_retry_limit`). Fix the device or emulator environment.

The `verify check` exit code is 0 only when the status is `current`, the verdict passes and `device_status` is
`not-applicable` or `passed`. `ci-readiness` treats `failed` and `blocked-environment` as blocked
(`device-failed`, `device-blocked-environment`) and `incomplete` as pending (`device-incomplete`). A `none` or
`targeted` scope is refused (`device.expansion-required`) when the change since the prior, or since a reused case's
source evidence, touches `device_acceptance.shared_paths`. Reused cases need inspectable version 2 source evidence or
a recorded reviewer and reason (`device.reuse-needs-review`). Every run's `fingerprint` must equal the evidence's
content fingerprint. Environment failures need an issue name (`device.environment-issue-required`). These
rules are fixture-tested only. The shared paths are project configuration, not discovered.

### Progress, stalls and recovery

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" progress <task-dir> [--record] [--now <iso>]

Without `--record` this is a read-only live view. It takes no lock and writes nothing, so it is safe from another
shell while work is pending. `--record` appends `progress-state` records under the task lock, only when the state,
reason code or open wait changed. It also records stalls that happened while nobody looked, with their interval and
`detected_after_fact`. `--now` is for the live view only and is refused with `--record`. Exit codes: 0 for every
state except `probable-stall`, 1 for `probable-stall`, 2 invalid input, 3 precondition (`task-locked`, unknown task,
`config-changed-unresolved`). The JSON has `state`, `reason_code`, `reason`, `recovery_action`, `open_wait`,
`last_progress`, `collector`, `thresholds`, `measures` and `would_record`.

Kordrun never stops, signals or starts a process. A `probable-stall` is advice.

| State | Meaning | What to do |
| --- | --- | --- |
| `idle` | No pending work | Nothing |
| `active` | Recent progress, or inside a declared wait | Nothing |
| `quiet` | No observation for longer than the quiet threshold (default 10 min) | Nothing yet. Records appear at the next phase change or wait |
| `long-running` | Declared work past its expected time, or CI past its threshold | Check the work is still running |
| `waiting-user` | A user wait is open | Answer, then record the wait end |
| `waiting-ci` | A CI wait is open | Check the CI run, then record the wait end |
| `usage-limit-pause` | A usage-limit wait is open until its reset plus grace | After the reset, run `runtime resume <task-dir>` |
| `probable-stall` | No observation past the stall threshold (default 45 min), or a declared wait far past its expected time | Check whether the work is running. If you stop it yourself, continue with `runtime resume <task-dir>` |

Inside a user, CI or usage-limit wait the state is never `probable-stall`. If nothing is observed after a usage
limit resets (plus the grace period), it is `probable-stall` with reason `no-progress-after-usage-reset`. Observations are
task records, `progress` records and, when the collector store is readable and the task has bound sessions,
collector events. Collector events only count as activity. A missing or unreadable collector is reported
(`unavailable`, `unbound` or `available`) and never changes the state by itself. Hook times are receipt times.
On Linux the collector is expected to be `unavailable`.

Default thresholds are untested starting points. Version 2 projects can override them under `progress.thresholds`
and a command's `expected_minutes`.

**Recording waits.** Coordinators record `progress` events through `runtime record` only at phase changes and
when a wait starts or ends. A repeated record in the same phase without a wait is rejected. Wait kinds are
`command`, `device`, `agent`, `user`, `ci` and `usage-limit`. `ref` is a command ID or head SHA, never a session ID or
agent ID. `expected_minutes` is accepted only when a command or device wait starts. Each dispatch without a
result counts as an implicit agent wait.

**Declaring a usage-limit pause, including after the fact.**

```json
{"type":"progress","phase":"verify","wait":{"kind":"usage-limit","action":"start","resets_at":"2026-12-08T22:00:00Z"}}
```

If you notice the pause only later, declare it with `"declared_after_fact": true` and `"started_at": "<ISO time>"`
on the `start` record. The next `progress --record` or `runtime resume` appends a new `progress-state` with
`supersedes` and the reason `reclassified-by-declaration`. Older records are never edited. Only usage-limit starts
can be declared after the fact.

**Stopping a process yourself.** Stop it in your own shell, then run `runtime resume <task-dir>`. Resume
re-resolves configuration. Only for tasks that already contain `progress` or `progress-state` records, it also
appends the recorded state. Other tasks and their resume output are unchanged. A held lock is reported as
`task-locked` and never fails the resume.

`status.md` shows the last recorded state, labelled "Recorded state, not live; run `runtime progress <task>`". The
audit report adds a "Progress measures" section built only from recorded states. `--record` and the resume
integration need a git repository for the task lock.
````

## Item 4: status lines and roadmap note

**README.md** (line 17). Old text:
```
Permission profiles (step 8: `kordrun permissions preview|apply|status|remove`, user-level, static, applied only by explicit `apply`) are fixture-tested; live acceptance is recorded in the roadmap step 8 checklist.
```
New text (same text plus this appended sentence):
```
 Verification reuse and coverage (configuration schema version 2, `verify select --prior/--context`, route explanations), scoped device acceptance evidence with CI-readiness device reasons, and progress and stall detection (`runtime progress`) are implemented and fixture-tested; live Dayflow and Claude acceptance has not been done (see [USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md#diagnostics-and-recovery)).
```

**AGENTS.md** (line 20). Old text:
```
live acceptance is recorded in the roadmap step 8 checklist. A Linux service (step 9)
```
New text:
```
live acceptance is recorded in the roadmap step 8 checklist. Verification reuse and coverage (config schema version 2), scoped device acceptance evidence and progress/stall detection (`runtime progress`) are fixture-tested, with no live Dayflow or Claude acceptance. A Linux service (step 9)
```

**CLAUDE.md**. Old text:
```
live acceptance is recorded in the roadmap step 8 checklist. A Linux service (step 9)
```
New text: the same as the AGENTS.md replacement. The wording matches across all three files.

**docs/WORKFLOW_PLATFORM_ROADMAP.md.** Insert before `## Current implementation references`:
```markdown
## Delivery note (unnumbered): verification reuse and stall detection

Task `2026-12-08-verification-reuse-stall-detection` adds configuration schema version 2 (`covers`, `expected_minutes`, `reads_neutral_paths`, `verification.neutral_paths`, `device_acceptance`, `progress.thresholds`), per-snapshot verification routes with automatic and reviewed reuse, scoped device evidence with `device_status` (also read by `ci-readiness`) and `runtime progress` with recorded `progress-state` records. This is not a numbered step. It is fixture-tested only, with no live Dayflow or Claude acceptance, no package version bump and no process control. Hosted CI results are reported in the pull request. See [USER_WORKFLOWS.md](USER_WORKFLOWS.md#diagnostics-and-recovery).
```

## Item 2: one line per file

- `docs/WORKFLOW_CONFIG_CONTRACT.md`
  - Add a new top-level section after section 15, for example `## 16. Schema version 2`. It would cover:
    - the v2 fields: `covers`, `expected_minutes` (1–1440), `reads_neutral_paths`, `verification.neutral_paths`, `device_acceptance`, `progress.thresholds`;
    - the rule codes `covers.unknown-command`, `covers.self`, `covers.cycle`, `neutral.path-rule`, `device.path-rule`, `neutral.inside-tasks-root`, `neutral.never-neutral` and `progress.threshold-order`;
    - the never-neutral list, and that defaults live in the consumer modules.
  - Amend the section 8 versioning bullet ("supported: 1, 2"; v2 is read only when declared).
  - The title line says "(schema version 1)". Leave the title, or add "and 2 (section 16)".
  - **Test risk:** AC-21 in `tests/config-contract.test.mjs` reads text between `\n## 3.` and `\n## 4.` and compares table rows starting `| \`` with the v1 schema. Do not add v2 field rows to section 3. Do not start any new heading with `## 3.` or `## 4.`. A section after 15 is safe. Line 3 and the section 8 prose are not asserted.
- `docs/CONFIG_LOADER.md`
  - Change line 73 to say `version.unsupported` now means a version outside 1 and 2.
  - Add the v2 codes to "Codes", under project semantics.
  - Add the v2 schema file `project-config.v2.schema.json` to the file list on line 5, noting it is read only for a document that declares version 2.
  - Describe the v2 effective fields: `covers`, `expected_minutes`, `reads_neutral_paths`, `verification.neutral_paths`, `device_acceptance`, `progress`. v1 resolves byte-identically, and the resolution record keeps `schema_version: 1`.
  - Under "Consumed by the plugin runtime", add `progress` (thresholds from the latest recorded resolution) and the `--prior`/`--context` select options.
  - No test asserts this file's text.
- `docs/workflow-config/VALIDATION_CASES.md`
  - Row R-03a-c (line 65): change `2 (newer)` to `3 (newer)` and the "supported set stated (1)" text to "(1, 2)".
  - Update the H-02 text (`schema_version` required and const 1) to mention a v2 schema.
  - Add a "Schema version 2 cases" section listing each loader rule code, citing `tests/config-v2.test.mjs`, and the route and device cases citing `tests/verification-route.test.mjs` and `tests/device-scope.test.mjs`.
  - Add the progress cases citing `tests/progress-classifier.test.mjs` and `tests/progress-runtime.test.mjs`.
  - Mark all of these "Fixture".
  - Confirmed in `tests/config-loader.test.mjs`: R-03a already uses `'3'`. No test reads this file.

## Item 3: one line per file

- `plugin/docs/AUDIT.md`
  - Add `progress` (input mode) and `progress-state` (written only by the runtime, refused by `record --input`) under the record types, with shapes and the privacy rule (no session IDs, agent IDs or models).
  - Add the frequency rule "progress records are limited to phase changes and wait start/end".
  - Add the wait rules: at most one open wait per kind and ref; `started_at` only with `declared_after_fact`; `resets_at` only on a usage-limit start.
  - Note that older recorders cannot read tasks with these records.
  - In "Reusing verification", add version 2 evidence: `route`, `prior`, `execution_context`, `reused_results`, `device`. Document the exit-code rule with `device_status`, the check diagnostic codes and the depth limit. Say that version 1 evidence is unchanged.
  - Say `status.md` and the report show recorded state only, and that tasks without progress records render byte-identically.
  - **Test risk:** `tests/plugin-install.test.mjs` edits `docs/AUDIT.md` only by appending text or injecting bytes, and checks hashes and identity. It asserts no AUDIT content, so appending is safe. The plugin hash changes by design. The file-list count (45 files, 21 modules, 3 assets) concerns the package list. Implementer A already added three modules and one asset to `scripts/plugin-package.mjs`, so the test writer's count update must match; I did not verify it.
- `plugin/docs/WORKFLOW.md`
  - In "Configured verification, delivery and CI", add the select options `[--prior <evidence>] [--context <file>]`, the route actions, the version 2 template (run lines for `run` entries only) and `device_status` in the check output.
  - Add a "Progress" paragraph: `runtime progress`; records only at phase changes and wait start/end; declare usage-limit pauses, including after the fact; no process control.
  - Add that `ci-readiness` reads `device_status`.
  - **Test risk:** no test asserts WORKFLOW.md content.
- `plugin/docs/FOLLOW_UP.md`
  - In "Work, verification and review", add: pass `--prior` the last passing evidence of the original round so unchanged or neutral-only snapshots are reused or covered; a follow-up that changes `progress` or declares waits records them the same way.
  - Keep the existing sentence on manifest and environment comparison.
  - **Test risk:** `tests/plugin.test.mjs` only checks that `docs/FOLLOW_UP.md` ships. It asserts no text.
- `plugin/skills/test/SKILL.md`
  - Step 2: add `[--prior <evidence>] [--context <file>]` for version 2 configurations. Say the printed `route` and `explanations` are quoted in the result, and only `run` lines are executed.
  - Step 4: for version 2 evidence use the template's `reused_results` and `route` unchanged, and fill `device` only when device acceptance applies. Choose the scope (`targeted` for a reproducible issue, `expanded` or `full` when shared paths changed), and rerun only the cases the scope requires.
  - Step 5: also read `device_status` and `route_summary`.
  - Add `progress` records only at phase changes and at the start and end of a command or device wait, with `ref` as the command ID.
  - Note that argv and tool versions are runner-reported.
  - **Test risk:** no test asserts the test skill text.
- `plugin/skills/follow-up/SKILL.md`
  - Add one sentence: record progress only at phase changes and wait start/end, declare usage-limit pauses (also after the fact), and use `runtime progress`.
  - **Test risk:** no test asserts the follow-up skill text.
- `plugin/skills/task/SKILL.md`
  - Same one-sentence progress and wait guidance.
  - **Test risk:** `OV-20` in `tests/override-runtime.test.mjs` matches `/runtime override|override <task/` and `/local-commit|local commit/` in this file (and bug). Do not remove those phrases.
  - Also consider `plugin/skills/bug/SKILL.md`, which `OV-20` also reads, for the same sentence. It was not in the assignment.
- `plugin/skills/ci/SKILL.md`
  - Step 3: say `device-failed` and `device-blocked-environment` are blocked and `device-incomplete` is pending.
  - Add that this is a reason from the verification evidence, to be reported and not waived.
  - Add that a CI wait is recorded with `progress` (kind `ci`, `ref` the head SHA) at the start and end of polling.
  - **Test risk:** no test asserts the ci skill text.

## Unconfirmed and not covered

- **Not confirmed in code:**
  - the v1-prior-only-through-review rule is stated in a comment at `verification.mjs:669` but I did not trace the code that enforces it;
  - the three overridable reason codes are enforced in `verification-route.mjs` near line 266, and I did not re-read that code;
  - that Windows PowerShell 5.1 handles the `--context` file encoding like other inputs.
- **Not read:** the `device` field shapes beyond the plan §4 text, and the check codes for them, were taken from the plan and the implementer reports.
- **Not drafted:** `docs/WORKFLOW_AUDIT_RECORDS.md`, which plan §10 names as "the audit-records doc". It was not in the D016 list. `plugin/skills/bug/SKILL.md` is the same case.
- **Wording to confirm:** my "wait far past its expected time" wording for `probable-stall` should be checked against `progress.mjs` `reasonText`.

Files read for this report:
- `c:\Users\mmiha\Programming\kordrun-verification\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun-verification\README.md`
- `c:\Users\mmiha\Programming\kordrun-verification\AGENTS.md`
- `c:\Users\mmiha\Programming\kordrun-verification\docs\WORKFLOW_PLATFORM_ROADMAP.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\docs\AUDIT.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\docs\FOLLOW_UP.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\skills\test\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\skills\ci\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\skills\follow-up\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\skills\task\SKILL.md`

`CLAUDE.md` came from the injected project instructions, not a fresh read. I did not read the current CLAUDE.md text in the worktree. The CLAUDE.md patch assumes the old text matches the instructions shown above, so check that before applying.
