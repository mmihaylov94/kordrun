# D017: W-impl-collector (resume), repair round 1

You are continuing as W-impl-collector. The candidate is frozen at commit 096eac8 (snapshot S1). Read
docs/tasks/2026-12-07-step7-cli-collector-packaging/decisions/005-review-dispositions-round1.md and the finding details in
agents/015-reviewer-resume-result.md.

## Your changes

You own MA1, MA2, MA3 (lifecycle), MA4, m2, m3, m4, m5, m6, m7, m10, and the product half of m8. Implement each row
exactly as the decision states. Notes:
- **MA1.** No step after the verified stop may leave the collector stopped or disabled while reporting "nothing
  changed". Write the marker before cleanup and wrap every post-stop step in the restore path. In lifecycle, a thrown
  `installCollector` keeps the pending record and returns `restore-failed` (exit 6, `next: kordrun recover`), unless a
  restore verified the previous collector healthy. Apply the same to `initForward`.
- **m8 (product half).** Add a restore wait that is independent of `--wait-seconds`: default 30 s, capped. Use one
  constant and document it in the code.
- **MA3.** `check` runs the read-only inspection: `switchPreflight` when state is present, or the `initPreflight`
  plugin/collector inspection when there is no state. It runs against the candidate manifest and includes the hook
  check. It must change nothing on disk.
- **m1 wiring.** W-impl-release (I1) adds an expected-release-hash option to `checkTarball` in parallel. Wire
  `kordrun check <tgz> --release-hash H` and make `verify --tarball` compare the hash (m7) through that option. If I1's
  option is not there yet when you reach this, add a small, clearly named call site and note the assumption; the
  coordinator reconciles.

## Ownership

You may edit only these files:
- tools/cli/lifecycle.mjs, tools/cli/state.mjs, tools/cli/main.mjs, bin/kordrun.mjs
- tools/workflow/collector.mjs, tools/workflow/machine-local.mjs
- scripts/plugin-package.mjs (only if a fix needs it)

You must not edit tests/, docs, release/tar/compat/errors (I1's files: ask through your result if you need a change), or
the task audit.

## Rules

- Do not commit, stage, push or publish.
- Use only isolated temporary homes, `DayflowTest-*` task names and non-default ports. Never touch `~/.claude`,
  `%LOCALAPPDATA%\Dayflow`, `%LOCALAPPDATA%\Kordrun`, the live DayflowTokenCollector task or ports 4319/4320.
- Never kill processes by image name (`taskkill /IM`, `Stop-Process -Name`, `pkill node`); kill only PIDs you started.
- Run only targeted tests: tests/collector*.test.mjs, tests/kordrun-guard.test.mjs, tests/kordrun-cli.test.mjs,
  tests/kordrun-recovery.test.mjs, tests/collector-upgrade.test.mjs and tests/plugin-replace.test.mjs. Some may fail
  until W-tests updates them; report which and why. Do not run `npm run check`.

Return:
- One line per finding: what changed and where (file:function).
- New or changed reason codes and exit codes.
- Exact test commands, with pass/fail counts.
- Anything W-tests must cover or adjust.
- Anything you could not do.
