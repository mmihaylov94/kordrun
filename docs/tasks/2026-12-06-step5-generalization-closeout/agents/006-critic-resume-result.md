Actual result of D006 (W-critic resume), as returned in the completion notification. The harness noted
that it neutralized control tags (`<` shown as an entity in places); content is otherwise as returned.
Usage reported: 41 tool uses, 389659 ms (cumulative for the agent).

---

The plan has two blockers. Both are in how the Dayflow live runs are isolated, and either one can put test data into the real audit store or change the real Dayflow repository. I also found nine major and eight minor issues. These findings come from the brief's documents, the Kordrun code (`plugin-runtime.mjs`, `agent-audit.mjs`, `collector.mjs`, `claude-settings.mjs`), the contract's sections 4, 5, 13 and 15, and read-only reads in the Dayflow PR worktree. I ran nothing and changed no files. Items I could not check are marked unverified.

## Blockers

**B1. Setting only `KORDRUN_AUDIT_HOME` does not isolate the live runs (004:79-81).**
- **Old plugin and Dayflow tools use the real store.** The installed user-level Kordrun plugin and Dayflow's own tools only read `DAYFLOW_AUDIT_HOME`. Without it they fall back to the real `%LOCALAPPDATA%\Dayflow\agent-audit` (kordrun `agent-audit.mjs:331-339`, dayflow `agent-audit.mjs:324-333`). If both plugins load in the C4 session, which 004:81 admits is unverified, the old plugin's bind and hook would register the throwaway worktree and session in the real store (`plugin-runtime.mjs:426-442`, `:478-482`).
- **Token telemetry goes to the live collector.** Telemetry setup writes `OTEL_*` keys into the user-level `~/.claude/settings.json` (`claude-settings.mjs:1,13`). If that is in place on this machine (unverified), the live Claude session sends token telemetry to the live collector on port 4320 (`collector.mjs:28`), whatever `KORDRUN_AUDIT_HOME` says.
- **The conflict rule can stop the run.** If Claude's settings also inject `DAYFLOW_AUDIT_HOME` (setup sets it: `collector-lifecycle.test.mjs:85,92`), the new conflict rule turns a temporary `KORDRUN_AUDIT_HOME` into `machine.env-conflict`.
- **Fix:**
  - Set `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` to the same temporary directory, and set both `*_REQUIRE_OVERRIDES=1`.
  - For the C4 session, set `CLAUDE_CODE_ENABLE_TELEMETRY=0` and clear the `OTEL_*` variables.
  - Before the session, record only the key names in the settings `env` block, and confirm that exactly one `kordrun` plugin is loaded (disable the installed one, or use an isolated config directory).
  - If isolation cannot be shown, do not run the live session and list it as a remaining gate.
  - Whether a settings `env` value overrides the process environment is unverified, so the check must look at what actually happened, not assume.

**B2. The "disposable worktree" shares its git directory with the real Dayflow checkout.**
- `dayflow-kordrun-config/.git:1` points at `C:/Users/mmiha/Programming/Dayflow/.git/worktrees/...`, so any new worktree from it does the same.
- `startPortable` runs `git fetch --prune <remote>` and `git remote set-head --auto` (`plugin-runtime.mjs:166-167`). It also creates a task branch and temporary validation worktrees, and in unconfigured mode it can append to the shared `info/exclude` (`:135-145`). All of these change the real repository's refs and admin entries.
- The default base `origin/main` has no `kordrun.config.json`, so start is refused with "base removes kordrun.config.json" (`:174-179`). The plan never says which `--base` to use.
- **Fix:**
  - Run the CLI flow and the Claude session in a fresh standalone clone in a temporary directory, with a `pre-push` hook that exits 1.
  - Keep the real GitHub fetch and push URLs, because the U-2 remote URL rule (contract §15:332) needs them for `delivery-context`.
  - Pass `--base <PR commit>` explicitly, and delete the clone afterwards.
  - Remove the linked-task `start` step (004:73-76), as the coordinator already decided.

## Major

