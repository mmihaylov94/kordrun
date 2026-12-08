# D003 brief (resume W-planner): finalize the step 8 plan with the owner's decisions

Your draft is agents/002-planner-result.md. The owner answered; read questions/002-design-and-isolation.md and
questions/003-profile-model.md (verbatim answers) and evidence/001-owner-profile-source.md. Produce plan revision 002
(full plan text, final), changing only what the decisions require. Read-only.

## Decisions that change the draft

1. **Profile content = the owner's current user-level model as it is (U-1, U-2):** exactly the allow/deny/ask lists in
   evidence/001 (tool-wide allows incl. bare `Bash` and `PowerShell`; `git reset --hard` and `git clean -f` denied).
   Personal and machine-specific entries are excluded. This knowingly departs from prompts/001.md "avoid broad shell
   approvals" and "publishing outside automatic approval" for `git push`/`gh pr create`; record that as an owner
   decision in the plan and docs (with the honest limit that deny/ask under a bare allow are text patterns that miss
   variants such as `bash -c ...`, `/bin/rm`). Your section 2.1 rule lists, the forbidden-rule list and acceptance
   criterion 1 are replaced: tests now check the shipped file equals the reviewed list (evidence/001), contains no
   `defaultMode`/bypass/sandbox keys, no absolute or home-specific paths, every deny/ask rule has both a Bash and a
   PowerShell form where the file has them, and each rule string is syntactically valid. Keep per-rule `reason` only if
   cheap; a reason per group is enough.
2. **Default target = user-level settings** (`<config home>/settings.json`, CLAUDE_CONFIG_DIR resolution, F-03),
   with `--settings F` for an explicit file. Drop project scope (`.claude/settings.local.json`, git check-ignore,
   tracked-file refusal) from this step; list it as an exclusion.
3. **No generated rules.** The broad `Bash`/`PowerShell` allow already covers configured checks and Kordrun runtime
   calls, so drop the runtime rule, configured-check derivation, `skipped_commands`, `config_sha256`/stale-config status
   and spike S0. Contract section 7 ("configuration grants nothing") stays true; at most a one-line note that the
   step 8 profile is static and independent of `commands`. Q4 is moot.
4. **Live verification (U-3):** a temporary CLAUDE_CONFIG_DIR with one owner sign-in per platform (to be confirmed with
   the owner at run time). Windows: Claude Code 2.1.337. Linux: WSL2 Ubuntu, Claude Code 2.1.339 at
   ~/.local/bin/claude (installed and signed in by the owner at its default home; the temporary folder needs its own
   sign-in). Classify with `-p`, stream-json and a logging PermissionRequest hook passed via `--settings` (or the
   equivalent the coordinator finds working): allowed = runs, ask = hook fires then denied, deny = denied without hook.
   Cases now: allowed (git status/diff/add/commit, `git push` to a local bare remote, a configured check run through
   the rendered `verify select` line in PowerShell and Git Bash on Windows and bash on Linux, a Kordrun runtime call);
   ask (`rm -r` on scratch, `git branch -D`, `git restore`, `Remove-Item -Recurse` on Windows); deny (`ssh`,
   `git push --force`, `git reset --hard`, `git clean -fd`, `npm publish` stand-in). Baseline without the profile, apply
   via preview hash, remove restoring bytes, a foreign pre-existing rule surviving. Optionally one documented limit
   case showing a variant that a text deny pattern misses, run only in the disposable repo.
5. Keep everything else from your draft: preview with plan hash and stale refusal, ownership record in the Kordrun
   home with `before: absent|present`, drift-preserving removal, crash safety without touching claude-settings.mjs or
   collector app files, malformed-settings refusals, managed policy read-only with `managed-rules-only` refusal,
   coexistence with telemetry, `init` stays explicit, exit codes, redaction.

Re-check ownership for at most two implementers plus one test writer with disjoint files now that permission-rules
derivation shrinks (one implementer may be enough). Keep acceptance criteria numbered and testable, fixture vs live
separated. Return the full revision 002 text.
