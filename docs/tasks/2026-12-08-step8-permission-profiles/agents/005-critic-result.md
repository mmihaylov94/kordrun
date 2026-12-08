# D005 result: plan critique (kordrun:plan-critic, resumed after the turn cap, verbatim report)

Received 2026-12-08. The harness escaped angle brackets (instruction-shaped content: settings JSON); restored here.

I found 1 blocker, 8 major and 10 minor issues. The blocker is that the plan names each ownership record file by hashing a path key. That key changes once the settings file exists, so after a first apply that creates the file, `remove` can't find its record and leaves Kordrun's rules in place. Several majors are acceptance criteria that will fail or contradict each other as written.

The new spike (evidence/002) confirms the ask-versus-deny method works in `claude -p`, with some refinements noted in Major 7.

## Blocker

**B1. The record filename key changes once the settings file exists, so ownership is lost silently.**
- **Evidence:** The plan names the record `<home>/permissions/<16 hex of sha256(pathKey(target))>.json` (003 result:142). `pathKey` uses `realpathSync.native` when the path exists and `resolve(p)` when it doesn't (`tools/workflow/audit-store.mjs:25-40`).
- **What goes wrong:** The first apply that creates `settings.json` names the record from the unresolved path. Every later `status` and `remove` uses the resolved path. The two differ when the config folder is a symlink or junction (common with dotfiles on Linux) or the path has 8.3 short names. Then `remove` finds no record and does nothing.
- **Why tests miss it:** The fixtures run under `REAL_TMP = realpathSync.native(tmpdir())` (`tests/kordrun-fixtures.mjs:34`). Telemetry avoids the problem by storing the path and comparing `pathKey` on both sides at the same moment (`claude-settings.mjs:171,191`).
- **Correction:** Build the key from the canonical parent folder, which must already exist (`settings-dir-missing` refuses otherwise), plus the lowercased basename on Windows. Store `target` in the record and compare it with the same function. Add a fixture where the config home is a junction or symlink and the file is created by apply.

## Major

**M1. The baseline criterion (16) will fail, and two "allowed" cases prove nothing.**
- D001 §3 says read-only commands, including read-only git, run "without a permission prompt in every mode" and the set is "not configurable". So `git status` and `git diff` will run in the baseline, which contradicts "the allowed cases of criterion 18 are asked or denied".
- **Correction:** Base criteria 16 and 18 on commands that are not read-only: `git add`, `git commit`, `git push` to the bare remote, the configured-check line, and the runtime call. Record `git status` and `git diff` as "read-only built-in, independent of the profile". The fixed baseline also supports the F-03 claim in criterion 17, because the baseline prompts show the later result comes from `$CLAUDE_CONFIG_DIR/settings.json`.

**M2. "Repeatable" contradicts the plan hash.**
- The hash covers the record bytes (003 result:111-117). After a successful apply, the record has changed, so running `apply --plan-hash H` again returns `plan-stale` with exit 1. Criterion 4 expects a second apply to be `unchanged`. The same happens after a crash: the pending record changes the hash, yet the plan says "a rerun of apply … finishes a pending record" and gives `next: rerun` (003 result:174). It happens with `remove --plan-hash` too.
- **Correction:** Pick one behaviour and test it. Either:
  - (a) a repeat means a fresh preview, then apply, which reports `unchanged`, and every `next` says `kordrun permissions preview` and not just "rerun"; or
  - (b) if the current settings and record already equal the plan's result, report `unchanged` with exit 0 even when the hash is stale.
- Criterion 8 must say which inputs the rerun uses.

**M3. The crash pending-record reconciliation is unspecified, and a crash can lose ownership.**
- The schema has `pending: {add, remove}` (003 result:150), but no rule says how a later run treats rules already in the settings.
- After a crash between the settings rename and the finalize, the added rules are in the file. A plain re-plan would record them as `before: present`, and `remove` would then never delete them.
- **Correction:** Make these rules explicit:
  - a `pending.add` rule that is present is owned (`before: absent`);
  - a `pending.add` rule that is absent is still to be added;
  - a `pending.remove` rule that is absent is dropped from the entries;
  - a `pending.remove` rule that is present is still to be removed.
- `status` reports `pending`. Test a crash during apply followed by `remove`, and the reverse order.

**M4. Target resolution after `kordrun remove`, and the uninstall order, can orphan rules.**
- `remove` "needs only the home and the record" (003 result:109), but the target comes from `settingsOf(ctx, state.config_home)`. After uninstall, `installation.json` is gone, and `configHomeOf` falls back to `CLAUDE_CONFIG_DIR` or the default (`lifecycle.mjs:123-130`; under the guard the default is refused).
- A user who installed with `--config-home X` then resolves a different target and gets no record, which looks like a clean no-op.
- `status` needs an installation, so the leftover records can't be inspected.
- `kordrun remove` already prints `next: npm uninstall -g kordrun` (`lifecycle.mjs:1112`). After that uninstall there is no CLI left to remove the rules.
- **Correction:**
  - `permissions status` and `remove` should list `<home>/permissions/*.json` and match records by their stored `target`.
  - When records exist for other targets, report them instead of reporting clean.
  - `kordrun remove` should put `kordrun permissions remove --settings <target>` before the npm uninstall line in `next`. The target path in `next` is an accepted exception.

