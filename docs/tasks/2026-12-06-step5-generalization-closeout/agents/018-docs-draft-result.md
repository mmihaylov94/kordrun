Actual result of D018 (W-docs, DRAFT), as returned in the completion notification. The harness prefixed
the result with a note that it matched an instruction-shaped pattern ("settings-json") and neutralized
control tags; the content is a documentation patch that names `.claude/settings.json`, nothing directive.
Harness entities `&lt;`/`&gt;` restored to `<`/`>`. Usage reported: 40 tool uses, 217546 ms.

---

The patch below is proposed only; I edited no files. Each block is a file with `OLD` and `NEW` text that must match exactly. Items I could not confirm are listed after the patch.

Text in angle brackets `<…>` and cells marked `[COORDINATOR FILLS]` are placeholders for the coordinator. The unverified-items list comes right after the patch.

---

## 1. `docs/WORKFLOW_PLATFORM_ROADMAP.md`

**1a. Header (line 4).** The first OLD string is `Next: migrate the remaining consumers to the step 5 configuration loader and finish the generalization.` It is replaced as follows.

NEW:
```
Step 5 closeout (task 2026-12-06-step5-generalization-closeout): the remaining configuration consumers, machine-local resolution, the Kordrun rename with legacy-name compatibility and the Dayflow configuration are implemented and fixture-tested. The step 5 closeout checklist below shows each item's status and exact remaining gate. Live Dayflow results, hosted CI and the merges are not claimed until recorded there. Next: close the pending step 5 gates, then step 6 acceptance.
```

**1b. Step 3 note (line 42).**

OLD:
```
No validator, test or CI skill or CI check does, and no active project file exists in this repository or Dayflow. Remaining consumer migration belongs to step 5.
```
NEW:
```
Its consumers are listed under step 5. This repository has no active project file; Dayflow's is added in the linked Dayflow pull request and lands only after a compatible Kordrun runtime is available.
```

**1c. Line 64 (the sentence after the outcome paragraph).**

OLD:
```
This does not complete the remaining step 5 migrations.
```
NEW:
```
It is unrelated to the step 5 closeout checklist below.
```

**1d. Replace the whole `*Not delivered.*` paragraph (line 60)** with the following.

NEW:
```
   *Progress (closeout slice, task 2026-12-06-step5-generalization-closeout).* Implemented, with fixture tests (the legacy start-task CLI, validator profiles, task overrides and local-only delivery, concurrency enforcement, derived CI inventory, machine-local resolution, the Kordrun rename with legacy-name compatibility, legacy-binding capture, and the equality of the Dayflow example with Dayflow's constants):
   - The legacy start-task CLI hands a configured repository to the runtime start; the unconfigured path is unchanged. `validate.mjs` takes role profiles from the loader (`validatorProfiles`), rejects an installed `maxTurns` above a configured cap, and uses a definition prefix parameter.
   - `runtime override` records user-instruction overrides with a verbatim quote, resolution provenance and supersession history. Later commands re-apply them. A local-commit task gets no push or PR argv, accepts only a `local-complete` delivery record and is never ready.
   - The recorder enforces the concurrency caps on new events.
   - The CI workflow inventory is derived from `.github/workflows` at the intended head, with literal matrix expansion. Audited `decisions[]` cover undeterminable facts.
   - The machine-local file (`machine.json`, a user-level location outside any repository), the `KORDRUN_*` names with `DAYFLOW_*` fallback and the Claude executable are wired into the runtime, hook, collector and legacy launcher. The project store and user store selection rule: the legacy store while it exists, both is refused, and a store split is refused. See [contract section 15](WORKFLOW_CONFIG_CONTRACT.md#15-implementation-decisions).
   - The plugin hook captures sessions bound by a legacy (non-runtime) task, as the legacy hook did.
   - Dayflow's `kordrun.config.json`, validator and hook migration are on a separate Dayflow branch, commit `<87b0818, local, not pushed>`; it is not merged.

   Local results at the stable snapshot (content fingerprint `4e320e5b…`, base `1a044c8`; [evidence](tasks/2026-12-06-step5-generalization-closeout/evidence/002-j2-checks.md)): Linux (WSL, Node 22) `npm run check` 1208 tests, 1171 pass, 0 fail, 37 skipped. Windows (Node 26) 1227 tests, 1188 pass, 1 fail, 38 skipped; the failure was a 60 s subprocess timeout under concurrent load (`tests/package.test.mjs` offline install) and the test passed alone on the unchanged snapshot. Hosted Linux and Windows CI on the pull request head is not yet recorded. Opt-in Dayflow tests were skipped in these runs.

   *Not delivered (stays in its stage).* YAML parsing of workflow files (inventory facts are derived by a scanner for a documented subset; anything else needs an audited decision). Changing installed agent definitions from the configuration (an unsatisfiable configured profile, including a lowered `max_turns` below the installed cap, blocks the role; clarification C3). Installer automation, collector install/update packaging and live service upgrade (steps 7 and 9; the legacy store is read, never copied or moved). The permissions rollout (step 8), the second-project pilot (step 10) and PostgreSQL (steps 11-13). Dayflow's `agent-audit` collector `register` still warns that Dayflow does not run the old hook, because the collector is unchanged. Session retention: sessions in a Dayflow checkout that were never bound to a task are treated as unknown and deleted within 24 hours (clarification C5, accepted; existing history is unaffected).

   **Step 5 closeout checklist.** Status values: `delivered (fixture-tested)`, `delivered (live-checked)`, `pending: <exact gate>`. Cells marked `[COORDINATOR FILLS]` are completed after the live runs; nothing in them is claimed yet.

   | # | Open item | Implementation | Acceptance check | Fixture / live | Status |
   | --- | --- | --- | --- | --- | --- |
   | 1 | Legacy start-task CLI on the shared loader | `start-task.mjs` hands a configured repository to `startPortable`; `launchSpec` takes `/machine/claude_executable`; unconfigured path unchanged | AT-15: LC-01 to LC-06 (before/after against `1a044c8`, custom root, invalid configuration refused) | Fixture. Live Dayflow CLI flow: `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: Dayflow CLI flow on a throwaway standalone clone with the exact packed artifact |
   | 2 | Validator profiles | `validate.mjs` `validatorProfiles(root)`, `profiles` and `prefix` options, maxTurns-above-cap error | VP-01 to VP-10; Dayflow-side test equals effective profiles | Fixture (Windows and WSL for Dayflow) | delivered (fixture-tested) |
   | 3 | User-instruction overrides (provenance, supersession, startup and resume) | `runtime override`, `task-override` records, `config-resolution` phase `override`, re-applied by every command | OV-01 to OV-12, OV-20, T-02, T-05, T-07, T-09, L-01, L-02 | Fixture. Live Claude session `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: C4 Claude session records an override and resumes |
   | 4 | Local-only delivery never pushes or opens a PR | delivery-context `argv: {}`, recorder accepts only `local-complete`, ci-readiness blocked `local-commit`, skill stop line | OV-16 to OV-19; live `git ls-remote` and `gh pr list --head` before and after | Fixture. Live proof `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: before/after remote and PR listing in the Dayflow CLI flow |
   | 5 | Concurrency and cap enforcement | Recorder refuses new dispatches beyond the resolved caps; replay is unaffected | OV-13 to OV-15 | Fixture | delivered (fixture-tested) |
   | 6 | CI workflow inventory | `ci-inventory.mjs` derives file, name, applicability, job and literal matrix checks at the head; `decisions[]` for the rest; `bundle-inventory-replaced` | CI-01 to CI-16 on Kordrun- and Dayflow-shaped workflows; missing evidence stays `unverified` | Fixture. Hosted `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: ci-readiness on the real PR head after hosted checks finish |
   | 7 | PR #9 profile behavior preserved | Unchanged `dispatch-profile`; C3 `blocked_roles` shown by `runtime override`, start and resume | OV-11, OV-12; existing profile tests | Fixture. Live `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: C4 Claude session profile check |
   | 8 | Machine-local file, flag/environment/file/default precedence | `machine-local.mjs`; `KORDRUN_MACHINE_FILE`; loader input wired through `project-context.mjs` | AT-09, A-03, M-01 to M-03: ML-01 to ML-16 | Fixture | delivered (fixture-tested) |
   | 9 | Kordrun canonical names, `DAYFLOW_*` kept | `KORDRUN_*` before `DAYFLOW_*`, service identity `kordrun-agent-audit` (both identities accepted), `.kordrun/` project store | RC-01 to RC-14 | Fixture. No live service upgrade | delivered (fixture-tested); live service upgrade: pending: roadmap step 9 |
   | 10 | No split capture; no second collector; history preserved | Store selection per C2, split guard, collector install refusals, `KORDRUN_*` in the collector mismatch check | ML-11, ML-12, RC-02, RC-04 to RC-06, RC-09 to RC-11; LCAP-01 to LCAP-13 (capture parity) | Fixture; LCAP-11 to LCAP-13 opt-in against Dayflow's own hook | delivered (fixture-tested); live: pending: Dayflow CLI flow on an isolated audit home |
   | 11 | Active Dayflow `kordrun.config.json`; V-07, E-01 to E-10 | Separate Dayflow branch, hook migration (C1) and validator change | DE-01 to DE-04 (offline); DE-L1 to DE-L4 and E-00 to E-11 (opt-in, read-only) | Fixture offline; checkout checks `[COORDINATOR FILLS]` | delivered (fixture-tested); live: pending: opt-in run against the final Dayflow PR commit |
   | 12 | Dayflow with the exact candidate artifact; Gradle wrapper paths; workflow from startup to audit report | Packed artifact installed in a temporary directory | Startup, resume, verify, delivery-context and report with PowerShell and Git Bash wrapper paths | Live `[COORDINATOR FILLS]` | pending: Dayflow CLI flow with the real Gradle wrapper on Windows PowerShell and Git Bash |
   | 13 | Short Claude run (C4) | `/kordrun:task` loaded from the temporary package directory; isolation of telemetry and plugin count shown | Startup, resume, one profile check | Live `[COORDINATOR FILLS]` | pending: C4 session (run only if isolation is shown; otherwise remains a gate) |
   | 14 | Windows and Linux; relocated artifact; configured and unconfigured projects | Existing and new tests; plugin artifact tests | `npm run check` on both hosts; package tests | Local: see results above. Hosted `[COORDINATOR FILLS]` | delivered (fixture-tested) locally; hosted: pending: required checks on the final Kordrun PR head |
   | 15 | Dayflow hooks migrated, retention change (C1, C5) | Dayflow `.claude/settings.json` has no hooks; validator rejects legacy hooks; documented in both PRs | Dayflow tests on Windows and WSL | Fixture | delivered (fixture-tested); retention change accepted (C5) |
   | 16 | PRs linked with merge order | Dayflow PR names the Kordrun PR; Kordrun merges first | Both PR bodies | n/a | pending: both PR links `[COORDINATOR FILLS]`; merges left to the owner |
