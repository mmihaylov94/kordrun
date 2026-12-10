# F001 independent review (D035, W-reviewer, resume)

Review follow-up F001 against follow-ups/F001/prompt.md and plan.md (findings F1-F4) and the code changes since head
70bd01e (`git diff 70bd01e -- service tools tests`). Results:
- runtime: agents/030
- service: agents/031
- tests: agents/032 and 033
Check that each finding is actually fixed, for regressions in crash safety (journal, acks, outbox), the
project-boundary and validation behavior of the new route, and the 422 request-key-mismatch rule. Check also that the
regressions are meaningful: the F2 test failed before the fix per agents/032. The F1 and F3 route tests were never seen
failing, so judge whether they would.
The coordinator runs the scoped real-PostgreSQL route on Linux and Windows after the docs land and will send you the
results. Read-only. Report findings with file:line evidence and a gate conditional on those results and hosted CI.
