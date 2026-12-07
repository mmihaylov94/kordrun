# Redaction note for ci/001

`branch.json` is the raw `gh api repos/<slug>/branches/main` response, except that the commit author email of main's
head commit (two occurrences) was replaced by `<redacted>`, to keep a personal address out of the audit. The
evaluator reads only the protection fields from that file. `readiness.json` is the result of re-running the evaluator
after the redaction, with the same decision (`pending`, `head-recheck-missing`).
