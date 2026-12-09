Follow-up F001 of task docs/tasks/2026-12-08-verification-reuse-stall-detection (PR #15, head 5fe4fb1). Read follow-ups/F001/plan.md (decision F001-C1 and acceptance) in the task directory; worktree c:\Users\mmiha\Programming\kordrun-verification. Changed facts since your last result: the PR was delivered; new defect F001-1; the test writer added failing regressions (follow-ups/F001/agents/032-tests-regression-result.md) in tests/progress-classifier.test.mjs and tests/progress-runtime.test.mjs, names containing "F001-1".

Defect: taskProgressContext in tools/workflow/progress.mjs computes pending as `active.size > 0 || !outcome`, so a `progress` record opening a declared wait (here a CI wait) after the final outcome is ignored and `runtime progress` reports idle with open_wait null.

Assignment (you own tools/workflow/progress.mjs only; do not edit tests or audit files):
- Implement F001-C1 in taskProgressContext: track explicitly declared waits (progress records with a plain `wait` of a WAIT_KINDS kind) open at each record, keyed by kind + '\u0000' + (ref ?? ''), with the same open/close semantics as waitsFromRecords (start opens unless declared_after_fact with resets_at at or before the record time; end closes an open wait of the same key). The timeline value becomes `active.size > 0 || !outcome || declaredOpen.size > 0`, using record times so pending_at keeps answering for records recorded at or before that time. Implicit agent waits stay as they are.
- Update the doc comment above taskProgressContext and the `no-pending-work` reason text in reasonText if it now needs to say no declared wait is open (keep the reason code unchanged).
- Check docs/USER_WORKFLOWS.md and plugin docs for a sentence stating when the state is idle; if one states the old rule, report the exact proposed one-sentence change (do not edit docs).
- Run only: node --test --test-name-pattern="F001-1" tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs, and report the result. Do not run the full suite (the test writer is the sole runner of the focused suites afterwards).

Join condition: report the diff summary, the scoped test result and any doc sentence that needs changing.
