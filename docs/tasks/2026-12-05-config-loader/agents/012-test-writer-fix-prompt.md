# D012 — test writer (resume of W-test-writer) — repair round 1 tests

Review: agents/010-reviewer-resume-result.md. Dispositions (authoritative): reviews/002-code-review-dispositions.md.
Add regression tests for F-1, F-2, F-3, F-5, F-6, F-7, F-8, F-10 (Windows host only), F-11, F-16 and, where
portable, F-4; fix the weak assertions in F-12 and the literal U+FEFF in tests (F-13). Expected behaviour is
stated in the dispositions; the implementer (D011) is fixing the code in parallel, so new tests may fail until
it finishes — do not weaken them. Owned files: tests/config-*.mjs (and tests/package.test.mjs only if needed).
Budget turns (you hit the limit last time): write tests first, then run
`node --test tests/config-json.test.mjs tests/config-loader.test.mjs tests/config-contract.test.mjs` once
near the end and report counts and which failures you attribute to unfinished implementation.
