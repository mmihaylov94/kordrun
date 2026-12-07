<!-- Coordinator note: the resumed planner's final report as returned, unchanged except that the harness had escaped "<" as "&lt;" and ">" quotes as "&gt;" in transit; those escapes are restored. -->

# Plan revision 2: changes from the draft

This lists only what changes from the draft (`agents/001-planner-result.md`), following the critic's findings and your dispositions in `decisions.md`. I worked read-only. Parts not mentioned here stay as drafted.

**One disposition doesn't fit P-unconf: please confirm.** M6 says S2 "records the worker's replacement as dispatch-profile decides". But `dispatch-profile` applies only to configured tasks (`USER_WORKFLOWS.md` "Agent profiles (configured tasks)"; `plugin/docs/FOLLOW_UP.md` line 45), and S1/S2 run in the unconfigured P-unconf. My recommendation:
- S2 records a plain replacement with the reason "original agent not reachable from a fresh parent session".
- The task stays unconfigured (P-unconf).
- If you want live evidence of a profile-driven replacement, that has to happen in P-conf. That would make the scenario longer, which the request asked to avoid.

## 1. Changed and new acceptance criteria

- **AC-02:** dot-prefixed path segments are refused. Two kinds of names are refused at build and in `verify`:
  - basenames matching `settings(.local)?.json`, `.env*`, `*credential*`, `*secret*`, `*.key` or `*.pem` (case-insensitive)
  - anything that doesn't match the strict per-segment pattern
- **AC-03 (m7):** the import scan covers static and multi-line imports, `import(...)`, and `new URL(<literal>, import.meta.url)`.
  - Each reference resolves to `node:*` or to a shipped file.
  - A dynamic specifier that isn't a literal is listed and must be justified in the test.
- **AC-04:** ordering by code point is settled. Reordering the entries of the input Map gives the same digest.
- **AC-05 (M1):** `verify` recomputes the canonical digest (section 3) and compares it with `source_hash`. A fixture that edits a file and patches its hash in `meta.files` must be refused with `identity-mismatch`.
- **AC-06 (m4):** the test copies `scripts/plugin-package.mjs` alone into an empty temp folder (no `plugin/`) and runs `verify` and `install --artifact` from there. The docs say install and verify run from a checkout or from the private archive.
- **AC-07 (M8):** the new test file deletes `CLAUDE_CONFIG_DIR` and the machine-local variables at load time. Every child gets an explicit minimal environment (`PATH`, `SystemRoot`, `ComSpec`, `PATHEXT`, `TEMP`, `TMP`, `HOME=<tmp>`, `USERPROFILE=<tmp>`).
- **AC-08 (M1):** `unchanged: true` only when all of these hold:
  - the target's recomputed digest equals its own `source_hash`
  - that hash equals the candidate's
  - the `files` maps are deeply equal

  An installed copy edited together with its `kordrun-install.json` is refused with `identity-mismatch`.
- **AC-09 (m5):** adds these cases:
  - a dangling link or junction at `skills/kordrun`, detected with `lstat`, refused as `link-target` with no staging left behind
  - a legacy `schema_version: 1` install (such as `2c26…`), refused as `different-version`
  - versions and names from metadata echoed only if they pass the sanitizers in section 3

  Every message uses the shape in section 3.
- **AC-12 (m1, m2):** the reference is the candidate built from a fresh clone of the pushed freeze commit. Comparisons:
  - Windows clone with CRLF forced through `.git/info/attributes` (`* text eol=crlf`) and a re-checkout
  - WSL2 fresh clone
  - for both: `source_hash` and `install_record_sha256` equal the candidate's
  - the Windows-built artifact passes `verify` in WSL, and `install --artifact --config-home <wsl-tmp>` succeeds there

  CRLF/BOM tolerance is credited to the fixture as well.
- **AC-13 (m3):** the CI step's line in both hosted logs carries the frozen candidate's `source_hash`. This is reported in the PR, not in the committed snapshot. The "If Q2" condition is removed.
- **AC-15 (M3, M10):** entry is labelled "CLI print mode (prompt argument)" and the evidence says "installed bytes, inline loader".
  - `init.plugins` contains exactly one Kordrun entry (`kordrun@inline`); everything else that loaded is listed.
  - An interactive terminal paste is recorded as not exercised.