```

**1e. Line 136.**

OLD:
```
(loader implemented; consumed by task startup and resume only)
```
NEW:
```
(loader implemented; its consumers are listed under step 5)
```

---

## 2. `docs/WORKFLOW_CONFIG_CONTRACT.md`

**2a. Status line (line 5).** First edit:

OLD: `dispatch evaluates agent profiles; other consumers not migrated.**`

NEW: `dispatch evaluates agent profiles; the legacy start-task CLI, validator profiles, user-instruction overrides and machine-local inputs are consumers as described in section 15 (step 5 closeout).**`

Second edit:

OLD: `the validator profiles and the legacy start-task CLI do not read it. The imported tools retain legacy defaults, and repositories without the file use the bootstrap defaults.`

NEW: `the validator profiles and the legacy start-task CLI also read it when the repository is configured. Repositories without the file use the bootstrap defaults and unchanged legacy behavior.`

Third edit, the table cell:

OLD: `still undelivered: active project file, remaining consumer migration (validator profiles, legacy start-task CLI), machine-local file, renaming `dayflow-*` and `DAYFLOW_*`, a real second project |`

NEW: `closed by the step 5 closeout (section 15): validator profiles, legacy start-task CLI, machine-local file, `KORDRUN_*` names with `DAYFLOW_*` fallback; Dayflow's active file lives in the linked Dayflow pull request; still undelivered: renaming installed `dayflow-*` services (step 9), a real second project |`

**2b. Section 4.** Insert after the table, before `## 5.`:

NEW:
```
**Recording a user-instruction override (delivered in the step 5 closeout).** The runtime command `runtime override <task-dir> --input <file>` takes `{pointer, value, evidence_path, quote}`. `evidence_path` is a task-relative file (or a path with the task prefix) that is not `task.json`, `status.md`, `agents/execution.md` or under `records/`. `quote` must occur verbatim in that file, after CRLF to LF normalization. The runtime re-resolves the configuration with the override through the loader, then appends a stored-only `task-override` record (`O001`, ...) and a `config-resolution` record with phase `override`. A later override of the same pointer records the one it supersedes; `/task/extra_verification` is additive and supersedes nothing. A launch-argument override cannot be recorded this way. The loader refuses everything the table above forbids and the command exits 1 with the loader's diagnostics, writing nothing. Every later command re-applies recorded overrides; if an instruction file changes after its override was recorded they stop with `override-evidence-changed` (exit 3). The output also lists `blocked_roles` where a lowered `max_turns` is below the installed definition's cap (C3: that role is blocked, and the user is told). Task identity stays fixed, and required checks and manual gates are not changeable by an override. `/task/delivery_mode: local-commit` ends the task with "committed locally; CI not run; not ready"; delivery-context returns no push or PR argv and the recorder accepts only a `local-complete` delivery.
```

