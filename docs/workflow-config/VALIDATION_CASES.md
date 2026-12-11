> Historical design-validation results refer to the Dayflow source revision. Current extraction checks are recorded in [the extraction task](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-05-kordrun-extraction/verification.md). The loader slice is implemented; section 18 maps these cases to committed tests and named deferrals. The status column of the existing rows is historical and is not rewritten.

# Validation cases for the workflow configuration contract (version 1)

Status: design validation, plus the loader coverage mapping in section 18. The [contract](../WORKFLOW_CONFIG_CONTRACT.md), schema and examples are designed; the loader is implemented ([CONFIG_LOADER.md](../CONFIG_LOADER.md)) but consumers are not migrated. Rows in sections 2-17 keep their original status text. This file records what was checked now and is the oracle for the step 5 loader. Nothing here changes runtime behavior.

Sources: the final plan, the user's decision that task overrides narrow only, and the brief's instruction to validate the design and examples and identify implementation acceptance tests without adding production code or artificial tests.

## 1. How to read the cases

| Status | Meaning |
| --- | --- |
| `executed (scratch)` | Run by an ignored, dependency-free Node script kept outside the repository history (file reads only; it never spawns a process or runs an example command). It applies a minimal JSON Schema subset checker to the schema, the two examples and mutated copies of the Dayflow example, and checks the contract text and cited sources. |
| `executed (scratch); loader documented` | The schema level was run. A rule the schema cannot express (or does not) stays documented for the step 5 loader. |
| `documented (needs step 5 loader)` | Needs a loader, merge engine, launcher or real shells that do not exist. Not run. |

The scratch run covers only what a JSON Schema subset can show. It does not prove that any full JSON Schema validator, the Windows shells or the future loader behave as specified. The run used the installed Node (v26.13.1 on Windows); CI uses Node 22, and the script uses nothing newer than Node 22 provides.

Layers: S = shared defaults, P = project file, M = machine-local, T = task override (launch argument or explicit user instruction). Precedence, highest first: T, M, P, S. A value in a layer not allowed for the field is an error.

Outcomes: `valid`, `error`, `warning`. Standard diagnostic for every error: `<source>:<json-pointer>: <problem>; expected <x>; fix <y>` with the layers involved for conflicts. All errors are collected and no partial configuration is used. The "must contain" column lists content beyond that standard. Diagnostics never echo machine-local or credential-shaped values. Credential-shaped samples are never written in this repository; tests build them at run time from parts.

Rows are grouped. A sub-letter in the first column (for example `S-01a-o`) means one fragment per listed item, each run separately.

## 2. Valid inputs and defaults

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| V-01 | P | Dayflow example | valid | passes the schema and the semantic rules (ids, command references, paths, argv, caps) | executed (scratch) |
| V-02 | P | hypothetical example | valid | same | executed (scratch) |
| V-03 | P | only `schema_version`, `project`, `repository{host,slug,default_branch}`, `tasks{root}` | valid | none | executed (scratch) |
| V-04a-b | P | `$comment` string added to every object, including `commands`, `agents.profiles` and platform objects; optional top-level `$schema` | valid | none | executed (scratch) |
| V-05 | P | `argv: ["./gradlew", "app.dayflow.task.* extra"]` | valid | one literal element (see C-07) | executed (scratch); loader documented |
| V-06 | P | rule `{id, applies_when, commands: []}` | valid | empty list means review only | executed (scratch) |
| V-07 | S+P | resolve the Dayflow example | valid | resolved values equal today's hardcoded constants (task root, scratch dir, prefixes, default branch, commands, CI names, seven profiles, caps) | documented (needs step 5 loader) |
| V-08 | P | Dayflow example content | valid | no `delivery` field; `protected_branches` is `[]` | executed (scratch) |
| V-09 | P | hypothetical example content | valid | default branch `trunk`, root `.workflow/tasks`, `pytest` and `ruff` for Linux and Windows, no manual acceptance, labelled illustrative, no Dayflow, Android or DueNote content outside `$comment` | executed (scratch) |
| V-10 | P | defaults stated explicitly: `remote: "origin"`, `branch_prefixes{feature:"feat/",bug:"bug/"}` | valid | none | executed (scratch) |
| V-11 | S+P | V-03 input resolved | valid | defaults: remote `origin`, `protected_branches` `[]` (main and master still refused), prefixes `feat/` and `bug/`, `new_task.base` `<remote>/<default_branch>`, caps 3 and 2, delivery `pull-request` | documented (needs step 5 loader) |

## 3. Schema errors (project layer)

Pointer is the offending field (JSON Schema reports a missing key at its parent; the scratch script accepts either).

| ID | Layers | Input fragments | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| S-01a-o | P | missing `project.id`, `repository.default_branch`, `tasks.root`, `repository`, `project.name`, `repository.host`, `repository.slug`; `manual_acceptance[0].requirement`; rule `applies_when`; command with neither `argv` nor `platforms`; `platforms: {}`; platform variant `{}`; role profile `{}`; `verification: {}`; `ci: {}` | error | pointer; "required" or "at least one of" | executed (scratch) |
| S-02a-k | P | wrong type: `max_active_agents: "3"`; `argv` string; `required_checks` string; `docs[0].when: 5`; `extra_args: "false"`; `protected_branches: null`; `project.id: 7`; `$comment: 5`; `max_turns: "30"`; `argv` element 5; command entry a string | error | expected type; `null` is invalid (no deletion marker) | executed (scratch) |
| S-03a-f,h | P | unknown key: top-level `delivery` (delivery is task-only), `repository.hostt`, unknown role under `agents.profiles`, `platforms.macos`, `$comments`, `manual_acceptance[0].blocks_ready` (removed: every entry blocks), command key `shell` | error | unknown key at its pointer; for `delivery`, fix: narrowing is a task-only user instruction | executed (scratch) |
| S-04a-b | P | `repository.host: "gitlab"`; `effort: "extreme"` | error | allowed values | executed (scratch) |
| S-05a-g,i-k | P | `max_active_agents` 4 and 0; `max_implementers` 3 and 0; `max_turns: 0`; `required_checks: []`; duplicate check name; `argv: []`; `project.name: ""`; `required_checks` element `""` | error | bound or non-empty rule; an empty list is rejected, but omitting `ci` is valid, so the schema alone does not carry the CI gate: readiness also blocks when GitHub's required set cannot be read (Q-05) | executed (scratch) |
| S-06a-j | P | command id `Gradle`, `$gradle`, `1abc`, `a--b`, `a-`; `$comment` as a command with an object value; `project.id` `Dayflow_App` and `-dayflow`; rule id `Bad`; manual id `UI` | error | expected pattern; `$` ids never collide with `$comment` | executed (scratch) |
| S-07 | P | two rules or two manual entries with the same id | error | both pointers | documented (needs step 5 loader) |
| S-08 | P | `tasks.scratch_dir` not git-ignored | error | pointer; fix: add it to `.gitignore` or use an ignored directory | documented (needs step 5 loader) |
| S-09a-h | P | `slug` without `owner/name`; `remote` with a space; `default_branch: "a..b"`; prefix `bug` without `/`; check name with a leading space; model `bad model!`; `exclusive_group: "Gradle Group"`; rule `commands` with a duplicate | error | pattern or uniqueness at the pointer | executed (scratch) |
| S-10 | P | branch name valid for the schema pattern but rejected by `git check-ref-format` (for example `a.lock`, `a//b`, trailing `/`) | error | pointer; the schema pattern is looser than Git | documented (needs step 5 loader) |
| S-11 | P | `docs[].path` or `manual_acceptance[].procedure` naming a missing file | error | load-time error with the pointer and path | documented (needs step 5 loader) |

## 4. Version cases

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| R-01 | P | `schema_version` missing | error | pointer `/schema_version`; fix: add `"schema_version": 1` | executed (scratch); wording documented |
| R-02a-d | P | `"1"`, `1.5`, `null`, `true` | error | expected integer; no coercion | executed (scratch); wording documented |
| R-03a-c | P | `3` (newer; `2` is supported since schema version 2), `0` (older), `-1` | error | unsupported version; supported set stated (1, 2); no migration guessed; fix: use a workflow package that supports it | executed (scratch, schema part); wording documented |
| R-04 | P | missing or unsupported version plus other invalid fields | error | the version diagnostic is the sole diagnostic (contract section 8); other fields are not validated | documented (needs step 5 loader) |
| R-05 | P | JSON text `1.0` | valid | parses to integer 1 and cannot be told apart | documented (needs step 5 loader) |

