<!-- Coordinator note: actual final report of D002 (runtime a1e94221a0365e4ff). The harness delivered it
with HTML entities (&lt; &gt; &amp;) as transport neutralization and a note that the text matched a
"settings-json" pattern (it mentions .claude/settings.json in G-03 context; benign). Entities are decoded
here; no other change. -->

# Plan: configuration-aware verification and delivery (roadmap step 5 slice)

I read the files the brief lists, plus the task record, `fingerprint.mjs` and the relevant parts of `task-record.mjs`. I did not read the full `config-runtime`, `config-loader` and `outcome-record` test files, or the body of `tests/config-fixtures.mjs`; I used grep to find their exported functions, IDs and the tests that check documentation wording. I edited no files.

Task: `docs/tasks/2026-12-05-config-aware-verification` (feature workflow). Branch `feat/2026-12-05-config-aware-verification`, base `cba0710`. The request is `prompts/001.md` and it is authoritative.

## 1. Goal

When a repository has a committed, valid `kordrun.config.json`, the test, commit and CI stages use it:

- **Test stage:** select configured commands through recorded applicability decisions, render them for the agent's own shell, and record evidence that can be checked and reused.
- **Commit stage:** use the configured repository identity, remote, branches and prefixes.
- **CI stage:** a small, pure evaluator turns saved GitHub observations into a readiness decision.

Repositories without the file keep today's behaviour. Nothing spawns configured commands. Configured commands still run only through Claude's permission-checked shell tool.

## 2. Findings that shape the design

- **F1. Loader output.** `resolveCommandArgv(config, id, extra)` (`config-loader.mjs:1400`) returns `{ok, argv, cwd}`. `cwd` is repository-relative, not absolute. The function enforces `extra_args`, empty and control-character extra arguments, and the Windows quote, trailing-backslash and batch rules for extra arguments. The base argv was already validated at load time (`windowsArgumentIssues`, line 747). It accepts only a config from a successful `loadConfig` in the same module instance (the `successfulConfigs` WeakSet). So the renderer adds only the absolute native cwd, quoting and the shell form. It must receive the repository root from the runtime (`rootAt`), because the config holds no absolute path. The loader stays unmodified.
- **F2. Absolute paths.** Rendered lines contain an absolute cwd. The runtime keeps absolute paths out of records and evidence (RT tests use `absoluteSecrets`). Rendered lines therefore go to stdout only and never into committed evidence.
- **F3. PowerShell exit codes.** With `-Command`, PowerShell 7 and 5.1 report the process exit code as 0 or 1. A native program's specific non-zero code becomes 1 unless the script ends with `exit $LASTEXITCODE`. The contract §7 PowerShell form therefore keeps success versus failure but may not keep the specific code. POSIX `cd -- … && …` keeps it exactly. This needs a decision (Q1).
- **F4. Bash on Windows.** On Windows, a `bash` found on PATH may be the WSL launcher. Git Bash must be found from the Git installation, not from PATH.
- **F5. No YAML parser.** The package has no dependencies, so workflow YAML cannot be parsed. Which workflows apply, and which checks they are expected to produce, comes from coordinator-supplied notes. The PR rollup and run list then confirm them.
- **F6. Legacy protection access.** The legacy branch-protection endpoint needs admin access and answers 404 both for "not protected" and for "no access". The branch endpoint (`GET repos/{slug}/branches/{branch}`) reports `protected` and, when readable, `protection.required_status_checks`. The rules endpoint (`GET repos/{slug}/rules/branches/{branch}`) returns the active ruleset rules for the branch. Both must be readable before the required set is known. Exact field shapes must be confirmed against GitHub's REST documentation when the fixtures are written (see risks).

## 3. Exclusions

These come from the request and the brief:

