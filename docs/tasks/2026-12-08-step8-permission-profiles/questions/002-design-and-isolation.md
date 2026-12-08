# Q/A 002: isolation, scope, ask/deny split, configured-check fallback (2026-12-08)

## Questions and offered options (verbatim)

1. "Why isolate: (1) your step 8 request asks for 'isolated configurations'; (2) Claude merges permission lists from
   every settings file, so your personal ~/.claude rules would mix with the profile and could let a command run that
   the profile alone would ask about, which proves nothing; (3) the runs deliberately try push/reset/rm/publish
   stand-ins and apply/remove the profile repeatedly, which shouldn't touch your daily setup. Isolation doesn't need a
   new sign-in. Which setup?"
   - Signed-in home, project only (Recommended); Also temp config dir + sign-in; Use my real settings.
2. "Default target when running `kordrun permissions apply`: where should the profile land?"
   - Project-local default (Recommended); User scope default; Project-local only.
3. "Which boundary actions should be hard-denied (blocked) versus asked (you approve each time)?"
   - Deny publish, ask push (Recommended); Ask for everything; Deny more.
4. "Configured checks are run as rendered lines (PowerShell: `Set-Location ...; & 'npm' 'run' 'check'; $kordrunOk = $?
   ...`; Git Bash adds an MSYS_NO_PATHCONV prefix). If a live trial shows narrow rules can't match a shell's rendered
   line, what then?"
   - Keep renderer, document (Recommended); Change renderer now.

(Option descriptions are as shown in the question dialog; see the conversation for the full text.)

## Actual answers (verbatim, free text)

1. "I still don't get what the issue is. When kordrun is finished and installed on my windows and linux the permission
   profile will be at a user level and would apply for all projects just like the programming workflows. What would
   putting it in a temp dir or isolation change? I need to understand this before you go making this.."
2. "We need to clarify the isolation first, then re-ask"
3. "I want to use the same permissions I currently have on user level. All remote actions like ssh scp and such are
   denied. All actions which are both destructive and irreversible ask before executing. Everything else is allowed"
4. "I need more information about this. Explain it simply and re-ask"

## Coordinator reading

- The owner intends the profile to live at **user level** for all projects (answer 1), and wants its content to be
  **their current user-level permissions** (answer 3). Isolation is still unexplained to the owner's satisfaction; the
  owner asked for understanding before work continues. Questions 2 and 4 are to be re-asked after that.
- The coordinator read the `permissions` block of the owner's current user settings (read-only, no other keys printed)
  to understand answer 3. It holds bare `Bash`, `PowerShell`, `Read`, `Edit`, `Write`, `WebFetch` and other tool-wide
  allows, a deny list (ssh/scp/sftp/rsync, force and destructive pushes, `git reset --hard`, `git clean -f`, reflog and
  history rewriting, root/home `rm -rf`, disk formatting, `npm publish`/`unpublish`, `gh repo delete`) and an ask list
  (recursive `rm`/`Remove-Item`, discarding checkouts/restores, stash drop, `branch -D`, forced worktree removal, `gh`
  deletions, registry deletions), plus machine-specific `Read(~/...)` entries and an absolute `additionalDirectories`
  path.
- Conflict to raise with the owner: the original request (prompts/001.md) says "Avoid broad shell approvals or bypass
  modes" and "Keep publishing and destructive actions outside automatic approval", while the current settings allow
  `Bash` and `PowerShell` outright and auto-approve `git push` and `gh pr create`. Answer 3's own summary also differs
  from the current file (it says destructive and irreversible actions ask; the file denies `git reset --hard` and
  `git clean -f`). No decision is inferred; the conflict goes back to the owner.
