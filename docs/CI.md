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

## Active main protection (2026-12-05)

The owner authorized public source visibility. The active [Protect main ruleset](https://github.com/mmihaylov94/kordrun/rules/28811356)
requires a PR and these two GitHub Actions checks on the current source head:

- `Workflow tooling checks (Linux)`
- `Workflow tooling checks (Windows)`

Branches must be up to date and review conversations resolved. Main deletion and force-pushes are
blocked, with no bypass actors. Squash is the allowed merge method; zero approvals are required.
The earlier private-plan restriction is preserved as historical evidence in the extraction task;
it no longer blocks protection. The npm package remains unpublished with `private: true`.

## Workflow inventory for readiness

`runtime ci-readiness` derives the applicable workflows and their check names from `.github/workflows` at the intended head, with literal matrix expansion; a `push` trigger is decided against the task's head branch. This workflow's check names (`Workflow tooling checks (Linux)` and `(Windows)`) come from the literal job name with a literal matrix. Anything the scanner cannot determine (expression or YAML-typed names, `if`-conditioned or `uses` jobs, dynamic matrices, branch globs, unparseable files) needs an audited decision in the CI bundle; without it readiness stays unverified. The required contexts above are not changed by this.
