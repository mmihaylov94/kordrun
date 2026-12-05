# D017 — test writer (resume) — repair round 1 tests

Add regression tests for the accepted review dispositions at the end of decisions.md (review:
agents/014-reviewer-resume-result.md): M-1 (resolution recorded on the other platform → current
evidence on this platform; platform-differs only when evidence platform ≠ current), M-2 (UTF-16LE
and UTF-8-BOM bundle/source/manifest files; PowerShell 5.1 `gh : gh: Branch not protected (HTTP 404)`
stderr with CategoryInfo lines), m-1 (`review-only` verdict), m-2 (relative paths such as
`src/tmp/x` and `rootfs` are not leaks; real home/temp paths still are), m-3 (unparseable earlier
task.json appears as unreadable and must be settled), m-4 (`pr-not-open`), m-5 (hook-isolation test
fails, not skips, under GITHUB_ACTIONS when module.registerHooks is missing), m-6 (no absolute path in
a select diagnostic for a bad decisions path), m-7 (sequence order must equal selection order).
Implementers A and B are fixing concurrently; their reports will state exact codes — write against the
dispositions and adjust once their code lands. Keep added runtime small (the full local suite took
11m57s; hosted Windows limit is 15 minutes for the whole job): prefer pure-function tests and reuse the
shared fixture repositories. Same ownership as D008/D011. Run only your own new test files once the
fixes exist; do not run npm run check. Report tests added, timings and results.
