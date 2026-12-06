> Kordrun owns this configuration design after extraction. Historical design evidence stays in Dayflow.

# Workflow project configuration contract (schema version 1)

**Status: Design complete; loader slice implemented; task startup and resume, configured verification, delivery context and CI readiness consume it; dispatch evaluates agent profiles; other consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)). The plugin runtime resolves a committed project file for task startup and resume and records `config-resolution` evidence. Its `verify`, `delivery-context` and `ci-readiness` commands (the test, commit and ci skills) also consume it for configured tasks, and its `dispatch-profile` command evaluates `agents.profiles` before each `kordrun:` dispatch (section 15); the validator profiles and the legacy start-task CLI do not read it. The imported tools retain legacy defaults, and repositories without the file use the bootstrap defaults. This document, the [schema](workflow-config/project-config.v1.schema.json) and the two inactive examples ([Dayflow](workflow-config/examples/dayflow.example.json), [hypothetical Python CLI](workflow-config/examples/hypothetical-notes-cli.example.json)) are the step 3 design of the [workflow platform roadmap](WORKFLOW_PLATFORM_ROADMAP.md). [Validation cases](workflow-config/VALIDATION_CASES.md) define the acceptance tests for the step 5 implementation; section 18 there maps them to committed tests. Task record: [2026-12-05-reusable-config-contract](https://github.com/mmihaylov94/dayflow/tree/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/).

| Delivered in step 3 | Designed only (step 4–5 or later) |
|---|---|
| This contract, the JSON Schema, two inactive examples, documented validation cases | Loader and validator (implemented later in step 5), consumed by task startup and resume with `config-resolution` evidence; still undelivered: active project file, remaining consumer migration (validator profiles, legacy start-task CLI), machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |

## 1. Format

**Decision:** one JSON file per project, `schema_version: 1`, described by a JSON Schema 2020-12 file. Node 22 parses JSON with `JSON.parse` and no dependency, and the workflow's existing machine data is JSON (`task.json`, `records/*.json`, `.claude/settings.json`). One cost: `JSON.parse` cannot detect duplicate keys, so step 5 needs a small hand-written JSON scanner for that check; JSON is still simpler than adding a YAML or TOML parser.

- JSON has no comments. The key `$comment` (any string) is allowed in every object and ignored. `$schema` is optional at the top level only.
- Unknown keys are errors in every object. The only map is `commands`; its keys must be `$comment` or a command ID.
- **Reading the file.** The bytes must be valid UTF-8 (a fatal decoder, as in `tools/workflow/task-record.mjs:13`). One leading UTF-8 BOM is accepted and stripped before parsing, as `fingerprint.mjs:108` and `task-record.mjs:312` already do; the `sha256-utf8-lf-v1` source hash keeps it. CRLF line endings are ordinary JSON whitespace. A duplicate key in any object, including two command IDs, is an error. `JSON.parse` silently keeps the last duplicate, so the step 5 loader needs a duplicate-aware parse before trusting `JSON.parse`.
- IDs (command, `verification.rules[].id`, `manual_acceptance[].id`, `exclusive_group`) match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, so they can never collide with `$comment` or `$schema`. `project.id` matches `^[a-z0-9]+(-[a-z0-9]+)*$`, is stable and is never reused.
- The selected active project filename is `kordrun.config.json` at the repository root. The examples remain inactive. The plugin runtime reads a committed file at this path for task startup and resume; no other consumer does, and this repository has no active file.

**Rejected alternatives:** YAML and TOML need a parser dependency. JSONC is not accepted by `JSON.parse`. A JavaScript module is executable configuration. Environment-only configuration cannot express nested structure.

## 2. Layers and precedence

| Precedence | Layer | Source | May set |
|---|---|---|---|
| 1 (highest) | Task override | Launch arguments or an explicit user instruction, recorded in the audit (section 4). Not a file. | Only the narrowing fields in section 4 |
| 2 | Machine-local | Flag, then environment variable, then an untracked user-level file, then a built-in default (section 5) | Machine-local values only; never a project field |
| 3 | Project | The committed project file | Project fields (section 3) |
| 4 | Shared defaults | The versioned workflow package | Defaults, caps and non-overridable rules |

A value set in a layer that is not allowed for that field is an error. It is never silently ignored, and no partial configuration is used.

**Merge (project over shared defaults):** scalars replace, objects merge per key, arrays replace as a whole. `null` is invalid everywhere; there is no deletion marker.

**Paths:** project paths are repository-relative with POSIX `/` separators, resolved against the worktree root, as in `safePath` (`tools/workflow/fingerprint.mjs:14`).

- Rejected by the schema: absolute paths, drive letters, backslashes, empty strings, empty segments (`a//b`), a trailing `/`, `.` or `..` segments (except `cwd: "."`) and control characters (U+0000–U+001F and U+007F).
- Rejected by the loader on every OS, so a file valid on Linux stays valid on Windows: `:` anywhere (drive-relative forms and alternate data streams such as `docs:stream`); a segment that ends in `.` or a space (`dir.`); and Windows reserved device names as a segment, case-insensitive, with or without an extension (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`).
- Rejected by the loader after resolution: any path whose real path, following symlinks and junctions, lies outside the worktree.
- `~` in a project path is a literal directory name (`~/x` is the repository directory `~`), never expanded.

Machine-local paths must be absolute native paths; a leading `~` is rejected there and never expanded.

**Shared rules.** These cannot be raised or removed by any layer; tasks may narrow them only where section 4 allows (caps, local-commit delivery). Task IDs are `YYYY-MM-DD-slug` (UTC, slug at most 60 characters); new tasks need a clean tree, fetch and fast-forward only, never stash and never track the base; a resumed task keeps its recorded branch; work on `main`, `master` or the `<repository.remote>` HEAD default branch is refused, as is `HEAD` (case-insensitive) or a branch name starting with `<repository.remote>/` or `refs/`; one critique pass and at most two repair rounds; one check runner per stable snapshot; at most 3 active agents and 2 implementers; delivery by pull request, never merged automatically; role tool sets (planner, critic and reviewer read-only); hooks and Claude settings.

## 3. Field catalogue

Layers: S = shared defaults, P = project, T = task, M = machine-local (never allowed for project fields). "Task: no" means a task attempt is an error.

| Field | Type | Req. | Default | Layers | Merge | Task combine |
|---|---|---|---|---|---|---|
| `$schema` | string, top level only | no | none | P | ignored | no |
| `$comment` | string, any object | no | none | P | ignored | no |
| `schema_version` | integer, const `1` | yes | none | P | none | no |
| `project.id` | string, `^[a-z0-9]+(-[a-z0-9]+)*$` | yes | none | P | replace | no |
| `project.name` | non-empty string | yes | none | P | replace | no |
| `repository.host` | enum `github` | yes | none | P | replace | no |
| `repository.slug` | `owner/name` | yes | none | P | replace | no |
| `repository.default_branch` | branch name | yes | none | P | replace | no |
| `repository.remote` | remote name | no | `origin` | S, P | replace | no |
| `repository.protected_branches` | unique branch names | no | `[]` | S, P | replace array; added to the default branch and the shared refusal rule | no |
| `tasks.root` | repository path | yes | none | P | replace | no |
| `tasks.scratch_dir` | repository path; must be git-ignored | no | none | P | replace | no |
| `tasks.branch_prefixes.feature` / `.bug` | prefix ending in `/` | no | `feat/` / `bug/` | S, P | per key | no |
| `tasks.new_task.base` | ref | no | `<remote>/<default_branch>` | S, P | replace | no (task `base` is separate) |
| `commands` | map from command ID to command object | no | `{}` | P | per ID | no |
| `commands.<id>` | command object | no | none | P | replace whole command | no |
| `commands.<id>.argv` | non-empty array of non-empty strings | `argv` or `platforms` | none | P | replace | no |
| `commands.<id>.cwd` | `.` or repository path | no | `.` | P | replace | no |
| `commands.<id>.platforms.windows` / `.linux` | `{argv?, cwd?}`, at least one key | `argv` or `platforms` | none | P | overrides the base field by field on that OS (section 7) | no |
| `commands.<id>.exclusive_group` | ID | no | none | P | replace | no |
| `commands.<id>.extra_args` | boolean | no | `false` | P | replace | no |
| `commands.<id>.description` | non-empty string | no | none | P | replace | no |
| `verification.rules[]` | `{id, applies_when, commands[]}`; empty `commands` means review only; no globs | `rules` if `verification` present | `[]` | P | replace array | no; use `extra_verification` |
| `ci.required_checks` | unique, non-empty array of exact names | if `ci` present | none declared | P | replace array | no |
| `manual_acceptance[]` | `{id, applies_when, requirement, procedure?}`; `procedure` is a repository path; every entry blocks readiness when it applies | no | `[]` | P | replace array | no |
| `docs[]` | `{path, when}`; `when` is `"always"` or a condition sentence | no | `[]` | P | replace array | no |
| `agents.profiles.<role>.model` | model name (form of `agent-audit.mjs:18`) | no | shared profile | S, P, T | per key | user instruction only |
| `agents.profiles.<role>.effort` | `low`, `medium`, `high`, `xhigh`, `max` (`tools/workflow/agent-audit.mjs:15`) | no | shared profile | S, P, T | per key | user instruction only |
| `agents.profiles.<role>.max_turns` | integer ≥ 1 | no | shared profile | S, P, T | per key | cap |
| `concurrency.max_active_agents` | integer 1–3 | no | `3` | S, P, T | replace | cap |
| `concurrency.max_implementers` | integer 1–2 | no | `2` | S, P, T | replace | cap |

`<role>` is one of the fixed seven: `planner`, `plan-critic`, `implementer`, `test-writer`, `code-reviewer`, `docs-updater`, `bug-investigator`. Each role object needs at least one key. The shared package ships a complete profile for every role; a project may set any subset.

The plugin runtime's `dispatch-profile` command evaluates `model`, `effort` and `max_turns` for configured tasks (section 15). A model alias and `effort` are sent as Agent parameters; a full model ID, `inherit` and `max_turns` can only be supplied by the installed agent definition, so they are verified against it, never sent. A configured value that cannot be shown to apply blocks the role.

Validator rules beyond the schema (step 5), all load-time errors:

- no duplicate keys (section 1); IDs unique within their list and the command map; every referenced command ID exists;
- every `docs[].path` and `manual_acceptance[].procedure` names an existing file;
- every command's resolved `cwd` for the current OS (section 7) is an existing directory; this also lets the containment check resolve its real path;
- `tasks.scratch_dir` is git-ignored and not equal to or inside `tasks.root`;
- the loader path rules (section 2); branch names pass `git check-ref-format`;
- the current OS is supported, and every command's resolved form for it has `argv` (section 7);
- the argument rules (section 7) and the cross-field rules (section 6).

## 4. Task overrides (narrow only)

Per the user's answer to Q1 ([clarifications](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/clarifications.md)), a task may only narrow. Raising a cap or removing a gate needs a reviewed change to the shared defaults. The override record is captured at launch or from the prompt and stored in the audit. Each entry is `{pointer, value, source: "launch-argument" | "user-instruction", evidence}`. `evidence` is always required. For a launch argument it is the task's `task.json` (`<tasks.root>/<task-id>/task.json`). Today `task.json` records only resolved values (`workflow`, `branch`, `base_ref`; `start-task.mjs:117,154-159`), so an explicit `--base origin/main` and the default look identical; step 5 therefore records the raw launch arguments in `task.json` (section 13), and until then a `launch-argument` source cannot be verified from the record. For a user instruction, evidence is the prompt file or clarification record (for example `clarifications.md`) containing the instruction. Task-only fields use the `/task/` pointer prefix; other fields use their project pointer.

| Field | Rule |
|---|---|
| `/task/branch`, `/task/base`, `/task/workflow` (`feature` or `bug`) | Launch arguments only. Fixed for the life of the task. `base` applies to new branches only. |
| `/task/delivery_mode` | Only `local-commit`, only from a user instruction. The task ends "committed locally; CI not run; not ready". |
| `/concurrency/max_active_agents`, `/concurrency/max_implementers`, `/agents/profiles/<role>/max_turns` | Cap: at or below the resolved lower-layer value and the shared limits, otherwise an error. |
| `/agents/profiles/<role>/model`, `/agents/profiles/<role>/effort` | Only from a user instruction; a launch-argument source is an error. Recorded in `applied_overrides`. |
| `/task/extra_verification` | Additive list of existing command IDs, merged as a union. An unknown ID is an error. |
| Everything else (`verification.rules`, `ci.required_checks`, `manual_acceptance`, `docs`, `commands`, `tasks.*`, `repository.*`, `project.*`) | Not settable by a task. Any attempt is an error. |

## 5. Machine-local layer

Machine-local values are absolute native paths and installation choices: the audit data directory, the collector install directory and the Claude executable. They cannot set project policy, commands, CI or gates. The file's location and key names are designed with packaging (roadmap steps 7–9, follow-ups F-03 and F-05); they are not part of schema v1.

Precedence for each machine-local value, highest first:

1. An explicit invocation flag, such as `--data-dir` or `--install-dir`.
2. The existing environment variable: `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME`. It must be absolute, as `tools/workflow/agent-audit.mjs:325` already requires; a relative value is a diagnostic error, not a fallback.
3. The machine-local file.
4. The built-in default (today `%LOCALAPPDATA%\Dayflow\agent-audit` on Windows, `$XDG_DATA_HOME/dayflow/agent-audit` elsewhere; `tools/workflow/audit-store.mjs:43-50`).

**Labels and pointers.** One label set is used for `applied_overrides[].source` and for the diagnostic `<source>` (section 8):

| Layer (`layer`) | `source` labels |
|---|---|
| `task` | `launch-argument`, `user-instruction` (diagnostics: `task:launch-argument`, `task:<evidence path>`) |
| `machine-local` | `flag:<flag>` (for example `flag:--data-dir`), `env:<NAME>`, `machine-local-file`, `default` |
| `project` | the project file's repository path |
| `shared` | `shared:<package version>` |

Machine-local values use logical JSON pointers under `/machine/`: `/machine/audit_data_dir`, `/machine/collector_install_dir`, `/machine/claude_executable`. The packaged file's own key names map to these pointers. A machine-local source that tries to set a project field is reported at that field's project pointer (example d).

The audit records the source label (for example `env:DAYFLOW_AUDIT_HOME`) with the value `<redacted>`. Step 5 renames these variables and reads the old names during the transition. `CLAUDE_CODE_EFFORT_LEVEL`, `CLAUDE_CODE_SUBAGENT_MODEL*` and similar runtime overrides are not configuration inputs: they are observed only and appear in `observed_*` (section 10).

## 6. Conflicts

**Cross-field rules after merging.** A failure is an error naming both JSON pointers and their layers; nothing silently wins.

- `concurrency.max_implementers` ≤ `concurrency.max_active_agents`, compared after merging all layers. Nothing is clamped: a project that sets only `max_active_agents: 1` inherits the shared `max_implementers: 2` and fails, naming `/concurrency/max_implementers` (shared) and `/concurrency/max_active_agents` (project). The same applies when a task lowers only `max_active_agents`. Fix: set both.
- When `workflow` is `bug`, the branch starts with `tasks.branch_prefixes.bug`.
- `base` together with a reused existing branch is an error.
- The branch is not the default branch, a protected branch, `main`, `master` or the `<repository.remote>` HEAD default, is not `HEAD` (case-insensitive), and does not start with `<repository.remote>/` or `refs/`.
- Every command ID in `verification.rules` or `extra_verification` exists.
- `tasks.scratch_dir` is not equal to or inside `tasks.root`.

**Within the task layer.** Branch, base and workflow are fixed at launch. A later instruction may only narrow further (caps, `local-commit`, extra verification, a user-requested profile change); the superseded value is recorded. Changing a fixed field fails with "branch/base/workflow are fixed for this task; start a new task". Of two instructions, the later wins only if it is still a valid narrowing of the resolved lower layers.

## 7. Execution model

- **Who runs commands.** In v1, configured commands are run by an agent through its normal permission-checked shell tool. A step 5 helper may render or select commands, but it is itself invoked through that tool. Nothing spawns configured commands outside Claude's permission checks.
- **No permissions.** Configuration grants no permission and allowlists nothing. Any step 8 derivation of permission rules from `commands` is a separate reviewed change.
- **Supported platforms.** v1 supports `windows` and `linux` only. On any other OS the loader refuses the configuration with one diagnostic naming the OS; it does not fall back to the base form.
- **Resolved form.** For the current OS, the command's form is resolved field by field: `argv` is the variant's `argv` if present, else the base `argv`; `cwd` is the variant's `cwd` if present, else the base `cwd`, else `.`. A variant never merges into the base `argv`; it replaces it whole. If the resolved form has no `argv` (for example a `{cwd}`-only variant with no base `argv`), that is a load-time error for that command, so a misconfigured command never reaches selection. The rendering is chosen by the shell actually used. The command's own exit status is what counts.
- **PowerShell:** `Set-Location -LiteralPath '<abs cwd>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & '<a0>' '<a1>' …; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }`. Each element is single-quoted with `'` doubled (also the typographic quotes U+2018 to U+201B, which PowerShell treats as quotes); the call operator `&` is always present. `-ErrorAction Stop` makes a failed `Set-Location` terminate the line, so the command never runs in the previous directory (the POSIX `&&` gives the same guarantee). `<abs cwd>` is the native Windows path; under PowerShell on Linux (`pwsh`) it is the native POSIX path and the rest of the line is the same.
- **PowerShell exit status.** A bare line gives an unreliable status for a native program: a stale `$LASTEXITCODE` from an earlier command can leak in, and a failing cmdlet or `.ps1` sets no native code. The line therefore clears `$LASTEXITCODE`, runs the command, and exits with the native code when one was set, with 0 when the last statement succeeded and 1 when it failed. This is how "the command's own exit status is what counts" holds for PowerShell. The form amends the original (decision U-1) and ships in the same delivery (K-2). `tests/shell-probe.test.mjs` exercises it; hosted confirmation on PowerShell 5.1, PowerShell 7, Git Bash and bash belongs to the pull request, and a failing hosted probe means returning to the unamended form with a documented limit.
- **POSIX shell** (bash or sh): `cd -- '<abs cwd>' && '<a0>' '<a1>' …`. **Git Bash on Windows:** `cd -- '<abs cwd>' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' '<a0>' '<a1>' …`. MSYS rewrites POSIX-looking arguments for native programs (`/x`, `--opt=/x/y`, `key=/v`, `//y`, `-I/inc`), which breaks literal argv; the two assignments switch that conversion off. They apply to that one command only and are not set in the calling shell, but the command's own child processes inherit them. Conversion is never accepted as a result. Linux POSIX and PowerShell lines are unchanged. Each element is single-quoted with `'` rendered as `'\''`. No variable expansion or glob matching. On Linux `<abs cwd>` is the native path. Under Git Bash on Windows it is the native path with every `\` replaced by `/`, keeping the drive letter (`C:/work/repo/apps/mobile`); backslashes are never rendered. The renderer never converts argv elements; `tests/shell-probe.test.mjs` checks that path-like arguments (`/probe-leading-slash`, `--opt=/x/y`, `/a:/b`, `//double`, `-I/inc`, `key=/v`, `x;/y`, `/`, `C:/kept`) arrive exactly as given under Git Bash.
- **Rejected argument content (all platforms):** empty elements (Windows PowerShell 5.1 drops them); control characters, including CR and LF.
- **Rejected on Windows** (the `windows` variant, or a base form resolved on Windows):
  - any element containing `"` or ending in `\`, for every target. Windows PowerShell 5.1 passes embedded quotes to native programs unescaped, and a trailing backslash can escape the closing quote it adds.
  - when `a0` may be a batch file, any element containing `% ! ^ & | < > "`, because cmd.exe re-parses them. `a0` may be a batch file when its suffix is `.bat` or `.cmd`, compared case-insensitively, or when it has no extension at all, since PATHEXT may resolve it to one (`npm` to `npm.cmd`). Dayflow's `node` and the hypothetical `py` are therefore checked under this rule; their arguments pass.
  - The step 5 probes (`tests/shell-probe.test.mjs`) check these rules on PowerShell 5.1, PowerShell 7, Git Bash and Linux bash where the host has them; hosted results belong to the pull request. A probe may show that a rule can be relaxed, but relaxing it needs a reviewed contract change.
- **`extra_args: true`** permits appending separate argv elements, checked by the same rules; never a parsed string.
- **Example:** the element `app.dayflow.task.* extra` renders as `'app.dayflow.task.* extra'` in both shells: one literal argument, no glob expansion.
- **Dayflow argv0:** `./gradlew.bat` on Windows and `./gradlew` on Linux. That `./gradlew.bat` runs from both PowerShell and Git Bash, and that exit status propagates through each shell tool, are step 5 Windows acceptance tests. The probes use a `probe.cmd` stand-in; Dayflow's real Gradle wrapper is not run here.
- Example commands are never executed.

## 8. Versioning, unknown fields and diagnostics

- A missing, non-integer or unsupported `schema_version` (newer or older) refuses the whole file; no migration is guessed. Because unknown keys are errors, any change to the accepted field set needs a new `schema_version` and schema file.
- Diagnostics use the form `<source>:<json-pointer>: <problem>; expected <x>; fix <y>`, with `<source>` from the label set in section 5.
- **Order and short-circuits.** A file that is not valid UTF-8 or JSON, or has a duplicate key, reports only its parse diagnostics. A project file whose `schema_version` is missing or unsupported reports only that one diagnostic. Otherwise all errors are collected before reporting, in this order: the project file, the machine-local sources (file, environment, flags), the task override record, then the cross-field rules in section 6 in their listed order. Within one source, errors follow document order (the position of the offending key or value in the text).
- Diagnostics never echo machine-local values or credential-shaped values; they print `<redacted>`.
- Example: `kordrun.config.json:/commands/build/cwd: path contains '..'; expected a repository-relative POSIX path; fix remove '..' segments`.

## 9. Secrets, gates and CI readiness

- No field accepts credentials. Tokens, GitHub and Claude logins stay machine-local and outside this contract. Credential-shaped strings in the project file produce a warning; detection is heuristic and is a documented limit.
- Configuration cannot add permissions, allowlist commands, change hooks or tool sets, disable critique, review, CI or manual acceptance, raise the shared caps or enable merging.
- **CI readiness.** Discover expected checks from the workflows applicable to the change and include applicable external check/status results from the PR rollup. Evaluate them together with declared (`ci.required_checks`) and GitHub-required checks on the exact current PR head. Omitting a check from the project file or GitHub's required set never exempts an applicable check. This preserves `.claude/skills/dayflow-ci/SKILL.md:8-30`.
- **Check outcomes.** All applicable checks must succeed. Missing expected results, pending/queued/in-progress results, failures, cancellations, timeouts, action-required states and inaccessible results block readiness. A skipped/neutral result is acceptable only when its condition deliberately excludes this change and no declared or GitHub-required gate is unmet; record why. Hosted checks do not clear manual acceptance.
- **Configuration drift.** Warn in either direction when the declared and GitHub-required sets differ. A GitHub-required but undeclared check that succeeds satisfies its CI gate; its absence from the config alone does not block readiness. If it is missing or unsuccessful, it blocks. A declared check that GitHub does not require must still succeed. Drift warnings do not waive any check or manual gate. GitHub remains authoritative for merge rules.
- **Visibility.** An unreadable required set (permission/API error or uninspectable rules) blocks readiness whether `ci` is declared, partial or omitted. Keep the PR draft and explain the gap. Record "No CI configured" only when access is sufficient to establish that no workflows and no required or external checks apply.
- Every `manual_acceptance` entry whose `applies_when` matches the task blocks readiness until its evidence is recorded; there is no advisory or non-blocking entry in v1. Hosted CI never satisfies it.

## 10. Audit provenance (delivered for task startup and resume)

**Lifecycle.** The configuration is resolved and recorded when the task is initialized. On every resume it is resolved again. If any source hash differs from the latest record, a new immutable `config-resolution` record is appended with the diagnostic "configuration changed since the last resolution" naming the changed sources; earlier records are never edited. A re-resolution that fails validation stops the resume. Fixed task fields (branch, base, workflow) still cannot change: if the new configuration conflicts with them (for example a changed `tasks.branch_prefixes.bug`), the resume fails with the section 6 diagnostic and "start a new task".

Each `config-resolution` record contains:

- `schema_version`, `project.id`, `repository.slug`, and the sources: layer, path label and `sha256-utf8-lf-v1` hash (as defined in [WORKFLOW_AUDIT_RECORDS.md](WORKFLOW_AUDIT_RECORDS.md));
- the shared-defaults version and the safe effective settings;
- `applied_overrides[]`: `{layer, pointer, value or "<redacted>", source, evidence}`, with layer and source labels from section 5. `evidence` is the task evidence path (section 4) for task entries and `null` for machine-local entries.

Machine-local values and credential-shaped values (section 9) are recorded as `<redacted>` in both the effective settings and `applied_overrides`; neither ever enters the audit in clear text.

Model and effort keep the existing `tools/workflow/agent-audit.mjs` meanings:

- **`configured_*`**: the resolved project and shared value before any task override. A dispatch's `profile_evidence` records it from the config-resolution record the dispatch was evaluated against (`config_record`), so a later configuration change does not relabel earlier work. The installed definition's frontmatter is not generated from it. The hook reads the latest verified record at hook time (`:73` for unconfigured tasks).
- **`requested_*`**: in the hook, what the Agent call actually sent (`:99-100`). In `profile_evidence.requested` it is runtime-computed: the value to send as an Agent parameter (`via: parameter`) or the value read from the installed definition file (`via: definition`). The runtime cannot observe the call itself, so the report compares these values with the hook-sent ones.
- **`observed_*`**: from telemetry or hooks (`:101,114,116`); null when unknown, reported as "not observed". Environment overrides (`CLAUDE_CODE_*`) appear only here and as non-blocking warnings. An observed request count or a partial result is never proof that a cap was enforced.

A task profile change is an `applied_overrides` entry and normally also appears in `requested_*`; it never changes what `configured_*` or `requested_*` mean. From step 5, task identity is the pair (`project.id`, task ID). Historical task IDs, paths and records are never renamed, rewritten or backfilled; tasks without a `config-resolution` record are reported as "configuration not recorded". Moving `tasks.root` while records exist is unsupported in v1: resuming or recording against a record outside it fails with "record is outside tasks.root; changing tasks.root with existing records is unsupported in v1".

## 11. Worked examples

All use the Dayflow example as the project layer unless stated; project file path label `kordrun.config.json` (selected name; the loader exists but is not consumed).

- **(a) Default resolution.** No task overrides. Effective: remote `origin`, base `origin/main`, prefixes `feat/` and `bug/`, delivery `pull-request`, concurrency 3/2, profiles from the project file. A feature task `x` started on 2026-12-05 gets branch `feat/2026-12-05-x`. `applied_overrides: []`.
- **(b) Task lowers implementers.** User instruction "use one implementer" → `/concurrency/max_implementers` 1 ≤ 2: accepted. Entry `{layer: "task", pointer: "/concurrency/max_implementers", value: 1, source: "user-instruction", evidence: "docs/tasks/<id>/prompts/001.md"}`.
- **(c) Task asks for 5 active agents.** Error: `task:docs/tasks/<id>/prompts/001.md:/concurrency/max_active_agents: 5 exceeds the resolved value 3 (shared cap 3); expected ≤ 3; fix lower the request, or change the shared defaults through review`.
- **(d) Machine-local sets `ci.required_checks`.** Error: `machine-local-file:/ci/required_checks: not allowed in the machine-local layer; expected machine-local values only; fix move the setting to the project file through review`. The value is not echoed and no configuration is used.
- **(e) Machine-local audit directory.** The file sets the audit data directory and no flag or variable is present → it is used. Audit: `{layer: "machine-local", pointer: "/machine/audit_data_dir", value: "<redacted>", source: "machine-local-file", evidence: null}`.
- **(f) Environment-forced subagent model.** Project implementer `opus`/`high`; the dispatch sends `model: "opus"`; the user's environment sets `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`; telemetry resolves another model. Audit: `configured_model: "opus"`, `requested_model: "opus"`, `observed_model: <telemetry value>` (null if unknown). No `applied_overrides` entry: the environment is observed, not a layer.
- **(g) Task `--branch` reuse.** Launch `--branch feat/existing`, which exists locally → reused (`branch_mode: existing-local`), no base. Entry `{layer: "task", pointer: "/task/branch", value: "feat/existing", source: "launch-argument", evidence: "docs/tasks/<id>/task.json"}`. Adding `--base origin/main` is an error ("--base is only for a new branch", `start-task.mjs:95-96`). Resuming accepts no new branch or base.
- **(h) Task sets `verification.rules: []`.** Error: `task:<prompt path>:/verification/rules: the task layer cannot set this field; expected no task value; fix use /task/extra_verification to add checks, or change the project file through review`.
- **(i) Project 2, task 3 active agents.** Project `max_active_agents: 2`, task 3 → error naming both: `task:<prompt path>:/concurrency/max_active_agents = 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value`.
- **(j) Fixed-field conflicts.** `--workflow bug --branch feat/x` → error naming `task:launch-argument:/task/branch` and `kordrun.config.json:/tasks/branch_prefixes/bug`: "bug work requires a branch starting with the configured `tasks.branch_prefixes.bug` (`bug/`)". A later instruction "switch to feat/y" → `task:<prompt path>:/task/branch: branch/base/workflow are fixed for this task; start a new task`.
- **(k) Environment variable and machine-local file.** Both `DAYFLOW_AUDIT_HOME` (absolute) and the file set the audit directory → the variable wins. Audit: `{layer: "machine-local", pointer: "/machine/audit_data_dir", value: "<redacted>", source: "env:DAYFLOW_AUDIT_HOME", evidence: null}`.

## 12. Mapping of current Dayflow assumptions

Every value in the [Dayflow example](workflow-config/examples/dayflow.example.json) traces to a row below. Line references are to the base commit `53f6178`.

| Current assumption | Source | Destination | Dayflow example value |
|---|---|---|---|
| Project and repository identity | `docs/CI.md:66` (ruleset URL); roadmap PR links | `project.id`, `project.name`, `repository.host`, `repository.slug` | `dayflow`, `Dayflow`, `github`, `mmihaylov94/dayflow` |
| Task root `docs/tasks`, ID `YYYY-MM-DD-slug` (UTC, slug ≤ 60) | `tools/workflow/start-task.mjs:43,58,69`; `task-record.mjs:60`; `agent-audit.mjs:209` | `tasks.root`; ID format is a shared rule | `docs/tasks` |
| Fingerprint excludes `docs/tasks/` | `fingerprint.mjs:17,42` | Derived from `tasks.root` in step 5 | (derived) |
| Default branch `main`, remote `origin`, base `origin/main` | `start-task.mjs:81,117`; `.claude/skills/dayflow-commit/SKILL.md:52`; `branches: [main]` in both workflows | `repository.default_branch`, `repository.remote`, `tasks.new_task.base` | `main`, `origin`, `origin/main` |
| Refuse `main`, `master`, `HEAD` (case-insensitive), the origin HEAD default branch and `origin/` or `refs/` branch names | `start-task.mjs:53,84-86` | Shared rule using `<repository.remote>`, combined with `default_branch` and `protected_branches` | `protected_branches: []` |
| Branch prefixes `feat/`, `bug/`; bug work must use `bug/` | `start-task.mjs:59,63` | `tasks.branch_prefixes`; cross-field rule | `feat/`, `bug/` |
| Clean tree, fetch, fast-forward only, no tracking, no stash; resume by record with fixed branch | `start-task.mjs:66,81,137-146`; `docs/CLAUDE_WORKFLOW.md:65-69,93-96` | Shared rules | (not configurable) |
| Delivery by pull request; local commit only on an explicit narrower request | `start-task.mjs:157`; `CLAUDE_WORKFLOW.md:243-244` | Shared default plus task-only `/task/delivery_mode` | no `delivery` field |
| Ignored scratch directory `.dayflow/` | `.gitignore:9`; `agent-audit.mjs:13`; `docs/WORKFLOW_AUDIT_RECORDS.md:8` | `tasks.scratch_dir` | `.dayflow` |
| Android commands from `apps/mobile`: `build`, `:composeApp:testAndroidHostTest`, `:composeApp:checkSharedSources`, `:androidApp:assembleDebug`, `:androidApp:installDebug`; `.\gradlew.bat` on Windows, `./gradlew` on Linux/Git Bash | `README.md:78-90`; `.github/workflows/android-ci.yml:25,57`; `.claude/skills/dayflow-test/SKILL.md:26-33` | `commands.*` with `platforms` and `cwd` | `android-build`, `android-host-tests` (`extra_args` for `--tests`), `android-shared-check`, `android-assemble-debug`, `android-install-debug` |
| Gradle must not run concurrently in one checkout | `dayflow-test/SKILL.md:39` | `commands.*.exclusive_group` | `gradle` |
| One check runner per stable snapshot | `dayflow-test/SKILL.md:8`; `docs/WORKFLOW_EXECUTION.md:103` | Shared rule; `exclusive_group` additionally serializes Gradle | (not configurable) |
| Tooling checks from the repository root | `.github/workflows/workflow-tools.yml:58,61`; `dayflow-test/SKILL.md:41-45` | `commands.*` | `workflow-tests`, `workflow-validate` |
| Change type to minimum check | `dayflow-test/SKILL.md:17-24` | `verification.rules` | six rules; `prose` has `[]` |
| Required CI names | `docs/CI.md:69-71` (not the `workflow-tools.yml:20` matrix template) | `ci.required_checks` | `Android checks`, `Workflow tooling checks (Linux)`, `Workflow tooling checks (Windows)` |
| UI work needs device or emulator review | `.claude/skills/dayflow-ui-review/SKILL.md`; `AGENTS.md:26` | `manual_acceptance[]` | `android-ui` (blocks readiness) |
| Which docs apply when | `AGENTS.md:5-7,24,26,34,36`; `docs/WORKFLOW_EXECUTION.md:60-72`; `CLAUDE.md` | `docs[]` | twelve entries |
| Seven role profiles and turn bounds; planner, critic and reviewer read-only | `tools/workflow/validate.mjs:10-15,43-44`; `.claude/agents/*.md` frontmatter | `agents.profiles`; tool sets stay shared | frontmatter `model`, `effort`, `maxTurns` |
| Effort levels | `agent-audit.mjs:15` | `effort` enum | `high`, `xhigh`, `medium` |
| At most 3 active agents, 2 implementers | `docs/WORKFLOW_EXECUTION.md:76` | `concurrency` (shared caps) | 3, 2 |
| One critique pass, at most two repair rounds | `docs/CLAUDE_WORKFLOW.md:115-117` | Shared rules | (not configurable) |
| Required workflow entrypoints checked on the base | `start-task.mjs:122-131` | Shared package manifest (steps 5–6); the project file joins only once active | (not a field) |
| Launcher uses `claude.exe` on Windows, `claude` elsewhere; auto-memory disabled; `/dayflow-*` commands | `start-task.mjs:30-36` | Shared runtime; executable path is machine-local; names renamed in step 5 | (not a field) |
| `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME` | `agent-audit.mjs:325`; `collector.mjs:905-908` | Machine-local inputs (section 5), recorded `<redacted>` | (not in the project file) |
| `%LOCALAPPDATA%\Dayflow\…`, port 4320, `~/.claude/settings.json`, scheduled task name | `docs/AGENT_AUDIT.md:66-80`; `audit-store.mjs:43-50`; `collector.mjs:856-908` | Machine-local layer; tied to F-03 and F-05 | (not in the project file) |
| `CLAUDE_CODE_EFFORT_LEVEL`, forced subagent model | `CLAUDE_WORKFLOW.md:171-173` | Observed only (`observed_*`) | (not a field) |
| `configured_*`, `requested_*`, `observed_*` | `agent-audit.mjs:73,80,99-101,114-116` | Provenance meanings (section 10), unchanged | (audit) |
| Hooks and settings pinned with no permission expansion | `.claude/settings.json`; `validate.mjs:59-78` | Claude settings (steps 6 and 8); no permission fields | (not a field) |
| Node 22 prerequisite | `workflow-tools.yml:53`; `CLAUDE_WORKFLOW.md:33` | Documented prerequisite, not a resolved field | (not a field) |

## 13. Steps 4–5 implementation and migration

Step 4 extraction is complete. Step 5 item 1 (the loader and validator) is delivered. The startup and resume slice of items 2 and 4 is delivered; the rest of step 5 is undelivered.

- **Step 4:** the schema and this contract move to the new repository as the authoritative source. Dayflow keeps its example and all task audits.
- **Step 5:**
  1. A strict loader and validator built from the [validation cases](workflow-config/VALIDATION_CASES.md), tested on Linux and Windows CI. *Delivered* in `tools/workflow/config-loader.mjs` ([CONFIG_LOADER.md](CONFIG_LOADER.md)); Linux and Windows CI results belong to the pull request, not this text.
  2. Replace hardcoded consumers one at a time: launcher, task recorder, fingerprint root, validator profiles, then the test and CI skills. The existing `workflow.test.mjs` passes unchanged, and the resolved Dayflow configuration equals today's constants.
  3. Activate Dayflow's file at the selected root path, `kordrun.config.json`, only once it is consumed.
  4. Add `config-resolution` audit evidence, and have the launcher record its raw launch arguments in `task.json` so `launch-argument` overrides can be verified (section 4).
  5. Rename shared `dayflow-*` names and `DAYFLOW_*` variables, reading the old names during the transition.
  6. A real second project waits for step 10.

Progress note: item 1 is delivered. In item 2, the plugin launcher (`start`, `resume`), the task recorder, session binding, reporting and the fingerprint root now use the loader, with custom `tasks.root` support. The test, commit and CI skills are also migrated: `verify` selects and renders configured commands and checks verification evidence, `delivery-context` supplies the configured remote, branches, prefixes and slug, and `ci-readiness` evaluates exact-head CI ([CONFIG_LOADER.md](CONFIG_LOADER.md)). Item 4 is delivered for new and resumed runtime tasks: `config-resolution` records and raw launch arguments in `task.json`. `workflow.test.mjs` passes unchanged, but equality of the resolved Dayflow configuration with today's constants (V-07) is deferred. Configured agent profiles are consumed by dispatch (`runtime dispatch-profile`; section 15); that path is covered by fixture tests only. Not migrated: the legacy start-task CLI, validator profiles, recording of user-instruction overrides, machine-local inputs (A-03 deferred), and YAML-based workflow discovery. Configured commands are rendered, never executed by the runtime. Item 3 (no file is active in Dayflow or this repository) and item 5 (the rename) are not started.

## 14. Plan critique and review dispositions

All eleven findings of the [plan critique](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/reviews/001-plan.md) were accepted ([decision D-04](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/decisions.md)) and are reflected above:

- Task overrides constrained to narrowing with a per-field combine rule (section 4; examples h, i).
- Execution through the permission-checked agent shell, PowerShell and POSIX renderings, no granted permissions (section 7).
- Cross-field and task-layer conflict rules (section 6; example j).
- `configured`/`requested`/`observed` tied to `agent-audit.mjs` meanings (section 10).
- CI readiness blocks on any missing or unsuccessful check; exact names from `docs/CI.md` (section 9). The warning for an unreadable required set was later superseded by D-06: it now blocks readiness.
- No project-level delivery mode; local commit is task-only.
- Step 2 closeout files exempt from the audit-intact check (task plan AC7).
- Environment variable and file precedence; `CLAUDE_CODE_*` observed only (section 5; example k).
- Identity (`project.id`, task ID) and unsupported `tasks.root` moves (section 10).
- Mapping gaps closed: one check runner, entrypoint list, `main`/`master` shared rule (section 12).
- ID pattern that cannot collide with `$comment`; the schema keyword allowlist stays a scratch check, not a committed test.

The thirteen design gaps found while writing the validation cases are resolved per [decision D-05](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/decisions.md): supported platforms and resolved command forms, Windows argument rules and Git Bash paths (section 7); path rules (section 2); parsing, BOM and duplicate keys (section 1); evidence and label sets (sections 4–5); no concurrency clamping (section 6); no non-blocking manual acceptance (sections 3, 9); missing referenced files (section 3); resolution lifecycle (section 10); diagnostic order (section 8).

Code review findings were accepted and fixed in repair round 1 per [decision D-06](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/decisions.md) ([review](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/reviews/001-code.md)).

The later [PR review correction](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/evidence/010-review-corrections.md) restores all-applicable-check readiness, separates drift from check outcomes and includes the existing case-insensitive `HEAD` refusal. Matching validation cases and AT-10 specify the corrected behavior.

## 15. Implementation decisions

Choices made while implementing the loader slice where the contract was silent or its example was inconsistent. They do not change the normative rules above. Details: [CONFIG_LOADER.md](CONFIG_LOADER.md).

- **Platform check first.** An unsupported platform returns the single `platform.unsupported` diagnostic after the root is verified and before the project file is read (section 7 versus the section 8 short-circuits).
- **Rules in both section 3 and section 6.** Command-reference and scratch-in-root checks are reported in the section 6 cross-field phase, in the section 6 order.
- **Root pointer.** A diagnostic about the document root uses `/`. Pointer control characters are escaped as `\uXXXX` in `message` only; the `pointer` field keeps the raw RFC 6901 form with credential-shaped segments replaced by `<redacted>`.
- **Credential-shaped project strings** are warnings (`credential.suspected`), never errors, as section 9 says. A credential-shaped value in a task override is redacted but produces no warning.
- **Branch refusal.** Comparison is case-insensitive only for `HEAD`, `main`, `master`, `repository.default_branch` and the remote HEAD default; the `refs/` prefix, the `<remote>/` prefix and `protected_branches` compare exactly. An unresolved remote HEAD is a warning (`git.remote-head-unknown`), not an error.
- **Task record.** With a task, `workflow`, `branch`, `branch_mode` and `base_ref` always come from the task's `task.json`. Launch-argument entries only mark values as launch arguments and must equal the record. `--base` with a reused branch is `cross.base-reuse` independent of that comparison. Without a task, task fields are null and the task cross-field rules are skipped.
- **Task overrides.** `/task/extra_verification` accepts either source; a later entry wins only if it is still a valid narrowing, and the superseded entry is kept in `superseded_overrides`. A task `max_turns` is capped only by the resolved lower-layer value; there is no shared `max_turns` limit. For "use five agents" the cap diagnostic uses the example (c) text, not the validation-case T-10 wording.
- **Machine-local.** Resolution is flag, then environment variable, then file entries, then the caller-supplied default. `null`, non-string values, duplicate file pointers and malformed entries are errors, never last-wins. Values from the default tier appear only in `resolution.sources`, not in `applied_overrides`. `/machine/claude_executable` has no flag, variable or built-in default; it resolves only from a file entry or a caller default (section 5 names none).
- **Windows argument rules** always apply to a `platforms.windows` variant, whatever platform is loaded, and to a base form only when loading for `windows`. Trailing dots and spaces are stripped from the `argv[0]` basename before the batch-extension test.
- **Source labels.** In `resolution.sources`, task files carry the bare repository path (section 10 "path label"); diagnostics use the `task:<path>` form.
- **Example (i) normalised.** Example (i) in section 11 prints `task:<prompt path>:/concurrency/max_active_agents = 3 exceeds ...`, which does not follow the section 8 form `<source>:<json-pointer>: <problem>`. The loader emits `<task label>:/concurrency/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value`. Section 8 is normative; the example text is left unchanged.
- **D-05 fix text.** Validation case D-05 suggests "create it or set its name". The loader has no project-file name option, so the fix is `create kordrun.config.json at the repository root`.
- **P-10 case mismatch.** A path that differs only by case from an existing entry is `path.case-mismatch` ("differs only by case"), distinct from `path.outside-repository` for links, junctions and entries that cannot be resolved to a real path. Both are errors. Case mismatch is detected by directory listing, so behaviour is the same on case-sensitive and case-insensitive filesystems.
- **Schema validator.** A hand-written subset validator supports `type`, `properties`, `additionalProperties`, `required`, `enum`, `const`, `pattern`, `minLength`, `minItems`, `uniqueItems`, `items`, `minimum`, `maximum`, `anyOf`, local `$ref` and `propertyNames`, with `$defs` as a container and `$schema`, `$comment`, `title`, `default` as ignored annotations. Any other keyword makes the loader throw `ERR_KORDRUN_DEFAULTS_INVALID` (fail closed).
- **Schema annotations.** Only the schema's root `title` and root `$comment` changed, to stop saying "not implemented"; a test restores the original strings and compares the result with the provenance hash. The examples are byte-identical.

Choices made when the plugin runtime consumed the loader (task `2026-12-05-config-aware-startup`):

- **Target validation.** The configuration at the selected base/branch is validated in a temporary detached worktree outside the repository. Only while its path is still a real directory inside this run's temporary parent is it removed, with `git worktree remove --force` (never through a link); if that removal fails, only this run's own worktree directory and its single administrative entry are removed, after ownership is verified. There is no `git worktree prune` and no repository-wide sweep. The temporary path is scrubbed everywhere except in the cleanup-error output, which prints the exact paths needed for manual recovery and never reaches task records or evidence. If anything of ours remains or cannot be checked, start fails before the switch with nothing checked out, no task files and no records. The loader is unmodified. A base that adds or removes the file is refused before any worktree. A target whose enforced settings (remote, default and protected branches, new-task base, prefixes, `tasks.root`, `scratch_dir`) or `project.id` differ from the checkout's is also refused before the switch, which is stricter than the loader alone because the loader has no feature-prefix rule. A hook or filter failure in the temporary worktree refuses start with nothing checked out. After the real switch, a failure writes no task files, rewinds no ref and prints the exact state and manual commands. The user chose this over switch-and-restore and over refusing all differences (clarification C1).

Choices made when verification, delivery and CI readiness consumed the configuration (task `2026-12-05-config-aware-verification`):

- **Exit codes.** `verify`, `delivery-context` and `ci-readiness` use 0 (ok, current and passed, ready), 1 (not ok: stale, failed or incomplete evidence, delivery problems, not ready), 2 (invalid input or evidence, usage error) and 3 (a precondition: invalid, uncommitted or changed-unresolved configuration, wrong branch, configuration not adopted, head unavailable), printed as `kordrun-precondition` JSON. Skills read the JSON decision, not the exit code alone.
- **Evidence file and check, not a record type.** Verification evidence is an immutable `evidence/NNN-verification.json` in the task directory, validated by `verify check` (status `current` or `stale`, verdict, `evidence_sha256`, leak scan). Record types, `config-resolution` records and the schema are unchanged. The CI bundle references the file and `ci-readiness` applies the same check.
- **Verdicts.** `passed` needs every selected command and additional check to pass; `failed` and `incomplete` exit 1. `review-only` means no command and no additional check ran: it exits 0 only when the evidence is current and every applicable review-only rule is reviewed, and it is never reported as "verification passed". `ci-readiness` accepts it only with no pending review-only rule (otherwise `pending`).
- **Platform.** `verify select` computes the selection and `argv_sha256` from the live resolution for the current platform, and evidence records that platform. `verify check` reports `platform-differs` only when the evidence platform differs from the current one. Startup and resume are unchanged: a platform difference there is reported, not recorded.
- **`additional_commands` is not an override.** Command IDs added in the verification decisions file are task decisions recorded in the evidence. They are not user-instruction overrides and do not appear in `applied_overrides`; persistence of user-instruction overrides stays undelivered.
- **Rendering.** The renderer takes argv only from the loader's resolved command (never from resolution evidence), adds the absolute native cwd and quoting, and does not re-implement the Windows argument rules. Rendered lines, absolute paths and the repository root are never copied into prompts, results or evidence.
- **Legacy-protection source.** The required set is read from the rulesets (`rules/branches/<default branch>`) and from legacy protection reported by the branch endpoint (`branches/<default branch>`). The admin `.../protection` endpoint is consulted only when the branch endpoint shows protection enabled without readable required checks; an admin "Branch not protected" counts as readable, an admin "Not Found" for enabled protection as unreadable.
- **Ruleset allowlist.** Only `required_status_checks` rules contribute checks. These rule types are ignored as non-check rules: `deletion`, `creation`, `update`, `non_fast_forward`, `pull_request`, `required_linear_history`, `required_signatures`, `commit_message_pattern`, `commit_author_email_pattern`, `committer_email_pattern`, `branch_name_pattern`, `tag_name_pattern`. Any other type (for example `workflows`) makes the required set unreadable, so the decision is `unverified` (section 9 visibility).
- **PR state.** A PR state other than `OPEN` is `blocked` (`pr-not-open`); a missing or non-string state is `unverified` (`pr-state-unknown`).
- **Input encoding.** Verification and CI inputs are decoded by BOM (UTF-16 as written by Windows PowerShell 5.1 redirection; a UTF-8 BOM is stripped) and the `gh : ` stderr wrapper is accepted. The skills tell the agent to capture through the Bash tool or PowerShell 7.
- **Earlier tasks.** An earlier task's `task.json` that cannot be parsed is listed as an unreadable gate that the bundle must settle.
- **Remote URL rule (U-2).** For a configured task, a fetch URL or any push URL that does not resolve to `repository.slug` (github.com host, case-insensitive owner and name, optional `.git`; https, scp-style and `ssh://` forms) stops delivery with `ok: false`. URLs and credentials are never printed. A bootstrap task derives the slug from the fetch URL, and a differing push URL is only a warning.
- **Workflow discovery without YAML.** The runtime does not parse workflow YAML. The coordinator supplies the workflow inventory (file, name, applicability, expected checks); `ci-readiness` checks it against `git ls-tree <head> .github/workflows/` (top level only) and treats a mismatch as invalid input.
- **Required-check provider identity.** A requirement is bound to a provider when a ruleset `integration_id` is an integer or a legacy `checks[].app_id` is a positive integer (branch or admin endpoint). An absent or null `integration_id`, an `app_id` of null or -1, and legacy `contexts` strings mean any provider. `required_set.requirements` lists `{context, provider_id|null, source: ruleset|legacy}`; `github_required` stays a list of names. A mirrored `contexts` string is not added as a second any-provider requirement when a bound `checks[]` entry exists for the name. Two requirements on one name must each be satisfied.
- **`check_runs` source.** A bound requirement is decided from the optional bundle source `check_runs`, captured as `gh api repos/<slug>/commits/<intended_head>/check-runs --paginate --slurp` (`{path, exit_status, stderr_path}`; a plain `{check_runs: [...]}` object or the array of pages is accepted; runs for another SHA are ignored). Results for a bound requirement: `check_runs` not observed is `unverified` (`provider-evidence-missing`); unreadable or the wrong shape is `unverified` (`provider-evidence-unreadable`); a matching failing run is `blocked` (`check-failing`); a matching running one is `pending` (`check-pending`); a matching skipped or neutral run is `blocked` (`required-check-skipped`); a matching run in an unknown state is `unverified` (`check-unverified`); no run from the required provider on the head, while same-name results exist from other or unattributed providers (status contexts, other apps' check runs, or rollup check runs that `check_runs` does not attribute), is `unverified` (`check-provider-mismatch`; the message reads "no run from provider P on the head"). A same-name status context never satisfies a provider-bound requirement. Each check entry carries `providers: {required_ids, matched, other, unattributed}` or null: `other` counts other apps' check runs and same-name non-check-run rollup entries, and `unattributed` counts same-name rollup check runs that `check_runs` does not attribute to an app (all of them when `check_runs` is unreadable or not observed).
- **Workflow dispositions.** Every run of an applicable workflow on the head gets an explicit disposition, and the worst is reported (blocked, then unverified, then pending): a failed run is `blocked` (`workflow-run-failed`); an unrecognised status or conclusion is `unverified` (`workflow-run-unrecognized`); a skipped or neutral run without an exclusion is `unverified` (`workflow-run-skipped-without-exclusion`); a running one is `pending` (`workflow-run-pending`); no run is `workflow-run-missing`. An unrecognised effect is never `ready`. An empty `expected_checks` whose runs all succeed is `ready`. An inventory workflow with `applicable: false` must carry a non-empty `note` explaining why it does not apply (otherwise invalid, `bundle-inventory`, exit 2). Runs of such workflows and of workflows missing from the inventory are listed in `inventory.other_runs` (`disposition: not-applicable` with the file and note, or `uninventoried`) and add no reasons of their own. Their check results are still evaluated by name, so they never waive a declared, required or expected check.
- **Workflow exclusions.** A bundle exclusion is `{check, reason}` or `{workflow, reason}`, with exactly one of `check` and `workflow` (otherwise invalid, `bundle-exclusions`, exit 2). A workflow exclusion is invalid, exit 2, when the file is not an applicable inventory workflow (`exclusion-workflow-not-applicable`), when it has no skipped or neutral run on the head or the run list is unreadable (`exclusion-workflow-not-skipped`), or when it is listed twice (`exclusion-duplicate`). An accepted one adds a note and never satisfies a declared, required or expected check, which are still evaluated by name; expected checks of an excluded workflow are still reported missing, so set `expected_checks: []` for a workflow that legitimately skips.
- **`task.json` is immutable.** After the start record, any change to `task.json`, or to the effective task fields (`workflow`, `branch`, `base`, `branch_mode`), stops resume with "task.json is immutable; restore it from git". `task.json` is written last, so it is the commit point. Only a change to the project file or the shared-defaults label appends a record.
- **Committed configuration.** `prepare`, `start`, `resume`, `bind` and `record` require `kordrun.config.json` tracked and unmodified. The read-only `report` and `fingerprint` require a valid file but not a committed one. `bind` and `record` also stop when the configuration changed since the latest record, until `resume` appends.
- **A-05 interpretation.** A failed resolution writes no record, and its diagnostics are printed, not recorded. Warnings are recorded in the evidence (A-06). A platform that differs from the latest record is reported in the summary and not recorded.
- **Historical tasks (C2).** A task started without configuration adopts it at its first resume in a configured repository. The first record is appended with a backup of the handwritten views under `records/legacy/`, and the earlier period stays "configuration not recorded". A historical task under a different root stops with the L-04 text.
- **Overrides.** `applied_overrides` holds launch-argument entries with `<taskPath>/task.json` as evidence. User-instruction overrides are not recorded.
- **Model provenance.** `configured_*` for a configured task comes from the latest verified record's `configured_profiles`, or null. `requested_*` is set only for values a dispatch actually sent. Configured model, effort and `max_turns` that differ from the installed agent definition are listed as "not applied; installed value used". (Superseded for dispatch by the agent-profile choices below.)
- **A-03 is deferred.** No machine-local input (flag, environment, file or default) is passed, so `effective.machine` is null. Passing `DAYFLOW_AUDIT_HOME` would turn a relative value from "store unavailable" into a startup error.

Choices made when dispatch consumed agent profiles (task `2026-12-06-configuration-aware-agent-profiles`):

- **Model (D-02).** A sendable alias (`sonnet`, `opus`, `haiku`, `fable`) is sent as the Agent `model` parameter. A full model ID or `inherit` is used only when the installed definition declares exactly that value; nothing is sent for it. Otherwise the role is blocked and the diagnostic lists the sendable aliases. That the parameter overrides the definition for kordrun agents is documented by Claude Code, not live-observed.
- **Effort (D-04).** Configured tasks always send the configured effort on fresh and replacement dispatches.
- **Cap (D-01).** `max_turns` cannot be sent. The installed definition's `maxTurns` is used only when it is a positive integer no higher than the configured cap. A lower installed cap is a warning, and the cap in effect is recorded. A higher or unverifiable one blocks the role. The cap applies per run, including each resumed run.
- **Blocking.** A blocked role gets no record and no dispatch (exit 1). Start and resume are not blocked; they list blocked roles. The remedy is a committed configuration change followed by `resume`, or an updated installed plugin.
- **Resume and replacement (D-03).** A resume sends nothing and keeps its anchor's settings (the worker's most recent new or replacement dispatch). If the model alias, effort, definition-supplied model or installed cap differ from the anchor's recorded `requested`, a replacement is required. Its reason is generated by `dispatch-profile` and recorded verbatim; a replacement chosen for another reason keeps a free-text reason. Identities stay distinct and repair limits are not reset. Reuse across parent sessions, and without a known runtime ID, is refused as before.
- **Legacy anchors.** A worker whose anchor dispatch has no `profile_evidence` (a legacy record, or one dispatched before configuration was adopted) is replaced, with a reason that names the case. This costs one replacement per such worker in in-flight configured tasks after the upgrade.
- **Record before call.** The order is `dispatch-profile`, then the dispatch record, then the Agent or SendMessage call. The recorder recomputes the evidence on the new event only and rejects a blocked role, a mismatch, a wrong mode or a changed generated reason; replay never requires `profile_evidence`, so historical records stay valid. A failed record means no dispatch.
- **Report.** `dispatches` (JSON) and "Dispatch profiles" (Markdown) appear only when at least one exported dispatch carries `profile_evidence`, so unconfigured and legacy exports and their `report_id` are unchanged. If the task records fail verification, the section is omitted with a note. Telemetry is attributed to a dispatch only when its runtime ID belongs to no other dispatch in the whole task (follow-up F001). An original call and its resumes share one runtime ID, so their per-dispatch observations and observed comparisons are unknown (null), and the shared values appear once in `dispatch_shared_runtime` and a "Shared runtime telemetry" table. Hook-sent values stay with the single new or replacement dispatch. A dispatch without a runtime ID or observed row is unknown too. Several observed activations under one runtime ID (for example an automatic continuation, which has no dispatch record) also make it shared (follow-up F002); the activation count is task-wide, while request counts stay within the export window. Nothing is split by timing or record order, and no dispatch record is created.
- **Replacement identity (F001).** The recorder keeps a worker's earlier runtime IDs and refuses a new replacement dispatch or result that reuses one, before anything is written. Stored histories that already contain such a result stay readable.
- **Environment warnings.** `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` and `CLAUDE_CODE_EFFORT_LEVEL` (which override the parameter) and `CLAUDE_CODE_SUBAGENT_MODEL` (which ranks below it) produce non-blocking warnings that name only the variable. Detection reads the runtime's inherited environment, so absence there does not prove absence in Claude's own process.
- **Installed definition file.** Definition-supplied values are read from the installed artifact's `agents/<role>.md`. Whether the running session reloaded a changed file cannot be verified. Frontmatter scalars are compared literally: a quoted value or a trailing comment fails closed (the role is blocked).
- **Turn-limit semantics (observed).** In two live samples one turn was one model request, and at the cap the Agent returned a partial result through its completion notification; no hook carries a turn count or stop reason. A resumed run, and an automatic continuation, were not refused by the earlier count. A full fresh budget for a resumed run was not exercised.
- **Defaults (D-14).** A test keeps the shared default profiles equal to the plugin frontmatter for all seven roles; a divergence would block every configured project.
- **Example unchanged.** The hypothetical Python CLI example sets test-writer `max_turns: 40` while the installed value is 60. Under D-01 that role would be blocked. The example file is unchanged.

