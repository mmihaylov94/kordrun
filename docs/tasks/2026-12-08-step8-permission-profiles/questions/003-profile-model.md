# Q/A 003: profile model, reset/clean, test setup (2026-12-08)

## Coordinator message (questions as asked in chat, after explaining isolation, the conflict and configured checks)

1. "Profile model: (a) your current model as it is: broad allow plus your deny and ask lists, accepting broad shell
   approval; (b) the same, but `git push` and `gh pr create` ask; (c) narrow: only listed routine commands run
   automatically, and everything else asks."
2. "`git reset --hard` and `git clean -f`: keep them denied as in your file, or change them to ask as in your summary?"
3. "Test setup: one extra sign-in per platform into a temporary Claude folder (recommended, and it also closes the old
   F-03 item), or your normal login with Claude told to read only a temporary settings file?"
4. "Only if you pick (c): when a check line doesn't match, accept the prompt and document it, or change how Kordrun
   writes the line (step 5 code and contract)?"

The message also stated that the personal entries (`Read(~/AppData/...)` paths, the `.vscode` and `.local/bin` reads,
the absolute `additionalDirectories` path) stay out of the shipped profile and remain in the owner's own settings.

## Actual answer (verbatim)

"1. My current model as it is.
2. Keep them denied as it is.
3. Test set up."

## Decisions (owner) and coordinator reading

- **U-1 Profile model: (a)**, the owner's current user-level model as it is: tool-wide allows including bare `Bash` and
  `PowerShell`, plus the owner's deny and ask lists. This knowingly departs from prompts/001.md "Avoid broad shell
  approvals" and "Keep publishing ... outside automatic approval" for `git push` and `gh pr create` (auto-approved);
  `npm publish`/`unpublish` and `gh repo delete` stay denied. The coordinator had told the owner that deny/ask entries
  under a bare `Bash` allow are text patterns that miss variants (`bash -c ...`, `/bin/rm`).
- **U-2** `git reset --hard` and `git clean -f` stay **denied**, as in the owner's file.
- **U-3** Answer "Test set up." is read as the first option (temporary Claude configuration folder with one sign-in per
  platform). Not certain; the coordinator confirms it with the owner when the live run needs the sign-in.
- **Q4** does not apply under (a).
- **Scope** (from Q/A 002 answer 1): the profile targets **user-level** settings for all projects by default.
- Not objected to: personal and machine-specific entries are excluded from the shipped profile.