- **AC-16 (M2):** the live terminal evidence for the configured project comes from AC-26. The live VS Code evidence comes from AC-21.
- **AC-17 (m8):** no store layout is created under `<T>/audit`. Capture is expected project-local in each checkout's store, and where events actually landed is recorded.
- **AC-18 (M6 modified):**
  - S1 is stopped by PID after the D002 dispatch record appears and before its result.
  - S2, a fresh session in the same checkout and branch, then:
    - reconciles D002 as `cancelled`, or `failed` if the evidence shows an error, with runtime ID null unless one was observed
    - reports any stale-lock takeover note
    - records D003 as a replacement with a reason, whose result runtime ID differs from R1
    - ends at a checkpoint

  Records 1..n from S1 keep identical bytes, checked by hash before and after. No commit and no full bug workflow.
- **AC-19 (m6):** the follow-up run's `init.session_id` equals S2. F001 starts with `context_mode: continued` and `session_id` S2. D004 is a `resume` with runtime ID R2. If the hook fires, its `agent_id` equals R2; if it doesn't, that is recorded as not observed. If reuse is impossible, a replacement with a reason is recorded instead. The recorder can't tell these apart itself.
- **AC-20 (B1, M3, M4, m8):** before and after the runs, record the tree hash of the personal install and the hashes of `~/.claude/settings.json`, VS Code user `settings.json`, `~/.vscode/extensions/extensions.json` and the extension folder list. Also record:
  - the `anthropic.claude-code` version before and after
  - the list of `~/.claude/projects` folders, which must gain no P-conf entry
  - the list of real-store session IDs (hashed), which must gain nothing
  - the bare origins' refs, which must be unchanged

  The writes the default-home runs do make are reported, not claimed isolated: a transcript under `~/.claude/projects/<encoded P-unconf path>` and a possibly updated `~/.claude.json`.
- **AC-21 (B1, M9):** the run counts only after the coordinator sees new files under `<T>/claude-home` (`.claude.json`, `projects/<P-conf-A>`). Evidence:
  - the transcript under `<T>/claude-home/projects/<P-conf-A>/` (session ID, sentinel, tool calls, the guard printing `OK`)
  - `task.json` `runtime_artifact.source_hash` equal to the candidate
  - exactly one `SubagentStart` per `agent_id`
  - `<T>/claude-home/skills` holding only `kordrun` at the candidate version
  - the output of a `claude plugin list --json` run inside the session

  "Exactly one plugin" is labelled inferred unless `/plugin` was observed.
- **AC-22 (m9):** the supported-version notes add three things:
  - live Claude acceptance ran on Windows only; Linux has identity, fixture and hosted-CI evidence
  - the terminal CLI version and the extension's bundled CLI version are recorded separately
  - install and verify run from a checkout or the private archive
- **AC-24 (new, B2):** an independent `kordrun:code-reviewer` reviews `scripts/plugin-package.mjs`, `plugin/README.md`, the three test files, `package.json` and the CI step in the stable verification wave, before the freeze. Blockers are resolved and closed by resuming the same reviewer.
- **AC-25 (new, B2, m2):** the freeze commit is recorded as a decision and pushed. The candidate is built from a fresh clone of that commit, and every live record names the candidate `source_hash`.
- **AC-26 (new, M2), CLI-live:** after the VS Code evidence is captured, one terminal run with `CLAUDE_CONFIG_DIR=<T>/claude-home` (no `--plugin-dir`) must show:
  - `init.plugins` with exactly one `kordrun@skills-dir` at the candidate version
  - in the P-conf-B clone: start, config-resolution, bind, and the sentinel honoured
- **AC-27 (new, m9):** the PR stays draft while any step 6 gate is pending, AC-21 included.
- **AC-28 (new, M7):** before the owner action:
  - P-conf has its config and `.gitignore` (which ignores `scratch_dir`) committed and pushed to the bare origin's `trunk`, followed by `remote set-head --auto`
  - the installed candidate runtime's `prepare` and `start` succeed in a throwaway clone (P-conf-pre) under the live environment