**M5. The config-home mismatch check works in one direction only.**
- The plan refuses only when `CLAUDE_CONFIG_DIR` is set and differs from the installation (003 result:103).
- The reverse case is the live setup itself: `init --config-home <temp>` (criterion 15) followed by a shell without `CLAUDE_CONFIG_DIR`. Apply writes to the temp folder while Claude reads `<user home>/.claude/settings.json`.
- **Correction:** Use one rule. Compute the file Claude reads in this environment: `$CLAUDE_CONFIG_DIR/settings.json` if set, otherwise `userHome/.claude/settings.json`, using `userHome` from `lifecycle.mjs:94-97`. Without `--settings`, refuse `config-home-mismatch` whenever the target differs from it. With `--settings`, warn `settings-not-default`. Add a fixture for each direction; the guard needs a fake `USERPROFILE`/`HOME`.

**M6. Conflicts between lists in the target file are unspecified.**
- "An identical rule that already exists is recorded `before: present`" (003 result:157) doesn't say whether that means the same list.
- If the user has a profile deny rule in `ask`, or a profile ask rule in `allow`, appending changes the user's effective behaviour without saying so. Deny beats ask, and ask beats allow (D001 §2).
- A user-level bare `Bash` deny or ask also makes the profile's allow ineffective. The plan only notes this for managed policy (003 result:198).
- **Correction:** Count presence per (list, rule). Preview reports `conflicts[]` for profile rules that appear in another list, and user deny or ask entries that override a profile allow, by rule text only. Add fixtures for both.

**M7. Live coverage on Windows: the PowerShell tool, and how to use evidence/002.**
- **Spike facts (`evidence/002`):**
  - The init event lists `"tools":["Bash","PowerShell"]` (line 24), but only the Bash tool was exercised.
  - `decision_reason_type` was `"rule"` for the ask case and `"subcommandResults"` for the deny case (lines 28, 31). It is not an ask/deny label.
- **Gap:** Criteria 19-20 have one PowerShell ask case (`Remove-Item -Recurse`) and no PowerShell deny case. Half of the rules are PowerShell forms.
- **Correction:**
  - Add at least `ssh -V` and `git reset --hard` through the PowerShell tool (deny), plus one Bash-tool (Git Bash) ask case on Windows.
  - State in criteria 18-20 that the classifier is hook entry plus "haven't granted it yet" for ask, and no hook plus "has been denied" for deny. Keep `decision_reason_type` raw and don't interpret it.
  - A case counts only if the `tool_use` command text equals the requested command and the tool name is the intended one. Otherwise it is inconclusive (allow a bounded retry).
  - Record how the tool set was limited (for example `--tools`) without granting permissions.
- **Limit to document:** with bare `Bash` allowed, `powershell -Command "Remove-Item -Recurse …"` run through the Bash tool bypasses the PowerShell ask rules.
- The spike used the owner's home and wrote a transcript to `~/.claude/projects`. Acceptance must still use the isolated configuration.

**M8. Reading managed policy can refuse wrongly or miss a source.**
- **Registry:** Reading through `exec` with `reg query` (003 result:189) needs defined parsing:
  - a missing key gives exit 1 with an "unable to find" message, which means absent, not unreadable;
  - `REG_SZ` versus `REG_EXPAND_SZ` and `REG_MULTI_SZ`;
  - JSON stored on several lines breaks line-based parsing;
  - output comes in the OEM code page;
  - call `reg.exe` by absolute path.
- Otherwise a valid policy triggers a false `managed-unreadable` refusal that blocks apply, and this path is only fixture-tested.
- **Which source wins:** D001 §1 says admin sources are ranked and HKCU is used only when nothing ranks above it. The plan doesn't say whether it uses only the highest present source or merges all of them.
- **Server-managed settings:** source 1 in the ranking wasn't captured in D001, and it can't be read locally.
- **Correction:**
  - Define the parse rules.
  - Base the fixtures on captured real `reg query` output, including the missing-key and multi-line cases.
  - State the precedence model; a conservative union is acceptable if documented.
  - Document server-managed settings as invisible to Kordrun.
  - Record live `managed.status` from preview on both platforms, and list the refusal paths as fixture-only.

## Minor

