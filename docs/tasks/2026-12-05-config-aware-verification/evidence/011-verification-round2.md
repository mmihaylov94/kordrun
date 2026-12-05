# Stable verification, round 2 (coordinator as the single check runner)

- Snapshot: content manifest [009-content.json](009-content.json), fingerprint
  `acd4cdd82150de59185531bee2cef2a40d45d8870e0644aa586d18e34d71d613`. `fingerprint --compare` after the
  run: unchanged.
- Delta from round 1 (006 to 009): AGENTS.md, docs/workflow-config/VALIDATION_CASES.md,
  plugin/skills/ci/SKILL.md, plugin/skills/test/SKILL.md, tests/ci-readiness.test.mjs,
  tests/delivery-context.test.mjs, tests/verification-fixtures.mjs, tests/verification.test.mjs,
  tools/workflow/plugin-runtime.mjs (comment) and tools/workflow/verification.mjs. Code and tests
  changed, so round-1 evidence was not reused and the full check was rerun.
- Command: `npm run check`, cwd repository root, Windows 11 local, Git Bash. Log:
  [010-full-check.log](010-full-check.log).
- Result: exit 0. tests 933, pass 917, fail 0, cancelled 0, skipped 16; wall time 8m25s (round 1:
  16m25s; K-7).
- Skips: the same 16 as before (12 AT-08 pwsh probes plus the shell-summary test, "not run: PowerShell
  7 (pwsh) unavailable"; two symlink cases, EPERM; the manifest executable-mode test on Windows).
  Linux bash: not applicable on this host.
- Slowest top-level tests (ms): AT-07/AC1-AC8 154247; AT-10 bootstrap 110162; AC9/M9/U-2 shared
  delivery 84680; AT-10 configured 46553.
- Not covered locally: PowerShell 7 and Linux. The hosted Linux and Windows checks on the PR head are
  required, including the pwsh probes that confirm U-1 and the Windows duration against its 15-minute
  limit.
- This is the final local verification for the delivered content. The independent re-review D023
  closed the gate pending this result.
