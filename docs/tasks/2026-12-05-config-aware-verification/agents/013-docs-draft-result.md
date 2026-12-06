<!-- Coordinator note: actual final report of D013 (runtime a33480d2e62277284). The harness delivered it
with HTML entities and a note that it matched a "settings-json" pattern (it mentions
.claude/settings.json byte-identity, G-03; benign). Entities decoded; no other change. -->

# D013 docs patch (DRAFT, nothing edited)

This is the proposed documentation patch, written as exact old→new blocks. I edited no files and ran no commands.

- **Code and reports read:** `command-render.mjs`, the PowerShell suffix, `project-context.mjs` `UNMIGRATED`, the test, commit and ci skills, and the reports for agents 007 and 009.
- **Test titles:** I took case IDs only from titles in `tests/{command-render,shell-probe,verification,delivery-context,ci-readiness}.test.mjs`.
- **Doc-test risk:** `tests/config-contract.test.mjs` reads only contract §3 (the field table) and the schema `$comment`, and nothing below touches either. I found no other test that asserts on these files' wording.
- **Hosted CI:** the patch claims no hosted CI results. Hosted probe confirmation of U-1/K-2 is worded as belonging to the PR.
- **Task-record check:** every block should be re-read against `plan.md` before applying. I did not read `plan.md` or the reports for agents 010 and 011.

## 1. `docs/WORKFLOW_CONFIG_CONTRACT.md`

**1a. Status line (line 5).**

Old:
```
**Status: Design complete; loader slice implemented; task startup and resume consume it, other consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)). The plugin runtime resolves a committed project file for task startup and resume and records `config-resolution` evidence; the validator profiles, the legacy start-task CLI and the test and CI skills do not read it.
```
New:
```
**Status: Design complete; loader slice implemented; task startup and resume, configured verification, delivery context and CI readiness consume it; other consumers not migrated.** The loader in `tools/workflow/config-loader.mjs` implements this contract (see [CONFIG_LOADER.md](CONFIG_LOADER.md) and [Implementation decisions](#15-implementation-decisions)). The plugin runtime resolves a committed project file for task startup and resume and records `config-resolution` evidence. Its `verify`, `delivery-context` and `ci-readiness` commands (the test, commit and ci skills) also consume it for configured tasks; the validator profiles and the legacy start-task CLI do not read it.
```
The rest of line 5 is unchanged.

**1b. Table row 9, right cell.**

Old: `still undelivered: active project file, remaining consumer migration, machine-local file, renaming`
New: `still undelivered: active project file, remaining consumer migration (validator profiles, legacy start-task CLI), machine-local file, renaming`

**1c. §7 PowerShell bullet (line 153).**

Old:
```
- **PowerShell:** `Set-Location -LiteralPath '<abs cwd>' -ErrorAction Stop; & '<a0>' '<a1>' …`. Each element is single-quoted with `'` doubled; the call operator `&` is always present. `-ErrorAction Stop` makes a failed `Set-Location` terminate the line, so the command never runs in the previous directory (the POSIX `&&` gives the same guarantee). `<abs cwd>` is the native Windows path.
```
New:
```
- **PowerShell:** `Set-Location -LiteralPath '<abs cwd>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & '<a0>' '<a1>' …; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }`. Each element is single-quoted with `'` doubled (also the typographic quotes U+2018 to U+201B, which PowerShell treats as quotes); the call operator `&` is always present. `-ErrorAction Stop` makes a failed `Set-Location` terminate the line, so the command never runs in the previous directory (the POSIX `&&` gives the same guarantee). `<abs cwd>` is the native Windows path; under PowerShell on Linux (`pwsh`) it is the native POSIX path and the rest of the line is the same.
- **PowerShell exit status.** A line given to a shell tool otherwise reports an unreliable status for a native program: a stale `$LASTEXITCODE` from an earlier command can leak in, and a cmdlet or `.ps1` failure sets no native code. The line therefore clears `$LASTEXITCODE`, runs the command, and exits with the native code when one was set, with 0 when the last statement succeeded and 1 when it failed. This fixes "the command's own exit status is what counts" for PowerShell. It was amended after the original form (decision U-1; the amendment ships with the same delivery, K-2). `tests/shell-probe.test.mjs` exercises the form; hosted confirmation on PowerShell 5.1, PowerShell 7, Git Bash and bash belongs to the pull request, and a failing probe means taking the unamended form with a documented limit.
```

**1d. §7 probe sentence (line 159).**

Old: `  - Step 5 probes confirm these rules on PowerShell 5.1, PowerShell 7 and Git Bash. A probe may show that a rule can be relaxed, but relaxing it needs a reviewed contract change.`
New: `  - The step 5 probes (`tests/shell-probe.test.mjs`) check these rules on PowerShell 5.1, PowerShell 7, Git Bash and Linux bash where the host has them; hosted results belong to the pull request. A probe may show that a rule can be relaxed, but relaxing it needs a reviewed contract change.`

**1e. §7 Dayflow argv0 bullet (line 162).**

Old: `That `./gradlew.bat` runs from both PowerShell and Git Bash, and that exit status propagates through each shell tool, are step 5 Windows acceptance tests.`
New: `That `./gradlew.bat` runs from both PowerShell and Git Bash, and that exit status propagates through each shell tool, are step 5 Windows acceptance tests. The probes use a `probe.cmd` stand-in; Dayflow's real Gradle wrapper is not run here (activation is undelivered).`

