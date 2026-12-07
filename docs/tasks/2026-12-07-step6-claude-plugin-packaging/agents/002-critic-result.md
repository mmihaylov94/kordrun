<!-- Coordinator note: the plan critic's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" in transit; those escapes are restored. -->

# Critique of the step 6 plan (`agents/001-planner-result.md`, plan.md rev 1)

I found 2 blockers, 10 major findings and 9 minor ones. This was a read-only review and I changed no files. "Plan" line numbers refer to `agents/001-planner-result.md`.

## Blockers

**B1. The VS Code fallback only notices a failure after the session has already run against your personal home.**
- **Evidence:**
  - Plan:187 says that if the extension ignores the inherited environment and the throwaway setting, "AC-21 stays pending".
  - The planner brief (`001-planner-prompt.md`:29-30) notes that `claudeCode.environmentVariables` is a machine-scoped setting.
  - Your user settings carry 13 `OTEL_*` exporter keys (step 5 evidence 005:8-9).
  - `bind` registers with an existing collector store (`USER_WORKFLOWS.md`:199).
- **Why it matters:** if `CLAUDE_CONFIG_DIR` does not reach the extension, then `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME` and telemetry-off don't reach it either. Your signed-in `~/.claude` would load the personal `kordrun@skills-dir` (2c26…). The session would bind into the real store, and telemetry could reach the real collector. "Pending" is recorded only after that has happened, which breaks AC-20 and your Q1 and Q3 conditions.
- **Correction:**
  - Put a stop condition into the owner action: "If Claude Code does not ask you to sign in, do not paste; reply 'no sign-in prompt'."
  - Start `vscode-prompt.md` with a guard: before startup, run one command that checks `CLAUDE_CONFIG_DIR` and `KORDRUN_AUDIT_HOME` against their expected values, and stop if they differ.
  - The coordinator confirms that new files appear under `<T>/claude-home` (`.claude.json`, `projects/<P-conf>`) before trusting the run.
  - Add to AC-20: no new transcript for P-conf under `~/.claude/projects`, and no new session ID in the real store.

**B2. The plan has no independent code review, and its freeze rule is too narrow to protect the one-time owner action.**
- **Evidence:**
  - Ownership (plan:135-141) names only an implementer, a test-writer, a docs-updater and the coordinator.
  - The request (`prompts/001.md`:22) requires an independent review, with blockers resolved in this run.
  - The freeze rule (plan:142) re-runs only AC-12, AC-14 and AC-15 after a change.
- **Why it matters:** a review blocker found after the live runs would invalidate AC-16 to AC-21, including your VS Code action. Also, the digest depends on more than `plugin/` and the runtime:
  - `package.json` `version` (plugin-package.mjs:56-58)
  - the two asset files (:15)
  - the digest and manifest serialization in `scripts/plugin-package.mjs` itself (:59-62)
  - Separately, installer logic affects the AC-14 install step without changing the digest.
- **Correction:**
  - Schedule a `kordrun:code-reviewer` pass over `scripts/plugin-package.mjs`, `plugin/README.md`, the tests and the CI step before freezing.
  - Freeze the candidate as a recorded commit.
  - Widen the freeze scope to those inputs.
  - State that any change to packaged content or the installer after the freeze re-runs AC-12 and AC-14 to AC-21, including a new owner action, or is deferred.

## Major

**M1. `verify` and `unchanged` trust metadata that vouches for itself, so "content-addressed" is not proven.**
- **Evidence:**
  - The digest is taken over the original `plugin.json` text before the version is rewritten (plugin-package.mjs:59-62), so it cannot be recomputed from the artifact.
  - `verifyPlugin` only checks files against `meta.files` (:80-84).
  - Install reports `unchanged` on `source_hash` equality alone (:97).
  - G2 and AC-05 add allowlist and version-to-suffix checks, but no recomputation.
- **Why it matters:** an installed copy edited together with its `kordrun-install.json` reports `unchanged: true`. A crafted artifact passes `verify`.
- **Correction:**
  - Serialize the manifest canonically, with the base version, before computing the digest.
  - Have `verify` recompute the digest and compare it with `source_hash`.
  - Base `unchanged` on the recomputed digest plus a full file-map match.
  - Add a fixture: edit a file, fix up its hash in `meta.files`, and expect a refusal.

**M2. The terminal never runs the user-scope install, and the configured project has no terminal live evidence.**
- **Evidence:**
  - Terminal runs use `--plugin-dir` and show up as `kordrun@inline` (plan:166-169).
  - The `kordrun@skills-dir` rerun is "Optional" (plan:175).
  - AC-16 is tagged CLI-live, but the terminal only runs P-unconf (plan:161).
  - The request (lines 11 and 15) asks that one user-level installation serve both kinds of project.
