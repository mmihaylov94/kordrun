# AC19 coordinator manual check: rendered lines through Claude's own shell tools

Run by the coordinator on 2026-12-05 (Windows 11, local), after D009, with the working-tree
`tools/workflow/command-render.mjs` (`renderCommand`, platform `windows`). Probe program: the local
node executable (harmless). cwd: a scratch directory under the ignored `.kordrun/ac19/` whose name
contains `'`, a space and `[x]`. Absolute paths are omitted here (`<repo>`, `<node>`).

| Case | Rendered for | Claude tool | Observed |
| --- | --- | --- | --- |
| `node -e process.exit(7)` | powershell | PowerShell tool | exit code 7 |
| argv `it's`, `$HOME`, `*`, `a b` echoed as JSON | powershell | PowerShell tool | `["it's","$HOME","*","a b"]`, exit 0 |
| nonexistent cwd, command writes `ran.txt` | powershell | PowerShell tool | exit 1, `Set-Location` PathNotFound; no `ran.txt` anywhere under `.kordrun/ac19` |
| missing program `kordrun-no-such-program-xyz` | powershell | PowerShell tool | exit 1, CommandNotFoundException |
| `node -e process.exit(7)` | posix (Git Bash `C:/…` cwd) | Bash tool | exit code 7 |
| same argv echo | posix | Bash tool | `["it's","$HOME","*","a b"]`, exit 0 |
| nonexistent cwd | posix | Bash tool | exit 1, `cd: … No such file or directory`; no `ran.txt` |
| missing program | posix | Bash tool | exit 127, command not found |

Observations:

- The PowerShell tool wraps the submitted line in its own prefix (the error position was reported at
  char 302 of a line starting with `… tch {} } }; Set-Location`); the R3.3 form still propagated the
  exact native code and stopped on the failed `Set-Location`.
- The Bash tool kept the successful `cd` as the session working directory afterwards (the
  environment reported the new primary directory), confirming the skill note on `cd` persistence.
- A first rendering of the nonexistent-cwd probe used an element containing `"`; it was not run in
  that form (the Windows rules reject `"`) and was re-rendered with backticks.
- Not covered here: PowerShell 7 (not installed), Linux bash (hosted CI only).
