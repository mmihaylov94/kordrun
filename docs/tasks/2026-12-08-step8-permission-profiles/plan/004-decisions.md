# Step 8 decisions record

One place for the decisions that shaped step 8. Each entry points to its source; nothing here overrides the sources.

## Owner decisions

| Id | Decision | Source |
| --- | --- | --- |
| U-1 | The profile is the owner's current user-level model "as it is": every built-in tool allowed, including a bare `Bash` and `PowerShell`, plus the owner's deny and ask lists. `git push` and `gh pr create` run without approval. This knowingly departs from the request's "avoid broad shell approvals" and "keep publishing outside automatic approval". | [questions/003](../questions/003-profile-model.md) |
| U-2 | `git reset --hard` and `git clean -f` stay denied (not ask). | [questions/003](../questions/003-profile-model.md) |
| U-3 | Target: the user-level Claude settings file, for all projects. | [questions/002](../questions/002-design-and-isolation.md), [questions/003](../questions/003-profile-model.md) |
| U-4 | Live tests run in a temporary `CLAUDE_CONFIG_DIR` with one sign-in per platform ("Test set up."); the owner's real `~/.claude` is not touched. | [questions/002](../questions/002-design-and-isolation.md), [questions/003](../questions/003-profile-model.md) |
| U-5 | Personal or machine-specific entries are excluded from the shipped profile. | [evidence/001](../evidence/001-owner-profile-source.md) |

## Design decisions (coordinator, from the plan and critique)

- Static, versioned profile (`tools/cli/permission-profile.v1.json`), independent of `kordrun.config.json` `commands`;
  configuration still grants nothing. Only `kordrun permissions apply` and `remove` write; `init`, `update` and
  `rollback` never touch permissions.
- Preview prints a plan hash; `apply` requires it, `remove` accepts it. Repeat runs with nothing to change report
  `unchanged` whatever the hash (M2). The release hash is not a hash input (m4).
- Ownership record per settings file in `<kordrun-home>/permissions/`, keyed by the resolved folder and file name (B1),
  with `before: absent|present` per rule; only `absent` rules that are still present exactly once are removed.
- Crash safety: pending record before the settings rename, compare-before-rename, the four reconciliation rules (M3);
  any in-process failure restores the previous record (repair round 1) and reports honestly when that restore fails
  (repair round 2).
- Target resolution: `$CLAUDE_CONFIG_DIR/settings.json` else `~/.claude/settings.json`; a different file needs
  `--settings` and warns `settings-not-default` (M5).
- Managed policy is read-only and conservative: files, drop-ins and, on Windows, HKLM and HKCU through PowerShell with
  base64 output (M8); managed sources use plain JSON parsing (repair round 1). Server-managed settings are invisible.
- Byte fidelity: BOM, CRLF and file mode kept; a file that would need re-rendering and holds a number that cannot be
  rewritten exactly is refused (repair round 1).
- `kordrun remove` keeps permission records with a warning and per-target next lines (M4); it removes an empty or
  stale-only `permissions/` folder (repair rounds 1 and 2).

Full dispositions: [plan/003](003-critique-dispositions.md). Review findings and fixes: agents/012, 013, 014, 015, 016,
017.

## Accepted limits

- Rules are text patterns: `bash -c '...'`, absolute program paths or `powershell -Command` through Bash are not
  matched (documented; optional live limit case).
- Ownership is by list and exact rule text: a rule the user later adds with the same text cannot be told apart.
- Running `apply` again adds back an owned rule the user deleted (preview shows it first).
- Managed refusal paths and the HKCU source are fixture-tested only.

## Follow-ups

- FU-1: stale telemetry message text in `tools/workflow/claude-settings.mjs` (collector identity; not changed in step 8).
- FU-2: step 7 collector process tests (AC-07 repeated init, AC-10 upgrade order, AC-13 app-renamed recovery) wait on
  real collector processes with fixed timing and failed under load in full local runs while passing in isolation
  (evidence 004, 010, 011); `tools/workflow/collector.test.mjs` also hung once on a test collector (evidence 010).
  Not changed in step 8.
- FU-3: optional hardening of the D025 "no path" test helpers (review D026): on win32 also match lowercase and
  forward-slash forms, and require `details.permissions.target` to be present where the refusal follows the details.
