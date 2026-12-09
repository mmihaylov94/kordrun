# D029: implementer B, Linux shell label (resume)

Your D028 fix is confirmed on Linux. The coordinator ran it in WSL Ubuntu with Node 22.23.5, using
`node --test tests/verify-run.test.mjs tests/bookkeeping-replay.test.mjs`. With the fix, the D028 regression test and
the R3 SIGTERM test pass. With HEAD's process-runner, 22 tests fail, including the D028 regression.

Three tests still fail on Linux with the fix:
- criterion 16, `tests/verify-run.test.mjs:136`;
- criterion 22, posix corpus, `tests/verify-run.test.mjs:573`;
- their parent test.

All three assert that `execution.shell_executable` is a name, never a path:
`/^(sh|bash)(\.exe)?$/`. The actual value is `'/bin/sh'`, because `resolveShell('posix')` on Linux returns
`label: '/bin/sh'`. Your own doc comment on `resolveShell` says `label` is "a short, path-free name written into
evidence".

## Decision (coordinator)
The label for the Linux posix shell becomes `sh`. The executable stays `/bin/sh`. The tests are correct and must not be
weakened. The coordinator updates the two doc lines in plugin/docs/AUDIT.md and plugin/docs/WORKFLOW.md that list
`/bin/sh` as a label.

## Fix
- Owned file: `tools/workflow/process-runner.mjs` only.
- Change the label. Check that nothing else compares against the `/bin/sh` label: `verify-run.mjs` state identity,
  the evidence validator in `verification.mjs`, and the replay fixtures. Report any match; do not edit outside the
  owned file without saying so.
- Run `node --test tests/verify-run.test.mjs` on Windows and report the result. The coordinator reruns the Linux suites
  in WSL.
- Do not commit or push.

## Return
- The diff.
- Any other place that used the label.
- The check result.
