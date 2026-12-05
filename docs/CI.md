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