**1f. §13 progress note (replace line 268).**

New:
```
Progress note: item 1 is delivered. In item 2, the plugin launcher (`start`, `resume`), the task recorder, session binding, reporting and the fingerprint root now use the loader, with custom `tasks.root` support. The test, commit and CI skills are also migrated: `verify` selects and renders configured commands and checks verification evidence, `delivery-context` supplies the configured remote, branches, prefixes and slug, and `ci-readiness` evaluates exact-head CI ([CONFIG_LOADER.md](CONFIG_LOADER.md)). Item 4 is delivered for new and resumed runtime tasks: `config-resolution` records and raw launch arguments in `task.json`. `workflow.test.mjs` passes unchanged, but equality of the resolved Dayflow configuration with today's constants (V-07) is deferred. Not migrated: the legacy start-task CLI, validator profiles, applying configured model, effort and `max_turns`, recording of user-instruction overrides, machine-local inputs (A-03 deferred), YAML-based workflow discovery and `integration_id` binding. Configured commands are rendered, never executed by the runtime. Item 3 (no file is active in Dayflow or this repository) and item 5 (the rename) are not started.
```

**1g. §15, append after the last bullet (task `2026-12-05-config-aware-startup`).**
```
Choices made when verification, delivery and CI readiness consumed the configuration (task `2026-12-05-config-aware-verification`):

- **Exit codes.** `verify`, `delivery-context` and `ci-readiness` use 0 (ok, current and passed, ready), 1 (not ok: content changed or failed evidence, delivery problems, not ready), 2 (invalid input or evidence, usage error) and 3 (a precondition: invalid, uncommitted or changed-unresolved configuration, wrong branch, configuration not adopted, head unavailable). A precondition prints `kordrun-precondition` JSON. Skills read the JSON decision, not the exit code alone.
- **Evidence file and check, not a record type.** Verification evidence is an immutable `evidence/NNN-verification.json` in the task directory, validated by `verify check` (status `current` or `stale`, verdict, `evidence_sha256`, leak scan). The `config-resolution` records, the schema and the record types are unchanged. The CI bundle references the evidence by path; `ci-readiness` applies the same check.
- **`additional_commands` is not an override.** Command IDs added in the verification decisions file are task decisions recorded in the evidence. They are not user-instruction overrides and do not appear in `applied_overrides`; persistence of user-instruction overrides stays undelivered.
- **Rendering.** The renderer takes argv only from the loader's resolved command (never from resolution evidence), adds the absolute native cwd and quoting, and never re-implements the Windows argument rules. Rendered lines and absolute paths are never copied into prompts, results or evidence.
- **Legacy-protection source.** The required set is read from the rulesets (`rules/branches/<default branch>`) and from legacy protection reported by the branch endpoint (`branches/<default branch>`). The admin `.../protection` endpoint is consulted only when the branch endpoint shows protection enabled without readable required checks; an admin "Branch not protected" counts as readable, an admin "Not Found" for enabled protection as unreadable.
- **Ruleset allowlist.** Only `required_status_checks` rules contribute checks. Rule types on a fixed allowlist of rules that cannot require checks are ignored; any other type (for example `workflows`) makes the required set unreadable, so the decision is `unverified` (section 9 visibility).
- **Remote URL rule (U-2).** For a configured task, a fetch URL or any push URL that does not resolve to `repository.slug` (github.com host, case-insensitive owner and name, optional `.git`; https, scp-style and `ssh://` forms) stops delivery with `ok: false`. URLs and credentials are never printed. A bootstrap task derives the slug from the fetch URL, and a differing push URL is a warning.
- **Workflow discovery without YAML.** The runtime does not parse workflow YAML. The coordinator supplies the workflow inventory (file, name, applicability, expected checks); `ci-readiness` checks it against `git ls-tree <head> .github/workflows/` (top level only) and treats a mismatch as invalid input. `integration_id` values are recorded, not enforced.
```

## 2. `docs/CONFIG_LOADER.md`

**2a. In "Consumed by the plugin runtime", replace the bullet `- The hook never runs the loader; ...` (line 122) and add one before it.**

Old: `- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record.`
New:
```
- `verify context|select|check`, `delivery-context` and `ci-readiness` load the configuration for a configured task through `taskConfiguration`; a bootstrap task uses the bootstrap policy (`verify context` reports `configured: false`). An invalid, uncommitted or changed-unresolved file, a wrong branch (except for `delivery-context`, which reports it as a problem) or a task that has not adopted configuration is a precondition: exit 3 with `kordrun-precondition` JSON, never a bootstrap fallback. `verify select` renders each selected command (resolved argv, absolute native cwd, `powershell` or `posix`) for the agent's own shell tool; the runtime never executes it. Details: [contract section 7 and 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions), [workflow guide](../plugin/docs/WORKFLOW.md).
- The hook never runs the loader; for a configured task it reads `configured_*` from the latest verified record.
```

**2b. Coverage line (line 123).**

Old: `- Coverage: `tests/config-runtime.test.mjs` (RT-01 to RT-25) and [validation cases section 18](workflow-config/VALIDATION_CASES.md).`
New: `- Coverage: `tests/config-runtime.test.mjs` (RT-01 to RT-25), `tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`, `tests/verification.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-readiness.test.mjs` and [validation cases section 18](workflow-config/VALIDATION_CASES.md).`

**2c. "Not delivered" (lines 139, 144, 145).**

Old line 139: `- Other consumers: the legacy `start-task.mjs` CLI, validator profiles (`validate.mjs`), the test and CI skills, and execution of configured commands.`
New: `- Other consumers: the legacy `start-task.mjs` CLI and validator profiles (`validate.mjs`). Configured commands are rendered for the agent's shell tool, never executed by the runtime.`

