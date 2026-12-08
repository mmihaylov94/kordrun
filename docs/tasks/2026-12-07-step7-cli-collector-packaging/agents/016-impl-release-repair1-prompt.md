# D016: W-impl-release (resume), repair round 1

You are continuing as W-impl-release. The candidate is frozen at commit 096eac8 (snapshot S1). The review and the first
full Windows check are done. Read these task-audit files under docs/tasks/2026-12-07-step7-cli-collector-packaging/:
- decisions/005-review-dispositions-round1.md (your rows: m1, the MA3 compat input if needed, and the S1 check row)
- decisions/006-shared-label-compatibility.md
- evidence/004-check-win-s1.md
- agents/015-reviewer-resume-result.md (finding details for m1 and MA3)

## Your changes

1. **Decision 006.** In tools/workflow/project-context.mjs, `changedSources` reports `shared` only when the shared source
   sha256 differs, or when the shared source is missing on one side. A label-only difference is not a change. In
   tools/workflow/verification.mjs, `sameSources` compares the shared sha256, not the label. Also check line 83 and any
   other place in tools/workflow/ that compares the shared label to decide whether something changed (grep for
   `'shared'` and `shared_defaults`). Leave the label value itself unchanged: it stays `shared:<package version>`.
   Update the JSDoc comments to match.
   Then confirm `node --test tests/historical-resume.test.mjs` passes, all 4 tests. RT-25 in
   tests/config-runtime.test.mjs will fail on its label-only assertion. The test writer updates that test, so do not
   edit it.
2. **m1.** Bind `{compat, collector_version}` into `release_hash` with a synthetic source-map entry. Apply this
   consistently in scripts/release-pack.mjs, `verifyPackage` and `checkTarball`.
   `checkTarball` recomputes the collector version from the tarball entries (F-05 algorithm, LF/no-BOM text of
   `COLLECTOR_APP_FILES`) and refuses a mismatch.
   Accept an optional expected release hash: `checkTarball(..., { releaseHash })`, or the existing option shape, and
   refuse with a clear reason when it does not match. I2 wires `kordrun check --release-hash H` and `verify --tarball`
   to it, so return a reason code. Tell me the exact option name and reason codes in your result.
3. **MA3.** Only if I2 needs it: expose from tools/cli/compat.mjs whatever pure function the read-only plugin and
   collector compatibility check needs from the candidate manifest. Keep it pure. I2 owns tools/cli/lifecycle.mjs.

## Ownership

You may edit only these files:
- tools/cli/release.mjs, tools/cli/tar.mjs, tools/cli/compat.mjs, tools/cli/errors.mjs
- scripts/release-pack.mjs
- tools/workflow/project-context.mjs, tools/workflow/verification.mjs

You must not edit tests/, docs, lifecycle/state/main, collector.mjs, machine-local.mjs or the task audit. W-impl-collector
(I2) and W-tests work in parallel on their own files.

## Rules

- Do not commit, stage, push or publish. Keep `private: true`.
- Use only isolated temporary directories. Never touch `~/.claude`, `%LOCALAPPDATA%\Dayflow`, `%LOCALAPPDATA%\Kordrun`,
  the live DayflowTokenCollector task or ports 4319/4320.
- Never kill processes by image name (`taskkill /IM`, `Stop-Process -Name`, `pkill node`); kill only PIDs you started.
- Run only targeted tests: tests/release.test.mjs, tests/tar-reader.test.mjs, tests/compat.test.mjs,
  tests/historical-resume.test.mjs and tests/config-runtime.test.mjs. Do not run `npm run check`; the coordinator runs it
  on the integrated result.

Return:
- Files changed, with a one-line summary each.
- The new `checkTarball` option and reason codes.
- Exact test commands, with pass/fail counts.
- Anything you could not do.
