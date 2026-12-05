# Kordrun CI

The workflow runs on PRs targeting main when opened, reopened or updated with a new source commit.
Description and readiness changes do not trigger it. A manual dispatch supports initial repository
verification. Pull requests check their source head; manual dispatch checks the selected revision.

Linux and Windows use Node 22 and run the inherited tooling tests, template validation and local
archive/install tests. No Android build, Claude request, registry publishing, real scheduled task
or live collector installation runs. The required contexts are `Workflow tooling checks (Linux)`
and `Workflow tooling checks (Windows)`.

Repository protection is a separate GitHub setting. Its actual installation and final-head CI
results are recorded in the extraction task; this file does not itself enforce merge protection.

## Observed protection limit (2026-12-05)

Creating the main ruleset returned HTTP 403: GitHub requires Pro or public visibility for this
feature on this account. The repository remains private. The intended PR/required-check/no-force-push
rules are not installed; no equivalent enforcement is claimed. Manual review must confirm the
current source head passes both jobs. Revisit protection when private-repository support is available.