Old lines 144 and 145 (two bullets: shell rendering; CI-readiness evaluation).
New (one bullet):
`- YAML-based workflow discovery (the coordinator supplies the workflow inventory), `integration_id` binding for required checks, and persistence of user-instruction overrides such as `additional_commands`.`

Line 141 (recording user-instruction overrides) stays as is.

## 3. `docs/USER_WORKFLOWS.md` (lines 111-115)

Old:
```
- Not enforced or not migrated: commands, verification rules, required CI checks, manual acceptance,
  docs, concurrency and delivery mode are guidance only and never executed; configured model, effort
  and `max_turns` are listed as not applied; user-instruction overrides, machine-local inputs, the
  `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy start-task CLI, validator profiles, CI
  readiness, shell rendering and any active Dayflow configuration remain unmigrated.
```
New:
```
- Consumed after startup: for a configured task the test skill (`runtime verify context|select|check`)
  selects and renders the configured commands, verification rules, manual acceptance and docs as one
  line per shell-tool call, and `verify check` validates the immutable `evidence/NNN-verification.json`
  (current or stale, passed or failed, content-delta reuse). The commit skill uses `runtime
  delivery-context` (configured remote, default and protected branches, prefixes, repository slug and
  push/PR argv; a remote URL that does not name the configured slug stops delivery). The CI skill uses
  `runtime ci-readiness` over saved GitHub observations: all applicable checks on the exact head,
  required set from rulesets and legacy protection, drift warnings, verification evidence, manual
  acceptance and earlier tasks' open items. Exit 3 means a precondition (run `resume`, or fetch the
  head). If the task edits `kordrun.config.json`, commit that change first so verification runs on the
  committed configuration. Unconfigured tasks use project guidance; `ci-readiness` also works for them.
- Not enforced or not migrated: concurrency, delivery mode and the configured model, effort and
  `max_turns` (listed as not applied); the runtime never executes a configured command. User-instruction
  overrides, machine-local inputs, the `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy
  start-task CLI, validator profiles, YAML-based workflow discovery, `integration_id` binding and any
  active Dayflow configuration remain unmigrated. Hosted CI results belong to the pull request.
```