- Persisting user-instruction overrides. The decisions file below is not override provenance.
- Applying configured model, effort or `max_turns`.
- Legacy `start-task.mjs` and `validate.mjs` profiles.
- The machine-local format (A-03).
- Collector, service, PostgreSQL, renaming.
- Permission profiles.
- Changes to the CI workflow file or rules (`.github/workflows/*` untouched).
- Dayflow activation.
- An active `kordrun.config.json` in this repository (AC-17 stays).
- An autonomous runner or scheduler, a lock daemon, a glob or rules engine, YAML parsing.
- Live GitHub calls in tests.
- Changes to the installed user plugin or global settings.
- Changes to `config-loader.mjs`.

## 4. Acceptance criteria

**Verification consumer**

- **AC1. `verify context <task-dir>`** is read-only.
  - Configured task: requires `kordrun.config.json` tracked and unmodified. Requires the task's latest `config-resolution` to match the current resolution; otherwise it stops with `configuration changed since the last resolution; run runtime resume <task> first`.
  - Historical task in a configured repository that has not adopted configuration: stops with `configuration not adopted for this task; run runtime resume <task> first`.
  - Invalid configuration: stops with loader diagnostics and `warning:` lines. There is no fallback.
  - On success it prints the configuration reference: latest record sequence, `resolution_path`, the evidence sha256, project source sha256, shared label and sha256, and platform. It also prints the rules (`id`, `applies_when`, `commands`, `review_only`), the commands (id, description, argv, repo-relative cwd, `exclusive_group`, `extra_args`), docs, manual acceptance, `ci.required_checks` and `task.extra_verification`.
  - Unconfigured repository or bootstrap task: prints `{"configured": false, "configuration": "configuration not recorded", "guidance": …}` and exits 0. The test skill then keeps today's prose behaviour.
- **AC2. `verify select <task-dir> --decisions <file> --shell powershell|posix`** validates the decisions file and rejects it with diagnostics (exit 1) when any of these fail:
  - Every configured rule and every `manual_acceptance` entry is decided exactly once, as `{id, applies, reason}`.
  - The reason is non-empty.
  - Unknown IDs and duplicates are rejected.
  - `additional_commands` names only existing command IDs. They are unioned with the rule commands and `config.task.extra_verification`, duplicates removed, so each command runs once (T-09). They cannot remove anything.
  - `extra_args` is accepted only as `{commandId: [string]}`. It goes through `resolveCommandArgv`, and its diagnostics (C-11) are passed through.
  - An applicable rule with `commands: []` is listed under `review_only`. It is never counted as a passed check.