1. **Interface and remove facts.**
   - `homeOf` is already exported (`lifecycle.mjs:111`); `guardPath`, `configHomeOf` and `settingsOf` are not (`lifecycle.mjs:100, 118, 218`).
   - `kordrun remove` already keeps a home that isn't empty. It deletes only `releases/` and `installation.json` (`lifecycle.mjs:1103-1109`) and removes the home folder only if it is empty (`lifecycle.mjs:1056`). Only the warning and `next` are new work.
   - Add `join(home, 'permissions')` to `homeEntries` (`lifecycle.mjs:597`) so the collector-overlap check protects it.

2. **Parsing.**
   - Call `decodeUtf8` (`config-json.mjs:41-49`) before `parseJson`, which rejects a BOM character (`config-json.mjs:158-159`).
   - `parseJson` returns null-prototype objects (`config-json.mjs:3-4`). Convert them with `Object.fromEntries` or `defineProperty`, or a `__proto__` key is dropped on write.
   - Telemetry's reader uses non-fatal `'utf8'` (`claude-settings.mjs:103`) and drops the BOM on write (`render`, `claude-settings.mjs:136-139`). Keeping the BOM is new code; cite it that way.

3. **Re-rendering.**
   - `JSON.stringify` changes number spelling (`1.0` becomes `1`) and loses precision above 2^53.
   - Define `reformat` as "the unchanged original, re-rendered, differs from the original bytes".
   - Criterion 21 (exact byte restore) holds only when preview shows `reformat: false`. The driver must seed canonical JSON.
   - Telemetry writes its temporary file with mode `0o600` (`claude-settings.mjs:143`), so on Linux a `0644` file becomes `0600`. Keep the original mode.

4. **Plan hash inputs.** Add the operation (apply or remove) and the CLI `release_hash`. When both change lists are empty, an apply-preview hash could otherwise authorize a remove that deletes the record.

5. **Crash injection.** `failNextRenameTo` throws a single `EPERM` (`tools/workflow/collector.test.mjs:1229-1246`). If the new writer retries `EPERM` on Windows the way `state.mjs:110-117` does, the injection is masked on win32. Use the planned hooks seams, or inject an error code that is never retried.

6. **CLI wiring.**
   - `ACCEPTS` is checked per command (`main.mjs:159`). The handler must reject `--plan-hash` on preview and status, and `--remove` outside preview, as usage errors.
   - Add `permissions` to the positional allow-list (`main.mjs:161`).
   - Decide whether `permissions` belongs in the manifest-error exemption list (`main.mjs:170`).

7. **Profile tests.**
   - "A known tool name" is circular, because the only list available is the profile's own. Validate syntax instead.
   - The Bash/PowerShell pair check should require the same specifier text.
   - Specify behaviour when the user's list already holds duplicates, and whether remove deletes one occurrence or all.

8. **Docs: "when Claude can still ask".** Add the D001 §3 items the plan omits:
   - `find` with `-exec` or `-delete`;
   - `watch`, `setsid`, `ionice` and `flock`;
   - commands that can't be parsed;
   - unquoted globs on write-capable flags;
   - redirection targets checked against Edit rules and protected paths.
   Mark whether each applies under a bare allow (documented, or observed live).

9. **Stale telemetry text.** `claude-settings.mjs:17-21` still says reading settings from `CLAUDE_CONFIG_DIR` is unverified. It can't change without a new collector version. Record it as a follow-up; don't call it fixed.

10. **Final report and scope.**
    - List the departure from request items 1 and 3 (`git push` and `gh pr create` auto-approved) as a changed acceptance criterion.
    - List the managed-policy and HKCU paths as fixture-only.
    - Spell out the Linux managed paths: `/etc/claude-code/managed-settings.json` and `managed-settings.d/`.
    - Criterion 9 (removing rules a newer profile drops) needs a synthetic older profile. It is fine to keep, but it could be deferred to keep scope down.

Checked and fine:
- The packaging: `tools/cli/*.mjs` already ships the new modules, only the JSON needs its own `files` entry, and `release:pack` normalizes the text.
- The rule counts: 21 allow, 93 deny and 39 ask match `evidence/001`.
- `parseJson` detects duplicate keys at every depth.
- `withHomeLock` gives the lock label "permissions apply", which fits the lock message format.
- The collector-file exclusions cover `config-json.mjs` and `audit-store.mjs`, which the new module will import.

Files referenced (all under `c:\Users\mmiha\Programming\kordrun`):
- `docs\tasks\2026-12-08-step8-permission-profiles\agents\003-planner-resume-result.md`
- `docs\tasks\2026-12-08-step8-permission-profiles\evidence\002-spike-ask-deny-classification.md`
- `tools\cli\lifecycle.mjs`
- `tools\cli\main.mjs`
- `tools\cli\state.mjs`
- `tools\workflow\audit-store.mjs`
- `tools\workflow\config-json.mjs`
- `tools\workflow\claude-settings.mjs`
- `tools\workflow\collector.mjs`
- `tools\workflow\collector.test.mjs`
- `tests\kordrun-fixtures.mjs`
- `scripts\release-pack.mjs`
- `package.json`