- **Why it matters:** if AC-21 stays pending, no live configured-project run exists at all.
- **Correction:**
  - After your sign-in, which writes credentials into `<T>/claude-home`, make one terminal run mandatory with `CLAUDE_CONFIG_DIR=<T>/claude-home`. `init.plugins` must show exactly one `kordrun@skills-dir` at the candidate version.
  - In the same home, add a short start and bind in P-conf. This needs no new owner action.
  - Label the `--plugin-dir` runs in the evidence as "installed bytes, inline loader".

**M3. The default-home terminal route is not isolated.**
- **Evidence:**
  - Step 5's probe found "Found 10 plugins (9 enabled, 1 disabled)" (evidence 005:22). Your other 9 plugins, with their hooks and skills, load in every acceptance session.
  - These runs also write transcripts to `~/.claude/projects/<encoded T path>` and update `~/.claude.json`.
  - AC-20 (plan:100-104) hashes only `settings.json` and the personal install.
- **Correction:**
  - In the session `--settings`, disable every enabled plugin (from `claude plugin list --json`), or use `--setting-sources` if `claude --help` lists it.
  - Require `init.plugins` to contain only `kordrun@inline`.
  - In AC-20, state what the default-home runs do write and leave it in place, rather than claiming full isolation.

**M4. The extensions folder shared with the isolated VS Code instance is not read-only.**
- **Evidence:** plan:179 says "Extensions are shared and read-only."
- **Why it matters:** a fresh user-data folder runs with auto-update on. It can update `anthropic.claude-code` or other extensions in your shared `~/.vscode/extensions`, including mid-run, and rewrite `extensions.json`.
- **Correction:**
  - In `<T>/vscode/User/settings.json`, set `extensions.autoUpdate: false`, `extensions.autoCheckUpdates: false`, `update.mode: "none"` and `telemetry.telemetryLevel: "off"`.
  - Hash `~/.vscode/extensions/extensions.json` and the extension folder list in AC-20.
  - Record the extension version before and after.

**M5. Cleanup is likely to fail on Windows, and the obvious workaround is dangerous.**
- **Evidence:** plan:189 ("run `claude auth logout` …, delete `<T>`").
- **Why it matters:** the isolated window and its `claude` process lock files under `<T>`. Killing by process name would also kill your VS Code, and possibly the coordinator's host.
- **Correction:**
  - Add "close the isolated window" to the owner action, or stop only processes whose command line contains `--user-data-dir <T>/vscode`, plus their children.
  - Then log out, then delete with a path-containment guard like plugin.test.mjs:21-22.

**M6. The "interruption" is a clean session end, and S2's scope is larger than requested.**
- **Evidence:**
  - Plan:172 ends S1 "after the dispatch result".
  - Plan:173 has S2 "reach the local commit", which in a bug workflow means diagnosis, fix, tests and review dispatches. The request (line 16) asks for a small scenario through startup and binding.
  - The recorder requires active workers to be joined before a replacement or follow-up (task-record.mjs:287, 309). Valid result outcomes are completed, partial, failed and cancelled (:203).
- **Correction:**
  - Interrupt S1 by stopping its `claude -p` PID after the D001 dispatch record appears and before its result.
  - S2 then reconciles D001 (`cancelled` or `partial`), records a replacement, handles any stale lock, and keeps earlier records byte-identical.
  - Cap S2 at resume, reconcile, one replacement result and a checkpoint, unless a commit is specifically needed.

**M7. P-conf needs a pre-flight check before the one-time owner action.**
- **Evidence:**
  - Plan:151 says only "a committed `kordrun.config.json`".
  - Step 5 sessions were refused because the base lacked the config file: "removes kordrun.config.json" (evidence 014:17).
  - A configured `scratch_dir` must already be ignored (`USER_WORKFLOWS.md`:178).
- **Correction:**
  - Commit and push the config and `.gitignore` to the bare origin's `trunk`, then run `remote set-head --auto`.
  - Run the installed runtime's `prepare` and `start` in a throwaway clone of P-conf with the live environment, and confirm success before handing over the action.

**M8. Environment hygiene for test and live child processes.**
- **Evidence:**
  - The AC-07 default-home tests run the CLI without `--config-home`.
  - plugin.test.mjs:17 clears the audit and machine variables, but not `CLAUDE_CONFIG_DIR`.
  - AGENTS.md:29-30 forbids real user state in package tests.
- **Why it matters:** an inherited `CLAUDE_CONFIG_DIR` would install into a real home. Separately, live `claude` and `code` children inherit the coordinator's Claude and VS Code variables, such as `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT`, `VSCODE_*` and `ELECTRON_RUN_AS_NODE`. I can't confirm from the repository how these behave, but they can attach children to your IDE window or break the launch.
- **Correction:**
  - The new test file clears `CLAUDE_CONFIG_DIR` and passes explicit `HOME`, `USERPROFILE` and environment to every child.
  - Live runs use a cleaned environment and record only the variable names.

