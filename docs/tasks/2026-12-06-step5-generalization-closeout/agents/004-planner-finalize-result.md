Actual result of D004 (W-planner finalize), as returned in the completion notification. The harness
noted that it neutralized control tags (`<` shown as an entity in places); content is otherwise as
returned. Usage reported: 8 tool uses, 166436 ms.

---

# Final plan: step 5 generalization closeout (task 2026-12-06-step5-generalization-closeout)

This is the draft from `agents/003-planner-resume-result.md` with only the changes listed here. It is settled by:
- your answers C1–C4 (`clarifications.md`);
- the coordinator defaults: Q5(a), so the legacy start-task CLI hands off to runtime start in a configured repository, and the machine-local file as in design (d);
- the Dayflow survey (`agents/002-dayflow-survey-result.md`);
- a check of `plugin/hooks/hooks.json` and the validator fixture in Dayflow's `workflow.test.mjs` (lines 271–290).

Draft sections 2 (goal and exclusions), 3(a)–(d) and 3(f) are unchanged unless noted.

## 1. Closeout checklist (updated rows; other rows as in the draft)

| # | Item | Implementation | Acceptance check | F/L |
|---|---|---|---|---|
| 1 | Legacy start-task CLI | WS-A. In a configured repository it hands off to `startPortable` (Q5(a)). The unconfigured path is byte-identical to today | `tests/legacy-cli.test.mjs`; `tools/workflow/workflow.test.mjs` passes unchanged (A-07, AT-15) | F |
| 4 | Local-only delivery | WS-A, as in the draft | Fixture tests, plus a static check that no `child_process` is used in the new code | F |
| 7 | PR #9 behaviour; a lowered `max_turns` blocks the role (C3) | No change to `dispatch-profile.mjs`. The docs say lowering a cap only works when the installed definition is at or below it | Existing profile tests unchanged. New: a user-instruction `max_turns` below the installed value gives `blocked`; a model alias override is sent while `configured_*` stays unchanged | F |
| 8 | CI inventory | WS-A `ci-inventory.mjs` | Fixture tests use Dayflow's real workflow shapes. `android-ci.yml` (literal "Android checks", `pull_request` to `[main]`, no path filters) is fully derived. The `workflow-tools.yml` matrix name needs an audited decision. Live: `ci-readiness` on both final PR heads | F + L |
| 11/12 | Rename and store selection (C2) | WS-B, design (e) below | `tests/rename-compat.test.mjs`: the legacy store wins, both present is refused, nothing is copied, the variable conflict names only the variables, install is refused while the legacy service exists, nothing is spawned. Read-only `report` over the historical `docs/tasks/*` keeps the same `report_id` | F + L (read-only) |
| 14 | E-01..E-10 | WS-D | The survey found every case passes. The opt-in `tests/dayflow-live.test.mjs` (`KORDRUN_DAYFLOW_CHECKOUT`) runs against the PR worktree and re-checks the ROADMAP doc and the `android-build` description | L |
| 17 | C-15, the real `gradlew.bat` | WS-D | Rendered `android-host-tests` lines run through PowerShell and Git Bash on Windows (Java and the Android SDK are present). Linux Gradle is hosted CI only, because WSL has no Java | L (Windows); hosted (Linux) |
| 19 | Active Dayflow config plus hook migration (C1) | WS-D, design (g) below | Dayflow `validate.mjs` and `workflow.test.mjs` pass on Windows and WSL. The candidate runtime starts and binds in Dayflow (no refusal). The plugin hook captures into `.dayflow/agent-audit`. Hosted checks: Android plus tooling on Linux and Windows | F + L |
| 19b | Capture continuity for in-flight legacy `/dayflow-*` tasks | WS-A: `captureHook` accepts genuine legacy bindings (design g) | `tests/legacy-capture.test.mjs`: one event per hook, with legacy hooks present or absent. The suppression rule still applies | F |
| 20 | Relocated artifact plus live Claude (C4) | Integration | CLI flow from the extracted archive on a throwaway Dayflow worktree. Then one short `/kordrun:task` session with `--plugin-dir <temp>`: startup, resume and one `dispatch-profile` check. Session ID and record hashes go into the Kordrun evidence | L (live Claude) |
| 24 | Linux coverage | Integration | Local WSL Ubuntu with Node 22.23.5 through mise: `npm run check` on a WSL-side clone of the snapshot commit (fixture, local Linux). Hosted Linux and Windows on the PR head | F + L |

