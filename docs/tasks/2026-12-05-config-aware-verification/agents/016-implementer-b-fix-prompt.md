# D016 — implementer B (resume) — repair round 1

Apply your rows of the implementation review dispositions at the end of decisions.md (review:
agents/014-reviewer-resume-result.md): M-2 (ci-readiness: decode UTF-16LE/BE by BOM and strip a UTF-8
BOM for the bundle and every referenced file; accept the Windows PowerShell 5.1 `gh : ` stderr wrapper
and its trailing CategoryInfo lines in the gh error parser; ci skill: capture gh stdout/stderr/exit
status through the Bash tool or PowerShell 7), m-4 (`pr.state` not OPEN → blocked `pr-not-open`),
m-10 (restore carrying forward unresolved PR review blockers in the CI skill). Same ownership as D007.
Ad-hoc scratch checks only; do not run shared suites or the new test files. Report changed files,
exact new codes/behaviour for the test writer, and what you exercised.