**2c. Section 5.** First edit, the paragraph at line 114:

OLD: `The file's location and key names are designed with packaging (roadmap steps 7–9, follow-ups F-03 and F-05); they are not part of schema v1.`

NEW: `The file's location and format are defined below for the step 5 closeout slice; they are not part of schema v1 and the project file never carries them. Installer automation and service packaging stay in roadmap steps 7–9 (follow-ups F-03 and F-05).`

Second edit, items 2 to 4 (lines 119–121):

OLD:
```
2. The existing environment variable: `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME`. It must be absolute, as `tools/workflow/agent-audit.mjs:325` already requires; a relative value is a diagnostic error, not a fallback.
3. The machine-local file.
4. The built-in default (today `%LOCALAPPDATA%\Dayflow\agent-audit` on Windows, `$XDG_DATA_HOME/dayflow/agent-audit` elsewhere; `tools/workflow/audit-store.mjs:43-50`).
```
NEW:
```
2. The environment variable, read as `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME` and `KORDRUN_CLAUDE_EXECUTABLE` first, then the legacy `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME` and `DAYFLOW_CLAUDE_BIN`. Values must be absolute native paths; a relative value or `~` is a diagnostic error, not a fallback. If both names are set to the same path the Kordrun name is used with a warning naming both variables; different paths are the error `machine.env-conflict`, which names the variables and never the values. `/machine/claude_executable` has no flag.
3. The machine-local file (below).
4. The built-in default. For the audit data directory and the collector directory the default follows clarification C2: if only the legacy location exists (`%LOCALAPPDATA%\Dayflow\agent-audit` and `...\Dayflow\collector` on Windows; `$XDG_DATA_HOME/dayflow/...` elsewhere) it is used until an explicit step 9 migration; if both the legacy and the Kordrun location (`%LOCALAPPDATA%\Kordrun\...`, `$XDG_DATA_HOME/kordrun/...`) exist the result is the coded error `ERR_KORDRUN_STORE_CONFLICT`; otherwise the Kordrun location. The Claude executable has no path default; the legacy launcher falls back to `claude.exe` on Windows and `claude` elsewhere.

**Machine-local file.** Location: `KORDRUN_MACHINE_FILE` (an absolute native path) if set, otherwise `%APPDATA%\Kordrun\machine.json` on Windows and `$XDG_CONFIG_HOME/kordrun/machine.json` (default `~/.config/kordrun/machine.json`) on Linux. Format: a strict JSON object, UTF-8, at most 64 KiB, a regular file (not a link), outside every repository: `{"schema_version": 1, "audit_data_dir": "<abs>", "collector_install_dir": "<abs>", "claude_executable": "<abs>"}`, every key except `schema_version` optional. Values must be absolute native paths. `null`, non-strings, duplicate keys, unknown keys (`machine.unknown-key`), project-config keys (`machine.layer-forbidden`), a file inside the repository (`machine.file-in-repository`) and a malformed file are errors, and an invalid file yields no values. An absent file is not an error. The audit data directory is also checked for a split: if a legacy store exists and the resolved directory differs from the legacy resolution, the coded error `ERR_KORDRUN_STORE_SPLIT` stops the command (section 15).

**Test guard.** Either `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1` (logical OR) makes built-in defaults and the default-located machine file ignored, so a test reads only flags, environment variables and an explicitly located file.
```

Third edit, line 134:

OLD: `Step 5 renames these variables and reads the old names during the transition.`

NEW: `The step 5 closeout reads the Kordrun names first and the old names during the transition (above).`

**2d. Example (k) (line 220).** Replace the sentence.

OLD:
```
- **(k) Environment variable and machine-local file.** Both `DAYFLOW_AUDIT_HOME` (absolute) and the file set the audit directory → the variable wins.
```
NEW:
```
- **(k) Environment variable and machine-local file.** Both `DAYFLOW_AUDIT_HOME` (absolute) and the file set the audit directory → the variable wins. With `KORDRUN_AUDIT_HOME` also set to a different path, the result is a `machine.env-conflict` error; equal paths use `KORDRUN_AUDIT_HOME` and warn. The audit entry below shows the legacy variable for a legacy-only setting; with the Kordrun variable the `source` is `env:KORDRUN_AUDIT_HOME`.
```

**2e. Section 13 (line 271).**

OLD: `Not migrated: the legacy start-task CLI, validator profiles, recording of user-instruction overrides, machine-local inputs (A-03 deferred), and YAML-based workflow discovery. Configured commands are rendered, never executed by the runtime. Item 3 (no file is active in Dayflow or this repository) and item 5 (the rename) are not started.`

NEW: `Closeout (task 2026-12-06-step5-generalization-closeout): the legacy start-task CLI, validator profiles, user-instruction override recording and machine-local inputs (A-03) are delivered with fixture tests (section 15); V-07 equality is tested offline against the Dayflow example and, opt-in, against the Dayflow checkout. Item 5 (the rename) is delivered for names, variables, stores and service identities with the old names retained; installer automation and live service upgrade stay in step 9. Item 3: the active Dayflow file is on a separate Dayflow branch; this repository has none. YAML-based workflow discovery is not implemented (inventory facts are scanned from a documented subset; section 15). Configured commands are rendered, never executed by the runtime.`

**2f. Amend section 15 history (mark superseded, keep the text).** Four bullets are amended.

- Line 306 (`**Machine-local.**`). Append at the end:

  ` *Superseded by "Choices made when closing step 5" below for the environment names, the file and the Claude executable; the precedence, error and label rules stand.*`

- Line 325 (`**`additional_commands` is not an override.**`). Append:

  ` *The statement that persistence of user-instruction overrides stays undelivered is superseded; `additional_commands` is still not an override.*`

- Line 333 (`**Workflow discovery without YAML.**`). Append:

  ` *Superseded: the coordinator no longer supplies the inventory; see "Derived CI inventory" below. A bundle that still carries `workflow_inventory` or `inventory` is invalid (`bundle-inventory-replaced`).*`

- Line 342 (`**Overrides.**`). Append:

  ` *Superseded: user-instruction overrides are recorded (section 4 and below); `applied_overrides` holds both launch-argument and user-instruction entries.*`

- Line 344 (`**A-03 is deferred.**`). Append:

  ` *Superseded: machine-local inputs are passed to the loader; `effective.machine` holds `<redacted>` and the sources carry labels only. A relative `DAYFLOW_AUDIT_HOME` is now a startup error naming the variable.*`

**2g. New block appended at the end of section 15.**

