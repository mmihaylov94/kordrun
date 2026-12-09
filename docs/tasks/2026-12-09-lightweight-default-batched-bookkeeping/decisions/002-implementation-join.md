# Decision 002: implementation join decisions (coordinator)

Inputs: agents/006-impl-a-result.md, agents/007-impl-b-result.md.

- J1 Lock fallback outside git (A, P1 deviation): accept Option A. Every runtime/CLI path runs inside a
  git checkout and takes the lock; only direct API calls on non-git fixture directories write without
  it, exactly as before. Document it in AUDIT.md. Reason: avoids rewriting unrelated existing fixtures;
  the race the lock prevents needs the runtime path.
- J2 Two-step device flow needs the same `--context` file (tool versions) in both calls for zero
  executions (B finding): accept; the protocol docs (A's WORKFLOW.md, AUDIT.md, USER_WORKFLOWS.md) and
  the replay must state it. Routed to the docs reconciliation after review.
- J3 Static guard regex must not match `.exec(` on regular expressions (B finding): relayed to the
  test writer.
- J4 B's additions beyond the plan (withheld flag always present, schema 3 detection by `execution`,
  failed-evidence-exists, base-branch-unknown, --rerun on passing evidence, ci wait --once pending,
  invalid-bundle/precondition outcomes, shell labels): accepted provisionally, subject to independent
  review; docs must match the implemented names.
- J5 Windows fail-closed withholding of any residual drive path: accept as a documented limitation;
  a live Dayflow pilot must show how often Gradle output is withheld.

## After the test join (agents/012-tests-phase2-result.md)
- J6 Defect 1 (PowerShell CLIXML progress in captured output; summary not null when withheld): accept as a
  defect; route to implementer B. The test stays as written.
- J7 Defect 2 (ci wait precondition output lacks its code): accept; B adds `code` to the printed object.
- J8 Defect 3 (decision at timeout reflects skipped verification): accept as minor; B reports a decision
  that does not claim verification-invalid from a skipped check (e.g. mark intermediate decisions as
  `ci-only` or omit the verification reason), keeping ci_state unchanged.
- J9 Control row has one more record (the route event) than the old path: accepted; the route is a new
  logical event the old protocol did not have. The relation asserted is "same old event types, fewer
  record calls" — the test wording must say so.