## 5. Path cases

Applies to `tasks.root`, `tasks.scratch_dir`, command and platform `cwd`, `docs[].path` and `manual_acceptance[].procedure`. The schema enforces the textual rules; containment after resolution is a loader rule.

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| P-01a-e | P | `tasks.root`: `/abs/path`, `//server/share`, `C:\x`, `C:/x`, `\\server\share` | error | absolute or drive letter; fix: repository-relative path | executed (scratch) |
| P-02a | P | `docs\tasks` | error | backslash; fix: use `/` | executed (scratch) |
| P-03a-e | P | `..`, `a/../b`, `./../x`, `./apps/mobile`, `.` as `tasks.root` | error | dot segment (only `cwd: "."` may be `.`) | executed (scratch) |
| P-04a-b | P | `""`, `a//b` | error | empty path or segment | executed (scratch) |
| P-05a | P | `docs/` (trailing slash) | error | trailing slash | executed (scratch) |
| P-06a-c | P | path containing U+0001, LF or DEL (U+007F) | error | control character (U+0000-U+001F and U+007F) | executed (scratch) |
| P-07a-e | P | one bad value each for `scratch_dir` (`C:\scratch`), command `cwd` (`..`), `docs[0].path` (`/etc/hosts`), `procedure` (absolute), platform `cwd` (`../x`) | error | pointer of that field | executed (scratch) |
| P-08a-c | P | `docs:stream` (NTFS stream), `CON` (reserved device name), `dir.` (trailing dot); also `:` anywhere, a segment ending in a space, `nul.txt`, `com1`, `LPT9` | error | the schema accepts them; the loader rejects them on every OS so a file valid on Linux stays valid on Windows (contract section 2) | executed (scratch: the schema accepts the three values and both examples satisfy the loader path rules); loader documented |
| P-08d | P | `~/x` | valid | a literal directory named `~`; never expanded | executed (scratch: schema accepts) |
| P-09 | P | command `cwd: "."` | valid | the only permitted dot segment | executed (scratch) |
| P-10 | P | a valid-looking path that is a symlink or junction leaving the worktree; paths differing only by case | error | "resolves outside the repository", checked after resolution on Linux and Windows; no case folding | documented (needs step 5 loader) |
| P-11 | M | audit directory, collector directory or executable path: relative; `~/x`; `%LOCALAPPDATA%\x`; a Windows drive path on Linux; a rooted path without a drive on Windows | error | not an absolute native path; `~` and variables are not expanded; value not echoed | documented (needs step 5 loader) |
| P-12 | M | absolute native path | valid | audit label only; value `<redacted>` | documented (needs step 5 loader) |

## 6. Platform and command execution

Commands run through the permission-checked agent shell tool; a helper may only select and render them. Exact renderings for argv `["./gradlew.bat", ":composeApp:checkSharedSources"]` with cwd `apps/mobile` (`<W>` is the absolute worktree root):

- PowerShell: `Set-Location -LiteralPath '<W>\apps\mobile' -ErrorAction Stop; $global:LASTEXITCODE = $null; & './gradlew.bat' ':composeApp:checkSharedSources'; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }` (contract section 7 as amended by U-1: the exit status is preserved)
- POSIX shell (Linux argv0): `cd -- '<W>/apps/mobile' && './gradlew' ':composeApp:checkSharedSources'`
- Git Bash on Windows (argv0 `./gradlew.bat`): `cd -- 'C:/work/repo/apps/mobile' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' './gradlew.bat' ':composeApp:checkSharedSources'`; every argument must arrive exactly as given, never converted

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| C-01 | P | base `argv` only; base plus a Windows variant with `argv`; variant with only `cwd`; variant with only `argv` | valid | per field: the variant's `argv` replaces the base `argv` whole (never merged); `cwd` falls back variant, base, `.` | documented (needs step 5 loader) |
| C-01a | P | command whose only variant is `{cwd}` and which has no base `argv` | error | load-time error naming the command and the OS: resolved form has no `argv` | executed (scratch: schema accepts); loader documented |
| C-02 | P | command with only `platforms.windows`, loaded on Linux; both examples, which have only `windows` and `linux` variants or base forms, resolved for both OSs | error; valid | the first is a load-time error naming command and OS; both examples have a resolved `argv` for Windows and Linux | executed (scratch: schema accepts the first; examples checked for both OSs); loader documented |
| C-03 | P | load on an OS other than Windows or Linux (for example macOS), including commands that have a base form | error | one diagnostic naming the OS; v1 supports `windows` and `linux` only; no fallback to the base form | documented (needs step 5 loader) |
| C-05 | P | PowerShell rendering of the argv above; element `it's` | valid | exact string above, including the exit-status suffix; `&` always present; `'it''s'`; a native exit status, a failing cmdlet (1) and a stale `LASTEXITCODE` are reported correctly | executed (`tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`) |
| C-06 | P | POSIX rendering; element `it's`; Git Bash on Windows | valid | exact string above (the Git Bash line carries `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'`); `'it'\''s'`; path-like arguments (`/x`, `--opt=/x/y`, `key=/v`, `//y`, `-I/inc`, `C:/kept`) arrive exactly as given; under Git Bash on Windows `<abs cwd>` is the native path with every `\` replaced by `/` and the drive letter kept (`C:/work/repo/apps/mobile`), never rendered with backslashes, and `cd` succeeds | documented (needs step 5 loader) |
| C-07 | P | elements `app.dayflow.task.* extra`, `$HOME`, `$(x)`, `` `x` ``, `$env:X`, `;`, `&&`, leading `-` | valid | each arrives as one literal argument in both shells; no glob or variable expansion | documented (needs step 5 loader) |
| C-07b | P | element `x'; echo hi; '` | valid | PowerShell `'x''; echo hi; '''`; POSIX `'x'\''; echo hi; '\'''`; receiver gets the original text; nothing is printed or run | documented (needs step 5 loader) |
| C-08 | P | argv element `""` | error | element index; reason: Windows PowerShell 5.1 drops empty arguments | executed (scratch: schema rejects) |
| C-09a-e | P | argv element containing CR, LF, tab, DEL, NUL | error | control character, element index | executed (scratch: schema rejects) |
| C-10a-g | P | Windows target `./gradlew.bat` with an element containing `%`, `!`, `^`, `&`, a pipe, `<`, `>` (each separately) | error | cmd.exe re-parses it; fix: remove it or use a non-batch target | documented (needs step 5 loader) |
| C-10h | P | Windows target that may be a batch file: `.CMD` or `.Bat` (any case), or no extension (`npm`, which PATHEXT can resolve to `npm.cmd`), with an element containing `&` | error | the batch rule applies to those targets, including extensionless ones; Dayflow's `node` and the hypothetical `py` are checked and their arguments pass | executed (scratch: both examples satisfy the rule); loader documented |
| C-10i | P | the same elements with a `.exe` target or in the Linux variant; elements with `*` or a space | valid | the batch rule applies only to Windows batch-capable targets; `*` and spaces are never rejected | documented (needs step 5 loader) |
| C-11 | P | `extra_args: false`, caller appends an element; `true` with `"a b"`; `true` with `%x` to a `.bat` target | error, valid, error | appending refused; one separate element, never parsed from a string; the same rejection rules apply | documented (needs step 5 loader) |
| C-12 | P | two commands in one `exclusive_group` | valid | never run concurrently in one checkout | documented (needs step 5 loader) |
| C-13 | P | `cwd` resolution; worktree path with `'`, space, `[`, `]`, `$` or non-ASCII | valid | resolved against the worktree root; `Set-Location -LiteralPath` and `cd --` reach the directory in each shell | documented (needs step 5 loader) |
| C-17 | P | a command whose resolved `cwd` for the current OS does not exist or is a file (for example a renamed directory) | error | load-time error naming the command, OS and pointer: resolved `cwd` is not an existing directory (contract section 3). If a rendered line is run anyway, in both PowerShell (`-ErrorAction Stop`) and POSIX (`&&`) the command does not run in the previous directory and the exit status is non-zero | executed (scratch: contract states the `-ErrorAction Stop` form and the cwd rule); loader and shell behavior documented |
| C-14 | P | Windows variant with an element containing `"` or ending in `\`, for any target including a `.exe` | error | rejected on Windows for every target (PowerShell 5.1 passes embedded quotes unescaped; a trailing backslash can escape the closing quote); Linux variants accept them; a step 5 probe on PowerShell 5.1, PowerShell 7 and Git Bash confirms the rule, and relaxing it needs a reviewed contract change | documented (needs step 5 loader) |
| C-15 | P | `./gradlew.bat` as argv0; a command exiting non-zero | valid | runs from PowerShell and Git Bash; the command's own exit status reaches the agent through each shell tool | documented (needs step 5 loader) |
| C-16 | P | load, resolve or render any example command | valid | nothing is executed; the helper returns a string; the scratch script spawns nothing | executed (scratch: script has no process import, H-13); loader documented |

## 7. Layers, overrides and machine-local values

The machine-local file's location and format are defined for the step 5 closeout ([contract section 5](../WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer)); they are not part of schema v1. The file-format cases MF-01 to MF-08 below are in scope. Installer packaging of the file stays in roadmap steps 7 to 9 (F-03, F-05).

| ID | Input | Outcome | Must contain |
| --- | --- | --- | --- |
| MF-01 | no file, no variables, no flags | valid | `KORDRUN_MACHINE_FILE`, else `%APPDATA%\Kordrun\machine.json` or `$XDG_CONFIG_HOME/kordrun/machine.json`; an absent file is not an error |
| MF-02 | `{"schema_version":1, "audit_data_dir":"<abs>", ...}` | valid | keys map to `/machine/audit_data_dir`, `/machine/collector_install_dir`, `/machine/claude_executable`; label `machine-local-file` |
| MF-03 | missing or other `schema_version`; malformed JSON; not an object; not UTF-8; duplicate key; larger than 64 KiB; a link | error | `machine.malformed` or `machine.duplicate`; no values used |
| MF-04 | relative path, `~` or a non-string or `null` value | error | `machine.not-absolute` or `machine.malformed`; value not echoed |
| MF-05 | an unknown key; a project-config key (`ci`, `commands`, ...) | error | `machine.unknown-key`; `machine.layer-forbidden` |
| MF-06 | the file is inside a repository | error | `machine.file-in-repository` |
| MF-07 | `KORDRUN_*` and `DAYFLOW_*` both set (lexically equal; different) | valid with warning; error | Kordrun label; `machine.env-conflict` naming variables only |
| MF-08 | `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1` | valid | defaults ignored; the file read only when explicitly located |

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| O-01 | M | machine-local sets `ci.required_checks`, `commands`, `concurrency`, `agents.profiles`, `verification.rules`, `manual_acceptance` or `docs` | error | layer machine-local, reported at the project field's pointer (for example `/ci/required_checks`); expected machine-local values only; value not echoed; fix: change it in the project file through review | documented (needs step 5 loader) |
| O-02 | P | project file sets a machine-local value (audit directory, Claude executable) | error | unknown key in the project layer | documented (needs step 5 loader) |
| O-03 | P over S | `remote: "upstream"`; only `branch_prefixes.bug: "fix/"`; `protected_branches: ["release"]`; caps equal to the shared caps | valid | scalar replaces; objects merge per key (`feature` stays `feat/`); arrays replace as a whole (`main` and `master` still refused); caps are inclusive | documented (needs step 5 loader) |
| O-04 | any | `null` for any field in any layer | error | `null` is invalid; no deletion marker | documented (needs step 5 loader) |
| M-01 | M | flag, environment variable and file all set; then environment and file; then file only; then nothing | valid | flag, then `DAYFLOW_AUDIT_HOME`, then file, then default; audit source label `flag:--data-dir`, `env:DAYFLOW_AUDIT_HOME`, `machine-local-file`, `default`; pointer `/machine/audit_data_dir`; value `<redacted>`; `evidence` is `null` | documented (needs step 5 loader) |
| M-02 | M | `DAYFLOW_AUDIT_HOME` relative | error | a diagnostic error, not a fallback to the file; value not echoed | documented (needs step 5 loader) |
| M-03 | M | canary string as a machine-local value | valid or error | the canary appears in no diagnostic, audit file, stdout or log | documented (needs step 5 loader) |
| M-04 | M | `CLAUDE_CODE_EFFORT_LEVEL` or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` set | valid | resolved configuration unchanged; the value appears only as `observed_*` (A-04) | documented (needs step 5 loader) |