NEW:
```
Choices made when closing step 5 (task `2026-12-06-step5-generalization-closeout`; clarifications C1 to C5 are in its audit):

- **Store discovery (C2).** One rule for the project store: `.dayflow/agent-audit` while it exists, otherwise `.kordrun/agent-audit`; both present is `ERR_KORDRUN_STORE_CONFLICT`; a store that is a link is refused. Nothing is copied or moved. `prepare` excludes both parents locally. The runtime, hook, bind, report and collector use `projectStoreDir`; the user store uses `userStoreDir`/`resolveAuditDataDir` with the default rule in section 5.
- **Coded store errors propagate.** `ERR_KORDRUN_STORE_CONFLICT`, `ERR_KORDRUN_STORE_SPLIT` and `ERR_KORDRUN_MACHINE_INVALID` are never swallowed or replaced by a fallback store: the hook writes nothing and the other consumers stop. Messages name sources and variables, never values.
- **Split guard.** If the legacy (`DAYFLOW_*`-only) resolution points to an existing store and the resolved user audit directory (from `KORDRUN_AUDIT_HOME`, the machine file or the default) differs from it, the command stops with `ERR_KORDRUN_STORE_SPLIT`. The collector install and its mismatch check read both variable families, and install also refuses when a legacy-named scheduled task exists. The guard is a logical OR of `KORDRUN_REQUIRE_OVERRIDES` and `DAYFLOW_REQUIRE_OVERRIDES` for tests (section 5).
- **Legacy-binding capture.** The plugin hook captures a session bound by a genuine legacy task (a `task.json` without a `runtime` member) exactly as the legacy hook normalizes it, with `configured_*` from `.claude/agents/<type>.md`; tasks of another runtime are ignored. A project whose settings still enable the legacy `agent-audit.mjs` hook keeps the Kordrun refusal and suppression (duplicate capture). That check looks at the launch checkout only: moving into another worktree with different hooks is a known limit. Events before `bind`, including SessionStart, are not captured (the same opt-in-by-bind rule as other Kordrun tasks); OTel token capture by the collector is unaffected.
- **Retention (C5).** After Dayflow's hooks are migrated only the Kordrun hook registers sessions, and only for bound tasks. Dayflow sessions never bound to a task are unknown to the collector and are deleted within 24 hours with their tokens. Existing history is not affected. This was accepted and is documented in both pull requests; the plugin policy was not changed.
- **Concurrency recorder rules.** The recorder refuses a new dispatch that would exceed `max_active_agents` or `max_implementers` of the latest resolution (including overrides) with `concurrency cap: ...`. It checks new events only, so historical records stay valid, and it applies to configured tasks only.
- **Local-commit recorder rules.** In a local-commit task the recorder accepts only a `local-complete` delivery ("local-commit task: only local-complete delivery is allowed"). `delivery-context` always reports `delivery_mode`, returns `argv: {}` and omits remote problems. `ci-readiness` is `blocked` with reason code `local-commit` and adds `ci_state: not-run`; it does not read the bundle.
- **Overrides with quotes.** See section 4. The runtime verifies the quote only against the named instruction file; it does not verify who wrote the file or that the user said it. The evidence file hash is checked on later commands (`override-evidence-changed`, exit 3). `evidence_path` may be task-relative or carry the task prefix. `supersedes` is null for additive `/task/extra_verification`. The output has `resolution_evidence`, `supersedes` and `warnings`. `runtime override` lists `blocked_roles` for a lowered `max_turns`.
- **Turn-cap blocking (C3).** The rule of the agent-profile slice stands: a role whose installed `maxTurns` is higher than the configured cap is blocked, so lowering `max_turns` for a role blocks it unless the installed definition is at or below the new cap. The validator rejects a template `maxTurns` above a configured cap (`maxTurns exceeds configured max_turns`).
- **Legacy start-task CLI.** In a configured repository `start-task.mjs` delegates to the runtime start and prints four pinned lines; the machine-local errors for `claude_executable` are checked before launching. Argument errors and the unconfigured path are unchanged byte for byte (before/after against `1a044c8`).
- **Derived CI inventory.** `ci-inventory.mjs` reads the top-level workflow files at the intended head (`git ls-tree`). It derives the literal workflow name, whether it applies to a pull request to the default branch, job check names and literal matrix expansion. Literal means a cartesian product of literal lists, include-only maps, and `${{ matrix.<key> }}` substitution in names; exclude, include entries generated from expressions, `fromJSON`, other expressions in names, tabs, anchors, multiple documents and links are undeterminable and are never guessed. The bundle carries `decisions[]` only: an applicability decision needs `applicable`, a job decision needs `expected_checks`, and a note is required. Decisions may fill only undeterminable facts (a decision for a derived fact, an unknown file or a duplicate is exit 2) and are echoed in the result with the note prefixed `decision: `. An undeterminable fact without a decision, an unreadable workflow or an unparseable file whose applicability matters keeps the result `unverified`. Each inventory entry carries a `scan` field. Diagnostic codes include `decision-unknown-fact`.
- **Dayflow hooks (C1).** The user chose to migrate Dayflow's old hooks in the Dayflow PR (so Dayflow's `.claude/settings.json` carries none). The Kordrun refusal for a project that still enables legacy hooks is unchanged.
- **Verification evidence of the equality checks.** V-07 equality is a fixture result against the Dayflow example; the Dayflow checkout checks (E-01 to E-10, `DE-L1` to `DE-L4`) are opt-in and read-only. Live results are recorded in the task audit, not in this document.
```

---

## 3. `docs/CONFIG_LOADER.md`

**3a. Status line (line 3).**

OLD (the part to replace): `**loader API implemented; consumed by plugin task startup and resume only.** ... Its only runtime caller is `tools/workflow/project-context.mjs`, which the plugin runtime uses; the loader, `config-json.mjs`, `config-schema.mjs`, the defaults, the schema and a generated `package.json` are in the installed plugin artifact. No validator, test or CI skill, or CI-readiness logic calls it, and this repository has no active `kordrun.config.json`.`

NEW: `**loader API implemented; consumed by plugin task startup and resume, verification, delivery context, CI readiness, dispatch profiles, task overrides, the legacy start-task CLI and the validator profiles.** `tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` according to the [contract](WORKFLOW_CONFIG_CONTRACT.md) (schema version 1). The runtime caller is `tools/workflow/project-context.mjs`; `start-task.mjs` and `validate.mjs` reach it for a configured repository. The loader, `config-json.mjs`, `config-schema.mjs`, the defaults, the schema and a generated `package.json` are in the installed plugin artifact. This repository has no active `kordrun.config.json`.`

**3b. Replace the section "Machine-local input model" (lines 101–110).**

