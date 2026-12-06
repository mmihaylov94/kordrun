Test writer repair round 2 (same worker W-tests; task 2026-12-06-configuration-aware-agent-profiles)

Re-review: agents/022-reviewer-rereview-result.md (N4); disposition D-26. In tests/verification.test.mjs:
make codeOnly() treat `${...}` expressions inside template literals as code (not blanked), and make the
dispatch-profile.mjs guard reject `\bprocess\b` (not only `process.`) on the stripped source; extend the
codeOnly self-test with `` `${process.env.X}` ``, `process['env']` and `globalThis.process` failing and a
mention inside a comment/string passing. Make sure it passes on the current dispatch-profile.mjs. Then run
`node --test tests/verification.test.mjs` once and report. No other files.