## 4. `docs/workflow-config/VALIDATION_CASES.md`

**4a. §6 golden line (line 93).**

Old: ``- PowerShell: `Set-Location -LiteralPath '<W>\apps\mobile' -ErrorAction Stop; & './gradlew.bat' ':composeApp:checkSharedSources'` ``
New: ``- PowerShell: `Set-Location -LiteralPath '<W>\apps\mobile' -ErrorAction Stop; $global:LASTEXITCODE = $null; & './gradlew.bat' ':composeApp:checkSharedSources'; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }` (contract section 7 as amended by U-1: the exit status is preserved)``

**4b. C-05 row (line 102).**

Old: `| exact string above; `&` always present; `'it''s'` | documented (needs step 5 loader) |`
New: `| exact string above, including the exit-status suffix; `&` always present; `'it''s'`; the status of a native program (0 and non-zero), a failing cmdlet (1) and a stale `LASTEXITCODE` are reported correctly | executed (`tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`) |`

**4c. New subsection, inserted after the "Limitation: the F001 ..." paragraph and before "Named deferrals".**
```
### Coverage by the verification, delivery and CI-readiness tests

These tests (titles carry the case IDs) cover the configured test, commit and CI skills. This records coverage only and claims no CI result. Shell probes run only for the shells present on the host; under `GITHUB_ACTIONS` an expected shell that is missing fails the test.

| Cases | Covered by |
| --- | --- |
| C-05, C-06, C-07, C-07b, C-13, C-17 (rendering), AT-07 | `tests/command-render.test.mjs`: golden PowerShell and POSIX strings, Git Bash `C:/` cwd, UNC roots, `pwsh` on Linux, quoting and injection, render errors. The Windows argument rules stay in the loader (C-08 to C-11, C-14) |
| C-06, C-07, C-07b, C-13, C-15 (analog), C-17, AT-08 | `tests/shell-probe.test.mjs`: Windows PowerShell 5.1, PowerShell 7, Git Bash and bash with a harmless fixture: literal arguments, cwd characters, exit status 0 and 7, nonexistent cwd, missing target, `.ps1`, `.cmd` stand-in for `./gradlew.bat`, leading `/` argument, stale `LASTEXITCODE` |
| AT-07 to AT-12 (verification part), L-06 | `tests/verification.test.mjs`: `verify context`, `select` and `check` on configured, unconfigured, historical and adopted tasks; staleness and content-delta reuse; leak scan; no `child_process` in the new modules; installed artifact contents |
| Delivery context (U-2, M9, M10) | `tests/delivery-context.test.mjs`: configured and bootstrap remote, branch refusal, prefixes, slug and URL forms, push-URL checks, earlier tasks' open items, exit 3 preconditions |
| Q-01, Q-02, Q-04 to Q-11, AT-10 | `tests/ci-readiness.test.mjs`: decision table on bootstrap and configured tasks, required set from rulesets and legacy protection, drift, exclusions, head rechecks, verification evidence, manual acceptance and carried gates, unreadable sets, no-CI established only from readable evidence |

Deviations and notes:

- **C-05** and the §6 PowerShell string follow the amended contract form (U-1).
- **Q-03a and Q-03b** are not named in any committed test and are not claimed; the AT-10 decision-table tests may cover them only indirectly.
- **Exit codes** 0/1/2/3 are part of the tested interface; see contract section 15.
```

**4d. "Named deferrals" table.**

Old row (line 357): `| C-05, C-06, C-07 and C-07b (real shell), C-13 (shell part), C-15, G-03 (rendering) | shell rendering and real-shell probes (AT-07, AT-08); the loader renders nothing |`
New: `| C-15 with the real `./gradlew.bat`, G-03 (rendering leaves `.claude/settings.json` byte-identical) | Dayflow activation; the probes use a stand-in target. Hosted probe results belong to the pull request |`

Old row (line 358): `| C-12 serialization, V-07 equality, ... remaining consumer migration |`
New: leave unchanged and append to its first cell: `, C-12 serialization beyond one runner (selection orders exclusive groups; nothing runs them)`.

Old row (line 362): `| Q-01 to Q-11 | CI readiness evaluator (AT-10) |`
New: `| Q-03a, Q-03b (not individually named), YAML workflow discovery, `integration_id` binding | the coordinator supplies the workflow inventory; no YAML parser |`

## 5. `docs/WORKFLOW_PLATFORM_ROADMAP.md` step 5

