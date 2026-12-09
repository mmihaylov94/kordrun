# Implementer B resume (D013, W-impl-b, resume): defects from the test join

Evidence: agents/012-tests-phase2-result.md ("Defects in the implementation"); decisions/002-implementation-join.md J6-J8.
1. J6: PowerShell runs (process-runner.mjs) emit `#< CLIXML` progress records into captured stderr. Make
   PowerShell produce plain text (e.g. set $ProgressPreference='SilentlyContinue' inside the encoded command
   and/or -OutputFormat Text; verify on this machine with powershell.exe, and keep pwsh working). Also ensure
   results[].summary is null whenever a stream is withheld (plan 2.6). tests/verify-run.test.mjs:547 must pass
   unmodified.
2. J7: ci wait printed output on an exit-3 precondition must carry the precondition `code` (e.g. head-unavailable).
3. J8: at a timeout (and any intermediate decision), the printed decision must not report verification-invalid
   caused by the skipped check; keep ci_state unchanged and document the field meaning in plugin/skills/ci/SKILL.md.
Your files only (slice B). Run node --test tests/verify-run.test.mjs tests/ci-wait.test.mjs
tests/verification.test.mjs. Report changes and results. Do not commit.