- **AC3. Rendering.** For each selected command, `verify select` renders exactly one line from `resolveCommandArgv` output and `renderCommand`, never from resolution evidence.
  - PowerShell form: `Set-Location -LiteralPath '<native abs cwd>' -ErrorAction Stop; & '<a0>' '<a1>' …`, with `'` doubled. The suffix depends on Q1.
  - POSIX form: `cd -- '<abs cwd>' && '<a0>' …`, with `'` written as `'\''`.
  - Under Git Bash on Windows (platform `windows`, shell `posix`), the cwd is the native path with every `\` turned into `/`, drive letter kept.
  - Golden strings match VALIDATION_CASES §6 and C-05, C-06, C-07 and C-07b.
- **AC4. Single runner and exclusive groups.** The selection states `runner: "single-sequential"` and lists `exclusive_groups: {group: [ids]}`. Commands appear in rule order, then additional commands. The test skill says the one check runner runs the lines one after another in the foreground, never in parallel or in the background. `verify check` rejects evidence whose results lack exactly one entry per selected command, or whose `sequence` values are not a unique 1..n order. There is no scheduler or lock.
- **AC5. Audit-safe output.** `verify select` prints `{selection, run, evidence_template}`.
  - `selection` and `evidence_template` are audit-safe: command IDs, repo-relative cwd, `argv_sha256`, no absolute paths and no argv text.
  - `run` holds the rendered lines, for stdout only.
  - `verify check` rejects evidence containing the repository root in any separator form.
- **AC6. Evidence file.** Verification evidence is an immutable JSON file under the task's `evidence/` folder (schema in §6.3). It holds the configuration reference, content manifest reference and fingerprint, shell, decisions, selection, runner-reported results, review-only outcomes, manual-acceptance status, additional project or acceptance checks, and the reuse rationale. No new record type is added (decision D-1, §7). The check runner's dispatch result links it.
- **AC7. `verify check <task-dir> --evidence <file>`.**
  - Exit 2 (invalid) for: bad schema; decisions that no longer validate against the current configuration; a selection that differs from one recomputed from the decisions; outcome not consistent with `exit_status` (passed only for 0); before and after manifests that differ (files changed during the run); a manifest whose fingerprint does not match.
  - Exit 1 (stale or not passing):
    - A newer `config-resolution` record than the one referenced. It reports `configuration changed since this verification (record N → M)` and the changed sources.
    - A current, unresolved configuration change, with the resume instruction.
    - A content delta against the manifest. It lists added, removed and changed paths and does not judge whether they matter.
    - Any failed or not-run command.
  - Exit 0: current and passed.
  - Pending manual acceptance and pending review-only rules are always listed. They are not a commit blocker but are reported as readiness gates.
- **AC8. Unconfigured behaviour unchanged.** `verify *` on unconfigured or bootstrap tasks prints not-configured and requires nothing. Existing tests pass unchanged.

**Delivery**

- **AC9. `delivery-context <task-dir>`** is read-only. It prints remote, default and protected branches, prefixes, repository slug, task branch, workflow and expected prefix, plus `problems[]` and `ok`.
  - Problems checked: the current branch is not the recorded branch; the branch is refused (main, master, case-insensitive HEAD, default, protected, remote HEAD default, a `<remote>/` or `refs/` prefix); a bug branch lacks the configured bug prefix; the configured remote is missing; the remote URL does not match `repository.slug` (Q2).
  - Configured values come from the latest verified `config-resolution` effective settings, guarded as in AC1.
  - Bootstrap values: `origin`, `task.json` `default_branch`, `feat/` and `bug/`; the slug comes from the remote URL, labelled `derived`.
  - It also prints argv arrays for push (`git push -u <remote> HEAD:refs/heads/<branch>`), PR lookup and draft creation (`gh … --repo <slug> --base <default_branch> --head <branch>`).
- **AC10. Commit and CI skills** no longer hardcode `origin` or `bug/`. They read `delivery-context` and keep explicit staging, branch ownership, reuse of an existing PR, draft-before-update, no force push, and no merge.

**CI readiness**

- **AC11. Pure evaluator.** `evaluateReadiness(normalized, policy)` is pure, with no I/O. `ci-readiness <task-dir> --input <bundle>` reads the raw gh outputs listed in the bundle (paths inside the task directory), normalizes them, adds declared checks and manual-acceptance IDs from the configuration, and prints the decision. Exit codes: 0 ready, 1 not ready, 2 invalid input. It writes nothing.
- **AC12. Decision rules (contract §9, Q-01 to Q-11).**
  - **Checks evaluated:** the union of declared, GitHub-required (rulesets plus legacy), coordinator-listed expected checks from applicable workflows, and every rollup entry (Actions check runs plus external status contexts) on the exact head. Names match exactly.
  - **`blocked`:** failure, error, cancelled, timed_out, action_required, startup_failure or stale; or the PR head or base differs from the intended values.
  - **`unverified`:**
    - an expected, declared or required check that is missing, with no run in progress;
    - an unreadable required set (rulesets inaccessible, or legacy protection inaccessible, or a ruleset rule type that cannot be inspected, such as `workflows`), whether `ci` is declared, partial or omitted;
    - skipped or neutral with no coordinator exclusion reason, or on an unmet declared or required gate;
    - ambiguous duplicate entries.
  - **`pending`:** a check queued or in progress; manual acceptance not satisfied (applicable, or present in the configuration but not decided); a carried-forward gate open; no head recheck, or a head recheck that differs from the PR head.
  - **`ready`:** none of the above.
  - Precedence is blocked > unverified > pending > ready.
  - **Drift:** a warning in each direction. It never waives a check.
  - **`ci_state: no-ci-configured`:** only when the required set is readable and empty, nothing is declared, the workflow inventory is marked complete with no applicable workflows, and the rollup and run list are empty. It can be `ready` only when the manual and carried gates are clear.
  - Results for an earlier SHA are ignored.
- **AC13. Head recheck before ready.** The CI skill re-fetches `headRefOid` right before `gh pr ready` and re-evaluates with `head_recheck`. A newer commit invalidates the earlier results.

**Packaging, docs, tests**

- **AC14. Installed artifact.** The artifact contains the four new modules (allowlist in `scripts/plugin-package.mjs`) and no fixtures or audits. The installed runtime runs `verify`, `delivery-context` and `ci-readiness` from a consuming repository outside the source checkout.
- **AC15. Static no-execution guard.** `command-render.mjs`, `verification.mjs` and `ci-readiness.mjs` do not import `child_process`. `delivery.mjs` uses only the injected `git` helper. Rendering leaves `.claude/settings.json` byte-identical (G-03). The repository still has no active config (AC-17 test unchanged).
- **AC16. Docs updated consistently** (list in §8). Items are removed from "unmigrated" lists only where delivered. The remaining items stay listed.
- **AC17. Coverage mapped.** Validation cases map to tests in a new VALIDATION_CASES §18 subsection, with deferrals named (§10).
- **AC18. Verification.** Scoped tests during work. Then one `npm run check` on the frozen snapshot by the single runner. Hosted Linux and Windows checks on the final PR head.

## 5. Code map

| File | Change |
|---|---|
| `tools/workflow/command-render.mjs` (new) | Quoting and rendering; pure |
| `tools/workflow/verification.mjs` (new) | Context, decision validation, selection, evidence check, `verifyMain` |
| `tools/workflow/ci-readiness.mjs` (new) | Normalizer, evaluator, `ciReadinessMain` |
| `tools/workflow/delivery.mjs` (new) | `deliveryContext`, `slugFromRemoteUrl`, `deliveryContextMain` |
| `tools/workflow/plugin-runtime.mjs` | Exported `taskConfiguration()`; dispatch for `verify`, `delivery-context`, `ci-readiness`; help text |
| `tools/workflow/project-context.mjs` | `UNMIGRATED` updated (remove the rendering and CI-readiness items; add accurate notes) |
| `scripts/plugin-package.mjs` | `runtimeFiles` gains the four modules |
| `package.json` | `test` script gains the new test files |
| `plugin/skills/test`, `commit`, `ci` `SKILL.md` | Configured and unconfigured paths |
| Docs | See §8 |

## 6. Settled interfaces

### 6.1 `command-render.mjs`

```js
export const SHELLS = Object.freeze(['powershell', 'posix']);
export function quotePowerShell(text)   // "'" + text.replaceAll("'", "''") + "'"
export function quotePosix(text)        // "'" + text.replaceAll("'", "'\\''") + "'"
export function nativeCwd({ repositoryRoot, cwd, platform, shell }) // absolute; windows+posix => '\' -> '/'
export function renderCommand({ argv, cwd, repositoryRoot, platform, shell }) // -> string
```

- Throws `TypeError` with `code: 'ERR_KORDRUN_RENDER'` for any of these: unknown shell or platform; a non-absolute root (Windows: drive letter or UNC); a cwd that is not `.` or a clean POSIX relative path; empty argv or an empty element; control characters in any element or in the root.
- It does not re-implement the Windows argument rules; `resolveCommandArgv` and the loader own them.
- PowerShell on Linux (pwsh) uses the native path. This is recorded as a §15 implementation decision.

### 6.2 `plugin-runtime.mjs` helper, owned by implementer A and consumed by B

```js
export function taskConfiguration(root, taskPath)
// bootstrap: { configured:false, task, taskPath, tasksRoot:'docs/tasks', policy: BOOTSTRAP_POLICY }
// configured: { configured:true, task, taskPath, tasksRoot, config, resolution, warnings,
//               latest: { sequence, resolution_path, evidence_sha256, resolution } }
// throws: invalid/uncommitted config, changed-since-last-resolution, not-adopted, task.json immutable, outside root
```

CLI forms:

- `verify context <task-dir>`
- `verify select <task-dir> --decisions <file> --shell powershell|posix`
- `verify check <task-dir> --evidence <file>`
- `delivery-context <task-dir>`
- `ci-readiness <task-dir> --input <bundle>`

Each module `main` returns `{ output, exitCode }`. The runtime prints `JSON.stringify(output, null, 2)` and sets the exit code. B's mains take `(args, { root, taskConfiguration, git, readTaskFile })`. `git` is `start-task.mjs`'s helper, and `readTaskFile(taskPath, rel)` refuses links and paths outside the task directory.

### 6.3 JSON shapes (all `schema_version: 1`)

**Decisions** (scratch input):

```json
{ "schema_version": 1,
  "rules": [{ "id": "tooling", "applies": true, "reason": "tools/workflow changed" }],
  "manual_acceptance": [{ "id": "ui", "applies": false, "reason": "no UI change" }],
  "additional_commands": [], "extra_args": { "host-tests": ["--tests", "x.Y"] } }
