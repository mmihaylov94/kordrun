# Stable verification, round 0 (coordinator as the single check runner)

- Snapshot: content manifest [003-content.json](003-content.json), fingerprint
  `c25d8638f05acb0a8fa1d2c776a86512211165bfb33f8fd72ca3ba386f1b2617` (non-audit writes frozen after
  D011; task audit excluded by the manifest rules).
- Command: `npm run check` (validate + full `node --test` list in package.json), cwd repository root,
  Windows 11 local, Git Bash, Node per the first line of the log. Log: [004-full-check.log](004-full-check.log).
- Result: exit 0. tests 922, pass 906, fail 0, cancelled 0, skipped 16; wall time 11m57s.
- Skips (labelled in the log): 12 AT-08 pwsh probes and the shell-summary test ("not run: PowerShell 7
  (pwsh) unavailable"); P-10 file symlink and F-4 symlink loop (EPERM, no symlink privilege); manifest
  executable-mode test (Windows filesystem). Linux bash probes: not applicable on this host.
- Not covered locally: PowerShell 7, Linux. Hosted Linux/Windows checks on the PR head are required.
- Risk: the hosted Windows job has `timeout-minutes: 15`; local wall time is 11m57s on this machine.
  Hosted timing is unknown until CI runs.
- Independent review D014 was given this result for its gate (see D015 re-review prompt).
- Repair round 1 changes code and tests; this evidence does not cover the repaired content.
