# Verification index

| Snapshot | Evidence | Outcome |
| --- | --- | --- |
| 7eacc0eb (writers joined) | [evidence/003-verification-round0.md](evidence/003-verification-round0.md), [log](evidence/002-full-check.log) | Full `npm run check`: 730 tests, 726 pass, 0 fail, 4 Windows-only skips |
| 59ae8ea2 (repair round 1) | [evidence/005-verification-round1.md](evidence/005-verification-round1.md) | Scoped suites green |
| e75296b1 (round 2 + docs) | [evidence/007-final-scoped-attempt1.log](evidence/007-final-scoped-attempt1.log) | 3 failures in round-2 tests that had not run yet (test-side; fixed in D022) |
| c00880ba (delivery) | [evidence/011-final-verification.md](evidence/011-final-verification.md), [log](evidence/010-final-scoped.log) | validate, 169/171 (2 Windows-only skips), package 1/1; unchanged suites reuse the full check |

Reviews: [plan critique](agents/003-critic-resume-result.md), [code review](agents/012-reviewer-continue-result.md),
[re-review](agents/017-reviewer-rereview-result.md), [final review](agents/021-reviewer-final-result.md).
Dispositions: [decisions.md](decisions.md). Hosted Linux/Windows CI results belong to the pull request.

## Follow-up F001 (appended; rows above unchanged)

| Snapshot | Evidence | Outcome |
| --- | --- | --- |
| 5fc0cde + D023 tests (RED) | [follow-ups/F001/evidence/001-red.md](follow-ups/F001/evidence/001-red.md), [log](follow-ups/F001/evidence/001-red.log) | F001 regressions: 1 pass, 7 fail, as expected before the fix |
| dfe78120 (first fix) | [follow-ups/F001/evidence/004-green.log](follow-ups/F001/evidence/004-green.log) | F001 8/8; config-runtime, plugin and config-contract 124/124; workflow 53/55 (2 skipped) |
| 6423cb08 (repair round 1) | [follow-ups/F001/evidence/007-run-round1.log](follow-ups/F001/evidence/007-run-round1.log) | 1 failure, a test-preload defect (`.git` rewrite EPERM); fixed test-only in D033 |
| 6423cb08 + D033 | [follow-ups/F001/evidence/008-run-preload-fix.log](follow-ups/F001/evidence/008-run-preload-fix.log) | F001 13/13; config-runtime 99/99 |
| a8506918 | [follow-ups/F001/evidence/013-final-verification.md](follow-ups/F001/evidence/013-final-verification.md), [log](follow-ups/F001/evidence/010-final.log) | validate; F001 13/13; 129/129; workflow 53/55 (2 skipped); package 1/1 |
| 71c122aa (delivery) | [follow-ups/F001/evidence/011-post-docs.log](follow-ups/F001/evidence/011-post-docs.log) | Prose-only doc change: validate, plugin 12/12, package 1/1 |

F001 reviews: [review](follow-ups/F001/agents/026-reviewer-f001-result.md),
[re-review](follow-ups/F001/agents/034-reviewer-rereview-result.md),
[confirmation](follow-ups/F001/agents/037-reviewer-confirm-result.md). Dispositions: decisions.md D-08 and D-09.
