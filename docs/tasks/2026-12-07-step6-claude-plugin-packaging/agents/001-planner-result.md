<!-- Coordinator note: the planner's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" in transit; those escapes are restored. -->

# Draft plan for step 6: package the Claude workflows

This is a draft. Nothing was written to disk; I only read files.

I checked the coordinator's findings against the code and confirmed them. Lines below are in `scripts/plugin-package.mjs` unless another file is named:
- **No install by path.** `main` always rebuilds from the checkout (line 110).
- **Raw error on a foreign folder.** A folder without `kordrun-install.json` reaches `regularText`/`lstatSync` (line 80) and fails with a raw ENOENT that includes the absolute path. Corrupt metadata fails with a raw JSON error.

I also found these:
1. **Misleading symlink message.** `walk` reports "Plugin sources cannot be symlinks" even when it is checking an installed folder.
2. **Incomplete integrity check.** `verifyPlugin` checks file hashes only. It does not check that the files are on the allowlist, that `plugin.json` version equals `meta.version`, or that the version suffix matches `source_hash`. This matters once install by path exists, because a hand-edited artifact can carry extra files that its own metadata vouches for.
3. **Allowlist holes.** The regex (line 46) accepts dot-prefixed segments (`skills/.x.json`) and any `.json` under agents/skills/hooks/docs, such as `docs/credentials.json` or `docs/settings.local.json`. The test (line 47) only spot-checks and never compares the exact file set.
4. **Interrupted installs leave folders behind.** `.kordrun-install-<uuid>` stays in the config home and `.staging-<uuid>` in `dist/`. Neither blocks the next run, but nothing reports them and nothing documents recovery. Renames are atomic, so a target is never half-written.
5. **Upgrade refusal says too little.** The "different version" message gives neither version and no recovery steps.
6. **Install output is thin.** It has no `source_hash` and no record of which config home was chosen (flag, environment variable or default).
7. **Digest ordering depends on the locale library.** It uses `localeCompare(…, 'en')` (line 59). This is low risk for ASCII names, but plain code-point order costs nothing. Any change to the plugin changes the digest anyway, so there is no compatibility cost.

## Goal
Deliver a checked, versioned and content-addressed Claude plugin:
- It can be installed at user scope by path.
- It is proven identical on Windows and Linux.
- Its real entry points are exercised in the terminal and in VS Code, with fixture, CLI, VS Code and hosted-CI evidence kept separate.
- Docs and the roadmap step 6 checklist are backed by that evidence.
- It is delivered as one PR with both required checks passing on the final head.

## Exclusions
- CLI and collector packaging (step 7), permission profiles (step 8), service install or upgrade (step 9).
- Automatic upgrade or rollback (manual boundary documented only).
- npm publishing (`private: true` stays).
- No change to the personal install (`~/.claude/skills/kordrun`, 0.2.0-dev.0.2c26b796b737), `~/.claude` settings, VS Code user settings, the collector, the real audit stores or the Dayflow repo.
- No activation of `templates/dayflow`.
- Acceptance tasks stay local: a local bare origin, and no `gh`.

## Acceptance criteria
Tags: fixture, local-host (Windows + WSL2 builds, no Claude), CLI-live, VS Code-live, hosted-CI.

- **AC-01 (fixture): exact artifact contents.** The file set equals a closed list:
  - all `plugin/` content: 6 skills, 7 agents, `hooks.json`, 4 docs, README
  - 18 runtime modules
  - defaults and schema
  - a minimal `package.json` with `private: true`
  - `plugin.json` versioned `<base>.<digest12>`
  - `kordrun-install.json`
- **AC-02 (fixture): exclusions.**
  - The build refuses any file outside the allowlist, including dot-segments, `settings*.json`, `.env*` and credential-like names.
  - No task audits, `.kordrun`, `.dayflow`, telemetry, `.tgz` or `kordrun.config.json` ship.
  - A content scan finds no secret patterns (`sk-ant-`, `ghp_`, `github_pat_`, `PRIVATE KEY`) and no absolute user-home paths.
- **AC-03 (fixture): self-contained.**
  - Every import in a shipped `.mjs` file is a `node:` builtin or a shipped relative file.
  - An artifact built from a temporary source copy, installed, then run after the copy is deleted works in a different repo (prepare, start, bind, hook, record, resume, report).
- **AC-04 (fixture): deterministic.** Repeated builds give the same digest. CRLF or BOM sources give the same digest. Ordering is code-point order (if G7 is adopted).
- **AC-05 (fixture): new `verify <dir>` command.**
  - It prints `{version, source_hash, file_count}`.
  - It refuses edited, missing, unowned or off-allowlist files.
  - It refuses inconsistent metadata (manifest version ≠ `meta.version`, or a suffix ≠ `source_hash[0:12]`).