NEW:
```
## Machine-local input model

The loader reads no machine-local file and no environment variable on its own. The caller passes `machineLocal`; `tools/workflow/machine-local.mjs` builds it (`resolveMachineLocal(...).loaderInput`) and `project-context.mjs` passes it, so machine values reach every configured command. A resolver error stops the command; machine values are never printed.

- `flags`: `--data-dir`, `--install-dir`;
- `env`: `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME` and `KORDRUN_CLAUDE_EXECUTABLE` are read before `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME` and `DAYFLOW_CLAUDE_BIN` (empty means unset). Equal values use the Kordrun label (`env:KORDRUN_AUDIT_HOME`); different values are `machine.env-conflict`;
- `file`: `{ entries: [{ pointer, value }] }`, read from the machine-local file. Location and format are in [contract section 5](WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer): `KORDRUN_MACHINE_FILE`, else `%APPDATA%\Kordrun\machine.json` (Windows) or `$XDG_CONFIG_HOME/kordrun/machine.json` (Linux), strict JSON with `schema_version: 1`, kept outside repositories;
- `defaults`: caller values per `/machine/*` pointer. `defaultMachineLocal({ platform, env, home })` is still the legacy Dayflow default for the audit data directory; the runtime passes `machineDefaults(...)` instead, which applies the clarification C2 rule (legacy location while it exists, both is `ERR_KORDRUN_STORE_CONFLICT`, otherwise the Kordrun location). The collector directory has the same default rule; the Claude executable has no path default and no flag.

Precedence per value: flag, environment, file, default. Values must be absolute native paths for the loaded platform; `~` and variables are not expanded. `null`, non-strings, duplicate file pointers and malformed entries are errors. A file entry outside `/machine/` is `machine.layer-forbidden`; a project-config key in the machine file is also `machine.layer-forbidden`, and an unknown key is `machine.unknown-key`. Values from the default tier appear only in `resolution.sources`; `effective.machine` holds `<redacted>` values and the audit records labels with `evidence: null`. Under `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1` (either), defaults are ignored and the file counts only when `KORDRUN_MACHINE_FILE` names it.
```

**3c. "Consumed by the plugin runtime" (line 114).**

OLD: `The runtime passes the consuming repository's root (never the plugin directory) and `platformFromNode(process.platform)`. It passes no machine-local input, so `effective.machine` is null.`

NEW: `The runtime passes the consuming repository's root (never the plugin directory), `platformFromNode(process.platform)` and the machine-local input above, so `effective.machine` carries `<redacted>` values and `resolution.sources` the labels.`

**3d. Append after the `dispatch-profile` bullet (line 122).**

NEW:
```
- `override <task-dir> --input <file>` records a user-instruction override (see [contract section 4](WORKFLOW_CONFIG_CONTRACT.md#4-task-overrides-narrow-only)); `resume` and every other command re-apply recorded overrides and stop with `override-evidence-changed` if an instruction file changed. `resume` reports `overrides` (`applied` and `superseded`).
- `start-task.mjs` (the legacy CLI) calls the runtime start in a configured repository. `validate.mjs` exports `validatorProfiles(root)`: the loader's effective profiles for a configured root, otherwise the shared defaults; an invalid root configuration stops the CLI with a fixed first line.
- `ci-readiness` derives the workflow inventory from the files at the intended head (`tools/workflow/ci-inventory.mjs`); the bundle carries `decisions[]` only.
- Coverage (added): `tests/legacy-cli.test.mjs`, `tests/validator-profiles.test.mjs`, `tests/override-runtime.test.mjs`, `tests/ci-inventory.test.mjs`, `tests/machine-local.test.mjs`, `tests/rename-compat.test.mjs`, `tests/legacy-capture.test.mjs`, `tests/dayflow-equality.test.mjs`, `tests/dayflow-live.test.mjs` (opt-in, needs `KORDRUN_DAYFLOW_CHECKOUT`), `tests/step5-fixtures.mjs` (shared helpers).
```

**3e. Replace the whole "Not delivered" list (lines 141–149).**

NEW:
```
## Not delivered

- Executing configured commands: they are rendered for the agent's shell tool and never executed by the runtime.
- Changing the installed agent definitions from the configuration. `max_turns` cannot be sent as a parameter: the installed `maxTurns` is used only when it is no higher than the configured cap, otherwise the role is blocked, including when a task override lowers the cap (clarification C3). A full model ID or `inherit` works only when the installed definition declares it. The hypothetical Python CLI example (test-writer `max_turns: 40`, installed 60) would block that role; the example is unchanged. Turn counts and stop reasons are not carried by any hook.
- YAML parsing of workflow files. Inventory facts come from a scanner for a documented subset; other shapes need an audited decision.
- Migration of existing stores and the installed `dayflow-*` service: nothing is copied or moved, and the legacy store and the Dayflow collector stay in use (roadmap step 9). Installer automation and packaging of the machine-local file are in steps 7 to 9.
- Hosted Linux and Windows CI results and the live Dayflow and Claude observations of this change: they belong to the pull requests and the task audit.
- The Dayflow checkout checks (E-01 to E-10, V-07 against the live checkout) are opt-in tests; the active Dayflow file is on a separate Dayflow branch.
```

---

## 4. `docs/workflow-config/VALIDATION_CASES.md`

**4a. Section 7 intro (line 122).**

OLD:
```
The machine-local file's location and key names are deferred to packaging (F-03, F-05) and are not part of schema v1, so file-format cases (malformed file, tracked file, unknown key in the file) are out of scope until then.
```
NEW:
```
The machine-local file's location and format are defined for the step 5 closeout ([contract section 5](../WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer)); they are not part of schema v1. The file-format cases MF-01 to MF-08 below are in scope. Installer packaging of the file stays in roadmap steps 7 to 9 (F-03, F-05).

| ID | Input | Outcome | Must contain |
| --- | --- | --- | --- |
| MF-01 | no file, no variables, no flags | valid | `KORDRUN_MACHINE_FILE`, else `%APPDATA%\Kordrun\machine.json` or `$XDG_CONFIG_HOME/kordrun/machine.json`; an absent file is not an error |
| MF-02 | `{"schema_version":1, "audit_data_dir":"<abs>", ...}` | valid | keys map to `/machine/audit_data_dir`, `/machine/collector_install_dir`, `/machine/claude_executable`; label `machine-local-file` |
| MF-03 | missing or other `schema_version`; malformed JSON; not an object; not UTF-8; duplicate key; larger than 64 KiB; a link | error | `machine.malformed` or `machine.duplicate`; no values used |
| MF-04 | relative path, `~` or a non-string or `null` value | error | `machine.not-absolute` or `machine.malformed`; value not echoed |
| MF-05 | an unknown key; a project-config key (`ci`, `commands`, ...) | error | `machine.unknown-key`; `machine.layer-forbidden` |
| MF-06 | the file is inside a repository | error | `machine.file-in-repository` |
| MF-07 | `KORDRUN_*` and `DAYFLOW_*` both set (equal; different) | valid with warning; error | Kordrun label; `machine.env-conflict` naming variables only |
| MF-08 | `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1` | valid | defaults ignored; the file read only when explicitly located |
```

**4b. Statuses.** In section 7, M-01 to M-04 and O-01, O-02 and in section 8, T-02, T-05, T-07 to T-09, T-10 keep their text. Their `Status` cell `documented (needs step 5 loader)` is unchanged, because section 18 holds the coverage map.

**4c. Section 18.** Append before the `### Coverage by the startup and resume tests` heading is not needed; append a new subsection at the end of the file, replacing the final "Named deferrals" table (lines 374–384).

OLD (the deferral table rows that are now closed):
```
| C-12 serialization, V-07 equality, T-07 `requested_*`, A-04 `requested_*` and `observed_*`, A-07 for the remaining consumers | remaining consumer migration |
| T-08 task-end text | launcher migration |
| A-03 | machine-local inputs (none are passed; `effective.machine` is null) |
| M-01 to M-04 "old names read after rename" | the `DAYFLOW_*` rename (not done) |
| YAML workflow discovery (Q cases use a coordinator-supplied inventory) | not planned in this slice |
| E-01 to E-10 | Dayflow migration; needs the Dayflow repository |
```
NEW:
```
| C-12 serialization, T-07 `requested_*`, A-04 `requested_*` and `observed_*` | still covered only by fixtures of the dispatch path; live observation is in the task audit |
| YAML workflow discovery | not implemented; inventory facts are scanned from a documented subset and anything else needs an audited decision (step 5 closeout) |

The rows for V-07, A-03, A-07, T-08, M-01 to M-04 and E-01 to E-10 are now mapped in the closeout coverage below.
```

**4d. New subsection at the end of the file.**

NEW:
```
### Coverage by the step 5 closeout tests

Test titles carry the IDs. Fixture results run in `npm run check`; tests marked opt-in need `KORDRUN_DAYFLOW_CHECKOUT` and are skipped otherwise. This records coverage only and claims no CI result and no live Claude or Dayflow result. The live column is filled by the task audit, not by this document.

| Cases | Covered by | Fixture or live |
| --- | --- | --- |
| A-03, A-01 (machine labels) | `tests/machine-local.test.mjs` ML-13 (runtime evidence: labels, `<redacted>`, null evidence, no machine value in stdout, stderr or files), ML-14 (file, old-name and default labels; file inside repository refused) | Fixture |
| A-04 (`configured_*`) | RT-24 in `tests/config-runtime.test.mjs` and LCAP-01, LCAP-10 in `tests/legacy-capture.test.mjs` | Fixture; `requested_*`/`observed_*` remain dispatch-path fixtures |
| AT-09 | ML-05 (precedence matrix), ML-06 (loader input and labels), ML-10 (guard), MF-01 to MF-08 via ML-03, ML-04 | Fixture |
| M-01, M-02, M-03 (old names read after rename) | ML-05, ML-07, ML-08, ML-09, ML-15; RC-08 | Fixture |
| M-04 | not retested; observed-only behavior is unchanged (RT-24, dispatch-profile tests) | Fixture (existing) |
| AT-15, A-07 (legacy CLI, validator profiles) | `tests/legacy-cli.test.mjs` LC-01 to LC-06; `tests/validator-profiles.test.mjs` VP-01 to VP-10 | Fixture; live Dayflow CLI flow `[COORDINATOR FILLS]` |
| AT-06 (overrides; the launch-argument part is covered above) | `tests/override-runtime.test.mjs` OV-01 to OV-12 | Fixture |
| T-02, T-05, T-07, T-09, T-10, L-01, L-02, T-11 | OV-04 to OV-07 (T-11: evidence path and quote checks in OV-02, OV-03) | Fixture |
| T-08 (task end text) | OV-01, OV-16 to OV-19, OV-20 (skill stop line) | Fixture; live no-push proof `[COORDINATOR FILLS]` |
| Concurrency caps (X-07 at record time) | OV-13 to OV-15 | Fixture |
| C3 turn-cap blocking | OV-11, VP-05, VP-09 | Fixture |
| Q-01 to Q-11, AT-10 (derived inventory) | `tests/ci-inventory.test.mjs` CI-01 to CI-16, and `tests/ci-readiness.test.mjs` | Fixture; hosted PR head `[COORDINATOR FILLS]` |
| Rename: store discovery, conflict, split, collector, service identities | `tests/rename-compat.test.mjs` RC-01 to RC-14; ML-11, ML-12 | Fixture (no real scheduler, port or store) |
| Legacy-binding capture and parity | `tests/legacy-capture.test.mjs` LCAP-01 to LCAP-10 (fixture); LCAP-11 to LCAP-13 (parity with Dayflow's own hook and report, opt-in) | Fixture; opt-in |
| AT-03, V-07 (offline) | `tests/dayflow-equality.test.mjs` DE-01 to DE-04 | Fixture |
| V-07, E-03, E-04, E-05 to E-10 (checkout) | DE-L1 to DE-L4 (opt-in); E-01 to E-10 and read-only proof in `tests/dayflow-live.test.mjs` E-00 to E-11 (opt-in) | Live checkout read (opt-in) `[COORDINATOR FILLS]` |
| AT-14 (drift) | `tests/config-contract.test.mjs`; the test asserting no active `kordrun.config.json` here stays | Fixture |
| Windows and Linux; relocated artifact | `npm run check` locally on Windows and WSL; `tests/plugin.test.mjs`, `tests/package.test.mjs` | Local fixture; hosted `[COORDINATOR FILLS]` |

Deviations: a default-tier value is a `resolution.sources` label only, never an applied override (F-10). The cap diagnostics keep the section 18 wording. The ML-05 and ML-06 expectations were corrected in the tests (file-tier `claude_executable`; default is a source).
```

---

## 5. `docs/USER_WORKFLOWS.md`

**5a. Lines 149–158.**

OLD (lines 149–152):
```
- Not enforced or not migrated: concurrency and delivery mode; the runtime never executes a configured command. User-instruction
  overrides, machine-local inputs, the `.dayflow/agent-audit` store and `DAYFLOW_*` names, the legacy
  start-task CLI, validator profiles, YAML-based workflow discovery and any
  active Dayflow configuration remain unmigrated. Hosted CI results belong to the pull request.
```
NEW:
```
- Task overrides: record a user instruction that changes the task (a lower cap, a model or effort change, extra
  verification, or `local-commit` delivery) with `runtime override <task-dir> --input <file>`; the command checks
  the quote against the instruction file and every later command re-applies it. A lowered `max_turns` below the
  installed definition's cap blocks that role (the installed cap cannot be changed from the configuration). A
  local-commit task stops with "committed locally; CI not run; not ready" and never pushes or opens a PR.
- CI inventory: `runtime ci-readiness` derives the workflow files, names, applicability and literal matrix checks
  from `.github/workflows` at the head. Add `decisions[]` to the bundle only for facts it reports undeterminable;
  an undecided fact keeps readiness unverified, and a bundle with the old `workflow_inventory` is refused.
- Machine-local settings (audit data directory, collector directory, Claude executable): flag, then the
  `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME`, `KORDRUN_CLAUDE_EXECUTABLE` variables, then the old `DAYFLOW_*`
  names (`DAYFLOW_CLAUDE_BIN` for the executable), then the machine-local file, then the default. The file is
  `%APPDATA%\Kordrun\machine.json` on Windows and `$XDG_CONFIG_HOME/kordrun/machine.json` (or
  `~/.config/kordrun/machine.json`) on Linux, or the absolute path in `KORDRUN_MACHINE_FILE`. It is JSON,
  `{"schema_version": 1, "audit_data_dir": ..., "collector_install_dir": ..., "claude_executable": ...}`, with absolute
  paths, outside every repository, never committed. If only the legacy store exists it keeps being used; both stores
  is an error; a resolved store that differs from an existing legacy one is refused so capture cannot split.
  Nothing is copied or moved and no service is installed or upgraded.
- The legacy `start-task.mjs` hands a configured repository to the runtime start; without the file it is unchanged.
- Not enforced or not migrated: the runtime never executes a configured command; YAML parsing of workflow files
  (undeterminable facts need decisions); installer automation, collector install/update packaging and live service
  upgrade. A configured repository still needs its legacy `agent-audit.mjs` hooks removed before Kordrun starts a task
  there. After that, only sessions bound to a task are retained; unbound sessions are deleted as unknown within 24 hours
  (accepted in the step 5 closeout). Hosted CI results belong to the pull request.
```

**5b. Line 158.**

OLD: `- The full plugin/configuration migration and Dayflow pilot remain future roadmap acceptance.`

NEW: `- The Dayflow configuration lands through its own linked pull request after this runtime; the two-project pilot and the full plugin acceptance remain future roadmap acceptance (steps 6 and 10).`

**5c. Lines 190–192.**

OLD:
```
Projects still enabling legacy agent-audit.mjs hooks (including Dayflow) keep their existing workflow
until explicit migration. Kordrun refuses new task entry/binding there and suppresses its own hook
capture, preventing duplicate events. User-level discovery does not automatically migrate a project.
```
NEW:
```
Projects still enabling legacy agent-audit.mjs hooks keep their existing workflow until they remove them.
Kordrun refuses new task entry/binding there and suppresses its own hook capture, preventing duplicate events.
Dayflow's hooks are removed in its linked pull request. A task started by a legacy workflow and bound to a session
is captured by the Kordrun hook exactly as the legacy hook recorded it. User-level discovery does not automatically
migrate a project.
```

**5d. Line 170.**

OLD: `Global hooks write nothing for unbound or legacy Dayflow sessions.`

NEW: `Global hooks write nothing for unbound sessions or for projects that still enable the legacy hooks.`

---

## 6. `docs/AGENT_AUDIT.md`

Insert after line 101 (`session is registered when capture can read the store.`).

NEW:
```
### Kordrun names, legacy names and stores (step 5 closeout)

This guide describes the Dayflow-era implementation. The shared code now reads Kordrun names first and the old names second; nothing is renamed, copied or moved on disk.

- Variables: `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME`, `KORDRUN_CLAUDE_EXECUTABLE` before `DAYFLOW_AUDIT_HOME`, `DAYFLOW_COLLECTOR_HOME`, `DAYFLOW_CLAUDE_BIN`. Two names with different values are an error naming the variables, not their values. The tests use `KORDRUN_REQUIRE_OVERRIDES=1` or `DAYFLOW_REQUIRE_OVERRIDES=1`.
- Stores: the per-checkout store is `.dayflow/agent-audit` while it exists, else `.kordrun/agent-audit`; both is refused. The user store is the legacy `%LOCALAPPDATA%\Dayflow\agent-audit` (or `$XDG_DATA_HOME/dayflow/agent-audit`) while it exists, else `Kordrun`; both is refused. A resolved directory that differs from an existing legacy store (through `KORDRUN_AUDIT_HOME` or the machine-local file) is refused, so capture never splits. A coded failure stops the hook and writes nothing.
- Collector: `install` refuses when the data directory differs from the one the hooks resolve, when a store error exists, or when a legacy-named scheduled task exists. Health accepts the `kordrun-agent-audit` and the legacy `dayflow-agent-audit` identity. This change does not install, upgrade or replace a running service.
- Machine-local file: [contract section 5](WORKFLOW_CONFIG_CONTRACT.md#5-machine-local-layer).
- Retention: the plugin hook registers only sessions bound to a task, including a bound task of the legacy workflow. A Dayflow session that was never bound (an ordinary chat) is unknown after Dayflow's hook migration and is deleted within 24 hours with its token data, as in every other project. Existing history is unaffected. `collector.mjs register` still warns that Dayflow "does not run the Dayflow audit hook" because the collector is unchanged.
```

---

## 7. `docs/CI.md`

Append after line 26.

NEW:
```

## Workflow inventory for readiness

`runtime ci-readiness` derives the applicable workflows and their check names from `.github/workflows` at the intended head, with literal matrix expansion. This workflow's check names (`Workflow tooling checks (Linux)` and `(Windows)`) come from the literal job name with a literal matrix. Anything the scanner cannot determine (expression names, `if` conditions, dynamic matrices, `uses` jobs) needs an audited decision in the CI bundle; without it readiness stays unverified. Required contexts above are not changed by this.
```

---

## 8. `README.md`

**8a. Status paragraph (lines 6–15).** Replace from `**Status: user-level` to line 15.

NEW:
```
**Status: user-level task/bug/follow-up workflows, configuration loader and its consumers (task startup and resume, verification, delivery context, CI readiness, agent profiles, task overrides, the legacy start-task CLI and validator profiles), machine-local resolution and the Kordrun names with legacy-name compatibility implemented.** The loader API in
`tools/workflow/config-loader.mjs` loads, validates and resolves `kordrun.config.json` (see
[CONFIG_LOADER.md](docs/CONFIG_LOADER.md)). The plugin runtime consumes it for task startup and resume: a valid
file sets the remote, branches, task root and scratch directory, and each task keeps immutable
`config-resolution` audit records. For configured tasks the test, commit and CI skills also use the configuration: the runtime
renders the configured commands for the agent's own shell tool (it never executes them), checks verification evidence, supplies
the delivery remote, branches and slug, and evaluates exact-head CI readiness, deriving the workflow inventory from the workflow files. Dispatch also evaluates the configured agent profiles
(model alias and effort sent as parameters, installed `maxTurns` verified against the configured cap, unsatisfiable roles blocked); that path is covered by fixture tests only.
`runtime override` records explicit user-instruction overrides, including local-commit delivery. The machine-local
file, `KORDRUN_*` variables (with `DAYFLOW_*` fallback) and the store selection rules are in
[USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md). Behavior of the closeout is fixture-tested; live Dayflow and hosted CI results are in the
[roadmap checklist](docs/WORKFLOW_PLATFORM_ROADMAP.md). YAML-based workflow discovery, installer and collector installation/update packaging,
live service upgrade, permissions rollout, the second-project pilot and PostgreSQL remain unimplemented in their later roadmap stages.
```

**8b. Layout bullet (line 55–57).**

OLD:
```
- `tools/workflow/`: extracted Node tools and tests, retaining existing Dayflow defaults for now, plus the
  configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`)
  and `project-context.mjs`, its only runtime consumer.
```
NEW:
```
- `tools/workflow/`: extracted Node tools and tests; unconfigured projects keep the legacy defaults. Also the
  configuration loader (`config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`),
  `project-context.mjs` (runtime consumer), `machine-local.mjs` and `ci-inventory.mjs`.
```

**8c. Lines 48–50.** Append to the sentence ending `instead of falling back.`

NEW: ` A recorded override or machine-local setting is applied on every later command.`

---

## 9. `AGENTS.md` and `CLAUDE.md` (change together)

**9a. `AGENTS.md` lines 11–19.**

OLD:
```
before each kordrun: dispatch (fixture-tested only). The legacy start-task CLI, validator profiles, override recording and
the remaining plugin/service acceptance belong to later work. Do not describe inactive templates, unmigrated consumers or untested
platform support as operational.
```
NEW:
```
before each kordrun: dispatch (fixture-tested only). The legacy start-task CLI, validator profiles, user-instruction override
recording (`runtime override`), the machine-local file and the Kordrun names with `DAYFLOW_*` fallback are implemented with fixture
tests in the step 5 closeout. Live Dayflow and hosted CI results are recorded in the roadmap checklist and the task audit, never
assumed. The remaining plugin/service acceptance, installer packaging and live service upgrade belong to later work. Do not describe
inactive templates or untested platform support as operational.
```

**9b. `AGENTS.md` lines 49–55.**

OLD:
```
User-instruction overrides, machine-local inputs,
validator profiles and the legacy start-task CLI are not migrated. Configured profiles apply only through
dispatch-profile; max_turns cannot be sent, so an unsatisfiable configured profile blocks the role. This repository has no active
kordrun.config.json. Do not
activate the imported Dayflow templates or install/update collector services as a workflow side effect.
```
NEW:
```
Record explicit user-instruction overrides with `runtime override` (quote and instruction file required); a local-commit task
stops at "committed locally; CI not run; not ready". Machine-local values come from flag, KORDRUN_* then DAYFLOW_* variables, the
machine-local file, then the default; never commit them or write them into audit evidence. Old stores stay in use (never copy or
move one); two stores or a split is an error. Configured profiles apply only through
dispatch-profile; max_turns cannot be sent, so an unsatisfiable configured profile, including a lowered cap, blocks the role. This repository has no active
kordrun.config.json. Do not
activate the imported Dayflow templates or install/update collector services as a workflow side effect.
```

**9c. `CLAUDE.md`.** Replace the config-loader sentence.

OLD: `by the runtime's dispatch-profile command for\nkordrun: agent dispatches (fixture-tested only); other consumers are unmigrated.`

(The text spans lines; edit as one string: `by the runtime's dispatch-profile command for kordrun: agent dispatches (fixture-tested only); other consumers are unmigrated.` with the line breaks left as in the file.)

NEW: `by the runtime's dispatch-profile command for kordrun: agent dispatches (fixture-tested only), by task overrides (`runtime override`), the legacy start-task CLI and the validator profiles (fixture-tested), and by the machine-local resolver. Live Dayflow and hosted CI results are recorded in the roadmap checklist and task audit; installer packaging and live service upgrade are not delivered.`

---

## Statements I could not verify

- **No Dayflow PR and no Kordrun PR yet.** The PR numbers, the final Dayflow commit (`87b0818` was local and unpushed when I read the report), hosted CI results and the final head SHAs are placeholders.
- **Live results.** None of these has been observed: the Dayflow CLI flow, the real Gradle wrapper on PowerShell and Git Bash, the local-commit no-push proof, and the C4 Claude session including isolation and the one-plugin check. The checklist marks them `pending`.
- **Test IDs.**
  - I did not read the test bodies. The case-to-test mapping rests on test titles and the header comments I saw.
  - MF-01 to MF-08 are IDs I coined, mapped through ML-03, ML-04 and ML-10.
  - ML-01, ML-02, ML-16, LC-04b, OV-02, OV-03, RC-12 to RC-14 were not read beyond their titles.
- **M-04 and A-04.** No new test cites them. I mapped A-04 to RT-24 and LCAP-01/LCAP-10 as a best effort, and M-04 to "not retested".
- **AT-06.** I mapped the override part to OV-01 to OV-12. The old RT cases cover the launch-argument part.
- **Collector scheduled-task names.** I did not read the Kordrun names of the canonical scheduled tasks in `collector-windows.mjs`. I wrote only "Kordrun names" and that two legacy Dayflow names are refused. The `kordrun-agent-audit` service identity is from the B report.
- **Scanner subset.** The exact list of supported and unsupported workflow YAML forms (tabs, anchors, several documents, `exclude`, `fromJSON`) comes from the CI-04 and CI-06 test titles. Confirm it against `tools/workflow/ci-inventory.mjs` before merging the wording.
- **Override output fields.** `resolution_evidence`, `supersedes`, `warnings` and the exit codes are from the A reports and `plugin/docs/WORKFLOW.md`. I did not read `plugin-runtime.mjs` for them.
- **Bundle-error wording.** The `decision-unknown-fact` code and the "applicable" and "expected_checks" requirements come from the A report only.
- **Windows machine-file location.** `%APPDATA%\Kordrun\machine.json` is read from the code. I did not run it.
- **Test guard and loader labels.** The `KORDRUN_REQUIRE_OVERRIDES` behavior and the Kordrun env labels in the loader are read from the B report and `machine-local.mjs`. I did not read `config-loader.mjs`.
- **Example (k).** The note I added about `KORDRUN_AUDIT_HOME` follows the code, but the example's "audit" line still shows `env:DAYFLOW_AUDIT_HOME`. Adjust it if you want the example to show the Kordrun name.
- **Roadmap evidence figures.** The test counts and the fingerprint are copied from `evidence/002-j2-checks.md`. The J2 snapshot predates any later edit, so the coordinator should re-check them against the final head.
- **Dayflow repository.** I did not inspect it. The Dayflow statements (hooks removed, 15 docs, E-01 to E-10 values) come only from `agents/014-dayflow-implementer-result.md`.
- **Other docs.** I did not check `docs/EXTRACTION.md` and the Dayflow-era guides (`CLAUDE_WORKFLOW.md`, `WORKFLOW_EXECUTION.md`) for "not migrated" statements. They were outside the assignment.
- **`docs/CI.md`.** I found no inventory guidance there, so the new section is an addition rather than an edit.

Relevant files: `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md`, `WORKFLOW_CONFIG_CONTRACT.md`, `CONFIG_LOADER.md`, `workflow-config\VALIDATION_CASES.md`, `USER_WORKFLOWS.md`, `AGENT_AUDIT.md`, `CI.md`, `README.md`, `AGENTS.md` and `CLAUDE.md` (the last three are in the repository root).
