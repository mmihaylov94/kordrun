# D011 — implementer (resume of W-implementer) — repair round 1

Review: agents/010-reviewer-resume-result.md. Dispositions (authoritative): reviews/002-code-review-dispositions.md.
Fix every finding whose owner includes "Implementer": F-1, F-2, F-3, F-4, F-5, F-6, F-7, F-8, F-9, F-10, F-11,
F-13 (config-json.mjs), F-14 (Set-based uniqueItems), F-16. Keep the settled interface (plan rev 3 §4),
codes and golden strings unchanged unless a finding requires otherwise; report any change. Keep the AC-1
static-scan constraints (no process.platform/cwd/homedir; process.env only in default adapter construction;
child_process only in createGitAdapter).

Owned files: tools/workflow/config-loader.mjs, config-schema.mjs, config-json.mjs. The test writer (D012) is
adding regression tests in parallel in tests/**; do not edit tests. Run only scratch smoke checks; you may run
`node --test tests/config-loader.test.mjs` once at the end to see whether existing tests still pass (report
counts; failures in new regression tests written concurrently are expected until both finish).
Report: per-finding change with file:line, any interface/wording change, checks run.