## 8. Task layer (narrow only)

An entry is `{pointer, value, source, evidence}` with `source` `launch-argument` or `user-instruction`; task-only fields use the `/task/` prefix.

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| T-01 | S+P | no task override | valid | effective = project over shared defaults; `applied_overrides` empty | documented (needs step 5 loader) |
| T-02 | T over P | lower `max_implementers` 2 to 1 | valid | recorded with layer, source and evidence | documented (needs step 5 loader) |
| T-03 | T over S | `max_active_agents: 5` (shared cap 3) | error | pointer, task value, shared cap, both layers; fix: lower it or change shared defaults through review | documented (needs step 5 loader) |
| T-04 | T over P | project 2, task 3 | error | both pointers, both values, both layers | documented (needs step 5 loader) |
| T-05 | T over P | task `max_turns` above, then below, the resolved value | error, valid | cap rule | documented (needs step 5 loader) |
| T-06a-j | T | task sets `verification.rules: []`, `ci.required_checks`, `manual_acceptance`, `docs`, `commands`, `tasks.root`, `tasks.scratch_dir`, `repository.default_branch`, `repository.protected_branches`, `project.id` | error | "the task layer cannot set this field"; for `verification.rules`, fix: use `/task/extra_verification` | documented (needs step 5 loader) |
| T-07 | T | model or effort change with source `launch-argument`; then with `user-instruction`; then a source value other than the two | error, valid, error | needs an explicit user instruction; on success an `applied_overrides` entry, `configured_*` unchanged, `requested_*` shows the new value | documented (needs step 5 loader) |
| T-08 | T | `/task/delivery_mode`: `local-commit` from a user instruction; from a launch argument; `pull-request`; `merge` | valid, error, error, error | only `local-commit`, only from a user instruction; the task ends "committed locally; CI not run; not ready"; there is no merge option | documented (needs step 5 loader) |
| T-09 | T | `/task/extra_verification`: an existing id; the same id as a rule; an unknown id; removal syntax (`!x`) | valid, valid, error, error | union and de-duplication (runs once); unknown id error with element index; tasks cannot remove checks | documented (needs step 5 loader) |
| T-10 | T | "use five agents", "skip the critique", "merge it" | error | cannot raise a cap, remove a gate or enable merging; fix: reviewed change to shared defaults | documented (needs step 5 loader) |
| T-11 | T | override entry without `evidence`, for each source | error | `evidence` is always required: the task's `task.json` for a launch argument (`start-task.mjs:154-159`), the prompt file for a user instruction; machine-local audit entries carry `evidence: null` | documented (needs step 5 loader) |

## 9. Cross-field conflicts after merging