## 3. Design deltas

### (e) Store selection (C2)
- **Variables.** `KORDRUN_*` is read before `DAYFLOW_*`. If both are set and point to the same path: the `KORDRUN` label is used, with a warning. If they differ: the error `machine.env-conflict` names the variables only.
- **User store default tier:**

  | Stores present | Result |
  |---|---|
  | Legacy only (`%LOCALAPPDATA%\Dayflow\agent-audit`, `$XDG_DATA_HOME/dayflow/agent-audit`) | Use the legacy store, labelled `default`, with the note `legacy location` |
  | Both legacy and Kordrun | Refuse with `ERR_KORDRUN_STORE_CONFLICT` ("two audit stores; migrate explicitly in step 9") |
  | Neither | Use the Kordrun default |

- **Project store.** The canonical location is `<tasks.scratch_dir>/agent-audit` in a configured repository, otherwise `.kordrun/agent-audit`. The legacy location is `.dayflow/agent-audit`.
  - Canonical equal to legacy (Dayflow): one store.
  - Only legacy exists: use legacy.
  - Both exist: refuse.
  - Neither exists: use canonical.
- **Where the refusal appears.** `bind`, start/resume summaries and `report` refuse. The hook writes only its existing stderr line (`plugin-runtime.mjs:543`).
- **Nothing moves.** Nothing is copied or moved, and no service is started, stopped or installed. The live collector keeps its legacy names. Collector health detection accepts both identities.

### (g) Dayflow migration (C1)

**Dayflow PR files** (worktree `c:/Users/mmiha/Programming/dayflow-kordrun-config`, branch `feat/2026-12-06-kordrun-config` from `2885467`):

| File | Change |
|---|---|
| `kordrun.config.json` (new) | The example plus the survey's required deltas: root `$schema` `docs/workflow-config/project-config.v1.schema.json` and an active `$comment`; the `android-build` description; `docs/ROADMAP.md` in `docs[]`. Coordinator default: also add `docs/DATA_MODEL.md` and `docs/ARCHITECTURE.md` (evidence: AGENTS.md:29). Skip the optional device-test command. The Kordrun example stays byte-identical, because a provenance test pins it |
| `.claude/settings.json` | Becomes `{"autoMemoryEnabled": false}` with no `hooks` |
| `tools/workflow/validate.mjs` (settings rule, about :59-78) | Require `autoMemoryEnabled: false`. Reject any `hooks` key, and any reference to `agent-audit.mjs`, as "legacy hooks; Dayflow captures through the user-level Kordrun plugin". All other checks unchanged |
| `tools/workflow/workflow.test.mjs` | The validator fixture (:271-290) copies `.claude` and still expects `[]`. Add a case: reintroducing the legacy hooks fails |
| `agent-audit.test.mjs` | Change only if it asserts the settings content (unverified) |
| `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/CLAUDE_WORKFLOW.md`, `docs/AGENT_AUDIT.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md` | New full workflows use `/kordrun:task` and `/kordrun:bug` (user-level plugin). `/dayflow-*` and `tools/workflow/start-task.mjs` stay only to finish historical in-flight tasks. Correct the statements the survey found would become false (README:35,47; roadmap :4; contract copy :17,255,261 as a status note only) |
| `docs/tasks/**` | No historical file changes. One new linked task record (below) |

**The `/dayflow-*` workflow after hook removal.**
- Code is unchanged. Dayflow's `start-task.mjs` still launches `/dayflow-task`, and its `bind` still writes `.dayflow/agent-audit/bindings`.
- Only capture moves. The Kordrun plugin hook fires in every project because it is installed at user level.
- Kordrun's `captureHook` currently drops non-runtime tasks (`plugin-runtime.mjs:458`). WS-A changes it to accept a genuine binding whose `task.json` lacks `runtime` when the task is under the resolved tasks root. It writes the event through the same `normalizeHook`/`writeEvent` path the legacy hook used (same store format, per the survey). `configured_*` is left null for `dayflow-*` agent types.
- Checkouts that still have legacy hooks (old branches, including the in-progress main checkout until it rebases) keep the existing suppression (`:101-112`, `:456`), so capture never happens twice.

