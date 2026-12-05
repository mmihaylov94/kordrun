# D015 — implementer A (resume) — repair round 1

Apply your rows of the implementation review dispositions at the end of decisions.md (review:
agents/014-reviewer-resume-result.md): M-1 (as modified: no resume/startup change), M-2 (verification
decoding of UTF-16 by BOM and UTF-8 BOM for every JSON/text input; test skill: capture manifests and
outputs through the Bash tool or PowerShell 7, not Windows PowerShell 5.1 redirection), m-1
(`review-only` verdict), m-2 (path-boundary leak matching), m-3 (unreadable earlier task.json),
m-6 (error codes, no absolute paths in diagnostics), m-7 (sequence equals selection order), m-9
(UNMIGRATED). Same ownership as D006. Implementer B is concurrently fixing ci-readiness/delivery and
the commit/ci skills; the test writer adds tests for these fixes. Run only scoped existing suites
(`node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tools/workflow/workflow.test.mjs`)
plus ad-hoc scratch checks; do not run npm run check or the new test files. Report changed files,
behaviour/interface changes the test writer must know (exact verdict/exit semantics, new fields),
and scoped results.
