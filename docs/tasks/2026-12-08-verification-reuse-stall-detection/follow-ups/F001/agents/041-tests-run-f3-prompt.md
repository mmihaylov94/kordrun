F001 repair round 2 joined: W-impl-a changed classifyAt to choose the latest-started open CI wait (follow-ups/F001/agents/040-impl-repair2-result.md, decision F001-C1b in review-dispositions-r2.md). Stable snapshot bedcaa702308508123a4606ccdd5a91710e467d570e16b62047327a09ead9879 (manifest follow-ups/F001/evidence/004-content-manifest-f3.json). You are the sole check runner; edit nothing; compare the fingerprint before and after.

Run once each and report exact commands, exit codes, counts and durations:
1. node --test tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs
2. node --test tests/config-v2.test.mjs tests/verification.test.mjs
3. node --test tests/verification-dayflow-shape.test.mjs tests/verification-route.test.mjs tests/device-scope.test.mjs
4. node --test tests/plugin.test.mjs tests/plugin-install.test.mjs
5. node --test --test-name-pattern=F001-1 tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs (second F001 run)
Report failures verbatim; do not fix anything.