**Insert after line 44.**
```
   *Progress (verification, delivery and CI-readiness slice).* Delivered in the plugin runtime and the test, commit and ci skills: shell rendering of resolved commands for the agent's own shell tool (Windows PowerShell, PowerShell on Linux and POSIX including Git Bash; the PowerShell form preserves the native exit status per the amended contract section 7); `verify context|select|check` with decisions for rules, manual acceptance and docs, one-runner sequencing, immutable `evidence/NNN-verification.json`, staleness and content-delta reuse; `delivery-context` with the configured remote, branches, prefixes, repository slug and argv, and a refusal when a remote URL does not name the configured slug; and `ci-readiness` over saved GitHub observations (required set from rulesets and legacy protection, drift warnings, exact-head recheck, verification and manual gates, earlier tasks' open items). Exit 3 reports preconditions. Tests: `tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`, `tests/verification.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-readiness.test.mjs`; hosted Linux and Windows results, including the hosted shell probes, belong to the pull request.
```

**Replace the "Not delivered" paragraph (line 46).**

New: `   *Not delivered.* Validator profiles and the legacy start-task CLI; applying configured model, effort or `max_turns` to dispatches; recording user-instruction overrides (including `additional_commands`); machine-local inputs and file format (A-03 deferred); YAML-based workflow discovery and `integration_id` binding; the `.dayflow/agent-audit` store and the `dayflow-*` and `DAYFLOW_*` rename; an active Dayflow `kordrun.config.json` and its resolution-equality checks (E-01 to E-10). The runtime never executes configured commands.`

## 6. `AGENTS.md` (lines 11-16)

Old:
```
tools/workflow/config-*.mjs (docs/CONFIG_LOADER.md), and plugin task startup and resume consume it
through tools/workflow/project-context.mjs. Other consumer migration and the remaining plugin/service
acceptance belong to later work. Do not describe inactive templates, unmigrated consumers or untested
platform support as operational.
```
New:
```
tools/workflow/config-*.mjs (docs/CONFIG_LOADER.md), and plugin task startup and resume consume it
through tools/workflow/project-context.mjs. For configured tasks the runtime's verify,
delivery-context and ci-readiness commands (test, commit and ci skills) also consume it; they render
commands but never execute them. The legacy start-task CLI, validator profiles, override recording and
the remaining plugin/service acceptance belong to later work. Do not describe inactive templates,
unmigrated consumers or untested platform support as operational.
```

## 7. `CLAUDE.md` (lines 12-14)

Old:
```
reconstructed context and replacements honestly. The config loader (docs/CONFIG_LOADER.md) is consumed
only by plugin task startup and resume, which enforce a valid kordrun.config.json and record
config-resolution evidence; other consumers are unmigrated. Do not
```
New:
```
reconstructed context and replacements honestly. The config loader (docs/CONFIG_LOADER.md) is consumed
by plugin task startup and resume, which enforce a valid kordrun.config.json and record
config-resolution evidence, and by the runtime's verify, delivery-context and ci-readiness commands
for configured tasks (commands are rendered, never executed); other consumers are unmigrated. Do not
```

## 8. `README.md` (status lines 6-12)

Old (lines 6, 10-12):
```
**Status: user-level task/bug/follow-up workflows, configuration loader and configuration-aware task startup and resume implemented.**
...
`config-resolution` audit records. Remaining consumer migration (validator profiles, the legacy start-task CLI, test and CI
skills), commands and shell rendering, CI readiness, applying configured model profiles, user-instruction override recording, the
machine-local file format, the `DAYFLOW_*` rename, Dayflow activation and collector installation/update packaging remain unimplemented.
```
New:
```
**Status: user-level task/bug/follow-up workflows, configuration loader, configuration-aware task startup and resume, and configuration-aware verification, delivery context and CI readiness implemented.**
...
`config-resolution` audit records. For configured tasks the test, commit and CI skills also use the configuration: the runtime
renders the configured commands for the agent's own shell tool (it never executes them), checks verification evidence, supplies
the delivery remote, branches and slug, and evaluates exact-head CI readiness. Remaining consumer migration (validator profiles, the legacy start-task CLI),
applying configured model profiles, user-instruction override recording, YAML-based workflow discovery, the
machine-local file format, the `DAYFLOW_*` rename, Dayflow activation and collector installation/update packaging remain unimplemented.
```
The `...` lines are unchanged. The Claude workflows paragraph at line 45 needs no change.