**Linked Dayflow task record (coordinator default).** Dayflow AGENTS.md:33 requires a task audit, while you asked for one audit.
- After the migration commit, the candidate runtime runs `start kordrun-config --branch feat/2026-12-06-kordrun-config` on the PR branch. That branch has the config and no hooks.
- This creates `docs/tasks/2026-12-06-kordrun-config/` with a `config-resolution`, the prompt, and a link to the Kordrun audit. The final outcome is recorded with the Kordrun runtime.
- The detailed audit stays in Kordrun. The owner may veto this and accept the AGENTS.md:33 deviation instead.

**Isolation for the live runs.**
- Every CLI and live Claude run sets `KORDRUN_AUDIT_HOME` to a temporary directory, so test data never reaches the real store or the collector.
- They run in a separate disposable worktree from the PR commit, removed afterwards, never pushed.
- In the C4 session, the user-level installed Kordrun plugin and `--plugin-dir` share the same plugin name; Claude's behaviour then is unverified. The session checks the temporary store for duplicate hook events and records what it finds. If both plugins load, it disables the installed plugin for that session where supported.

**Merge order and reinstall:**
1. Merge Kordrun PR.
2. You update the user-level Kordrun plugin from merged `main`, following `docs/USER_WORKFLOWS.md` (exact commands unverified).
3. Optional: a smoke `/kordrun:task` in Dayflow.
4. Merge Dayflow PR.

The Dayflow PR body states this order and links the Kordrun PR. It stays draft until the Kordrun PR is ready.

## 4. Workstreams, ownership and interfaces

| WS | Role | Exclusive files |
|---|---|---|
| A | implementer 1 | `start-task.mjs`, `validate.mjs`, `task-record.mjs`, `project-context.mjs`, `plugin-runtime.mjs` (single owner, including `captureHook`), `delivery.mjs`, `ci-readiness.mjs`, new `ci-inventory.mjs`, `verification.mjs`, the existing runtime/plugin/verification/delivery/ci tests, plugin skills `task`/`commit`/`ci`, `plugin/docs/{WORKFLOW,AUDIT}.md` |
| B | implementer 2 | new `machine-local.mjs`, `config-loader.mjs`, `agent-audit.mjs`, `audit-store.mjs`, `audit-report.mjs`, `collector.mjs`, `collector-windows.mjs`, `claude-settings.mjs` (if needed), their tests and `tests/config-loader.test.mjs`, `package.json` and the pack inclusion list |
| T | test-writer | new `tests/{legacy-cli,validator-profiles,override-runtime,ci-inventory,machine-local,rename-compat,legacy-capture,dayflow-equality,dayflow-live}.test.mjs` and new fixture files |
| D | implementer slot freed by B (the 2-implementer cap holds) | Dayflow worktree only (the table above) |
| Docs | docs-updater after J2 | `docs/**`, README, AGENTS.md and CLAUDE.md together, remaining plugin docs |

**Interfaces, fixed before dispatch:**
- `resolveMachineLocal({flags, env, platform, home, fileLocation}) → {values, sources, diagnostics, warnings}`
- `userStoreDir(env, opts) → path|null`, throwing `ERR_KORDRUN_STORE_CONFLICT` or `machine.env-conflict`
- `projectStoreDir(root, {scratchDir}) → {dir, label: 'canonical'|'legacy'}`, throwing on conflict
- `taskOverrides(root, taskPath, task)`
- the `task-override` record `{type, override_id, pointer, value, source:'user-instruction', evidence_path, quote_sha256, supersedes}`, plus the `config-resolution` phase `override` with `changed_sources:['task-overrides']`
- `delivery-context` in local-commit mode: `{delivery_mode:'local-commit', argv:{}}`
- `ci-inventory` facts `{file, name, triggers, jobs[], undeterminable[]}`, with bundle `decisions[]`

