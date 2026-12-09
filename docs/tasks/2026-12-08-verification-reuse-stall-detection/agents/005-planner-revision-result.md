# D005 result (W-planner, completed)

Exact final report returned by the resumed planner, copied from its completion notification. Reported usage: 23 tool
uses, 405243 ms, 265200 subagent tokens (cumulative for the runtime).

---

# Plan revision 005: verification route per snapshot, scoped device checks, progress and stall detection

Second revision of the draft, for D005 (worker W-planner, read-only). It folds in every critique finding (B1–B3, M1–M8, m1–m7), the user's corrected Q3 answer and coordinator decisions C1–C5. Sections the critique did not touch are kept short.

## 0. Facts confirmed for this revision

**Effective resolution today:**
- `buildResult` hardcodes `schema_version: 1` both in the effective block and in the resolution record.
- `resolved_commands[id]` has exactly these fields: argv, cwd, exclusive_group, extra_args, description (`tools/workflow/config-loader.mjs:1354-1361`, `:1378`, `:1384`, `:1412`).

**Tests that will need changing:**
- The list of `config-loader.mjs` exports is asserted exactly (`tests/config-contract.test.mjs:220`), so no new loader export is allowed.
- `tests/config-loader.test.mjs` asserts `[1]` at `:104`, and test R-03a uses `2` as the example of an unsupported version (`:478`).
- The `packageCopy` helper copies only the three config modules, the defaults file and the v1 schema (`:251-259`). So the v2 schema must be read lazily.
- Files listed exactly in tests:
  - the AT-12 import map (`tests/verification.test.mjs:971-981`);
  - the hook-path `forbidden` list (`:702`);
  - `RUNTIME_FILES` and `ASSET_FILES` (`tests/plugin-install.test.mjs:28-30`);
  - the CRLF copy list (`tests/plugin.test.mjs:65`, `:69`);
  - `runtimeFiles` and `assetFiles` in `scripts/plugin-package.mjs:12-16`.

**Collector (`tools/workflow/agent-audit.mjs`):**
- Hook events carry `timestamp_source: 'hook_received'` (`:96`).
- `api_request` events carry `'event'` or `'received'` (`:137-147`, `:162-164`).
- The existing way to read events is `collectSources(root, {dataDir})` in `audit-report.mjs:538`.

**Task records (`tools/workflow/task-record.mjs`):**
- A task may hold at most 10,000 records (`:390`).
- `recordTask` stamps `recorded_at` from `new Date()` (`:741`).

## 1. Goal and exclusions (unchanged except as noted)

**Goal.** The three behaviours from the request, fixture-tested and delivered in one PR to `main`.

**Exclusions:**
- No process termination.
- No live Dayflow run and no Dayflow change (C3).
- No npm publication.
- No reuse across tasks.
- No per-command input lists.
- No change to CI readiness.
- No change to the step 8 permission profiles.
- No change to the collector.
- **C4, extended:** this task's own audit records no `progress` or `progress-state` records. Its own verification evidence stays version 1 or unconfigured; this repository has no `kordrun.config.json`, and the installed 0.2.0-dev runtime rejects version 2 evidence and the new record types.

## 2. Config schema v2 (Implementer A)

### 2.1 Files and loading

- **New schema file.** `docs/workflow-config/project-config.v2.schema.json` is a copy of v1 with `schema_version` const `2` and the additions below.
- **The v1 schema file stays byte-identical.**
- **Loader version list.** `SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1, 2])`.
- **Lazy loading.** The v2 schema is read, and its keywords checked, only when a document declares version 2. A loader copy that has only the v1 schema therefore keeps working for v1 files.
- **No new exports.** The loader export list stays exactly as it is. The loader does its own cycle check and imports no new module.
- **Version diagnostic text.** It becomes `(supported: 1, 2)`, and the version-missing fix stays `add "schema_version": 1`.

### 2.2 New fields (version 2 only; in a v1 file they are unknown keys and errors, as today)

| Pointer | Type and bounds | Default when absent |
| --- | --- | --- |
| `/commands/<id>/covers` | array of command IDs, `minItems` 1, unique | none |
| `/commands/<id>/expected_minutes` | integer, 1–1440 | none (the progress threshold applies) |
| `/commands/<id>/reads_neutral_paths` | boolean | `false` |
| `/verification/neutral_paths` | array of `{ $comment?, path: relativePath, kind: "file" or "directory", extensions?: unique non-empty array of strings matching ^\.[A-Za-z0-9]{1,16}$ }` | `[]` |
| `/device_acceptance` | object (closed): `{ $comment?, shared_paths?: array of {$comment?, path, kind}, full_suite_policy?: text, environment_retry_limit?: integer 0–3 }` | absent |
| `/progress` | object (closed), requires `thresholds` | absent |
| `/progress/thresholds` | object (closed) with at least one of: `quiet_minutes`, `long_running_minutes`, `agent_long_running_minutes`, `probable_stall_minutes`, `usage_limit_grace_minutes`, `ci_long_running_minutes` (each integer 1–1440), or `stall_multiple` (integer 2–10) | — |