```

**Verification evidence** (`kind: "kordrun-verification"`):

```json
{ "schema_version": 1, "kind": "kordrun-verification", "task_id": "…", "project_id": "…",
  "configuration": { "record_sequence": 1, "resolution_path": "config/001-resolution.json", "resolution_sha256": "…",
                     "project_sha256": "…", "shared_label": "shared:…", "shared_sha256": "…", "platform": "windows" },
  "content": { "manifest_path": "evidence/004-content.json", "fingerprint": "…", "after_manifest_path": null },
  "shell": "powershell", "shell_detail": "runner-reported text",
  "decisions": { "…": "as above" },
  "selection": { "runner": "single-sequential", "commands": [{ "command_id": "tests", "from_rules": ["tooling"], "additional": false,
                 "exclusive_group": null, "cwd": ".", "argv_sha256": "…" }], "review_only": ["prose"], "exclusive_groups": {} },
  "results": [{ "command_id": "tests", "sequence": 1, "exit_status": 0, "outcome": "passed", "summary": "…", "counts": null }],
  "review_only_results": [{ "rule_id": "prose", "outcome": "reviewed", "reviewer": "…", "note": "…" }],
  "manual": [{ "id": "ui", "status": "not-applicable", "evidence_path": null }],
  "additional_checks": [{ "label": "…", "source": "project-instructions", "outcome": "passed", "note": "…" }],
  "reuse": null }
