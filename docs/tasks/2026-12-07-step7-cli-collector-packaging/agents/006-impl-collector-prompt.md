# D006 implementer brief: I2 collector, guard, CLI orchestration (W-impl-collector, kordrun:implementer)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging`, repository c:\Users\mmiha\Programming\kordrun,
branch `feat/2026-12-07-step7-cli-collector-packaging`. Plan: R1 `agents/001-planner-result.md` amended by R2
`agents/004-planner-revision-result.md` (R2 wins where they differ). Request: `prompts/001.md`.

## You own (only these files)
- `tools/workflow/collector.mjs`: F-05 `collectorVersion` (R1 2.5, base `1.1.0`, throws code
  `collector-files-missing`); supervisor `version-mismatch` refusal in `run --config`; `installCollector` with the
  R2 D2 switch/restore order (disable, verified stop, marker, swap, install.json, recreate, enable, run,
  waitHealthy with `service === 'kordrun-agent-audit'` + data_dir_id + version for managed installs; restore in
  the R2 order; rename retry; `checkpoint(step)` dependency at the R2 D3 crash points; outcomes and return shape
  per R2 section 2); `install()` stays as a wrapper so the existing `collector.mjs install` CLI keeps working;
  `uninstallCollector` extracted from `uninstallCommand`; `restoreInterruptedSwitch`; register warning wording
  (R1 2.10); `refuseRealDefault` switched to the inside-default check (R2 D8).
- `tools/workflow/collector.test.mjs`: only updates forced by changed behavior (the `run --config` tests using
  version `1.0.0+test`, health-failure cases that now restore, version string base). Do not weaken assertions;
  report each change and why.
- `tools/workflow/machine-local.mjs`: `realDefaultRoots`, `insideRealDefault` (R2 D8).
- `tools/cli/state.mjs`, `tools/cli/lifecycle.mjs`, `tools/cli/main.mjs`, `bin/kordrun.mjs` (new): R2 section 2
  signatures, `installation.json` with `pending`, home lock (R2 D7; reuse `lockProcessSpace`/`sameProcessSpace`
  from `tools/workflow/task-record.mjs`, do not modify that file), read-only preflight before creating the home,
  two-component recovery and `recover` (R2 D3), `--tarball` retention and the CLI-rollback `next` command (R2 D4),
  no-manifest behavior (R2 D6), D10 refusals, the command surface, JSON result object and exit codes (R1 section
  3 + R2 section 2), the test guard (R1 section 3 + R2 D8), `report` through `plugin-runtime.mjs` main, `project`
  and `service` and `telemetry` reusing the collector commands, opt-in `init --telemetry` (user answer Q2).
  `main(argv, deps)` takes `deps.pkgRoot` and injectable `env, platform, scheduler, probe, exec, now, out, err,
  waitMs, checkpoint`.

## Settled interfaces you consume (written in parallel by I1; do not edit them)
`tools/cli/errors.mjs` (`KordrunError {reason, component, message}`), `tools/cli/release.mjs`,
`tools/cli/tar.mjs`, `tools/cli/compat.mjs`, and `replacePlugin|removePlugin|restorePlugin` in
`scripts/plugin-package.mjs`, exactly as in R2 section 2. Start with collector.mjs, machine-local.mjs and
state.mjs; write lifecycle/main against the signatures and integrate once I1's files exist (check the files on
disk; if a signature you need is missing or differs, report it rather than editing I1's files).

## Not yours
I1 files above, `package.json`, CI, any `tests/*` file (test writer), docs.

## Safety
No real services: never run `schtasks` against real names, never touch `~/.claude`, `%LOCALAPPDATA%\Kordrun`,
`%LOCALAPPDATA%\Dayflow`, ports 4319/4320 or the live `DayflowTokenCollector`. Do not run
`collector-lifecycle.test.mjs`. Manual tries only with `KORDRUN_REQUIRE_OVERRIDES=1`, temp directories and
injected schedulers.

## Verification you run
Targeted only: `node --test tools/workflow/collector.test.mjs tests/machine-local.test.mjs
tests/rename-compat.test.mjs` plus quick smoke runs of `bin/kordrun.mjs version|--help` from the checkout
(expect `released: false`). Do not run `npm run check`.

## Report
Files changed, every changed existing assertion with its reason, interface deviations (should be none), open
questions, limitations, and what you did not verify.