**Sequencing:**
1. A, B and T in parallel.
2. When B is done, D starts the Dayflow edits (which do not depend on Kordrun code). J1: A wires in B's interfaces.
3. J2: one stable snapshot with one check runner.
4. D's live runs use the J2 archive hash.
5. Review, at most 2 repair rounds. Any runtime repair re-runs J2 and D's live runs.
6. Docs.
7. Final checks, both PRs, CI, outcome.

## 5. Verification plan

| Scope | Command / check | Label |
|---|---|---|
| A, B scoped | `node --test` on the files each owns; the collector runs under the `KORDRUN_REQUIRE_OVERRIDES=1` guard | F |
| J2 Windows | `npm run check`, `npm run pack:local` and archive hash, extract to a temp directory, package/relocated test, runtime smoke from the extracted directory | F |
| J2 Linux, local | `wsl -d Ubuntu -- bash -lc 'mise exec node@22.23.5 -- npm run check'` on a WSL-side clone of the snapshot commit. Shell probes skip where no shell exists | F (local Linux) |
| Dayflow tooling | `node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/collector.test.mjs` and `node tools/workflow/validate.mjs`, on Windows and on WSL | F |
| Dayflow CLI flow | Relocated runtime with a temporary audit home: start, resume, `verify context/select`, Gradle via PowerShell and Git Bash, `verify check`, `delivery-context`, `report`; evidence scanned for absolute paths and machine values | L (live CLI) |
| Dayflow live Claude (C4) | One `/kordrun:task` session: startup, resume, `dispatch-profile` for planner; session ID, records, duplicate-event check | L (live Claude) |
| E-xx | `KORDRUN_DAYFLOW_CHECKOUT=<worktree> node --test tests/dayflow-live.test.mjs` | L |
| Hosted | Kordrun: Linux and Windows tooling. Dayflow: "Android checks" plus "Workflow tooling checks (Linux)" and "(Windows)", all on each final head, then `ci-readiness` | L |

## 7. Remaining risks and contract amendments

**Contract amendments:**
- §4: overrides are recorded by `runtime override`, with a `quote` check.
- §5 and example (k): the machine-local file, `KORDRUN_*` names and labels, the conflict rule, store selection.
- §9 and §15:333: inventory is derived from the files, and decisions are needed only where facts cannot be determined.
- §13: progress and closure.
- §15 new decisions: concurrency enforcement in the recorder, local-commit output, legacy-binding capture, C3 wording.
- VALIDATION_CASES §7: file-format cases come into scope. M-01 labels change. §18 coverage updates.

**Risks:**
- **C1 widens scope into step 10:** the Dayflow hook migration happens now. The duplicate-file cleanup and the second project stay in step 10.
- **Legacy `/dayflow-*` capture continuity is fixture-tested only.** In-flight legacy sessions lose capture if the Kordrun plugin is not installed or is out of date. The reinstall step is mandatory before merging the Dayflow PR.
- **Duplicate plugin load in the C4 session is unverified.** It is checked and recorded, not assumed.
- **Linux Gradle through the rendered line is not run locally.** Dayflow's hosted Android CI is the Linux evidence; this is a stated remaining gate.
- **Rename service identity and install refusal are fixture-tested only.** Live upgrade is step 9.
- **Tooling matrices stay decision-based.** Both projects' tooling workflows use matrix names, so they need audited decisions in the CI inventory.
- **The Dayflow linked task record is a coordinator default** and may need your confirmation against the one-audit request.
- **`observed_*` and the model-parameter override** get only the single C4 sample, with the isolated store and no collector telemetry. Token figures stay "unavailable".
- **Hosted CI results belong to the PRs**, not to the committed snapshot.

Files referenced:
- `c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/{clarifications.md, agents/002-dayflow-survey-result.md, agents/004-planner-finalize-prompt.md}`
- `c:/Users/mmiha/Programming/kordrun/plugin/hooks/hooks.json`
- `c:/Users/mmiha/Programming/kordrun/tools/workflow/plugin-runtime.mjs` (:101-112, :451-485)
- `c:/Users/mmiha/Programming/dayflow-kordrun-config/tools/workflow/workflow.test.mjs` (:271-290)