```

- `outcome` is one of `passed`, `failed`, `not-run`.
- `manual[].status` is one of `pending`, `satisfied`, `not-applicable`. `satisfied` needs an `evidence_path` inside the task directory.
- `reuse` is `{from, rationale, reviewer, content_delta}` or null.

**CI bundle** (raw gh outputs saved as task evidence; paths relative to the task directory):

```json
{ "schema_version": 1, "intended_head": "<sha>", "base_branch": "main",
  "pr_view":            { "path": "evidence/ci/001/pr-view.json", "exit_status": 0, "stderr_path": null },
  "head_recheck":       { "path": "…", "exit_status": 0, "stderr_path": null },
  "run_list":           { "path": "…", "exit_status": 0, "stderr_path": null },
  "rulesets":           { "path": "…", "exit_status": 0, "stderr_path": null },
  "branch":             { "path": "…", "exit_status": 0, "stderr_path": null },
  "branch_protection":  { "path": null, "exit_status": 1, "stderr_path": "…" },
  "workflow_inventory": { "complete": true, "workflows": [{ "file": ".github/workflows/x.yml", "applicable": true,
                          "expected_checks": ["Workflow tooling checks (Linux)"], "note": "…" }] },
  "exclusions": [{ "check": "name", "reason": "…" }],
  "manual_acceptance": [{ "id": "…", "applies": true, "reason": "…", "status": "pending", "evidence_path": null }],
  "carried_gates": [{ "id": "…", "source": "…", "description": "…", "status": "open", "evidence_path": null }] }