## 9. `plugin/docs/WORKFLOW.md`

**9a. "Configuration summary" bullets (lines 106-108 and 114).**

Old:
```
- `guidance`: commands (IDs, argv, cwd; never executed), verification rules, required CI checks,
  manual acceptance, docs, concurrency, delivery mode. Follow them on top of project instructions; they
  never relax a shared gate, and the runtime neither enforces nor executes them.
```
New:
```
- `guidance`: commands (IDs, argv, cwd; never executed by the runtime), verification rules, required CI
  checks, manual acceptance, docs, concurrency, delivery mode. Follow them on top of project
  instructions; they never relax a shared gate. Commands, verification rules, manual acceptance and
  docs are consumed by `verify`, the delivery fields by `delivery-context` and required CI checks by
  `ci-readiness` (below); concurrency and delivery mode remain guidance.
```
Line 114: `- `unmigrated`: what the configuration does not yet control (see docs/CONFIG_LOADER.md, Not delivered).` stays as is.

**9b. Insert a new subsection before `## Audit and scheduling`.**
```
### Configured verification, delivery and CI

For a configured task, `runtime verify context <task-dir>` first (`configured: false` means project
guidance applies unchanged). The coordinator writes a decisions file (each rule, manual_acceptance entry
and conditional docs entry decided once, with a concrete reason; `additional_commands` may add command
IDs, never remove any). The single check runner calls `verify select <task-dir> --decisions <file>
--shell powershell|posix` and runs each printed line unchanged, one per shell-tool call, in order,
never in parallel. Prompts and results name only IDs and the shell; rendered lines, absolute paths and
the repository root are never copied into the audit (`verify check` rejects them). The runner saves an
immutable `evidence/NNN-verification.json`; `verify check <task-dir> --evidence <file>` prints its
status (`current` or `stale`), verdict and `evidence_sha256`, which the result quotes. Only `current`
with `passed` clears the local gate; review-only rules and manual items remain listed readiness gates.
Results are runner-reported; nothing proves the commands ran. Commit configuration changes first.

Delivery uses `delivery-context <task-dir>` (configured values from the latest verified resolution,
otherwise `origin`, the task's default branch, `feat/` and `bug/`). `ok: false` stops delivery and lists
`problems[]` (wrong branch, a default, protected or remote-HEAD branch, a missing remote, a URL that
does not name the configured slug); URLs are never printed. CI uses `ci-readiness <task-dir> --input
<bundle>` over saved observations and reports `ready`, `pending`, `unverified` or `blocked`. For all
three commands exit 3 is a precondition (run `resume`, fetch the head), exit 2 invalid input. Readiness
covers the whole PR, including earlier tasks' open items, and never merges.
```

## 10. `plugin/docs/AUDIT.md` ("Reusing verification")

Insert after the paragraph ending `Every newly published head still requires its applicable remote CI.` and before `## Numbered follow-ups`.
```
For a configured task, the verification evidence is an immutable `evidence/NNN-verification.json` in the
task directory, not a record type. It holds the content manifest and fingerprint, runner-reported
results, review-only results with reviewer, manual status (satisfied only with in-task evidence),
additional checks, and a `reuse` entry with the exact manifest `content_delta` when reusing earlier
checks. Check it with:

    node "<plugin-root>/tools/workflow/plugin-runtime.mjs" verify check <task-dir> --evidence <file>

The check reports `current` or `stale` against the current content and resolved configuration,
the verdict, pending manual and review-only items and the evidence's sha256 (quote it in the result).
Exit 0 means current and passed, 1 stale or failed, 2 invalid evidence (for example an absolute path or
repository root in it) and 3 a precondition. The CI bundle references this file and `ci-readiness`
applies the same check. Generated views and old records are unchanged.
```
The exit-1 claim is unverified for failed-but-current evidence: agent 009's report confirms only "content delta exits 1". Check `verify check` before applying.

## Uncertainties for the coordinator

- **Verdict exit codes:** the 009 report confirms only current-and-passed (0), content delta (1), invalid evidence (2) and precondition (3). Confirm that a failed verdict also exits 1 before applying block 10.
- **Allowlist contents:** I did not list the actual `NON_CHECK_RULES` members, so the contract text describes the allowlist only in general terms.
- **U-1 hosted confirmation:** local Windows PowerShell 5.1 and Git Bash probes passed per the 009 report (exit 7 preserved), but pwsh and Linux were not run there. Block 1c therefore says hosted confirmation is pending and does not claim it.
