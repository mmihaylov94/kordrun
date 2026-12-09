# Test writer brief (D008, W-tests, new)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping. Request: prompts/001.md.
Settled plan: agents/005-planner-revision-result.md (revision 2) with agents/002-planner-result.md for
unchanged interfaces. Implementers A (task-record.mjs, docs) and B (verify-run.mjs, ci-wait.mjs,
process-runner.mjs, verification.mjs, ci-readiness.mjs, plugin-runtime.mjs, plugin-package.mjs) are
working in parallel against the pinned contracts P1-P6.

Your files only: new tests/route-record.test.mjs, tests/batch-record.test.mjs, tests/verify-run.test.mjs
(including the real-shell metacharacter corpus, criterion 22), tests/ci-wait.test.mjs,
tests/bookkeeping-replay.test.mjs, tests/bookkeeping-replay-fixtures.mjs; edits to
tests/verification.test.mjs (process guard regex and allowed-import lists, hook-path forbidden list,
artifact list), tests/plugin.test.mjs, tests/plugin-install.test.mjs (artifact count), package.json
(test script list).

Phase 1 (now): write meaningful tests for every acceptance criterion 1-32 that is testable, following
existing fixture patterns (tests/verification-dayflow-shape.test.mjs, tests/verification-route.test.mjs,
tests/ci-readiness.test.mjs, tests/progress-runtime.test.mjs, tests/outcome-record.test.mjs). The
replay (section 4) must be deterministic, count calls by actually invoking the runtime, print the counts
table, and assert relations rather than fixed numbers; old-path steps cite skill/protocol lines. Never
weaken assertions to make them pass; no tests that merely mirror implementation; isolated temp dirs,
no network, fake gh only. Implementation files may not exist yet: do not run the suites now except to
check syntax of your own files (node --check). Report what you wrote, which criteria each test covers,
and any interface question that blocks a test.
Phase 2 (after the coordinator tells you implementers joined): run your tests, integrate, report.
Do not edit implementation files or docs. Do not commit.