- **AC-06 (fixture): `install --artifact <dir>`.** It installs a relocated prebuilt artifact without a rebuild or a source checkout. It verifies first. Its output includes `version`, `source_hash`, `unchanged` and `config_home_source`.
- **AC-07 (fixture): config home choice.**
  - Precedence is `--config-home` > `CLAUDE_CONFIG_DIR` > default `~/.claude`. The default is tested only in a child process with HOME and USERPROFILE redirected.
  - A relative or empty path is refused.
  - The target is `<home>/skills/kordrun`. Unrelated files are untouched.
- **AC-08 (fixture): idempotent.** Repeating an identical install returns `unchanged: true` and writes nothing (tree hash and mtimes unchanged).
- **AC-09 (fixture): refusals.** Each of these cases is refused with a distinct message:
  - edited content
  - extra file
  - missing file
  - foreign folder with no metadata
  - corrupt metadata
  - different version
  - link or junction target

  Each message names `skills/kordrun` relative to the config home, plus the installed and candidate versions when known, and points to the documented recovery. No absolute path is required. The existing folder is byte-identical afterwards.
- **AC-10 (fixture): interrupted install.** A leftover `.kordrun-install-*` folder does not block install. It is reported (stderr plus a `leftover_staging` field with names only) and never deleted. A leftover in `dist/` is ignored.
- **AC-11 (fixture): npm package unchanged in privacy.** `tests/package.test.mjs` passes and the package stays private.
- **AC-12 (local-host): cross-platform identity.**
  - The same commit, cloned fresh on Windows (`core.autocrlf=true`) and in WSL2 Ubuntu (`core.autocrlf=input`), gives the same `source_hash` and an identical file map.
  - The Windows-built artifact passes `verify` on Linux.
  - Node and Git versions are recorded.
- **AC-13 (hosted-CI):** "Workflow tooling checks (Linux)" and "(Windows)" pass on the final head. If Q2 is accepted, both logs also print the same `source_hash`.
- **AC-14 (CLI-live): user-scope discovery.**
  - The installer puts the candidate into `<T>/claude-home`, once via `--config-home` and once in a second home via `CLAUDE_CONFIG_DIR`.
  - `claude plugin list --json` and `claude plugin details kordrun@skills-dir` with that config dir show exactly one Kordrun, at the candidate version, with the task, bug and follow-up skills, the supporting skills, 7 agents and hooks.
- **AC-15 (CLI-live): terminal entry.**
  - The CLI version is recorded.
  - The stream-json init event shows exactly one Kordrun plugin, loaded from the installed candidate bytes.
  - A fresh `/kordrun:bug` plus a multiline request, pasted as one message in the unconfigured project, starts the task (`bug/` branch, `docs/tasks`) and binds it.
  - `task.json` `runtime_artifact.source_hash` equals the candidate digest, not `2c26…`.
- **AC-16 (CLI-live and VS Code-live): project guidance comes from the consuming repo.** A sentinel instruction in each disposable project's CLAUDE.md is followed. The configured project's settings (`tasks.root`, prefixes, default branch) are applied, with config-resolution evidence.
- **AC-17 (CLI-live): one real agent dispatch.**
  - One small Agent call to a `kordrun:` role.
  - SubagentStart and SubagentStop are captured for the bound session in the project-local store.
  - The hook `agent_id` equals the recorded result `runtime_id`.
- **AC-18 (CLI-live): interruption and fresh-session recovery.**
  - The run is ended after the dispatch.
  - A fresh session resumes from the audit in the correct checkout and branch.
  - Earlier records stay byte-identical.
  - The worker is recorded as a replacement with a reason, or as actually reused if that proves possible.
- **AC-19 (CLI-live): same-session follow-up.** `/kordrun:follow-up <task>` plus a request in the same session (resumed by id) records F001 as `continued` and resumes the actual worker by its known runtime id. If that is impossible, it records a replacement honestly.
- **AC-20 (CLI-live and VS Code-live): isolation.** Before/after hashes show these unchanged:
  - the personal install tree
  - `~/.claude/settings.json`
  - VS Code user settings
  - the real audit stores (no events received)

  The remote refs of the local bare origin are the only push target. There are no `gh` calls.
- **AC-21 (VS Code-live, pending until observed):**
  - In an isolated VS Code instance, the extension version is recorded.
  - Exactly one Kordrun plugin loads (`kordrun@skills-dir` from `<T>/claude-home`).
  - A fresh `/kordrun:task` plus a multiline request in the configured project produces startup, config-resolution and bind with the VS Code session id, plus one bound hook event for that session.
- **AC-22 (docs review):** USER_WORKFLOWS covers install, install by path, verify, upgrade boundary, recovery and supported versions. The roadmap has the step 6 checklist with evidence links. README is current. AGENTS.md and CLAUDE.md are updated together if their status sentences change.
- **AC-23 (audit):** numbered final outcome, hashed. Evidence for each AC is kept by tag.

