F001 repair round 1 joined: W-impl-a's C1a change (follow-ups/F001/agents/036-impl-repair1-result.md), your test updates (037) and a docs row in docs/USER_WORKFLOWS.md (038). Stable snapshot a09a98d21361869c51f8db15f0dbf6e4989d6cb8d0223d89b4774a301e0f69eb (manifest follow-ups/F001/evidence/003-content-manifest-f2.json). You are the sole check runner; edit nothing. Compare the fingerprint before and after the runs.

Run once each and report exact commands, exit codes, counts and durations:
1. node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs
2. node --test tests/config-v2.test.mjs tests/verification.test.mjs
3. node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs
4. node --test tests/plugin.test.mjs tests/plugin-install.test.mjs
5. node --test --test-name-pattern=F001-1 tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs (second F001 run, determinism)
Also any docs test that checks docs/USER_WORKFLOWS.md (find it, e.g. grep tests for USER_WORKFLOWS) and run that file. Report failures verbatim (in particular the would_record <= 1 assertion). If something fails, do not fix it; report.