**M1. How the hook finds the project store is not settled, and it conflicts with the rule that the hook never runs the loader.**
- The new canonical store is `<tasks.scratch_dir>/agent-audit` (004:45). The hook never loads configuration (`plugin-runtime.mjs:16-18`, `:444`), yet it reads bindings before it knows the task (`:455`).
- `agent-audit.mjs` hardcodes `STORE` (`:13`, `:189-204`), and its functions take no store directory. Those functions belong to workstream B; workstream A calls them.
- The check "under the resolved tasks root" for legacy bindings (004:70) has the same problem.
- **Fix:** before dispatch, add a store-directory parameter to `bindTask`, `readBindings`, `writeEvent` and `readEvents`. Choose and write down how the hook gets the directory: a fixed set of candidate locations with refusal when two exist, a strict cheap read of `tasks.scratch_dir`, or a pointer file written by `prepare`/`bind`.

**M2. On a store conflict the hook silently writes to the checkout store.**
- `plugin-runtime.mjs:479` is `try { target = existingStore(); } catch { target = null; }`, and `:483` then calls `writeEvent(root, event)`.
- So when `userStoreDir` throws the new `ERR_KORDRUN_STORE_CONFLICT` or `machine.env-conflict`, the event lands in the checkout store. That contradicts 004:50, which says the hook only writes its stderr line.
- **Fix:** let those coded errors propagate inside `captureHook` so nothing is written. Test it in `rename-compat` or `legacy-capture`.

**M3. A machine-local file or `KORDRUN_AUDIT_HOME` can split capture away from the live collector.**
- The C2 rule only covers the default tier (004:37-43). The live collector and Dayflow's tools only see `DAYFLOW_AUDIT_HOME` or the legacy default.
- If `machine.json` or `KORDRUN_AUDIT_HOME` points somewhere else while the legacy store exists, Kordrun's bind, hook and report use one store and the collector writes tokens to another.
- The collector's hook-directory mismatch logic (`collector.mjs:571-577`, `:642-643`, `:757-758`) knows only the `DAYFLOW_*` names.
- **Fix:** refuse when the resolved audit directory differs from what the legacy resolution would choose while the legacy store exists. Name the sources, never the values. Extend the collector's mismatch check, and add tests.

**M4. Plugin capture of legacy `/dayflow-*` tasks does not match the legacy hook.**
- **No capture before bind.** The legacy hook records every event without needing a binding (dayflow `agent-audit.mjs:366-375`). Kordrun records nothing until a binding exists (`plugin-runtime.mjs:454-456`). Events before `bind` are lost: the skill binds only after initialization (dayflow `.claude/skills/dayflow-task/SKILL.md:46-47`), and a resumed conversation captures nothing until it rebinds.
- **Configured values would be wrongly blanked.** 004:70 says `configured_*` stays null for `dayflow-*` agent types. But `normalizeHook` already fills these from `.claude/agents/<type>.md` (`agent-audit.mjs:63-73`, `:118`), and Dayflow expects them (dayflow `agent-audit.test.mjs:104`, `audit-report.mjs:121`). Forcing null would be a regression.
- **The hook would throw for legacy tasks.** `captureHook` calls `taskAt`, and `readTask` throws for any task without the runtime marker (`:459`, `:64`). That needs changing too.
- **Fix:** add a parity test that feeds the same payloads to the Dayflow legacy hook and to the plugin hook. Assert identical events apart from IDs and timestamps, and an identical Dayflow `audit-report` for a legacy task. Take the pre-bind capture loss to the user as a material behaviour change, or document it as a gap.

**M5. The tested candidate drifts from the final PR head.**
- Docs run after J2 (004:99, 004:116), but the docs-updater also owns "remaining plugin docs", which ship in the artifact. Review repairs and AGENTS.md or README edits also move the head.
- So the archive used for the Dayflow live runs is not "the exact Kordrun candidate" the request asks for.
- **Fix:** freeze `plugin/**` before J2. At the final head, re-pack and compare hashes per packaged file. Re-run the Dayflow CLI flow if any packaged file changed.

**M6. "Local-only delivery does not push or open a PR" is checked against the wrong actor.**
- The runtime never pushes; the agent following the commit skill does. Fixture tests plus "no `child_process`" (004:22) cannot show that the agent doesn't push.
- **Fix:** add a `local-commit` override to the live CLI flow, and ideally to the C4 session. Capture `git ls-remote` before and after, plus `gh pr list --head <branch>`. Also assert that the commit and CI skill text stops at "committed locally; CI not run; not ready".

