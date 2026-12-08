# Evidence 004: `npm run check` on Windows, snapshot S1 (096eac8)

Run by the coordinator on the developer's Windows 11 machine (Node v26.13.1), checkout at commit 096eac8 with only
task-audit files changed (fingerprint manifest: evidence/003-content-s1.json). Other agents were running at the same time,
so the durations are higher than on an idle machine.

- Exit code 1, wall time 1678 s (`duration_ms` 1670510).
- Tests 1481: pass 1433, fail 3, skipped 45, cancelled 0.
- Failures: `tests/historical-resume.test.mjs` HR-02, HR-03 and HR-04. All new step 7 test files passed.

## HR-02..04 diagnosis

- Reproduced alone (`node --test tests/historical-resume.test.mjs`): HR-01 passes, HR-02..04 fail.
- At base commit 6df3e9a, in a temporary worktree that has since been removed, all four pass.
- HR-02 assertion: resume returns `status: appended`, `changed_sources: ["shared"]`, note "configuration changed since
  the last resolution" (expected `unchanged`). HR-03/HR-04 then fail with exit code 3, `config-changed-unresolved`.
- Cause: the config loader labels the shared defaults `shared:<package version>` (tools/workflow/config-loader.mjs, loadAssets).
  `changedSources` (tools/workflow/project-context.mjs) treats a label change as a configuration change. Step 7 raised the
  package version from `0.1.0-dev.0` to `0.3.0-dev.0`. The defaults file (`config-defaults.v1.json`) and its hash did not change.
- tests/fixtures/README.md and docs/workflow-config/VALIDATION_CASES.md define this failure as the signal to decide whether a
  version change must stay compatible with tasks recorded earlier. The fixture must not be edited by hand.
  Decision: decisions/006-shared-label-compatibility.md.

## Slowest top-level tests in this run (under load)

The spec reporter does not print file names for passing tests; these are the slowest test names. The step 7 suites are
not among them; their earlier targeted run (collector-upgrade, kordrun-cli, kordrun-recovery) took 519.6 s for 56 tests.

| Duration | Test |
| --- | --- |
| 112.0 s | an installed cap that cannot be verified (missing or not an integer) |
| 70.1 s | M10 older delivery records without open_items ... |
| 52.7 s | a fragment that differs from the recomputation, or is malformed |
| 52.2 s | definition-supplied model changed |
| 51.9 s | an installed cap higher than the configured one |

For comparison, the last hosted run on the step 6 PR (run 47830623617) took 2 min 27 s on Linux and 8 min 18 s on Windows, which
has a 15-minute job timeout.

Log (local only): the coordinator's scratch file `check-win-s1.txt`, not committed.
