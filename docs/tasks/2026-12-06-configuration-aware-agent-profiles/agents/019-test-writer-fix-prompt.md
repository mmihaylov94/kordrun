Test writer repair round 1 (same worker W-tests; task 2026-12-06-configuration-aware-agent-profiles)

Review: agents/016-reviewer-resume-result.md; dispositions decisions.md D-16, D-17, D-19, D-21.
For this round you also own tests/runtime-fixtures.mjs.
- D-16 (M2): runtime fixtures must not pass CLAUDE_CODE_EFFORT_LEVEL, CLAUDE_CODE_SUBAGENT_MODEL or
  CLAUDE_CODE_SUBAGENT_MODEL_FORCE from the caller's environment (delete them where the fixture env is
  built, tests/runtime-fixtures.mjs:62-63 or equivalent); the explicit env-warning test keeps injecting them.
- D-17 (m1): strengthen the AT-12 static guard in tests/verification.test.mjs for dispatch-profile.mjs:
  strip comments and string/template literals, then reject `\bprocess\s*\.` (and keep the existing
  exec/spawn/fork rule). Make sure it passes on the current source.
- D-19 (m3): add tests in tests/profile-record.test.mjs: a replacement recorded when the decision is
  replacement-required with a reason different from the generated one is rejected; with the generated
  reason it is accepted; a replacement chosen for another reason (decision dispatch/resume) accepts
  free text.
- D-21 (m5): add tests that a duplicate dispatch ID and `mode: new` for an existing worker in a configured
  task report the structural error (not a profile mismatch).
Implementer A is changing task-record.mjs in parallel for D-19/D-21; when A's change lands, run
`node --test tests/profile-record.test.mjs tests/verification.test.mjs tests/dispatch-profile.test.mjs`
once and report. Do not run the full suite.