### 2.3 Loader rules for version 2 (load-time errors, contract format)

| Code | Pointer | Meaning |
| --- | --- | --- |
| `covers.unknown-command` | `/commands/<id>/covers/<n>` | Names a command ID that does not exist |
| `covers.self` | same | A command covers itself |
| `covers.cycle` | `/commands/<id>/covers` | A cycle in the transitive closure; the message names the cycle |
| `neutral.path-rule` and `device.path-rule` | the entry's `/path` | The loader path rules (`classifyPathRule`), applied lexically. The path need not exist |
| `neutral.inside-tasks-root` | the entry's `/path` | The entry equals or lies inside `tasks.root` |
| `neutral.never-neutral` | the entry's `/path` | The entry names a never-neutral path exactly (§3.1), for example `CLAUDE.md`, `.github` or `kordrun.config.json` |
| `progress.threshold-order` | `/progress/thresholds/quiet_minutes` | `quiet_minutes` is not below `probable_stall_minutes`, compared after merging the defaults in §5.3 (the loader uses its own copy of those two numbers) |

There is no rule tying `covers` to the exclusive group (M4: the group is only a concurrency lock).

### 2.4 Effective resolution

**Version 1 files resolve byte-identically.** No new key appears anywhere, including `resolved_commands` and `verification`. A test compares the old and new output.

**Version 2 files:**
- `effective.schema_version: 2`. The resolution record keeps its own `schema_version: 1`, because that describes the record format.
- `effective.resolved_commands[id]` gains `covers` (the declared list, `[]` when absent; the closure is not stored), `expected_minutes` (number or `null`) and `reads_neutral_paths` (boolean).
- `effective.verification`: `{ rules, neutral_paths }`, with `neutral_paths` always present.
- `effective.device_acceptance`: `{ shared_paths: [], full_suite_policy: null, environment_retry_limit: null }`. Values are filled from the file. The defaults belong to the consumer module.
- `effective.progress`: `{ thresholds: {only the keys the project declared} }`, or `{ thresholds: {} }` when absent.

**Defaults live in the consumer modules** (`progress.mjs`, `device-scope.mjs`), not in `config-defaults.v1.json`, which is not changed.

## 3. Verification route (Implementer A)

### 3.1 Classifying a change between two manifests

`classifyDelta(beforeManifest, afterManifest, spec)` lives in `verification-route.mjs` and is pure.
- Inputs are manifests already validated by the caller (`deps.validateManifest`).
- `spec = { neutralPaths: effective.verification.neutral_paths, procedures: [manual_acceptance[].procedure] }`.

It returns:
```
{ before_fingerprint, after_fingerprint, unchanged,
  entries: [{ path, change: 'added'|'removed'|'content'|'mode'|'type'|'link-target', neutral, reason_code }],
  neutral: [path], affecting: [path], neutral_only }
```

**How the change kind is chosen:** the type differs → `type`; both are links with different targets → `link-target`; both are files and the mode differs → `mode`; the hash differs → `content`.

**Entry reason codes:**
- `neutral-path`
- `never-neutral`
- `not-declared-neutral`
- `extension-mismatch`
- `mode-change`
- `type-change`
- `link-change`

**When an entry is neutral:** all of the following hold:
- the change kind is `added`, `removed` or `content`;
- the path is not never-neutral;
- the path matches a `file` entry exactly, or lies under a `directory` entry;
- if the entry has `extensions`, the path's extension (compared case-insensitively) is in that list.

Additions and removals are classified exactly like content changes. Commands that read neutral files are protected by `reads_neutral_paths` (M1), not by special handling of additions.

