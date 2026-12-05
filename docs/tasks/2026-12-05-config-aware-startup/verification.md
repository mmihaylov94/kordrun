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
