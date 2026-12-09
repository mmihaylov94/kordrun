# D010 — resume W-impl-a (D006 partial at the 80-turn limit)

Continue the same assignment (agents/006-impl-a-prompt.md). You stopped mid-edit ("remove the old tail of the v1
function (now inside commonShape)"), so first make `tools/workflow/verification.mjs` syntactically valid again
(`node --check`). Then finish the remaining items, keeping edits few and large. Budget: run the targeted existing tests
once at the end (`tests/config-loader.test.mjs`, `tests/config-contract.test.mjs`, `tests/verification.test.mjs`,
plus `tests/config-v2.test.mjs`, `tests/verification-route.test.mjs` and `tests/device-scope.test.mjs` written by the
test writer, which you may run but not edit). If you are close to the cap, stop and return the report listing what
remains and any test failures you believe are test bugs (with evidence), rather than continuing.
