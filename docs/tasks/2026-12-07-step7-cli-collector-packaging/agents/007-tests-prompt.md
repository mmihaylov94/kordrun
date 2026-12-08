# D007 test writer brief, wave 1 (W-tests, kordrun:test-writer)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging`, repository c:\Users\mmiha\Programming\kordrun,
branch `feat/2026-12-07-step7-cli-collector-packaging`. Plan: R1 `agents/001-planner-result.md` amended by R2
`agents/004-planner-revision-result.md` (R2 wins). Acceptance criteria: R2 section 3. Request: `prompts/001.md`.

Two implementers are writing product code in parallel (I1: `tools/cli/{errors,release,tar,compat}.mjs`,
`scripts/release-pack.mjs`, plugin exports, package.json; I2: `collector.mjs`, `machine-local.mjs`,
`tools/cli/{state,lifecycle,main}.mjs`, `bin/kordrun.mjs`). Write tests against the settled interfaces in R2
section 2; do not edit product files. If an interface is ambiguous, write the test to the plan and list the
ambiguity in your report.

## You own (new files only, plus the package test)
- `tests/kordrun-fixtures.mjs`: shared helpers: temp homes/config homes/data dirs, a staged release builder for
  fixtures (from the checkout through `scripts/release-pack.mjs` or `release.mjs` once present), and the
  real-process fixture of R2 section 4 (fake scheduler whose `run` spawns `node <install>/app/collector.mjs run
  --config <install>/install.json`, tracks processes, kills them in `t.after`; `platform: 'win32'` and a stub
  `exec` injected so it runs on Linux CI). Free ports only (never 4319/4320).
- Wave 1 tests: `tests/tar-reader.test.mjs`, `tests/compat.test.mjs`, `tests/collector-version.test.mjs` (F-05,
  AC-16 including the supervisor `version-mismatch` refusal with a real process), `tests/kordrun-guard.test.mjs`
  (AC-18), `tests/release.test.mjs` (AC-01, AC-03 fixture parts, AC-17 rebuild equality, AC-25).
- Later in wave 2 (start drafting now, finish after integration): `tests/plugin-replace.test.mjs` (AC-17),
  `tests/collector-upgrade.test.mjs` (AC-10 order, AC-12/AC-13 fixture), `tests/kordrun-cli.test.mjs` (AC-07,
  AC-09, AC-14, AC-15, AC-23), `tests/kordrun-recovery.test.mjs` (AC-13 crash children through `checkpoint`),
  and the `tests/package.test.mjs` extension (AC-19 hosted scope, AC-03, AC-25; isolated npm cache/userconfig/
  registry as the existing test does; call `node <prefix>/node_modules/kordrun/bin/kordrun.mjs` plus one shim run
  through a shell; mind the 15-minute CI job budget).
- `scripts/acceptance/step7-tarball.mjs` (skeleton now): opt-in, not in `npm test`; build phase (fresh clone of a
  given commit, T1/T2/T3/T4 per R2 section 4 wave 3, clone deleted after build) and run phase
  (`--mode windows-service|portable`) writing JSON + Markdown evidence to a given directory; isolation snapshot of
  R2 AC-08 (read-only: `DayflowTokenCollector` `/XML` definition, `Dayflow\collector` subtree hash, live store
  `layout.json` + `projects/`, `~/.claude/skills/kordrun` tree hash, `~/.claude/settings.json` hash);
  `KORDRUN_REQUIRE_OVERRIDES=1`, `DayflowTest-<id>` task names, `KORDRUN_AUDIT_HOME` + `CLAUDE_CONFIG_DIR` +
  `KORDRUN_HOME` all temporary; synthetic OTLP event (no real Claude, user answer Q3). Each check is labelled
  real-service or fixture in the evidence.

## Safety
Tests never touch real defaults, real task names, real ports, the user's npm prefix/cache or the network.
Do not run `collector-lifecycle.test.mjs` or the acceptance script now.

## Running
Run only your own new files with `node --test <files>`, and only while product code they need exists. Do not run
`npm run check`; it runs later by one runner.

## Report
Files written, which ACs each covers, which tests could not yet run (missing product code), interface
ambiguities, and anything you deliberately left for wave 2.