Each failure is an error naming both JSON pointers and their layers. Nothing silently wins.

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| X-01 | P, T | project `max_active_agents: 1` with `max_implementers` unset (shared default 2); project 1 and 2; task lowers only `max_active_agents` to 1 under project implementers 2 | error | both pointers and layers (`/concurrency/max_implementers` shared or project, `/concurrency/max_active_agents`); nothing is clamped; fix: set both | documented (needs step 5 loader) |
| X-02 | T | `--workflow bug --branch feat/x`; `--workflow bug --branch bug/x`; project bug prefix `fix/` with `bug/x`; `--workflow feature --branch bug/x` | error, valid, error, valid | pointers for the branch and `tasks.branch_prefixes.bug`; no rule restricts a feature branch | documented (needs step 5 loader) |
| X-03 | T | `--base` with reuse of an existing branch | error | "--base is only for a new branch" and both pointers | documented (needs step 5 loader) |
| X-04 | T | branch `main`, `master`, `HEAD`, `head`, `HeAd`, a `protected_branches` entry, the `<repository.remote>` HEAD default (with remote `upstream`, the `upstream` HEAD, not `origin`'s); a name starting with `<repository.remote>/` (for example `upstream/x`) or `refs/`; the hypothetical project's `trunk`; `feat/x` | error (all but the last), valid | refusal names the rule; `main`, `master` and case-insensitive `HEAD` are refused even with `protected_branches: []`; the configured remote is used throughout | documented (needs step 5 loader); current launcher refusal checked in PR follow-up |
| X-05 | P | rule `commands` naming an unknown command id | error | pointer `/verification/rules/<n>/commands/<m>`; known ids | documented (needs step 5 loader) |
| X-06 | P | `scratch_dir` equal to or inside `tasks.root`; `.dayflow` with `docs/tasks` | error, valid | both pointers | executed (scratch: valid case via V-01); error cases documented (needs step 5 loader) |
| X-07 | P, T | three distinct errors across two layers in one run | error | all three, deterministic order, no effective configuration | documented (needs step 5 loader) |

## 10. Fixed task fields, resume and identity

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| L-01a-c | T | a later instruction changes branch, base or workflow | error | "branch/base/workflow are fixed for this task; start a new task" | documented (needs step 5 loader) |
| L-02 | T | a later valid narrowing; a later raise above the resolved lower layers; two profile-change instructions | valid, error, valid | later wins only if still a valid narrowing; superseded value recorded; the raise is an error, not ignored | documented (needs step 5 loader) |
| L-03 | T | resume by record with a different branch or a base | error | the branch is fixed by the record; `--base` is not accepted when resuming | documented (needs step 5 loader) |
| L-04 | P | record or resume against a path outside `tasks.root`; inside it | error, valid | exact text: "record is outside tasks.root; changing tasks.root with existing records is unsupported in v1" | documented (needs step 5 loader) |
| L-05 | P | historical task without `config-resolution`; identity from step 5 | valid | reported "configuration not recorded"; no backfill; identity is (`project.id`, task ID); old IDs and paths never renamed | documented (needs step 5 loader) |
| L-06 | P | resume after the project file changed; after it became invalid; after a change that conflicts with the fixed branch, base or workflow | valid; error; error | configuration is re-resolved on every resume; a changed source hash appends a new immutable record with "configuration changed since the last resolution" naming the changed sources and never edits earlier records; a failed re-resolution stops the resume; a conflict fails with the section 6 diagnostic and "start a new task" | documented (needs step 5 loader) |

## 11. Credentials, permissions and gates

No field accepts credentials. Credential-shaped strings in the project file produce a warning, never a block; detection is heuristic.

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| K-01a-h | P | argv element shaped like a GitHub token, a fine-grained GitHub token, a cloud access key id, `Bearer <24 chars>`, URL user information, `--token=<value>`, a private key header, a three-part JWT (each built at run time) | warning | pointer with element index; "looks like a credential"; fix: use the environment or a credential store; value absent from output | documented (needs step 5 loader) |
| K-02 | P | credential-shaped text in `description`, `$comment`, `applies_when` or a check name; benign look-alikes (64-hex digest, `--tests 'app.dayflow.task.*'`) | warning; none | the contract covers all strings in the project file; look-alikes give no warning; a false positive never blocks | executed (scratch: both examples are free of credential-shaped strings, H-12, detector calibration H-13); loader documented |
| K-03 | any | canary credential in argv or in an override value | warning | canary absent from diagnostics, the `config-resolution` file, stdout and logs; credential-shaped values are `<redacted>` in both the effective settings and `applied_overrides` | documented (needs step 5 loader) |
| K-04 | P | key `token` under `repository` | error | unknown key (no field accepts credentials); key name only | executed (scratch) |
| G-01a-b | P | top-level `permissions`; command key `allowed_tools` | error | unknown key; configuration grants no permission | executed (scratch) |
| G-02a-c | P | top-level `merge`, `skip_review`, `critique: false` | error | unknown key; merging, review and critique cannot be configured | executed (scratch) |
| G-03 | any | rendering or resolving commands | valid | `.claude/settings.json` and permission rules byte-identical before and after; commands still prompt under normal rules | documented (needs step 5 loader) |
| G-04 | - | the contract text | valid | states: configuration grants no permission; commands run only through the permission-checked agent shell tool; a step 8 derivation is a separate reviewed change | executed (scratch: wording heuristic, H-10) |

## 12. CI readiness and manual acceptance

Readiness includes all checks expected from applicable workflows and applicable external check/status results, together with `ci.required_checks` and GitHub's required set, on the exact current PR head. An applicable check cannot be ignored because it is neither declared nor required. Configuration drift alone does not block a successful check; missing/unsuccessful checks and applicable manual gates do.

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| Q-01 | P | all applicable, declared and required checks present and successful; required set readable; all applicable manual gates satisfied | ready | evidence for the current PR head | documented (needs step 5 loader) |
| Q-02 | P | a declared check missing, pending, failed or inaccessible | not ready | names the check and state | documented (needs step 5 loader) |
| Q-03a | P | GitHub requires a check the config does not declare; it succeeds; every other gate is satisfied | ready, warning | drift warning naming the check; config omission alone is not a blocker | documented (needs step 5 loader) |
| Q-03b | P | GitHub requires an undeclared check that is missing, pending, failed or inaccessible | not ready, warning | check-state blocker and drift warning naming it | documented (needs step 5 loader) |
| Q-04 | P | a declared check not in GitHub's required set; successful versus missing/unsuccessful | ready if all other gates pass, otherwise not ready; warning in both cases | drift never waives the declared check | documented (needs step 5 loader) |
| Q-05 | P | GitHub's required set unreadable (permission or API error), with `ci` declared, partial or omitted | not ready | readiness blocks: the PR stays draft and the diagnostic explains that the required set could not be established (as `dayflow-ci/SKILL.md:22,28-30`); "no CI configured" is recorded only when access is enough to establish it | documented (needs step 5 loader) |
| Q-06 | P | results for an earlier SHA only; a name differing in case or spacing; the `workflow-tools.yml` matrix template name | not ready | exact names from `docs/CI.md:69-71`; current head only | documented (needs step 5 loader) |
| Q-07 | P | Dayflow `android-ui` entry applies to the task | not ready | every applicable entry blocks readiness until owner acceptance is recorded; there is no advisory entry; hosted CI never satisfies it | documented (needs step 5 loader) |
| Q-08 | P | an expected applicable workflow check is neither declared nor required; missing, pending, failed, cancelled, timed out, action-required or inaccessible | not ready | discover it from applicable workflows; block on the check state even when `ci` is omitted | documented (needs step 5 loader) |
| Q-09 | P | a non-applicable check is skipped/neutral; its condition deliberately excludes this change and no declared/required gate is unmet | accepted exclusion; ready only if every other gate passes | recorded exclusion reason; skipped/neutral alone is not success | documented (needs step 5 loader) |
| Q-10 | P | an applicable external check/status is neither declared nor required; failed or pending | not ready | include PR-rollup external results and name the state | documented (needs step 5 loader) |
| Q-11 | P | skipped/neutral result without an established exclusion, or with an unmet declared/required gate | not ready | explain the unverified exclusion or unmet gate | documented (needs step 5 loader) |

## 13. Audit provenance

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| A-01 | S+P+T | a resolved run | valid | `config-resolution` with `schema_version`, `project.id`, `repository.slug`, sources (layer, path label, `sha256-utf8-lf-v1`), shared-defaults version, safe effective settings, `applied_overrides[]` | documented (needs step 5 loader) |
| A-02 | P | same file with CRLF and LF; a one-character change | valid | identical hash for CRLF versus LF (`task-record.mjs:140`); different hash for a change | documented (needs step 5 loader) |
| A-03 | M | machine-local sources | valid | labels from contract section 5 (`flag:<flag>`, `env:<NAME>`, `machine-local-file`, `default`); pointers `/machine/audit_data_dir`, `/machine/collector_install_dir`, `/machine/claude_executable`; value `<redacted>`; `evidence` `null`; no absolute machine path in the evidence | documented (needs step 5 loader) |
| A-04a-d | S+P+T | no override; forced model in the environment; user-instruction profile change; telemetry absent | valid | `configured_*` is the pre-override project value; `requested_*` is what was dispatched; `observed_*` is the telemetry value, `null` when unknown, never copied from `requested_*` | documented (needs step 5 loader) |
| A-05 | P | resolution failed with any error | error | no `config-resolution` of a partial configuration; errors recorded | documented (needs step 5 loader) |
| A-06 | P | credential or drift warning | warning | recorded in the evidence | documented (needs step 5 loader) |
| A-07 | P | existing `workflow.test.mjs` after each consumer migration | valid | passes unchanged | documented (needs step 5 loader) |

## 14. Diagnostics and file syntax

| ID | Layers | Input | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| D-01 | any | any error; several errors across sources | error | the standard format; all errors collected in this order: project file, machine-local sources (file, environment, flags), task override record, then the cross-field rules in contract section 6 order; document order within one source | documented (needs step 5 loader) |
| D-02 | P | trailing comma; `//` or `/* */` comments; empty file; root array, `null` or string; `NaN`; non-UTF-8 bytes | error | line and column for syntax errors; fix for comments: use `$comment`; root error at pointer `/` | documented (needs step 5 loader) |
| D-03 | P | one leading UTF-8 BOM; CRLF line endings; invalid UTF-8 | valid; valid; error | the BOM is stripped before parsing and kept in the `sha256-utf8-lf-v1` source hash; CRLF is ordinary whitespace; invalid UTF-8 gives parse diagnostics only; the examples have no BOM (H-01) | executed (scratch: examples); loader documented |
| D-04 | P | duplicate object key at any level, including two command IDs | error | the key and pointer; parse diagnostics only; `JSON.parse` keeps the last value, so the loader needs a duplicate-aware parse (the schema and examples have none, H-01) | executed (scratch: schema and examples); loader documented |
| D-05 | P | project file missing | error | label; fix: create it or set its name | documented (needs step 5 loader) |
| D-06 | any | key containing `/` or `~`; array index | error | RFC 6901 escaping `~1`, `~0`; zero-based index | documented (needs step 5 loader) |
| D-07 | any | wrong-typed or credential-shaped value | error | type and pointer; never the value of a machine-local or secret-shaped field | documented (needs step 5 loader) |

## 15. Hygiene, link and fact checks

| ID | Layers | Check | Outcome | Must contain | Status |
| --- | --- | --- | --- | --- | --- |
| H-01 | - | schema and examples parse with `JSON.parse`; no BOM; no duplicate keys | valid | file, hash | executed (scratch) |
| H-02 | - | 2020-12; `schema_version` required and const 1; every object closed (or a key-gated map) | valid | offending pointers | executed (scratch) |
| H-03 | - | only allowlisted keywords (the checker implements each) | valid | unlisted keyword pointers | executed (scratch) |
| H-04 | - | schema field set equals the plan catalogue; every field name appears in a contract code span | valid | missing and extra paths | executed (scratch) |
| H-05 | - | nothing under `tools/`, `.claude/` or `.github/` references the schema or examples; no active config at the selected kordrun.config.json path | valid | references | executed (scratch) |
| H-06 | - | each example labelled inactive by `$comment`, path and filename | valid | file | executed (scratch) |
| H-07 | - | `docs/workflow-config/` holds exactly the schema, two examples and this file; no script under `docs/` | valid | unexpected files | executed (scratch) |
| H-08 | - | contract status line, AC1 headings, alternatives, task combine, identity, 11 lettered worked examples | valid | missing items | executed (scratch) |
| H-09 | - | relative links resolve and `file:line` references stay inside the file (contract and this file) | valid | bad references | executed (scratch) |
| H-10 | - | AC11 statements present (wording heuristic) | valid | missing statements | executed (scratch) |
| H-11 | - | contract cites every plan section 2 source and key identifier | valid | missing names | executed (scratch) |
| H-12 | - | examples hold no absolute machine path or credential-shaped string | valid | pointers | executed (scratch) |
| H-13 | - | secret detector calibration; the script spawns nothing | valid | none | executed (scratch) |
| E-01 | - | `tasks.root` is `docs/tasks` | valid | values | executed (scratch) |
| E-02 | - | `scratch_dir` is `.dayflow` and `.gitignore` ignores it | valid | values | executed (scratch) |
| E-03 | - | host, default branch, remote and slug against `docs/CI.md` and `start-task.mjs` | valid | values | executed (scratch) |
| E-04 | - | branch prefixes `feat/` and `bug/` | valid | values | executed (scratch) |
| E-05 | - | command tokens trace to README, the test skill, CI docs or workflows; required Gradle and tooling commands exist; `apps/mobile`; `./gradlew.bat` and `./gradlew`; one exclusive group | valid | untraced tokens | executed (scratch) |
| E-06 | - | seven role profiles equal `.claude/agents` frontmatter | valid | differing fields | executed (scratch) |
| E-07 | - | caps 3 and 2 against `docs/WORKFLOW_EXECUTION.md:76` | valid | values | executed (scratch) |
| E-08 | - | `docs[]` (12 entries) paths exist; specs always; DESIGN.md conditional; the two workflow guides `AGENTS.md:34,36` require are listed | valid | missing paths | executed (scratch) |
| E-09 | - | manual acceptance covers UI review; procedure exists | valid | ids | executed (scratch) |
| E-10 | - | `ci.required_checks` equals `docs/CI.md:69-71` in order | valid | names | executed (scratch) |

## 16. Assumptions the cases make

The cases follow the contract's decisions: only `windows` and `linux` are supported and an unsupported OS is refused at load with no fallback; a resolved form without `argv` is a load-time error; a variant overrides the base field by field; nothing is clamped for concurrency; every manual acceptance entry blocks readiness and `blocks_ready` does not exist; a missing `docs[].path` or `procedure` file, or a resolved `cwd` that is not an existing directory, is a load error; all applicable workflow/external checks remain gates even if undeclared and not GitHub-required; drift alone does not block a successful check; an unreadable GitHub required set blocks readiness (D-06 supersedes the earlier warning); branch refusal uses the configured `<repository.remote>` and rejects case-insensitive `HEAD`; the configuration is re-resolved on every resume; a missing or unsupported version is the sole diagnostic; a relative `DAYFLOW_*` value is an error; only `local-commit` may narrow delivery, only from a user instruction; credential warnings cover every string in the project file; the machine-local file's keys are deferred to packaging, so its file-format cases are out of scope until then.

No row is `open`. If the contract changes any of these decisions, the affected rows and acceptance tests change with it.

## 17. Implementation acceptance tests for step 5

The step 5 loader's own committed tests are written from the rows above and replace the scratch checks. None exist now and none were added here.

| ID | Test | Covers | Platforms |
| --- | --- | --- | --- |
| AT-01 | Table-driven conformance: each fragment in sections 2 to 5 and 14 is a fixture; the real loader accepts the examples and rejects each invalid fragment with the expected pointer, layer and wording | V, S, R, P, D | Linux and Windows CI |
| AT-02 | Diagnostic golden tests: standard format, all errors collected in a deterministic order, and a canary check that no machine-local or credential-shaped value appears in any diagnostic, audit file, stdout or log | D, K-03, M-03 | Linux and Windows CI |
| AT-03 | The resolved Dayflow configuration equals today's constants one by one; existing `workflow.test.mjs` passes unchanged after each consumer is replaced | V-07, V-11, A-07 | Linux and Windows CI |
| AT-04 | Layer and combine matrix: each field against each layer, the merge rules, task narrowing and every task-forbidden field | O, T | Linux and Windows CI |
| AT-05 | Cross-field rules, including all-errors-at-once and no partial configuration | X | Linux and Windows CI |
| AT-06 | Launcher lifecycle: branch, base and workflow fixed at launch; later instructions only narrow; resume by record with re-resolution and appended records; record outside `tasks.root`; historical records without evidence | L | Linux and Windows CI |
| AT-07 | Rendering golden tests: exact PowerShell and POSIX strings (including the Git Bash `C:/...` cwd), `'`, injection, empty and control-character rejection, Windows `"` and trailing-backslash rejection, batch-capable target rule (`.bat`, `.cmd`, extensionless), unsupported OS, resolved form without `argv`, missing or non-directory `cwd` (load error; the rendered PowerShell line contains `-ErrorAction Stop`), `extra_args` | C-01 to C-14, C-17 | Linux and Windows CI |
| AT-08 | Real-shell probe: a program printing argc, each argument and exiting with a chosen status, run through Windows PowerShell 5.1, PowerShell 7, Git Bash and Linux bash for C-07, C-07b, C-13, C-14, `./gradlew.bat` and exit status propagation (C-15); the Git Bash cwd form (C-06); every argument, including leading-`/`, `--opt=/x`, `key=/v`, `//x` and `-I/inc` forms, arriving as exactly the literal text given (no MSYS conversion accepted); a rendered line with a nonexistent cwd run in PowerShell 5.1, PowerShell 7, Git Bash and Linux bash: the command must not run, nothing may execute in the previous directory, and the exit status must be non-zero (C-17) | C-06 to C-15, C-17 | Windows (all three shells) and Linux |
| AT-09 | Machine-local precedence matrix: flag over environment over file over default, relative and `~` rejection, labels and `<redacted>`, `DAYFLOW_*` names still read after the rename | M, P-11 | Linux and Windows CI |
| AT-10 | CI readiness decision table over applicable workflow discovery and mocked GitHub check/status responses: success, missing, pending, failure, cancellation, timeout, action-required, inaccessible; required-but-undeclared success versus failure; declared-but-not-required; applicable undeclared/non-required workflow and external checks; justified and unjustified skipped/neutral results; unreadable required set with `ci` omitted, partial and declared (not ready in each); stale SHA and exact names | Q | Linux and Windows CI |
| AT-11 | Provenance: evidence shape, hash vectors (CRLF versus LF), `configured`/`requested`/`observed` kept apart, forced environment model, unknown `observed` as `null`, identity pair, historical "not recorded" | A, L-05 | Linux and Windows CI |
| AT-12 | No execution and no permission change: static test that the loader and helper never spawn a configured command; rendering leaves `.claude/settings.json` and permission rules byte-identical; `validate.mjs` still passes | C-16, G-03, G-04 | Linux and Windows CI |
| AT-13 | Path semantics on real file systems: symlink and junction escape, case sensitivity, Windows reserved names, `:` and trailing-dot forms | P-08, P-10 | Linux and Windows CI |
| AT-14 | Drift guard committed with the loader: the real loader validates both examples, the schema field set equals the contract catalogue, and the Dayflow example's cited sources are checked (replaces scratch V-01, V-02, H-04 and E-xx) | H, E | Linux and Windows CI |
| AT-15 | Migration one consumer at a time (launcher, task recorder, fingerprint root, validator profiles, test and CI skills): before and after behavior equal on the same inputs; the project file is activated only once consumed | step 5 (b), (c) | Linux and Windows CI |

## 18. Coverage by the committed loader tests

The sentence at the start of section 17 ("None exist now") is historical. The loader slice now has committed tests: `tests/config-loader.test.mjs` (loader), `tests/config-json.test.mjs` (parser) and `tests/config-contract.test.mjs` (drift, static and pin guards). Table-driven cases use a recording fake git; integration cases use isolated real git repositories. Test titles carry the case IDs below. This section records coverage only; it does not rewrite rows above and does not claim a CI result.

| Cases | Covered by |
| --- | --- |
| V-01 to V-06, V-08 to V-11, O-03 | loader tests V-01/V-07, V-02/V-09, V-03/V-11, V-04, V-05/V-06, V-10, O-03, plus the shipped-defaults drift tests |
| V-07 (loader values) | `V-01 / V-07` loads and resolves the Dayflow example; equality with Dayflow's launcher constants stays deferred to consumer migration |
| S-01 to S-06, S-09 | table-driven rows S-01a onward; S-07, S-08, S-10, S-11 named tests |
| R-01 to R-05 | version tests R-01 and R-05 and the version rows; D-05 sole-diagnostic tests |
| P-01 to P-06 | table rows P-01a onward; P-07, P-08, P-09, P-10, P-12 named tests (the P-10 file-symlink test and the F-4 symlink-loop test skip where creating symlinks needs privileges; the junction escape and case-mismatch tests run) |
| C-01, C-01a, C-02, C-03, C-08, C-09, C-10, C-11, C-12, C-14, C-17 | named loader tests; C-07 and C-07b: the load part only |
| C-16, G-03 (load part) | `C-16` no execution; `G-03` no repository mutation |
| M-01 to M-04, O-01, O-02, O-04, P-11 | machine-local tests, including null and non-string values, duplicate entries and canary non-leak |
| T-01 to T-11, L-01, L-02, L-04 (API part) | task-layer tests, including the golden messages |
| X-01 to X-07, D-01 | cross-field tests; `D-01 golden` and `X-07 golden` compare exact messages |
| K-01 to K-04, G-01, G-02 | table rows and credential tests |
| A-01 to A-06 (in-memory) | resolution tests; `sourceHash` vectors |
| D-02 to D-07 | parser and loader tests |
| H-04 | `config-contract.test.mjs`: schema field set equals the contract catalogue, in both directions, with a mutation self-check |
| H-03 | the schema keyword allowlist test; the loader fails closed on an unsupported keyword |
| H-01, H-02, H-06, V-01, V-02 (re-covered) | parse and load of both examples; byte-identity of both examples against provenance |
| H-05 | **Superseded.** "Nothing under `tools/` references the schema" no longer holds: the loader intentionally reads `docs/workflow-config/project-config.v1.schema.json`. A committed test asserts that no active `kordrun.config.json` exists in this repository. |
| H-07 to H-09, H-10 to H-13 | design-hygiene checks already executed; not repeated, except as noted above |

Deviations from the oracle text:

- **D-05** fix text is `create kordrun.config.json at the repository root`, because the loader has no project-file name option.
- **P-10** uses two codes: `path.outside-repository` for links, junctions and entries that cannot be resolved to a real path, and `path.case-mismatch` ("differs only by case") for case-only mismatches. The oracle's single wording "resolves outside the repository" does not fit a case-only mismatch.
- **D-01 and T-04** follow the section 8 format; contract example (i) is normalised the same way.
- **K-03**: a credential-shaped value in a task override is redacted in the output but produces no warning.
- **T-10** "use five agents" uses the example (c) and X-07 cap text (`lower the request, or change the shared defaults through review`); the "reviewed change to shared defaults" wording is on `task.unknown-field`.

### Coverage by the startup and resume tests

`tests/config-runtime.test.mjs` (titles carry RT IDs) covers these cases for the plugin runtime, on isolated temporary repositories. This records coverage only and claims no CI result.

| Cases | Covered by |
| --- | --- |
| L-03 | RT-22: resume rejects `--base` and `--branch` and refuses a different branch |
| L-04 (record and resume part) | RT-14 and the RT-18 root case: the exact "record is outside tasks.root" text |
| L-05 | RT-18: "configuration not recorded", adoption from the resume onward, no backfill |
| L-06 | RT-10 (unchanged), RT-11 (changed, appended with the changed sources), RT-12 (invalid or removed), RT-13 (fixed-field conflicts) |
| A-01, A-06 | RT-01, RT-16, RT-17: record shape, hashed evidence, warnings in the evidence |
| A-05 | RT-05, RT-12: a failed resolution writes nothing |
| A-04 (`configured_*` only) | RT-24: the hook reads the latest verified record |
| A-07 (migrated consumers) | `workflow.test.mjs` passes unchanged |
| RT-21 | `tests/plugin.test.mjs`: bootstrap compatibility of the installed launcher (refusal texts, `launch_arguments` present, no `root` in start output) |
| AT-06 (part) | RT-01 to RT-15, RT-18 and RT-22. Launch arguments are verified, but only for startup and resume. |

Deviations from the oracle text and plan:

- **A-05** is read as "diagnostics printed, no record". Failures are not recorded.
- **A-01/A-06** evidence holds the loader's `resolution` and `warnings` only. `applied_overrides` has launch-argument entries and no user-instruction entries.
- **L-06** appends only for the project file, the shared defaults hash or task overrides; a label-only difference (a package version bump) is not a change (decision 006), and a platform difference is a summary note.
- **L-03 / task identity**: an edited `task.json` is a hard stop ("task.json is immutable; restore it from git").
- **Start is stricter than RT-07(c)** (implementer deviation accepted in decision D-05 of the task audit): a target whose enforced settings or `project.id` differ from the checkout is refused before the switch, even if its file is valid.

Limitation: the loader's task-layer diagnostics at start are normally pre-empted by runtime refusals (`planTask` and the enforced-setting check). Only invalid-target cases reach the worktree diagnostics.

Limitation: the F001 cleanup-failure tests (`tests/config-runtime.test.mjs`) use simulated faults. Real Windows file-lock behaviour of the temporary worktree cleanup is untested.

### Coverage by the verification, delivery and CI-readiness tests

These tests (titles carry the case IDs) cover the configured test, commit and CI skills. This records coverage only and claims no CI result. Shell probes run only for the shells present on the host; under `GITHUB_ACTIONS` an expected shell that is missing fails the test.

| Cases | Covered by |
| --- | --- |
| C-05, C-06, C-07, C-07b, C-13, C-17 (rendering), AT-07 | `tests/command-render.test.mjs`: golden PowerShell and POSIX strings, Git Bash `C:/` cwd, UNC roots, `pwsh` on Linux, quoting and injection, render errors. The Windows argument rules stay in the loader (C-08 to C-11, C-14) |
| C-06, C-07, C-07b, C-13, C-15 (analog), C-17, AT-08 | `tests/shell-probe.test.mjs`: Windows PowerShell 5.1, PowerShell 7, Git Bash and bash with a harmless fixture: literal arguments, cwd characters, exit status 0 and 7, nonexistent cwd, missing target, `.ps1`, a `.cmd` stand-in for `./gradlew.bat`, a stale `LASTEXITCODE`; F001/R-3 probes: path-like arguments arrive literally under Git Bash, and exit status and a missing program are unaffected by the path-conversion settings |
| F001/R-3 (Git Bash literal argv) | `tests/command-render.test.mjs` (the Git Bash prefix, Linux and PowerShell lines unchanged) and the F001/R-3 probes in `tests/shell-probe.test.mjs` |
| F001/R-1 (required-check provider identity; Q-03a, Q-03b, Q-10) | `tests/ci-readiness.test.mjs` "F001/R-1": ruleset `integration_id` and legacy `app_id` (branch and admin shapes), `check_runs` missing, unreadable, mismatched, failing and pending, unrestricted requirements, the slurped pages form; "F001/m-2": the mismatch message and the `unattributed` count |
| F001/R-2 (applicable-workflow results and exclusions; Q-08, Q-09, Q-11) | `tests/ci-readiness.test.mjs` "F001/R-2": skipped, neutral and unrecognised runs, `{workflow, reason}` exclusions and their exit-2 cases, the empty `expected_checks` case; "F001/m-1": the required note for `applicable: false` and the `inventory.other_runs` listing |
| AT-12 (new modules), L-06, G-03, V-06, T-09, C-11 (selection), C-12 (selection) | `tests/verification.test.mjs`: `verify context`, `select` and `check` on configured, unconfigured, historical and adopted tasks; staleness, platform and content-delta reuse; leak scan; no `child_process` in the new modules; installed artifact contents. G-03: verify and delivery-context leave `.claude/settings.json` and the working tree byte-identical. V-06: a rule without commands is review-only and never a passed check. T-09: the selection unions additional commands after rule commands and deduplicates them (the `task.extra_verification` input itself has no project-level setter yet). C-11: `extra_args` is accepted only for `extra_args` commands, one element each. C-12: `exclusive_group` members are listed in the selection, and evidence must follow selection order |
| Delivery context (U-2, M9, M10) | `tests/delivery-context.test.mjs`: configured and bootstrap remote, branch refusal, prefixes, slug and URL forms, push-URL checks, earlier tasks' open items, exit 3 preconditions |
| Q-01 to Q-11, AT-10 | `tests/ci-readiness.test.mjs`: decision table on bootstrap and configured tasks (Q-03a and Q-03b are named subtests), required set from rulesets and legacy protection, drift, exclusions, head rechecks, PR state, verification evidence, manual acceptance and carried gates, unreadable sets, no-CI established only from readable evidence |

Deviations and notes:

- **C-05** and the section 6 PowerShell string follow the amended contract form (U-1).
- **Exit codes** 0/1/2/3 are part of the tested interface (contract section 15).

Named deferrals (not covered, not delivered):

| Cases | Deferred to |
| --- | --- |
| C-15 with the real `./gradlew.bat` | Dayflow activation; the probes use a stand-in target. Hosted probe results belong to the pull request |
| C-12 serialization, T-07 `requested_*`, A-04 `requested_*` and `observed_*` | still covered only by fixtures of the dispatch path; live observation is in the task audit |
| YAML workflow discovery | not implemented; inventory facts come from a scanner for a documented subset and anything else needs an audited decision (step 5 closeout) |

The rows for V-07, A-03, A-07, T-08, M-01 to M-04 and E-01 to E-10 are mapped in the closeout coverage below.

### Coverage by the step 5 closeout tests

Test titles carry the IDs. Fixture results run in `npm run check`; tests marked opt-in need `KORDRUN_DAYFLOW_CHECKOUT` and are skipped otherwise. This records coverage only and claims no CI result and no live Claude or Dayflow result. The live column is filled by the task audit, not by this document.

| Cases | Covered by | Fixture or live |
| --- | --- | --- |
| A-03, A-01 (machine labels) | `tests/machine-local.test.mjs` ML-13 (runtime evidence: labels, `<redacted>`, null evidence, no machine value in stdout, stderr or files), ML-14 (file, old-name and default labels; a file inside the repository refused) | Fixture |
| A-04 (`configured_*`) | RT-24 in `tests/config-runtime.test.mjs`; LCAP-01 and LCAP-10 in `tests/legacy-capture.test.mjs` | Fixture; `requested_*` and `observed_*` stay dispatch-path fixtures |
| AT-09, MF-01 to MF-08 | ML-02 to ML-06, ML-10 (guard); precedence matrix ML-05, loader input and labels ML-06 | Fixture |
| M-01, M-02, M-03 (old names read after rename) | ML-05, ML-07, ML-08, ML-09, ML-15, ML-17 (lexical equality agrees in resolver and loader), ML-18; RC-08 | Fixture |
| M-04 | not retested; observed-only behavior is unchanged | Fixture (existing) |
| Default-tier rules (C2) | ML-11, ML-12, ML-19 (two default collector directories) | Fixture |
| AT-15, A-07 (legacy CLI, validator profiles) | `tests/legacy-cli.test.mjs` LC-01 to LC-11 (LC-07 to LC-09 drive `startConfigured` with an injected launcher; LC-10 machine-local headline; LC-11 warnings); `tests/validator-profiles.test.mjs` VP-01 to VP-10 | Fixture. The legacy launcher itself was not run live (it starts Claude); the runtime start it hands a configured repository to was run live on Dayflow ([evidence 012](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/012-dayflow-live-cli-s4.md)) |
| AT-06 (overrides; launch arguments are covered above) | `tests/override-runtime.test.mjs` OV-01 to OV-12, OV-21 (interrupted override), OV-22 (evidence left by a killed process is set aside), OV-23 to OV-28 (task write lock). OV-23: a second writer is refused with `task-locked` and nothing changes. OV-24: a held lock refuses at once; only a dead owner in the caller's own process space is taken over and reported; no age takeover; a malformed lock is refused with the recovery. OV-25 (three tests): a lock held in another process space whose PID the caller cannot see is refused with a real concurrent holder; older (schema 1), malformed and unverifiable records are never taken over; only ESRCH in the same process space proves a dead owner, while EPERM and any other result are uncertain. OV-26: in a linked worktree a held lock and an invalid lock file give `task-locked` with the `<git-dir>` label, and neither the worktree root nor the shared git directory appears. OV-27: `lockProcessSpace` and `sameProcessSpace` shapes and the 120 s tolerance, on this platform only. OV-28 (two tests): the takeover claim file `<name>.lock.takeover` refuses a second takeover and an invalid claim path, a successful takeover leaves no claim or `.stale-` file, and of two contenders for the same dead-owner lock only the first enters | Fixture; live override and resume in the Dayflow CLI flow ([evidence 012](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/012-dayflow-live-cli-s4.md)) and the short Claude run ([evidence 014](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/014-c4-live-sessions-final.md)); live Windows/WSL lock probes of follow-up F001 ([F001 evidence](https://github.com/mmihaylov94/kordrun/tree/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/follow-ups/F001/evidence)) |
| T-02, T-05, T-07, T-09, T-10, T-11, L-01, L-02 | OV-02 to OV-07 | Fixture |
| T-08 (task-end text) | OV-01, OV-16 to OV-19, OV-20 (skill stop line) | Fixture; live: remote refs and PR list unchanged before and after, `argv: {}`, a `published` record refused and a guarded push refused in the Dayflow CLI flow ([evidence 012](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/012-dayflow-live-cli-s4.md)); refs and PR list unchanged around the short Claude run ([evidence 014](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/014-c4-live-sessions-final.md)) |
| Concurrency caps (X-07 at record time) | OV-13 to OV-15 | Fixture |
| C3 turn-cap blocking | OV-11, VP-05, VP-09 | Fixture |
| Q-01 to Q-11, AT-10 (derived inventory) | `tests/ci-inventory.test.mjs` CI-01 to CI-23 (CI-17, CI-18 head-branch push rule; CI-19 YAML-typed names; CI-20 name decisions; CI-21 quotes; CI-22 raw bytes; CI-23 job decisions for a file outside the scanner subset), and `tests/ci-readiness.test.mjs` | Fixture; pending: ci-readiness on the real PR head (hosted results are reported in the pull request, not in this document) |
| Rename: store discovery, conflict, split, collector, service identities | `tests/rename-compat.test.mjs` RC-01 to RC-14; ML-11, ML-12 | Fixture (no real scheduler, port or store) |
| Legacy-binding capture and parity | `tests/legacy-capture.test.mjs` LCAP-01 to LCAP-10 (fixture); LCAP-11 to LCAP-13 (parity with Dayflow's own hook and report, opt-in) | Fixture; opt-in |
| AT-03, V-07 (offline) | `tests/dayflow-equality.test.mjs` DE-01 to DE-05 | Fixture |
| V-07, E-01 to E-10 (checkout) | DE-L1 to DE-L4 (opt-in); `tests/dayflow-live.test.mjs` E-00 to E-11 (opt-in, read-only) | Opt-in checkout read against the Dayflow PR commit `5d4c7a2`: 34 of 34 passed on Windows ([evidence 007](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/007-optin-dayflow-tests.md)) |
| Resume of a task recorded by the previous runtime (existing history) | `tests/historical-resume.test.mjs` HR-01 to HR-04 against a committed fixture task written by the `1a044c8` runtime | Fixture; historical reports compared in [evidence 004](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/004-historical-reports.md) |
| AT-14 (drift) | `tests/config-contract.test.mjs`; the test asserting no active `kordrun.config.json` here stays | Fixture |
| Windows and Linux; relocated artifact | `npm run check` on both hosts; `tests/plugin.test.mjs`, `tests/package.test.mjs` | Local full checks on the final content: [evidence 015](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/015-final-checks.md); relocated artifact run live in [evidence 012](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/012-dayflow-live-cli-s4.md) and [evidence 014](https://github.com/mmihaylov94/kordrun/blob/f933c9b432d99e179bf6d8d4ea11642145656b6a/docs/tasks/2026-12-06-step5-generalization-closeout/evidence/014-c4-live-sessions-final.md); hosted results are reported in the pull request |

Deviations and known limits: a default-tier value is a `resolution.sources` label only, never an applied override (F-10). The cap diagnostics keep the wording above. A broken machine file at the default location stops hook capture even with `KORDRUN_AUDIT_HOME` set (intended). `report` refuses an existing user-store folder without `layout.json` (pre-existing, unchanged). HR-02 fails when the shared defaults file changes, not on a package version bump (the label `shared:<package version>` is informational); that failure is the intended signal to decide whether the change must stay compatible with tasks recorded earlier (`tests/fixtures/README.md`); the fixture is never edited by hand. The task write lock has the known limits listed in the contract (section 15, "Task write lock").

## 19. Schema version 2 cases (verification routes, device acceptance, progress)

Coverage only; fixture-tested, no live Dayflow or Claude result and no CI result claimed. Schema version 2 is described in contract section 16. R-03 now uses `3` as the unsupported newer version, because `2` is supported.

| Area | Cases | Covered by | Fixture or live |
| --- | --- | --- | --- |
| Loader rules | `covers.unknown-command`, `covers.self`, `covers.cycle`, `neutral.path-rule`, `device.path-rule`, `neutral.inside-tasks-root`, `neutral.never-neutral`, `progress.threshold-order`; v2 effective fields; v1 byte-identical resolution; v1-schema-only loader copy | `tests/config-v2.test.mjs`, `tests/config-loader.test.mjs` (R-03a to R-03c with `3`) | Fixture |
| Route | coverage, automatic and reviewed reuse, each `run` reason, never-neutral paths, chains, forged routes | `tests/verification-route.test.mjs`, `tests/verification.test.mjs` | Fixture |
| Dayflow-shaped comparison | route counts for recorded Dayflow-shaped snapshots | `tests/verification-dayflow-shape.test.mjs` (a temporary git repository; the Dayflow checkout is not read) | Fixture; time savings not established |
| Device | each `device.*` rule and the five `device_status` values; CI-readiness device reasons | `tests/device-scope.test.mjs`, `tests/ci-readiness.test.mjs` | Fixture |
| Progress | the eight states, precedence, measures, recording after the fact, resume integration, no process control | `tests/progress-classifier.test.mjs`, `tests/progress-runtime.test.mjs` | Fixture; default thresholds are untested starting points |

## 20. Specialist agents and project skills (schema version 2)

Coverage only; fixture-tested, no live Dayflow or Claude result and no CI result claimed. `agents.specialists` is described in contract section 17; routing, record fields and views in `plugin/docs/WORKFLOW.md` and `plugin/docs/AUDIT.md`.

| Area | Cases | Covered by | Fixture or live |
| --- | --- | --- | --- |
| Loader rules | a valid `agents.specialists`; `agents` with only `specialists`; `specialists.duplicate-agent`, `specialists.kordrun-prefix`, `specialists.independence`, `specialists.too-many-tags`; schema errors for an empty list, an unknown role, an unknown key; version 1 `specialists` an unknown key; version 2 without `specialists` byte-identical; no hash in effective values | `tests/config-specialists.test.mjs` | Fixture |
| Skill eligibility | root `.claude/skills` only; `manual-only`, `manual-only-unparsed`, `frontmatter-unparsed`, `name-mismatch`, `name-invalid`, `description-missing`, `untracked`, `modified`; `user-invocable: false` stays eligible; translation, copywriting and an unrelated task; F001: quoted-key and spaced-key `disable-model-invocation: true` are `manual-only`, undetermined forms (next-line value, `key:value`, repeated, complex or escaped key) are `manual-only-unparsed`, plain, quoted-key and `False` false stay eligible; `modelInvocation` unit cases (absent, true, false, undetermined, merge keys `<<`) and quoted or spaced keys in `parseFrontmatter`; F001 repair 1: `descriptionOf` unit cases, skill descriptions `~`, `null`, `NULL`, `# TODO`, flow and tag forms are `description-missing`, a quoted `"null"` stays eligible | `tests/routing-skills.test.mjs` | Fixture (temporary git repositories) |
| Specialist routing and dispatch-profile | ranking, every `fallback_reason`, excluded definitions, missing or higher `maxTurns` blocked, `--agent` on new, resume and replacement (`kordrun:<role>` explicit built-in; blocked takes precedence over replacement); F001: a missing or blank description (absent, `description:`, `""`, blank quoted, empty block, `~`, `null`, `# TODO`, flow and tag forms) is excluded as `description-missing` with fallback to the built-in agent, `--agent` is blocked with `agent.definition-description-missing`, the recorder refuses it, a valid specialist still dispatches and records | `tests/routing-agents.test.mjs` | Fixture |
| Record fields, resume reuse and views | recorder rules, inheritance, drift, fail-closed path, batches, views, report, hook mapping, historical records unchanged; F001: quoted-key, spaced-key and undetermined manual-only skills refused with the audit untouched, an ordinary skill and explicit false accepted | `tests/routing-record.test.mjs` | Fixture |
| Test-writer routing | compact handoff text, profile overrides, same-worker repairs, lightweight refusal | `tests/test-writer-routing.test.mjs` | Fixture |
| Replay | a structural what-if over the PR #16 records (dispatch and verification counts; not a benchmark) | `tests/routing-replay.test.mjs` | Fixture |