**M7. Ownership gaps and overlaps.**
- **No owner:** `plugin/hooks/hooks.json`, the plugin manifest and the package or pack tests.
- **Skills not covered:** the `bug` and `test` skills need the override step (the start summary says to record overrides, 003:83), but workstream A owns only `task`, `commit` and `ci`.
- **Tests the rename breaks:** `tests/plugin.test.mjs` and `config-runtime` belong to A, but B's rename changes values they assert, such as `store_dir` at `plugin-runtime.mjs:147`.
- **Loader edits:** if the override work needs loader changes (the quote check, `task-overrides` in `changedSources`), they would land in `config-loader.mjs`, which belongs to B.
- **Unfixed interfaces for the test writer:** the test writer starts in parallel against unfixed exit codes, diagnostic codes, the configured start-task output and the `validate.mjs` command-line behaviour.
- **Fix:** assign each of these files, give J1 explicit ownership of shared test updates, and pin those interfaces before dispatch, or start the test writer after stubs exist.

**M8. Running `report` over historical audits (004:25) may write into them.**
- `report` appears to write an export into the task directory (the "no report was written" wording at `plugin-runtime.mjs:497`; unverified). If so, running it over `docs/tasks/*` rewrites historical files, which CLAUDE.md forbids.
- **Fix:** run it in a temporary clone and compare `report_id` there.

**M9. The CI inventory gap closes only partly.**
- Both projects' required tooling checks use matrix names, so they always need audited decisions (004:148).
- Dayflow's matrix labels are literal (`workflow-tools.yml:20,27,29` per the survey). A literal-list matrix expansion with no `exclude`, no `fromJSON` and no `${{ }}` in labels is safely derivable.
- **Fix:** add that expansion, or take "matrix names stay decision-based" to the user as an exact remaining gate before closing the item.

## Minor

1. **Test guard:** `KORDRUN_REQUIRE_OVERRIDES` and `DAYFLOW_REQUIRE_OVERRIDES` must combine as OR, never by precedence or conflict error (003:119). Today the guard is read at `agent-audit.mjs:333`, `collector.mjs:577,881` and `collector-windows.mjs:169`.
2. **Contract amendments:** a new `KORDRUN_CLAUDE_EXECUTABLE` contradicts §15:306 ("no flag, variable"), and §15:344 (A-03 deferred) also changes. Add both to the amendment list (004:136). `DAYFLOW_CLAUDE_BIN` (`collector-lifecycle.test.mjs:716`) is one more legacy name to map.
3. **Install refusal:** check legacy names through `candidateTaskNames` (`collector-windows.mjs:129`) with an injected exec only. No real `schtasks` call in tests.
4. **Dayflow audit deviation:** with the linked record rejected, the Dayflow PR body and the closeout must state the deviation from Dayflow `AGENTS.md:33`. Keep the empty `docs/tasks` diff check (003:155).
5. **Override feedback:** `runtime override` should report which roles a lowered `max_turns` would block (rule C3) when it records the override, rather than leaving the user to find out at dispatch.
6. **Legacy-hook detection edge case (unverified):** `hasLegacyHooks` checks the git top level of `payload.cwd` (`plugin-runtime.mjs:101-108`, `:542`), while Claude reads settings from the directory it was launched in. A session started in a checkout with legacy hooks that moves into a migrated worktree would be captured twice. Test or document it.
7. **"Apply on startup":** there are no user overrides at start (003:83). The acceptance check should be: record the override after start, dispatch-profile reflects it before the first dispatch, and resume in a new session re-applies it. The recorder's new concurrency check must apply only to new events, never to replay of historical records.
8. **Validator profile drift:** Dayflow's `validate.mjs:10-15` keeps hardcoded profiles alongside the active config until step 10. Add a cheap Dayflow-side equality test, or state the duplication explicitly in the checklist.

The plan files I critiqued are in `c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/agents/` (`003-planner-resume-result.md` and `004-planner-finalize-result.md`).
