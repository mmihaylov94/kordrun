# Coordinator probe: PowerShell exit-status propagation (before clarification)

Run by the coordinator on 2026-12-05, Windows 11 (local), from Git Bash, using node as a harmless
program (`node -e 'process.exit(7)'`). No configured or example command was executed.

| Invocation | Observed process exit status |
| --- | --- |
| `powershell.exe -NoProfile -Command "& '<node>' -e 'process.exit(7)'"` | 1 |
| same, followed by `; exit $LASTEXITCODE` | 7 |
| `pwsh` | not run: pwsh not installed on this machine |
| `powershell.exe -NoProfile -Command "Set-Location -LiteralPath 'C:\nonexistent-kordrun' -ErrorAction Stop; & '<node>' -e 'process.exit(0)'"` | 1 (PathNotFound; command did not run) |

Limit: Claude's own PowerShell tool invocation mode was not probed; these are separate
`powershell.exe -Command` processes. `<node>` is the local node.exe path, omitted here.