## Code map
- `scripts/plugin-package.mjs`: build, verify, install and CLI. The only code that changes.
- `tools/workflow/plugin-runtime.mjs:160`: reads `kordrun-install.json` into `runtime_artifact`. Read-only here.
- `plugin/**`: packaged content. No code change planned. `plugin/README.md` is packaged, so editing it changes the digest.
- `tests/plugin.test.mjs`, `tests/package.test.mjs`, `package.json` (test list, `plugin:*` scripts), `.github/workflows/workflow-tools.yml` (only if Q2), and `.gitignore` (already ignores `dist/`).

## Gaps and the smallest safe fix for each
- **G1 Install by path.** Add `install --artifact <dir>`. Without it, keep build-then-install.
- **G2 Integrity.** Add `verify <dir>`. Make `verifyPlugin` also enforce the artifact allowlist, the manifest/metadata version match and the suffix/hash match.
- **G3 Clear refusals.** Use typed messages. Wrap ENOENT and JSON errors. Use a context-specific symlink message. Include versions. Show paths relative to the config home.
- **G4 Interrupted installs.** Report leftover staging folders, never remove them, and document manual removal. Document that an edited `dist/claude-plugin/<digest>` can be deleted and rebuilt.
- **G5 Allowlist.** Reject dot-prefixed segments and a denylist (`settings*.json`, `.env*`, `*credential*`, `*.key`, `*.pem`). Add the exact-set test.
- **G6 Output.** Add `source_hash` and `config_home_source` to install output, and `leftover_staging` when present.
- **G7 (recommended): digest ordering.** Use plain code-point order instead of locale order.
- **Upgrade boundary (docs only):**
  1. `claude plugin disable kordrun@skills-dir`
  2. Move the old folder out of `skills/` (to `<config-home>/kordrun-previous/<version>`), keeping it
  3. Install
  4. Verify
  5. Roll back by reversing the move