- **AC-29 (new, M5, m8):**
  - the redacted evidence listed in L14 is copied into the audit before cleanup
  - only processes whose command line contains the isolated `--user-data-dir` (and their children) are stopped
  - `claude auth logout` runs with the temporary home
  - `<T>` is deleted only behind a containment guard
  - `<T>` is short, and the longest path under `<T>/claude-home/projects/` is checked to be under 200 characters before any run

## 2. Ownership (no shared files)

- **Implementer:**
  - `scripts/plugin-package.mjs`
  - `package.json`: add `"plugin:verify": "node scripts/plugin-package.mjs verify"` and append `tests/plugin-install.test.mjs` to `test`
  - `.github/workflows/workflow-tools.yml`: one new step after `npm run check`, named `Build and verify the Claude plugin artifact`, which runs `build` then `verify <destination>` and prints exactly `Kordrun plugin artifact: version=<version> source_hash=<64hex>`. The job name and matrix labels stay unchanged.
- **Test-writer:**
  - `tests/plugin-install.test.mjs` (new): AC-01 to AC-10 and the M1 forgery fixtures
  - `tests/plugin.test.mjs`: only assertions affected by the new messages or return fields
  - `tests/package.test.mjs`: the packed copy's `build` output includes `source_hash` and `file_count`; `verify <destination>` from the packed copy succeeds
- Docs pass 1 (`plugin/README.md`) is finished before the review wave. Pass 2 is unchanged.

## 3. Settled interfaces

**Canonical digest**
- **Entries:** every allowlisted `plugin/` file, `tools/workflow/<18 runtime files>`, the 2 asset files, and the generated `package.json` (`{name, version, private: true}`, two-space JSON plus `\n`).
- **Text:** strict UTF-8 decode, a leading BOM removed, CRLF changed to LF.
- **`.claude-plugin/plugin.json`:** written as `JSON.stringify(JSON.parse(source), null, 2) + '\n'`, keeping key order and the base version.
- **Digest:** `sha256_hex(utf8(concat over names sorted by code point (a < b) of name + "\0" + text + "\0"))`.
- **Artifact manifest:** the same object with `version = base + "." + digest[0:12]`, serialized the same way.
- **Recompute:** take the artifact manifest and require the version to end in `"." + source_hash[0:12]`. Strip that suffix, re-serialize, and hash with every other file as stored. Every stored file must be UTF-8 with LF only and no BOM.

**`kordrun-install.json`:** `{owner: "kordrun", schema_version: 2, source_hash, version, files: {name: sha256(bytes)}}`.
- Schema 1 is recognized only as a legacy managed install, so it can be refused as `different-version`. It is never `unchanged` and never installable.
- `plugin-runtime.mjs:160` reads only `version` and `source_hash`, so it needs no change.

**Exported API**
- `buildPlugin({root, output})` returns `{destination, version, digest, source_hash, file_count}`. `digest` stays for compatibility and equals `source_hash`.
- `verifyPlugin(dir)` returns metadata plus `{file_count, install_record_sha256}`, or throws.
- `installPlugin(artifactDir, configHome, {configHomeSource})` returns the install output below.
- `canonicalDigest(map)`.
- `main(argv)`.

**Command line:** `node scripts/plugin-package.mjs <verb>`

| Verb | Standard output (one JSON line) |
| --- | --- |
| `build` | `{destination, version, digest, source_hash, file_count}` |
| `verify <dir>` | `{version, source_hash, file_count, install_record_sha256}` |
| `install [--artifact <dir>] [--config-home <abs>]` | `{target, version, source_hash, unchanged, config_home_source: "flag"\|"CLAUDE_CONFIG_DIR"\|"default", leftover_staging: [names]}` |

- Without `--artifact`, `install` builds from the checkout first, as today.
- `leftover_staging` is always present. Its names match `^\.kordrun-install-[0-9a-f-]{36}$` in the config home and are never deleted.
- Exit status is 0 on success and 1 on any error.

