# D031 result: targeted review of the hosted Linux CI fix (snapshot 4)

Status: completed. Verbatim final report returned by runtime a41957c3dd5be2c52. Telemetry from the task notification:
276768 subagent tokens, 10 tool uses, 96588 ms.

---

The snapshot 4 fix is correct and introduces no regressions: following links is safe, a dangling link or a link to a directory is still refused, and the regression test skips only where it should. My verdict is a conditional pass, depending on D030's Windows result and the hosted checks on the new head. I found no blocker or major issue, only two minor points and one nit. I ran no checks.

## Following links (D028)
- **What changed:** `isFile` (`tools/workflow/process-runner.mjs:27-30`) now tries `statSync`, which follows links, and falls back to the old `lstatSync` check. Anything accepted before is still accepted; a link whose target is a regular file is now accepted too.
- **Rejected cases:** a dangling link and a link to a directory still return false, so a broken link can't be picked as the shell.
- **Safety:** this check only picks PATH entries and fixed system locations, and `spawn` follows the link anyway. Following it here gives no new way to run anything. The `lstat` checks that protect task, audit and config files are in other modules and are unchanged.
- **Should a link ever be refused here?** One edge case. On Windows the WSL-launcher skip (`:66-70`) tests the PATH directory, not where the link points. A link to `System32\bash.exe` placed in some other PATH directory is now accepted, where the old `lstat` refused all links. It is unlikely and fails as wrong-shell errors rather than unsafe behaviour (minor 1).

## Regression test
`tests/verify-run.test.mjs:66-87` is meaningful:
- It asserts the fixture really is a symbolic link.
- It forces `platform: 'linux'` and checks the result is ok, that the link path itself is used as the executable, and the `pwsh` label.
- It then deletes the target and checks the dangling link is refused.
- It skips only on EPERM and fails on any other error.
- It runs on Linux and on hosted Windows runners, which can create symlinks.

Per evidence 006, the old code fails it under WSL. The Linux `/bin/sh` case has no unit test because the path is fixed in code, but the 22 Linux integration tests that failed before now cover it.

## Label change (D029) and resume
`sh` replaces `/bin/sh` at `process-runner.mjs:65`, and the executable is still `/bin/sh`. The label is part of the resume identity, so a Linux run interrupted under the old label is abandoned and a fresh one starts, not resumed. That is safe; it only affects runs made by this branch's unreleased code, and no committed audit contains one.

The already-verified shortcut doesn't compare the label, and `verify check` accepts any short label. On Linux the leak check only flags drive, UNC and repository/home/temp paths, so `/bin/sh` in older evidence is no problem. Older evidence therefore stays valid.

## Remaining `/bin/sh` mentions
None still presents `/bin/sh` as a label:
- **Updated label lists:** `plugin/docs/AUDIT.md:372-373` and `plugin/docs/WORKFLOW.md:264`.
- **Correct as written** (the shell being looked for, not a label): `WORKFLOW.md:278`, `plugin/skills/test/SKILL.md:60`, `docs/USER_WORKFLOWS.md:548`.
- **Fixture and code uses, not labels:** the fixture files use the path only to detect and start the shell, and the process-runner comments describe that path.

## Minor findings and nit
1. **Minor (WSL launcher via a link):** apply the WSL skip to the link's resolved target as well, for example by also checking `dirname(realpathSync(candidate))`. Optional.
2. **Minor (unverified Windows fallback):** the comment says the `lstat` fallback is kept for Windows app execution aliases, but that was never verified. Harmless, because the fallback can only keep accepting what was accepted before.
3. **Nit (relative PATH entries, older than this change):** a relative entry such as `.` would resolve inside the repository. This doesn't extend what can run, since the configured commands already run repository code. Skipping non-absolute PATH entries would make it tidier.

## Gate verdict
Pass, if all of these hold:
1. D030's Windows `npm run check` on snapshot 4 (016f597f…) has no failure other than the documented collector port race, and that race is not reported as a pass. A failure in any suite this task added or changed fails the gate:
   - new suites: verify-run, ci-wait, batch-record, route-record, bookkeeping-replay;
   - changed suites: verification, plugin, plugin-install, ci-readiness, verification-dayflow-shape;
   - or any validator failure.
2. The required hosted Linux and Windows checks pass on the new head containing these changes. The WSL reproduction supports the fix but doesn't replace the hosted Linux check. The hosted runs must show:
   - the 22 previously failing Linux tests passing;
   - the R3 SIGTERM test running on Linux;
   - the real-shell argument corpus passing on both systems.
3. The open items stay in the audit: the collector port race and the live Dayflow pilot still to be done.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs` (leak-check rules only)
