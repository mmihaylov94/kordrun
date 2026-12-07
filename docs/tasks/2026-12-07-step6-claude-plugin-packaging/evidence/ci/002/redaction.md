# Redaction note for ci/002

`branch.json` is the raw `gh api repos/<slug>/branches/main` response, except that every email address in it was
replaced by `<redacted>`: the commit author and committer emails of main's head commit, and the two inside its
signature verification payload. This keeps personal addresses out of the audit. The evaluator reads only the
protection fields from that file. `readiness.json` is the result of re-running the evaluator after the redaction.