## Ownership (no overlapping files)
- **Implementer:** `scripts/plugin-package.mjs`, plus `package.json` (add the `plugin:verify` script and the new test file to the `test` list). Also `.github/workflows/workflow-tools.yml` if Q2 is accepted; check names must not change.
- **Test-writer:** new `tests/plugin-install.test.mjs` for AC-01 to AC-10. Small edits to `tests/plugin.test.mjs` only if a message regex changes.
- **Docs-updater, two passes:**
  - Pass 1, before the plugin is frozen: `plugin/README.md`.
  - Pass 2, after live runs: `docs/USER_WORKFLOWS.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `README.md`, and AGENTS.md/CLAUDE.md only for status accuracy.
- **Coordinator:** task audit, evidence and live acceptance.
- **Freeze rule:** once the candidate is built, nothing under `plugin/` or the runtime changes. If it does, rebuild and repeat AC-12, AC-14 and AC-15 on the new candidate.

## Live acceptance scenario
`<T>` is a disposable temporary folder.

**Preparation**
- Build the candidate once. Copy it to `<T>/candidate/<digest>` and run `verify`.
- Make two disposable checkouts, each with a local bare origin and a sentinel CLAUDE.md:
  - **P-unconf:** no config file.
  - **P-conf:** a committed `kordrun.config.json` with a non-default `tasks.root`, branch prefixes and `default_branch: trunk`.
- Run `install --artifact` into `<T>/claude-home`.
- Environment for all runs:
  - telemetry off
  - `KORDRUN_AUDIT_HOME` and `KORDRUN_COLLECTOR_HOME` pointed into `<T>`
  - `gh` denied
  - push allowed only to the local bare origin
  - delivery is local-commit through a recorded `runtime override`
- Hash the personal install, `~/.claude/settings.json` and the VS Code user settings first.

**Terminal: P-unconf, `/kordrun:bug`** (AC-14, 15, 16, 17, 18, 19)
- **Discovery:** run `CLAUDE_CONFIG_DIR=<T>/claude-home claude plugin list --json` and `plugin details`. This needs no sign-in, but that is unverified.
- **Invocation:** use the step 5 method:
  - default-home sign-in
  - a session `--settings` file that disables `kordrun@skills-dir`
  - `--plugin-dir <T>/claude-home/skills/kordrun` (the exact installed bytes)
  - `-p --output-format stream-json --verbose`

  Note that this shows up as `kordrun@inline`.
- **Run sequence:**
  1. S1, a fresh session: `/kordrun:bug` plus the multiline request, then start, bind and one small dispatch.
  2. End S1 after the dispatch result.
  3. S2, a fresh session: resume the task. This should record a replacement, then reach the local commit.
  4. In S2 (`--resume <S2>`): `/kordrun:follow-up docs/tasks/<id>` with a small correction. This should be continued, with the actual worker resumed.
- **Optional:** after the owner's VS Code sign-in, rerun the S1 entry with `CLAUDE_CONFIG_DIR=<T>/claude-home` to show the true `kordrun@skills-dir` path.

**VS Code: P-conf, `/kordrun:task`** (AC-16, 20, 21)
- The coordinator writes `<T>/vscode/User/settings.json` with `claudeCode.environmentVariables` set to `CLAUDE_CONFIG_DIR=<T>/claude-home` plus the isolation variables. This is a disposable user-data folder, not the owner's settings.
- It also starts the window with the same environment: `code --user-data-dir <T>/vscode --new-window <P-conf>`. Extensions are shared and read-only.
- Optionally, it adds disposable allow rules in `<T>/claude-home/settings.json` to cut down prompts.
- The request in `<T>/vscode-prompt.md` asks the workflow to start, bind, run the planner and stop after the draft plan.

**The one owner action (exact text):** "In the new VS Code window titled `<P-conf>`, open Claude Code, sign in if asked, start a new conversation, paste the whole of `<T>/vscode-prompt.md` as one message, and approve the tool prompts except any push or `gh`. Look for a reply that names `<tasks.root>/<date>-vscode-entry` on a `<configured-prefix>` branch and says the session is bound. Then reply 'VS Code done' or paste what it showed."

AC-21 stays pending until the coordinator sees the task folder, config-resolution, bind and the hook event.

**Fallback:** if the extension ignores both the inherited environment and the disposable setting, AC-21 stays pending, with the blocker and the observed plugin list recorded. Owner settings are never touched.

**Cleanup:** run `claude auth logout` with `CLAUDE_CONFIG_DIR=<T>/claude-home`, delete `<T>`, then re-hash for AC-20. Credentials and absolute paths never enter the evidence.

## Windows/Linux identity check
1. Build the candidate commit natively on Windows and in WSL2 Ubuntu (Node 22 via mise), each from a fresh clone.
2. Compare the `verify` output and the full `files` map.
3. Copy the Windows artifact into WSL and run `verify` and `install --artifact --config-home <T>` there.
4. Run `npm run check` on both hosts.

## Verification commands
- Scoped: `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs` and `npm run test:package`.
- Full, on stable content: `npm run check` on Windows and WSL2.
- Artifact: `node scripts/plugin-package.mjs build`, then `node scripts/plugin-package.mjs verify <dir>`, then `node scripts/plugin-package.mjs install --artifact <dir> --config-home <T>/claude-home`.
- Live versions: `claude --version` and `code --list-extensions --show-versions` (`anthropic.claude-code`).
- PR: required checks on the final head.

## Step 6 roadmap checklist rows
1. Artifact contents and exclusions (AC-01, 02)
2. Self-contained installed runtime (AC-03)
3. Determinism and Windows/Linux identity (AC-04, 12, 13)
4. Verify and install by path (AC-05, 06)
5. Config home choice, idempotence, refusals and recovery (AC-07 to 10)
6. npm stays private (AC-11)
7. User-scope discovery, one plugin per client (AC-14, 21)
8. Terminal entry, bind and real dispatch with hook capture (AC-15, 17)
9. Project config and guidance from the consuming repo (AC-16)
10. Interruption recovery and same-session follow-up (AC-18, 19)
11. VS Code entry (AC-21, may stay pending)
12. Isolation of personal state (AC-20)
13. Docs, upgrade boundary and supported versions (AC-22)
14. Hosted CI on the final head (AC-13)

## Open uncertainties
None of these were tested:
- Whether `claude plugin list` works with a config dir that is not signed in.
- Whether the VS Code extension honours an inherited `CLAUDE_CONFIG_DIR`, or `claudeCode.environmentVariables` from a disposable user-data folder.
- Whether `-p --resume` lets the coordinator message an agent from an earlier process.
- Why delegation was refused in step 5 (most likely session tool permissions).

## Questions for the owner
- **Q1, VS Code route.** Sign in once inside the disposable `<T>/claude-home` through an isolated VS Code instance configured by its own disposable settings, then log out and delete it afterwards. **Recommended: yes.** The alternative is leaving AC-21 pending.
- **Q2, CI identity step.** Add a step to `workflow-tools.yml` that prints the plugin `source_hash` on both hosted jobs, without renaming the checks. **Recommended: yes.** The alternative is local WSL/Windows evidence only.
- **Q3, session-only tool allowances.** Allow CLI flags and the disposable `<T>/claude-home/settings.json` to permit Agent, `node` and `git` in the disposable runs, so that a real dispatch can be seen. Owner settings stay untouched, and `gh` and non-local pushes stay denied. **Recommended: yes.**
