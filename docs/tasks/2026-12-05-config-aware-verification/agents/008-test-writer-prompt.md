# D008 — test writer (new) — integrated coverage for verification and delivery

Task: docs/tasks/2026-12-05-config-aware-verification, branch feat/2026-12-05-config-aware-verification.
Plan = revision 1 (agents/002-planner-resume-result.md) §9 + revision 3 delta
(agents/005-planner-revision-result.md: R3.2, R3.3, R3.5, R3.6, R3.8 win) + decisions.md.
Real GitHub response shapes: evidence/gh-samples/ (embed them verbatim in tests/ci-fixtures.mjs with a
provenance comment).

## Ownership (create only these; do not edit existing tests or any other file)

tests/command-render.test.mjs, tests/shell-probe.test.mjs, tests/verification.test.mjs,
tests/delivery-context.test.mjs, tests/ci-readiness.test.mjs, tests/ci-fixtures.mjs,
tests/verification-fixtures.mjs. Reuse tests/runtime-fixtures.mjs and tests/config-fixtures.mjs
helpers (import, do not modify). Fixtures stay offline in isolated temporary repositories with bare
remotes; no network, no real Claude sessions, no user credentials.

Implementers A and B are writing tools/workflow/{command-render,verification,delivery,ci-readiness}.mjs
and plugin-runtime wiring right now against the settled interfaces (R3.4/R3.5). Write tests against
those interfaces and the observable CLI (`node <runtime> verify|delivery-context|ci-readiness ...`
with exit codes 0/1/2/3). Include: AT-07 golden renderings (contract §7 as amended by R3.3, Git Bash
`C:/…`, quoting/injection, render errors); AT-08 real-shell probes with harmless fixture scripts only
(probe.mjs printing argc/args JSON and exiting with a chosen code; probe.cmd and an extensionless
target; `.ps1` cases; missing a0; nonexistent cwd with a marker file; leading-`/` Git Bash arg
recorded), shells powershell.exe, pwsh, Git Bash (found from the Git installation, never WSL bash),
Linux bash; missing shell → `t.skip('not run: <shell> unavailable')` locally but a failure under
`GITHUB_ACTIONS`; configured/unconfigured verify flows including invalid, uncommitted and changed
configuration (exit 3 with changed sources), not-adopted historical task, review-only rules, pending
manual gates, docs decisions, exclusive groups and sequence checks, stale evidence (newer
config-resolution, platform, content delta), reuse validation, leak scan forms; delivery-context with
configured remote `upstream`, default `trunk`, custom prefixes, protected branch, push-URL mismatch,
URL forms, credentials never printed, bootstrap path; ci-readiness decision table Q-01..Q-11 plus
R3.8 items; hook-path isolation (RT-20 pattern) and a static no-child_process guard; installed
artifact (scripts/plugin-package.mjs build/install into a temp home) running verify,
delivery-context and ci-readiness in a consuming repository outside the source checkout; historical
task audits still read/render. Title tests with case IDs (C-05, Q-03a, AT-08, …). Never execute the
example configurations or Gradle.

## Running

You may run only your own new test files (`node --test tests/<file>`) and only after the module it
targets exists; expect interface churn until implementers report. Do not run `npm run check` or
existing suites. Never weaken an assertion to make it pass; report suspected implementation bugs.

## Report

Files created, case-ID → test mapping, which tests you ran and their results (label not-run probes),
suspected implementation defects with evidence, remaining gaps. Keep it compact.