**Error shape:** one line on stderr, `kordrun-plugin: <reason>: <sentence>`. The thrown `Error` carries `reason`.
- **Reasons:** `usage`, `config-home-relative`, `unlisted-source`, `not-managed`, `metadata-invalid`, `missing-files`, `unowned-files`, `content-changed`, `identity-mismatch`, `different-version`, `link-target`, `artifact-invalid`.
- **Paths in messages:** relative only (`skills/kordrun` or artifact-relative names); never absolute.
- **Echoed versions:** only if they match `^[0-9A-Za-z.+-]{1,64}$`, otherwise `<invalid>`.
- **Echoed file names:** only if they match `^[A-Za-z0-9_./-]{1,200}$`, at most 5, then `(+N more)`.
- **`different-version`:** `installed <v>, candidate <v>; nothing changed. See docs/USER_WORKFLOWS.md "Upgrade and recovery".`
- **Leftover warning (stderr, exit 0):** `kordrun-plugin: warning: leftover staging folders in the Claude configuration directory: <names>; remove them manually once no install is running.`

## 4. Freeze rule (B2)

The order is:
1. implementation and tests
2. scoped tests
3. docs pass 1
4. stable wave: `npm run check` on Windows plus the code review, in parallel
5. fixes, then review closure
6. a recorded freeze commit, pushed, and a draft PR opened

The freeze covers:
- `plugin/**`
- the 18 runtime modules
- the 2 asset files
- `package.json` `version`
- `scripts/plugin-package.mjs`

After the freeze, any change in that scope means either re-running AC-12 and AC-14 to AC-21 plus AC-26, including a new owner action, or deferring the change as a recorded open item. Docs pass 2 is outside the scope. The final head's hosted `source_hash` must equal the candidate's (AC-13).

## 5. Live acceptance sequence, in execution order

- **L1 Candidate (AC-25):** clone the freeze commit fresh into `<T>/src`, build, copy to `<T>/candidate/<digest>`, run `verify`, and record `version`, `source_hash` and `install_record_sha256`.
- **L2 Identity (AC-12):** CRLF-forced Windows clone, WSL clone, and cross-verify.
- **L3 Baseline (AC-20, AC-29):** take the before-hashes and lists, and check path lengths.
- **L4 Projects:** P-unconf (sentinel CLAUDE.md). P-conf (config, `.gitignore`, sentinel, pushed to `trunk`, `set-head`) with clones P-conf-A (VS Code), P-conf-B (terminal) and P-conf-pre (preflight). The local-commit override quote goes in every pasted request.
- **L5 Install (AC-14):**
  - `install --artifact <T>/candidate/<digest> --config-home <T>/claude-home`, repeated once to show `unchanged`
  - a second home `<T>/claude-home-env` through `CLAUDE_CONFIG_DIR`
  - `claude plugin list --json` and `claude plugin details kordrun@skills-dir` for both homes
  - disposable `<T>/claude-home/settings.json` allow rules for Agent, `node` and `git`, with deny rules for `gh` and non-local pushes
- **L6 Preflight (AC-28):** the installed runtime's `prepare` and `start` in P-conf-pre under the live environment.
- **L7 S1, terminal (AC-15, AC-17):**
  - Cleaned environment (variable names recorded): no `CLAUDECODE`, `CLAUDE_CODE_*`, `VSCODE_*` or `ELECTRON_RUN_AS_NODE`. Telemetry off, `KORDRUN_AUDIT_HOME` and `KORDRUN_COLLECTOR_HOME` under `<T>`.
  - Flags: `-p --output-format stream-json --verbose --setting-sources project,local --settings <T>/session-settings.json --plugin-dir <T>/claude-home/skills/kordrun --strict-mcp-config`, plus the allowed and disallowed tools. The session settings disable `kordrun@skills-dir` and every other enabled non-builtin plugin.
  - cwd is P-unconf. The prompt is `/kordrun:bug` plus a request that asks for start, bind, D001 (a small `bug-investigator` task, completed), then D002 resuming the same worker by runtime ID R1 with a deliberately longer step.
  - **Kill point:** the coordinator polls `records/` for the D002 dispatch record, then stops only S1's PID tree.
  - If D002's result lands first (the race is lost), record that and repeat S1 on a fresh clone.
