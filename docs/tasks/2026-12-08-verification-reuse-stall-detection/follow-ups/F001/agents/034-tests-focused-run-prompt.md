F001 stable snapshot 4477a699477d0a92bef84c3bbcb716245f03668aca263803f5d89d42a23dc462 (manifest follow-ups/F001/evidence/001-content-manifest-f1.json). Changed facts: W-impl-a fixed taskProgressContext in tools/workflow/progress.mjs (follow-ups/F001/agents/033-impl-fix-result.md); your F001-1 regressions pass in its scoped run. You are the sole check runner for this snapshot; edit nothing.

Run, once each, from c:\Users\mmiha\Programming\kordrun-verification, and report exact commands, exit codes, test/pass/fail/skip counts and durations:
1. node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs
2. node --test tests/config-v2.test.mjs tests/verification.test.mjs (other suites that import progress.mjs or call the progress CLI)
3. node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs
4. node scripts/plugin-package.mjs --check if such a check mode exists (the plugin ships a copy of tools/workflow); otherwise report how the packaged plugin copy of progress.mjs is verified (tests/plugin.test.mjs / tests/plugin-install.test.mjs) and run those two files.
Also confirm the F001-1 tests deterministic: run the F001-1 pattern a second time and report both results. Report any failure verbatim; do not change files.