**M9. AC-21's "exactly one Kordrun plugin" and the VS Code origin of the session can't be observed as written.**
- **Evidence:** plan:108-110. There is no `init` event in VS Code, and the owner's paraphrase is not evidence.
- **Correction:** define the evidence as:
  - the session transcript under `<T>/claude-home/projects/<P-conf>/`, giving the session ID, the sentinel token and the tool calls
  - `task.json` `runtime_artifact.source_hash` equal to the candidate digest
  - exactly one `SubagentStart` per `agent_id`, since a duplicate plugin would fire hooks twice
  - `<T>/claude-home/skills` holding only the candidate
  - no terminal run touching P-conf in that home before this evidence is captured
  
  Label the one-plugin conclusion as inferred, unless you also check `/plugin` as part of the action.

**M10. Terminal entry is a `-p` argument, not a paste.**
- **Evidence:** AC-15 (plan:87) says "pasted as one message", but the route is `-p --output-format stream-json` (plan:167). The request (line 16) asks to record which entry points were actually exercised.
- **Correction:** label it "CLI print mode (prompt argument)". Record an interactive terminal paste of `/kordrun:bug` as not exercised unless it is driven through a pseudo-terminal.

## Minor

1. **The CRLF claim in AC-12 is empty.** `.gitattributes` has `* text=auto eol=lf`, so an `autocrlf=true` clone still checks out LF, and the hosted Windows job also sets `autocrlf false` (workflow-tools.yml:42). Either drop the claim, or force CRLF through `.git/info/attributes` (`* text eol=crlf`) and re-check out. Credit CRLF/BOM tolerance to the fixture.
2. **The build reads the filesystem, not git.** `walk()` ships untracked files under `plugin/` that match the allowlist (plugin-package.mjs:18-29, 45-46).
   - Build the candidate from a fresh clone of the recorded, pushed commit (plan:148 does not say which tree).
   - Have AC-12 compare against that candidate digest, not only Windows against WSL.
3. **AC-13 should compare against the candidate.** Compare both CI logs' `source_hash` with the frozen candidate digest and report it in the PR, not in the committed snapshot (CLAUDE.md rule). Drop "If Q2 is accepted".
4. **AC-06 "without a source checkout" needs to be observable.** The installer is not in the artifact. Test by copying `scripts/plugin-package.mjs` alone into a temporary folder with no `plugin/` next to it, and document that install and verify run from a checkout or the private archive.
5. **A dangling link or junction at `skills/kordrun` skips the refusal branch.** `existsSync` returns false for it (:95), so the code reaches `renameSync` with a raw error and leaves staging behind. Use `lstat`, and add this case to AC-09. Also check the format of versions read from untrusted metadata before echoing them in messages.
6. **AC-19 needs observable checks.** After `--resume`, record that the `init` session ID equals S2. Record that the resumed run's hook `agent_id` equals the earlier `runtime_id`. The recorder can't tell the difference itself: `runtime_session_id` is null for dispatches outside a follow-up, so `continued` is accepted on the coordinator's word alone (task-record.mjs:314, 333).
7. **The AC-03 import scan must handle these forms:**
   - multi-line imports (plugin-runtime.mjs:12-15)
   - dynamic imports (:20, :560-567; start-task.mjs:290-294)
   - `new URL(…, import.meta.url)` asset reads (config-loader.mjs:233)
8. **Small clarifications:**
   - AC-17's "project-local store" holds only if no store layout is created at `<T>/audit`; step 5 created one and events went to the user store (evidence 013:9). Say which.
   - The `local-commit` override needs its quote in the pasted request.
   - AC-20 should assert that the bare origin's refs are unchanged, since nothing should push.
   - The owner action should mention the workspace-trust prompt. It should expect "a folder under `<tasks.root>/` on a `<prefix>` branch" rather than a guessed slug.
   - Use a short `<T>` path to avoid Windows path-length limits under `<T>/claude-home/projects/<encoded path>`.
   - List the redacted evidence copied into the audit before `<T>` is deleted.
9. **Ownership and docs:**
   - `tests/package.test.mjs` runs `build` from the packed copy (:56-61) but has no owner; assign it to the test-writer.
   - The supported-version notes should say that live Claude acceptance ran on Windows only, while Linux has identity, fixture and hosted-CI evidence.
   - Record the extension's bundled CLI version separately from the terminal CLI version.
   - Add a readiness rule: the PR stays draft while any step 6 check, including AC-21, is still pending.

## Uncertainties

- From the repository alone, I could not confirm whether `--setting-sources` exists in 2.1.337.
- I also could not confirm whether `-p --resume` keeps the same session ID, or how the extension treats an inherited `CLAUDE_CONFIG_DIR`.
- The corrections above turn each of these into a check that is observed and recorded, rather than assumed.

Files referenced:
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\agents\001-planner-result.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\plan.md`
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\plugin.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\package.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\.gitattributes`
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\evidence\005-c4-plugin-load-probe.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\evidence\013-c4-live-sessions-s4.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-06-step5-generalization-closeout\evidence\014-c4-live-sessions-final.md`