**`NEVER_NEUTRAL`** is a frozen, exported list. A path is never neutral if any of these apply:
- **Instruction file names at any depth** (case-insensitive): `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `SKILL.md`.
- **Folders at any depth:** `.claude`, `.claude-plugin`, `.github`.
- **Exact path:** `kordrun.config.json` at the repository root.
- **Tool settings files at any depth:** `.gitattributes`, `.gitignore`, `.gitmodules`, `.editorconfig`.
- **Manual-acceptance procedures:** every `manual_acceptance[].procedure` path.
- **Any `mode`, `type` or `link-target` change.**

### 3.2 Route actions and reason codes

| Action | Reason codes (`reason_codes[0]` is the primary one) |
| --- | --- |
| `run` | `no-prior`, `prior-not-passed`, `content-affecting`, `instruction-changed`, `mode-or-link-changed`, `reads-neutral-paths`, `argv-changed`, `platform-changed`, `shell-changed`, `config-sources-changed`, `tools-changed`, `tools-unrecorded`, `coverage-blocked-extra-args` (informational, beside the primary code) |
| `covered` | `covered-by-run`, `covered-by-reused` |
| `reused` | `unchanged-snapshot`, `neutral-delta`, `reviewed-reuse` |

`verify check` explanations put each code into a fixed English sentence.

### 3.3 Coverage rules (M4)

- The closure of `covers` is transitive.
- A selected command C is `covered` when another selected command K has C in its closure and both of these hold:
  - K has no extra arguments in `decisions.extra_args`;
  - C has no extra arguments.
- K is the first such command in selection order that is not itself covered.
- The entry records `covered_by: K` and `covering_action`, which is K's final action (`run` or `reused`).
- Coverage is decided before reuse. Reuse is evaluated only for commands that are not covered.
- If K fails, C is not satisfied.
- Kordrun never adds a command to the selection.

### 3.4 Reuse rules (M3, m3)

**Inputs:**
- `verify select --prior <evidence>` points at one task-relative `evidence/*.json`. It must pass full inspection and be version 2 for automatic reuse.
- An invalid prior stops select with exit 2 and the code `prior.invalid`.

**Chains.** For command X, follow the prior's route: if X was `reused` there, follow `reuse.ran_in`, at most 10 deep, refusing cycles. This gives `ran_in`, the evidence where X actually ran, with its manifest and result.

**Automatic reuse requires all of:**
1. The `ran_in` result is `passed`.
2. The argv hash, cwd and extra arguments are equal (from the selection entries).
3. The execution context is equal: platform, shell, `project_sha256`, `shared_sha256`.
4. `tools` is non-null on both sides, and equal.
5. `classifyDelta(ran_in manifest, current manifest)` is `neutral_only`.
6. If X has `reads_neutral_paths: true`, the change list is empty.

**Reviewed reuse.** Decisions version 2 add `reuse_reviews: [{command_id, reviewer, rationale}]`.
- A review may override only these failure codes: `tools-unrecorded`, `content-affecting`, `reads-neutral-paths`.
- A review is refused for `argv-changed`, `platform-changed`, `shell-changed`, `config-sources-changed`, `tools-changed`, `instruction-changed`, `mode-or-link-changed`, `prior-not-passed`. The diagnostic is `decisions.reuse-review-not-allowed`.
- A version 1 prior can be used only through reviewed reuse.

**Execution context** (`--context <file>`). The file is `{"tools": {"<name>": "<version>"}}`:
- names match `^[a-z][a-z0-9._-]{0,63}$`;
- versions are text up to 200 characters;
- at most 50 entries;
- the leak scan applies.

The docs must state plainly that recorded argv, extra arguments and tool versions are reported by the runner and do not prove what ran. Planner Shortcuts 005 recorded `extra_args: {}` while it ran `--rerun`.

**Tool caching (m7).** A command that Kordrun marks `covered` or `reused` needs no forced rerun at tool level. For a command that runs, Kordrun counts its exit status, even if the tool reported tasks as up to date.

### 3.5 Evidence version 2

**Version 1 evidence is checked exactly as today.**

**Top-level fields** (exactly these): `schema_version: 2`, `kind`, `task_id`, `project_id`, `configuration`, `content`, `shell`, `shell_detail`, `decisions` (decisions version 2), `selection` (unchanged `computeSelection` output), `prior`, `execution_context`, `route`, `results`, `reused_results`, `review_only_results`, `manual`, `additional_checks`, `device`. There is no `reuse` field.

**Field shapes:**
- `prior`: `null`, or `{ path, sha256 }`.
- `execution_context`: `{ platform, shell, project_sha256, shared_sha256, tools: {…} | null, tools_source: 'runner-reported' | null }`.
- `route[]`, in selection order: `{ command_id, action, reason_codes, covered_by, covering_action, satisfies_rules (C's from_rules), reuse }`.
  - `reuse` is `null`, or `{ basis: 'automatic' | 'reviewed', ran_in, ran_in_sha256, ran_in_manifest_path, delta: { neutral, affecting }, reviewer, rationale }`.
- `results[]`: one per `run` entry, in the same shape as version 1. `sequence` is the 1-based position among the `run` entries in route order (m4).
- `reused_results[]`: `{ command_id, ran_in, result }`. `result` must deep-equal the result for that command in `ran_in`.
- `device`: see §4.

**How `verify check` decides on version 2 evidence:**
- It recomputes the route from:
  - the decisions;
  - the referenced resolution, which must have `effective.schema_version: 2`; otherwise the diagnostic is `evidence.schema-version`;
  - the prior, inspected recursively;
  - the evidence's own manifest as "current";
  - `execution_context`.
- Diagnostic codes:
  - `evidence.route-mismatch`
  - `evidence.prior-mismatch` (the prior's hash differs)
  - `evidence.reused-result-mismatch`
  - `evidence.results-coverage`
  - `evidence.results-sequence`
  - `evidence.execution-context`
  - `evidence.reuse-depth`
  - `evidence.reuse-cycle`

**Verdict:**
- The verdict values are unchanged (`passed`, `failed`, `incomplete`, `review-only`), so `delivery.mjs` and `ci-readiness.mjs` keep working. Implementer A confirms they read only `status`, `verdict` and the exit code.
- Every `run` must pass, every reused result is a pass, and every `covered` entry needs its covering command to have passed.
- A route that is not empty but has no runs counts as `passed`, never `review-only`.
- New output fields:
  - `route_summary: { run, covered, reused_automatic, reused_reviewed }`;
  - `explanations: [{ command_id, action, reason_codes, text }]`;
  - `device_status` (§4).
- **Exit code** stays 0 only when the status is `current`, the verdict passes, and `device_status` is `not-applicable` or `passed`.
- The user guide wording: "passed: 2 run, 2 covered, 0 reused".

**CLI:**
```
verify select <task> --decisions <f> --shell powershell|posix [--prior <evidence>] [--context <file>]
```
- With a version 2 configuration, select always produces a version 2 template: rendered lines for `run` entries only, `reused_results` pre-filled, and a warning `existing-evidence-for-snapshot` listing evidence already recorded for the current fingerprint.
- `--prior` or `--context` with a version 1 configuration is a usage error: `usage.v2-only`, exit 2.

## 4. Device section (Implementer A, `device-scope.mjs`) (M5)

```
device: null | {
  scope: 'none'|'targeted'|'expanded'|'full',
  reason_codes: [≥1 of reproduces-issue|covers-changed-behavior|shared-behavior-changed|evidence-invalidated|
                 project-policy|user-instruction|no-device-impact],
  reason: text≤2000, policy_note: text|null,
  cases: [{ id: text≤400, purpose: 'reproduction'|'changed-behavior'|'regression'|'policy' }],
  reused_cases: [{ id, from: task-relative evidence path, basis: 'automatic'|'reviewed',
                   delta: {neutral, affecting}|null, reviewer: text|null, rationale: text|null }],
  runs: [{ run_id: ^R[0-9]{3}$, device_label: text≤200, fingerprint: hex64, retry_of: run_id|null,
           status: 'completed'|'invalid'|'environment-failure', environment_issue: ISSUE|null, note: text|null,
           results: [{ case_id, outcome: 'passed'|'failed'|'invalid'|'precondition-unmet'|'intermittent'|'not-run',
                       environment_issue: ISSUE|null, counts: {tests,failures,errors,skipped}|null, evidence_path|null }] }] }
ISSUE = emulator-unresponsive|system-dialog|display-state|device-offline|boot-timeout|install-failed|host-tooling|other
```

**Check rules** (`checkDevice`):

| Code | Rule |
| --- | --- |
| `device.shape` | The shape above, checked exactly |
| `device.none-with-cases` | A `none` scope has cases or runs |
| `device.targeted-needs-case` | A `targeted` scope needs at least one case with purpose `reproduction` or `changed-behavior` |
| `device.expansion-required` | The scope is `none` or `targeted`, and the change since the route's prior, or since any reused case's `from` manifest, touches `device_acceptance.shared_paths` |
| `device.reuse-needs-review` | `from` is not inspectable version 2 evidence with a manifest, and the basis is not `reviewed` with a reviewer and reason |
| `device.reuse-automatic-not-neutral` | Basis `automatic`, but the recomputed change list (from the manifest of `from` to this manifest) has affecting entries. The recorded `delta` must equal the recomputation |
| `device.reuse-case-unknown` | `from` is version 2 and has no `passed` last outcome for that case ID |
| `device.environment-issue-required` | A run with status `invalid` or `environment-failure` has no issue, a result with outcome `invalid` has no issue, or the issue is `other` without a note |
| `device.retry-unknown` | `retry_of` names a missing or later run |
| `device.retry-limit-exceeded` | In a chain where each predecessor was `invalid` or `environment-failure`, the retries exceed `environment_retry_limit` (default `DEFAULT_RETRY_LIMIT = 2`) |
| `device.run-fingerprint` | A run's fingerprint differs from `content.fingerprint`. Earlier builds may only be reused cases |

**`device_status`:**
- `not-applicable`: `device` is `null` or the scope is `none`.
- `blocked-environment`: the last run in some chain is an environment failure and the chain has reached the retry limit.
- `failed`: any case's last valid outcome is `failed`.
- `incomplete`: any case's last valid outcome is `intermittent`, `precondition-unmet` or `not-run`, or a selected case has no valid result.
- `passed`: otherwise.

`intermittent` never counts as passed.

## 5. Progress and stall detection (Implementer B)

### 5.1 Inputs (user's corrected Q3 answer)

**Observations** are a list of `{ at, source: 'record' | 'progress' | 'collector', kind, timestamp_source: 'recorded' | 'event' | 'received' }`:
- every task record's `recorded_at`;
- `progress` records;
- collector events, only when the store can be read and the task has bound sessions: `api_request`, `SubagentStart`, `SubagentStop`, and `PostToolUse`/`PostToolUseFailure` for Agent/Task.

Collector events count only as positive activity; their absence is never used. The collector status is reported as `available`, `unbound` (store present but no session bound to the task) or `unavailable` (no store, or a read error; a warning is shown and the command does not fail). On Linux, `unavailable` is expected.

**Waits** come from `progress` records with a wait. Each active dispatch (dispatch without a result) also opens an implicit wait of kind `agent`.

### 5.2 States and precedence (the first match wins)

1. **`idle`**: there is no pending work. Pending work means a dispatch without a result, or no final outcome recorded since the latest follow-up start.
2. **`waiting-user`**: a user wait is open.
3. **Usage-limit wait open:**
   - `usage-limit-pause` while `now < resets_at + grace`, or while `resets_at` is null;
   - otherwise `probable-stall` with reason `no-progress-after-usage-reset`, if nothing has been observed since `resets_at + grace`;
   - otherwise `active`.
4. **CI wait open:** `waiting-ci` up to the CI threshold, then `long-running` with reason `ci-long-running`. Never a stall.
5. **Command, device or agent wait open.** E is the expected time:
   - for a command: the wait's `expected_minutes`, else `resolved_commands[ref].expected_minutes`, else `long_running_minutes`;
   - for an agent: `agent_long_running_minutes`.

   Then:
   - elapsed ≤ E → `active` (`in-declared-wait`);
   - E < elapsed ≤ E × `stall_multiple` → `long-running` (`wait-past-expected`), whether or not anything is observed (M7);
   - elapsed > E × multiple → `probable-stall` (`wait-exceeded`) if nothing has been observed for `probable_stall_minutes`, otherwise `long-running`.
6. **No wait open.** Let "since" be the time since the last observation:
   - since ≤ quiet → `active` (`recent-progress`);
   - since ≤ probable-stall threshold → `quiet` (`quiet-period`);
   - otherwise `probable-stall` (`no-progress`).

**Other reason codes:** `user-input-pending`, `ci-pending`, `usage-limit-declared`, `no-pending-work`, `recovered`, `reclassified-by-declaration`.

### 5.3 Default thresholds (`DEFAULT_THRESHOLDS`)

| Threshold | Default |
| --- | --- |
| quiet | 10 min |
| long running (commands) | 15 min (the longest recorded Dayflow build was 11m 36s) |
| agent long running | 60 min |
| stall multiple | 3 |
| probable stall | 45 min |
| usage-limit grace | 15 min |
| CI long running | 30 min |

`mergeThresholds(project)` returns `{ thresholds, source: { <key>: 'default' | 'project' } }`. These numbers are untested starting points.

### 5.4 Measures

Measured over `[start, end]`, where start is the task's first record and end is now (live) or the evaluation time:
- `wait_ms`: the union of user, CI and usage-limit waits.
- `declared_work_ms`: the union of command, device and agent waits, minus wait time.
- `observed_activity_ms`: the union of gaps of at most the quiet threshold between consecutive observations, minus the two above.
- `unobserved_ms`: the rest.

**Identity:** `elapsed_ms = wait_ms + declared_work_ms + observed_activity_ms + unobserved_ms`, all at least zero. Overlaps are assigned in the order wait, then declared work, then activity.

### 5.5 Recording gaps after the fact (M6)

**When it runs:**
- on `progress --record`;
- on `runtime resume`, but only for tasks that already contain at least one `progress` or `progress-state` record, so historical tasks and their resume output are untouched.

**What it does:**
1. `detectGaps` finds intervals since the last `progress-state` record that were outside user, CI and usage-limit waits and outside declared work below the stall multiple, and in which nothing was observed for longer than the probable-stall threshold.
2. Each gap is appended as a `probable-stall` with `detected_after_fact: true`, its `interval`, and `detected_at = now`.
3. Then the current state is appended, `recovered` when it is a recovery.

**Usage limits declared later.** A usage-limit wait declared after the fact (`declared_after_fact: true`, `started_at`, `resets_at`) that overlaps a recorded stall produces a new `progress-state` with `supersedes: <sequence>` and the reason `reclassified-by-declaration`. Older records are never edited.

**Write rules.** Appends hold `withTaskLock`. A held lock makes `--record` exit with precondition 3; resume reports `progress: { recorded: false, reason: 'task-locked' }` and never fails because of it.

### 5.6 Record shapes

**`progress`** (input mode, via `runtime record`):
```
{ type:'progress', phase: text≤200, step: text≤400|null, counter: {done ≥0, total ≥1}|null,
  wait: null | { kind: command|device|agent|user|ci|usage-limit, action: start|end, ref: text≤200|null,
                 expected_minutes: 1–1440|null, resets_at: ISO|null, declared_after_fact: bool, started_at: ISO|null },
  note: text≤400|null }
```
Rules enforced:
- **m6, frequency:** a record is allowed only when its phase differs from the last `progress` phase, or it starts or ends a wait. Otherwise the error is "progress records are limited to phase changes and wait start/end".
- An `end` needs an open wait of the same kind and ref. At most one wait may be open per kind and ref.
- `started_at` only together with `declared_after_fact`.
- `ref` is a command ID, a head SHA or null. The docs forbid session and agent IDs in it.

**`progress-state`** (stored mode, written only by the runtime):
```
{ type:'progress-state', state, previous_state, phase, reason_code, reason, recovery_action,
  last_progress: {sequence|null, at, source, timestamp_source}|null, interval: {from,to}|null,
  detected_at, detected_after_fact, supersedes: int|null, thresholds, thresholds_source,
  collector: available|unbound|unavailable,
  measures: {elapsed_ms, wait_ms, declared_work_ms, observed_activity_ms, unobserved_ms} }
```
- **m5, privacy:** no session IDs, agent IDs or models.
- Collector-derived times keep their `timestamp_source`.
- `recovery_action` is a fixed template, for example: "Check whether the work is still running. Kordrun does not stop processes. If you stop it, continue with `runtime resume <task>`."

### 5.7 CLI and where state is shown

**Command:**
```
progress <task-dir> [--record] [--now <iso>]
```
- **Without `--record`** it is the read-only live view: no lock, no writes, safe to run from another shell while work is pending.
- **`--now`** is refused together with `--record` (exit 2).
- **Exit codes:** 0 for any state except `probable-stall`; 1 for `probable-stall`; 2 for invalid input; 3 for a precondition (task lock, unknown task).
- **Output** is `kordrun-progress` with: `evaluated_at`, `state`, `previous_recorded_state`, `reason_code`, `reason`, `recovery_action`, `phase`, `open_wait`, `last_progress`, `collector`, `thresholds`, `thresholds_source`, `measures`, `recorded` (paths).
- **`--record`** appends only when the state, reason code or open wait has changed.

**`status.md`** shows the last recorded `progress-state` and open waits, labelled "Recorded state, not live; run `runtime progress <task>`". The section appears only when such records exist, so existing views stay byte-identical. It never shows a live classification.

**`audit-report`** adds a "Progress measures" section built from recorded `progress-state` records only: the transitions plus the measures of the last record.

## 6. Minimum runtime and upgrade order (M8)

This goes into `docs/USER_WORKFLOWS.md` and the contract.

**Minimum runtime.** A runtime whose `runtime help` lists `progress` and `verify select … --prior`. That is the first build from this PR. The package version is not bumped.

**Upgrade order:**
1. Update the plugin and runtime on every machine that works on the project.
2. Only then commit a version 2 `kordrun.config.json`, write version 2 evidence, or record `progress` records.

**What older runtimes do:**
- refuse a version 2 config with `version.unsupported`, which stops start and resume;
- refuse version 2 evidence with `evidence.schema-version`;
- cannot read a task that contains `progress` or `progress-state` records ("Unknown audit event type"), which breaks resume, render and report.

There is no rollback for such a task; keep the newer runtime until the task is finished.

## 7. Ownership and interfaces

### 7.1 Implementer A (config, verification, device, package list)

**Files:**
- `tools/workflow/config-loader.mjs`
- `tools/workflow/config-schema.mjs` (change it only if a keyword is missing; none is expected)
- `docs/workflow-config/project-config.v2.schema.json` (new)
- `tools/workflow/verification-route.mjs` (new)
- `tools/workflow/device-scope.mjs` (new)
- `tools/workflow/verification.mjs`
- `scripts/plugin-package.mjs`: add `verification-route.mjs`, `device-scope.mjs` and `progress.mjs` to `runtimeFiles`, and the v2 schema to `assetFiles`

**Exports:**
- `verification-route.mjs`: `NEVER_NEUTRAL`, `ROUTE_ACTIONS`, `ROUTE_REASONS`, `DELTA_REASONS`, `isNeverNeutral(path, {procedures})`, `classifyDelta(before, after, spec)`, `coverageClosure(resolvedCommands) → {closure: Map, diagnostics}`, `executionContext({reference, shell, tools})`, `computeRoute({selection, decisions, effective, context, current: {manifest}, prior}) → {route, reused_results, diagnostics}`.
  - `prior` is `null` or `{path, sha256, version, context, entries: Map<id, {action, ran_in, ran_in_sha256, ran_in_manifest_path, ran_in_manifest, ran_in_context, result}>}`, built by `verification.mjs`.
- `device-scope.mjs`: `DEVICE_SCOPES`, `DEVICE_REASONS`, `CASE_OUTCOMES`, `RUN_STATUSES`, `ENVIRONMENT_ISSUES`, `DEFAULT_RETRY_LIMIT`, `deviceShapeDiagnostics(device)`, `retryChains(runs)`, `checkDevice(device, {fingerprint, retryLimit, sharedPaths, priorDelta, reusedFrom}) → {diagnostics, status}`.
  - `reusedFrom(path)` returns `{evidence, manifest, delta}` or `null`.
- `verification.mjs`: the existing signatures stay. `validateDecisions` accepts decisions versions 1 and 2. `evidenceShapeDiagnostics` accepts evidence versions 1 and 2. `verifyMain` takes the new options.

**Import rules:**
- `verification-route.mjs` and `device-scope.mjs` have no local imports; only `node:crypto` is allowed.
- `verification.mjs` may import only `./config-loader.mjs`, `./command-render.mjs`, `./verification-route.mjs` and `./device-scope.mjs`.

### 7.2 Implementer B (progress, task records, runtime command, report)

**Files:**
- `tools/workflow/progress.mjs` (new)
- `tools/workflow/task-record.mjs`
- `tools/workflow/plugin-runtime.mjs`: the `progress` command, the resume integration, the help text (B also updates the `verify` help line to A's CLI shape), and collector-to-observation mapping using a dynamic import of `audit-report.mjs` `collectSources` with the same data directory `report` uses
- `tools/workflow/audit-report.mjs`

**Exports:**
- `progress.mjs`: `DEFAULT_THRESHOLDS`, `THRESHOLD_BOUNDS`, `PROGRESS_STATES`, `PROGRESS_REASONS`, `WAIT_KINDS`, `mergeThresholds(project)`, `observationsFromRecords(records)`, `waitsFromRecords(records, {resolvedCommands})`, `classifyProgress({now, observations, waits, pending, thresholds, collector})`, `progressMeasures({start, end, observations, waits, quietMs})`, `detectGaps({observations, waits, thresholds, from, to})`, `planProgressRecords({records, observations, waits, thresholds, thresholdsSource, now, collector}) → [progress-state events]`.
- `task-record.mjs`: the `progress` and `progress-state` types; `appendProgressStates(root, taskPath, events, {tasksRoot})`, which uses `withTaskLock`; an optional `now` on `recordTask`, for tests only.

**Hook-path isolation:**
- `progress.mjs` has no imports and does not refer to the `process` object.
- `task-record.mjs` does not import `progress.mjs`.
- `plugin-runtime.mjs` imports `progress.mjs` only dynamically, in `progress` and in `resume`.
- `audit-report.mjs` does not import `progress.mjs`.

### 7.3 Contract between A and B

B reads `effective.progress.thresholds` and `resolved_commands[id].expected_minutes`. Both exist only for version 2. Unconfigured and version 1 tasks use the defaults.

### 7.4 Test writer

**New files:**
- `tests/config-v2.test.mjs`
- `tests/verification-route.test.mjs`
- `tests/device-scope.test.mjs`
- `tests/progress-classifier.test.mjs`
- `tests/progress-runtime.test.mjs`
- `tests/verification-dayflow-shape.test.mjs`
- `tests/verification-v2-fixtures.mjs`
- `package.json`, `scripts.test` list only

**Existing assertions that may change**, owned by the test writer; each is an extension and nothing is weakened:

| Location | Change | Reason |
| --- | --- | --- |
| `tests/verification.test.mjs:971-981` (AT-12 map) | Add the new modules and imports from §7.1–7.2, plus a check that `progress.mjs` does not refer to the process object | New modules |
| `tests/verification.test.mjs:702` (`forbidden`) | Add the three new modules | Stronger isolation |
| `tests/plugin-install.test.mjs:28-30` | Update `RUNTIME_FILES` and `ASSET_FILES` | New shipped files |
| `tests/plugin.test.mjs:65`, `:69` | Update the copy list and add the v2 schema | `buildPlugin` reads the full list |
| `tests/config-loader.test.mjs:104` | `[1, 2]` | Supported versions |
| `tests/config-loader.test.mjs:478` | R-03a literal becomes `'3'` | 2 is now supported |

The test writer also searches the config, runtime and override tests for any other `schema_version` of `2` used as "unsupported" and changes it the same way.

### 7.5 Docs updater (after review)

The files listed in §10.

## 8. Acceptance criteria

1. **Version 1 stays the same.** Version 1 configurations resolve byte-identically, and the v1 schema file is unchanged. Version 1 evidence (including evidence with whole-evidence reuse) checks exactly as before. All existing tests pass, with only the changes listed in §7.4.
2. **Version 2 loads and validates.** It exposes exactly the effective fields in §2.4, and every rule in §2.3 produces its code and pointer. A loader copy with only the v1 schema still loads version 1 files.
3. **Coverage.** If K covers C and both are selected without extra arguments, K runs once, C is `covered` with `covered_by` and `covering_action`, and `verify check` needs a result only for K.
4. **Coverage limits:**
   - without `covers`, nothing is collapsed, whatever the command names or descriptions say;
   - extra arguments on K or on C block coverage;
   - coverage works across exclusive groups;
   - a covered command whose K was reused gets `covered-by-reused`.
5. **Automatic reuse.** It happens only under all the conditions in §3.4. A neutral-only change with recorded and equal tools gives 0 runs, verdict `passed`, and `route_summary` showing the reuse.
6. **Invalidation.** Each `run` reason code in §3.2 is produced by a test that changes exactly one input. That includes a never-neutral file inside a neutral directory, a mode change, a type change and a link change.
7. **Commands that read neutral files.** A command with `reads_neutral_paths: true` (a validator fixture) is rerun after a neutral docs file is deleted, while the other commands are reused.
8. **Reviewed reuse.** It is accepted only for the three codes that can be overridden. Any other code gives `decisions.reuse-review-not-allowed`.
9. **Chains.** Reuse compares against the manifest where the command actually ran. A chain 11 deep fails with `evidence.reuse-depth`, and a loop fails with `evidence.reuse-cycle`.
10. **Forged routes are rejected.** Each §3.5 diagnostic is triggered by forged evidence. Result `sequence` numbers count `run` entries only.
11. **Device rules.** Every rule in §4 has a passing and a failing fixture, and `device_status` takes all five values.
12. **Progress states.** With a fixed clock, `classifyProgress` reaches each of the eight states, and each precedence rule beats the next one. Inside a declared user, CI or usage-limit wait the state is never `probable-stall`. Removing all collector observations never turns a non-stall state into a stall.
13. **Measures.** The identity in §5.4 holds on fixtures, including overlapping waits.
14. **Recording:**
    - `--record` appends only on change, gaps are recorded after the fact with `interval` and `detected_at`, and a reclassification adds a record with `supersedes`;
    - resume adds progress records only for tasks that already have them;
    - the live view takes no lock;
    - `progress-state` records contain no session IDs, agent IDs or models;
    - a repeated `progress` record in the same phase without a wait is rejected.
15. **`status.md` and the report** show only recorded state. Tasks without progress records render byte-identically.
16. **No process control.** No new module calls a process or signal API (static test).
17. **Dayflow-shaped comparison** (fixture route counts compared with the recorded runs):

| Recorded run | Recorded | Expected route | Time saving |
| --- | --- | --- | --- |
| Task Flows 006 (code) | 4 runs | 2 run (build, debug assemble), 2 covered (`covered-by-run`) | Not established |
| Task Flows 008 (docs plus `CLAUDE.md`) | 0 runs, manual whole reuse with a reviewer | 2 run, 2 covered; reason `instruction-changed` (CLAUDE.md). Stricter than the manual reuse, by design | — |
| Task Flows 010 (code) | 4 | 2 run, 2 covered | Not established |
| Task Flows 012 (docs-only after code) | 4 plus a forced host-test rerun | (a) with evidence for the code-equal snapshot: 0 run, 2 reused, 2 covered by reused; (b) without it: 2 run. The record has no evidence for c10f4b0, so (a) is conditional. The fixture's change is docs/*.md only; whether cfad920 touched never-neutral files is not confirmed | Not established |
| Planner Shortcuts 005 and 006-f001 | 4 each (two forced `--rerun`) | 2 run, 2 covered | Not established (m2) |
| Navigation and Checklists F001, repair round (only `docs/DATA_MODEL.md` changed) | Manual compare plus reviewer, no rerun | 0 run, reused automatically (`neutral-delta`) when tools are recorded on both sides; otherwise reviewed reuse | — |

   **Device fixtures:**
   - **Task Flows F001** has three runs:
     - R001: completed; 962 non-acceptance passed; 17 acceptance cases `invalid` with `display-state`.
     - R002: `invalid` with `system-dialog`, retrying R001.
     - R003: completed, one case `intermittent`.

     Result: 2 retries, within the limit; status `incomplete`; scope `expanded` because the fixture's shared paths changed. The shared-path claim is a fixture assumption.
   - **Task Flows F002:** `targeted`, with a reproduction case.
   - **Planner Shortcuts F002:** `targeted`, gesture classes rerun, the other classes as reviewed reuse.

18. **Final checks.** `npm run check` passes locally, and both required tooling checks (Linux and Windows) pass on the final PR head.

## 9. Verification

- The new tests cover AC 2–16, with fixed clocks and synthetic manifests.
- The Dayflow-shaped fixture is a self-contained temporary git repository; the tests never read the Dayflow checkout.
- The comparison table (AC 17) is written into this task's evidence, citing the Dayflow files read-only.
- Then `npm run check`, push, one PR, and both required checks on the final head.

## 10. Documentation (docs updater)

- **`docs/USER_WORKFLOWS.md`:**
  - reading the route and explanations;
  - `--prior` and `--context`;
  - the device section;
  - `runtime progress` (each state and what to do), stopping a process yourself and then `runtime resume`;
  - the minimum runtime and upgrade order (§6);
  - that recorded argv does not prove what ran;
  - tool caching (m7).
- **Contract and loader docs:** `docs/WORKFLOW_CONFIG_CONTRACT.md` (version 2 fields, the never-neutral list, defaults living in consumers), `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md` (R-03 example becomes 3; version 2 cases), the audit-records doc.
- **Plugin docs:** `plugin/docs/AUDIT.md`, `WORKFLOW.md`, `FOLLOW_UP.md`.
- **Skills:** `plugin/skills/test`, `follow-up`, `task` and `ci`:
  - record `progress` only at phase changes and wait start/end;
  - declare usage-limit pauses, including after the fact;
  - choose the device scope.
- **Status lines:** README, AGENTS and CLAUDE ("fixture-tested; live acceptance not done"), plus a roadmap note for an unnumbered delivery.

## 11. Remaining questions

None are material. Two design choices were made without asking:
- Resume records progress only for tasks that already use progress records.
- The version is not bumped; the minimum runtime is identified by the `runtime help` check.

The coordinator may raise either with the user.

**Not confirmed:** whether the Task Flows cfad920 docs commit touched never-neutral files; whether `delivery.mjs` and `ci-readiness.mjs` read any evidence field beyond `status` and `verdict` (Implementer A checks); whether any test besides those in §7.4 uses `schema_version` 2 as unsupported (the test writer searches).

**Files read for this revision:**
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\agent-audit.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\audit-report.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun-verification\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tests\verification.test.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tests\plugin-install.test.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tests\plugin.test.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tests\config-loader.test.mjs
- c:\Users\mmiha\Programming\kordrun-verification\tests\config-contract.test.mjs