```

- `head_recheck`, `rulesets`, `branch` and `branch_protection` may be null.
- A null `rulesets` or `branch` means the required set is unverified.
- `branch_protection` is optional: admin only, with 403 and 404 classification parsed from `HTTP NNN` and the message in stderr.

**Readiness output** (`kind: "kordrun-ci-readiness"`):

- `decision`, `ci_state`, `ready`
- `head`: `{intended, pr, recheck, matches}`
- `required_set`: `{readable, github_required[], sources:{rulesets, legacy}}`
- `declared` (null when undeclared)
- `checks[]`: `{name, sources[], state, satisfied, reason}`
- `manual[]`, `carried_gates[]`, `warnings[]`, `reasons[]`

`delivery-context` output is as described in AC9.

## 7. Decisions taken in the plan

- **D-1. Evidence file, no new record type.** Verification evidence is an immutable `evidence/NNN-verification.json`, validated by `verify check`, with no new record type. Historical audits and older recorders are unaffected. A record type can follow later if needed.
- **D-2. Results are runner-reported.** The helper cannot prove a command ran. The docs say so.
- **D-3. Applicable checks come from coordinator notes plus observed runs.** There is no YAML parsing (F5).
- **D-4. `additional_commands` is not an override.** It is the coordinator choosing to run more checks, never the recorded `/task/extra_verification`, so no override provenance is claimed.
- **D-5. Skill guidance.** The skills tell the coordinator to save stdout and stderr of each gh call as evidence through the normal shell tool, then run `ci-readiness`.

## 8. Ownership

At most 3 active agents: 2 implementers and 1 test writer.

- **Implementer A (verification and rendering):**
  - `command-render.mjs`, `verification.mjs`
  - `plugin-runtime.mjs`, including wiring for B's mains through the §6.2 signatures
  - `project-context.mjs`, `scripts/plugin-package.mjs`, `package.json`
  - `plugin/skills/test/SKILL.md`
- **Implementer B (delivery and CI):**
  - `ci-readiness.mjs`, `delivery.mjs`
  - `plugin/skills/commit/SKILL.md`, `plugin/skills/ci/SKILL.md`
- **Test writer** (new files only; existing tests untouched):
  - `tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`
  - `tests/verification.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-readiness.test.mjs`
  - `tests/ci-fixtures.mjs` and `tests/verification-fixtures.mjs`; these reuse `runtime-fixtures.mjs` and import nothing from `tools/workflow`
  - Tests are written against §6 and can overlap with implementation.
- **Docs-updater** (read-only draft after review; the coordinator applies it):
  - `docs/CONFIG_LOADER.md`, `docs/USER_WORKFLOWS.md`
  - `docs/WORKFLOW_CONFIG_CONTRACT.md`: status line, §13 progress note, §15 decisions, and §7 only if Q1 = B
  - `docs/workflow-config/VALIDATION_CASES.md` §18 subsection
  - `docs/WORKFLOW_PLATFORM_ROADMAP.md` step 5
  - `AGENTS.md` and `CLAUDE.md`, kept consistent
  - `README.md`
  - `plugin/docs/WORKFLOW.md`: configuration summary, verification and delivery sections
  - `plugin/docs/AUDIT.md`: the "Reusing verification" section

Writers run only their own scoped `node --test <file>` and do not run shared suites at the same time.

## 9. Tests

All tests are offline and use temporary repositories with a bare remote.

- **Rendering golden tests (AT-07):** C-05, C-06 (with an injected Windows root), C-07, C-07b, C-13 path characters (`'`, space, `[`, `]`, `$`, non-ASCII), the exact `-ErrorAction Stop` text (C-17), and every render error.
- **Real-shell probes (AT-08):**
  - The test writes a harmless `probe.mjs` into a temporary directory. It prints argc and each argument as JSON and exits with a chosen code. It runs via `process.execPath`, and on Windows also via a `probe.cmd` wrapper standing in for `./gradlew.bat` (C-15 analog, not Gradle).
  - Shells: `powershell.exe`, `pwsh`, Git Bash (found from `git --exec-path`, never the WSL launcher) and Linux `bash`.
  - Checked: literal arguments (C-07, C-07b), cwd with special characters (C-13), Git Bash `C:/…` cwd (C-06), exit status 0 and 7 (exact for POSIX; for PowerShell per Q1), and a nonexistent cwd: nothing runs and the status is non-zero (C-17). The probe writes a marker file that must not appear in the previous directory.
  - A missing shell gives `t.skip('not run: <shell> unavailable')`.
  - GitHub's Windows runner has all three Windows shells; Ubuntu has bash and pwsh.