- **L8 S2, fresh session (AC-18):** same flags, prompt `/kordrun:bug docs/tasks/<id>` plus a request to resume, reconcile D002, replace the worker (D003), take one small result and checkpoint. Then compare record hashes.
- **L9 Same-session follow-up (AC-19):** `claude -p --resume <S2> …` with `/kordrun:follow-up docs/tasks/<id>` plus a small correction (F001, D004 resume of R2), then follow-up finish and outcome.
- **L10 VS Code preparation (B1, M4):**
  - `<T>/vscode/User/settings.json`: `claudeCode.environmentVariables` set to `CLAUDE_CONFIG_DIR`, `KORDRUN_AUDIT_HOME`, `KORDRUN_COLLECTOR_HOME` and telemetry off; `extensions.autoUpdate: false`, `extensions.autoCheckUpdates: false`, `update.mode: "none"`, `telemetry.telemetryLevel: "off"`.
  - `<T>/vscode-prompt.md` starts with `/kordrun:task`. Its first instruction runs one guard command before anything else, which prints `OK` only if `CLAUDE_CONFIG_DIR` and `KORDRUN_AUDIT_HOME` equal the expected values; anything else means stop. The request then asks for start, bind, `claude plugin list --json`, one planner dispatch, and a stop after the draft plan with no commit.
  - Launch `code --user-data-dir <T>/vscode --new-window <P-conf-A>` with a cleaned environment that also sets those variables.
- **L11 Owner action (exact text):**
  > In the separate VS Code window I opened on `<P-conf-A>`: (1) If asked whether you trust the folder's authors, choose Trust. (2) Open Claude Code. If it does **not** ask you to sign in, stop: paste nothing, close that window and reply "no sign-in prompt". (3) Otherwise sign in, start a new conversation, paste the whole of `<T>\vscode-prompt.md` as one message and send it. Approve node and git tool prompts; deny any `gh` command or push. If its first reply does not show `OK`, close the window and reply "guard stopped". (4) Wait until it says it stopped after the draft plan. Look for a task folder under `<tasks.root>/` on a `<prefix>` branch and "session bound". Optional: type `/plugin` and note how many "kordrun" entries appear. (5) Close only that window. Reply "VS Code done" with anything unexpected.
- **L12 Coordinator check (AC-21):** confirm files under `<T>/claude-home` and capture the AC-21 evidence. No terminal run touches P-conf in that home before this point.
- **L13 Skills-dir terminal run (AC-26):** `CLAUDE_CONFIG_DIR=<T>/claude-home claude -p --output-format stream-json --verbose --strict-mcp-config` in P-conf-B, with `/kordrun:task` plus a request for start and bind only, then stop.
- **L14 Cleanup (AC-29, AC-20):** copy the redacted evidence into the audit:
  - stream-json init and session excerpts
  - `task.json` and records hashes
  - hook event summaries
  - plugin list and details
  - version outputs
  - the before/after table

  Then stop any remaining isolated processes by their `--user-data-dir` command line, run `claude auth logout` with the temporary home, delete `<T>` behind the guard, and take the after-hashes.
- **L15 Delivery:** docs pass 2, `npm run check` on Windows and WSL on the final content, commit, push, and hosted CI (AC-13). Mark ready only under AC-27.

## Uncertainties still to observe
None of these have been seen yet:
- whether SendMessage resume works in print mode and across `--resume`
- whether SubagentStart fires for a resumed agent
- whether `--setting-sources project,local` still lets the session `--settings` disable the user-level plugins
- the exact `init.plugins` names

Each one is recorded as observed when the runs happen.

Files referenced:
- `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs` (lines 200-344: result outcomes and resume/replacement rules; lines 1005-1079: stale-lock takeover)
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs` (line 160)
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\FOLLOW_UP.md`
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\decisions.md`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-07-step6-claude-plugin-packaging\agents\002-critic-result.md`
