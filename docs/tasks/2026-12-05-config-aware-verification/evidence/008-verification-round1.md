# Stable verification, round 1 (coordinator as the single check runner)

- Snapshot: content manifest [006-content.json](006-content.json), fingerprint
  `9151bc3d8a9c4e227d61356a70dd7be62f22ec753bb798b145d4fcf98004d7ad`. `fingerprint --compare` after the
  run: unchanged (no non-audit file changed during the run).
- Command: `npm run check`, cwd repository root, Windows 11 local, Git Bash. Log:
  [007-full-check.log](007-full-check.log).
- Result: exit 0. tests 931, pass 915, fail 0, cancelled 0, skipped 16; wall time 16m25s.
- Skips: same 16 as round 0 (12 AT-08 pwsh probes plus the shell-summary test, "not run: PowerShell 7
  (pwsh) unavailable"; two symlink cases, EPERM; the manifest executable-mode test on Windows).
- Slowest top-level tests (ms): AT-07/AC1-AC8 verification flow 460345; AT-10 bootstrap decision table
  317640; AT-10 configured task 216929; M10 older-format delivery 101000. Round 0: 339365, 264071,
  135786.
- Risk escalated: local wall time now exceeds the hosted Windows job's `timeout-minutes: 15`. Hosted
  timing is unknown, but the margin is gone. Disposition K-7 (decisions.md).
- Repair round 2 changes code, tests and docs; this evidence does not cover that content.