- **Verification:**
  - context for configured, unconfigured and not-adopted tasks;
  - invalid configuration diagnostics;
  - changed configuration requires resume;
  - decision validation: missing, unknown, duplicate, empty reason, unknown additional command, `extra_args` refused or validated (C-11);
  - review-only rules (V-06); union and deduplication (T-09); exclusive groups and the sequence check (C-12);
  - no absolute paths in `selection` or the template; `verify check` exit codes 0, 1, 2, including a newer `config-resolution` (L-06 style), a content delta, files changed during the run, failed or not-run commands, pending manual gates listed;
  - historical tasks (no `config-resolution`, outcome records) still read and render;
  - `.claude/settings.json` byte-identical (G-03);
  - static guard against `child_process` (AT-12).
- **Delivery:** a configured `upstream` remote, `trunk` default, `fix/` and `feature/` prefixes, a protected branch, a remote/slug mismatch, a wrong branch, the bootstrap path (`origin`, `task.json` default, `bug/`), https and ssh remote URL forms.
- **CI readiness (AT-10, Q-01 to Q-11):** a table over gh-shaped fixtures:
  - success, missing, pending, failure, cancelled, timeout, action-required, startup-failure;
  - an inaccessible rollup or run list;
  - rulesets inaccessible or with a `workflows` rule;
  - legacy 404 "Branch not protected" versus 403 and "Not Found";
  - required-but-undeclared success and failure (Q-03a, Q-03b); declared-not-required (Q-04); unreadable required set with `ci` omitted, partial and declared (Q-05);
  - an earlier SHA and case or spacing name mismatches (Q-06);
  - manual acceptance pending (Q-07); applicable undeclared workflow and external checks (Q-08, Q-10); justified and unjustified skipped or neutral (Q-09, Q-11);
  - drift warnings, carried-forward gates, head recheck absent or different, no-ci-configured versus missing evidence;
  - invalid bundle (exit 2).
- **Installed artifact (AC14):** `buildPlugin` and `installPlugin` into a temporary Claude home. The installed runtime runs `verify context/select/check`, `delivery-context` and `ci-readiness` in a consuming repository outside the checkout. The artifact file list includes the four modules and no `tests/`.

**Verification route.** Scoped files per writer. Then freeze writes, capture `runtime fingerprint --manifest` once, and have the one runner execute `npm run check` while review runs in parallel. Reuse that result after reviewing the delta; do not run the full suite again for prose-only repairs. Hosted Linux and Windows checks on the final head.

## 10. Coverage and deferrals

