Implementer A repair round 1 (same worker W-impl-a; task 2026-12-06-configuration-aware-agent-profiles)

Review: agents/016-reviewer-resume-result.md. Dispositions: decisions.md D-15..D-22. Full check on the
pre-repair snapshot passed (evidence/005-verification-round0.md). Fix only these, in task-record.mjs (your file):
- D-19 (m3): when the recomputed decision is `replacement-required`, require the dispatch's `reason` to
  equal the generated `reason`; when the coordinator records a `replacement` while the decision is
  `dispatch`/`resume` (replacement for another reason), keep accepting a free-text reason.
- D-21 (m5): profile enforcement steps aside (lets the existing structural replay error surface) for a
  duplicate dispatch ID and for `mode: new` on an existing worker, as it already does for active workers
  and role mismatches.
Run only scoped tests (`node --test tests/profile-record.test.mjs tools/workflow/workflow.test.mjs`).
Do not edit tests (the test writer adds coverage for these in parallel). Report the changes (file:line),
the exact error messages, and scoped results.