**Covered:** C-05, C-06, C-07, C-07b, C-11 (selection part), C-12, C-13, C-14 (probe part), C-15 (harmless analog), C-16, C-17 (shell part), G-03, V-06, T-09 (selection part), Q-01 to Q-11, AT-07, AT-08, AT-10, AT-12, AT-15 for the test and CI skills (bootstrap path unchanged).

**Deferred:**

- C-15 with the real `./gradlew.bat`, since the request forbids it.
- V-07, AT-03 and E-01 to E-10.
- A-03 and AT-09.
- User-instruction overrides: `/task/extra_verification` and `local-commit` provenance are not recorded.
- Git Bash argument path conversion: documented by the probe only, with no mitigation.
- macOS.
- Discovering applicable checks from workflow YAML.
- Live GitHub responses: fixtures only.
- Confirming PowerShell exit-code behaviour inside Claude's own PowerShell tool, since probes use `-Command` processes.
- Permission profiles (step 8).

## 11. Risks

- **R1 PowerShell exit codes (F3).** Settled by Q1. The probes give the evidence either way.
- **R2 gh and REST field shapes.** Fixtures must follow the documented shapes. If a field is uncertain, the evaluator treats unrecognized input as `unverified`, never as success.
- **R3 Absolute-path leakage** through rendered lines. Covered by AC5 and the leak tests.
- **R4 WSL bash mistaken for Git Bash.** Covered by locating Git Bash explicitly.
- **R5 Windows CI time.** The 15-minute job limit; keep the probes few and small.
- **R6 Loader WeakSet identity.** `verification.mjs` must import the same `config-loader.mjs` instance that loaded the config. In the installed artifact it is the same file.
- **R7 Existing tests that check wording.** `config-runtime` checks only that `unmigrated` is present, but the docs-updater must not break the contract and schema checks in `config-contract.test.mjs` (around lines 271 and 375).
- **R8 Skill prose drift.** The skills must say that results are runner-reported and that `ci-readiness` decides nothing about readiness without saved observations.

---

## Material questions for the user

**Q1. Keeping the PowerShell exit status (this would change the contract).** In the contract §7 PowerShell form, Windows PowerShell 5.1 and PowerShell 7 report a native command's exit code as 0 or 1 under `-Command`. The specific non-zero code is lost, which conflicts with "Preserve the configured command's actual exit status."
- (A) Keep the §7 form exactly. Gate on zero versus non-zero. Record the specific code only where the shell reports it (always for POSIX) and document the limitation.
- (B) Reviewed contract amendment: `Set-Location -LiteralPath '<cwd>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & '<a0>' …; if ($null -eq $LASTEXITCODE) { exit 1 } else { exit $LASTEXITCODE }`. A missing program cannot exit 0. It adds `exit`, whose effect in a persistent PowerShell tool session is unverified. VALIDATION_CASES §6 and C-05 golden strings change with it.
- **Recommendation:** B, but only after the AT-08 probes confirm it on 5.1 and 7, with A as the documented fallback if they don't. If you prefer the smallest change, choose A.

**Q2. Remote URL that does not match `repository.slug`.** For configured tasks, what should delivery do when the URL of the configured remote does not resolve to `repository.slug`?
- (A) Stop delivery with an explanation.
- (B) Warn and continue.
- **Recommendation:** A. Pushing to a repository other than the configured one is a delivery-identity error. Bootstrap tasks are unaffected; they only show the derived slug.

**Contract changes:** Only Q1, if you choose B, changes normative text (§7, and C-05 in VALIDATION_CASES). Everything else is recorded as §15 implementation decisions and does not change normative rules:
- pwsh on Linux uses the native path;
- applicable checks come from coordinator notes plus observed runs, with no YAML parsing;
- the legacy required set is read through the branch endpoint, with the admin protection endpoint optional;
- verification evidence is a file checked by `verify check`, with no record type;
- `additional_commands` is not override provenance.
