# Evidence 011: `npm run check` on candidate C1, second full run

- Snapshot: C1, content fingerprint 38397d66… (evidence/007-content-manifest-c1.json), unchanged since the aborted run
  in evidence/010.
- Environment: Windows 11 Home 10.0.26300, Node from nvm4w; run by the coordinator 2026-12-08 19:00-19:57 (+02:00) with
  other load on the machine (Dayflow collector, Codex processes). Duration 3422.5 s, about twice the S1 run (1501.8 s).
- Command: `npm run check` (validate, then the full `node --test` list).
- Result: exit 1. tests 1718, pass 1668, fail 2, cancelled 0, skipped 48. Validate passed. No hang.
- The two failures, both step 7 collector process tests in files that step 8 does not change:
  - `tests/collector-upgrade.test.mjs` "AC-10: an upgrade disables the task, stops the old collector, swaps the files,
    recreates the task, enables and runs it; the new collector has a new identity" (146.2 s): the fake scheduler still
    saw the old collector's lock when the task was recreated (`create.lock` true, expected false).
  - `tests/kordrun-cli.test.mjs` "AC-07: a repeated init reports unchanged, changes no hash and keeps the same collector
    process" (70.6 s): the CLI reported `unchanged` with the same collector instance, then the test's final health query
    returned null (`Cannot read properties of null (reading 'instance_id')`, line 126).
- Isolated reruns, 2026-12-08 19:58-19:59, same content:
  - `node --test --test-name-pattern="^AC-07: a repeated init reports unchanged" tests/kordrun-cli.test.mjs`: exit 0, 1/1 pass (27.8 s).
  - `node --test --test-name-pattern="^AC-10: an upgrade disables the task" tests/collector-upgrade.test.mjs`: exit 0, 1/1 pass (31.6 s).
  - `node --test --test-name-pattern="app-renamed is restored" tests/kordrun-recovery.test.mjs` (the evidence/004 and
    evidence/010 failure): exit 0, 1/1 pass (31.5 s).
- Step 8 changes in `tools/cli/lifecycle.mjs` (reviewed against the branch base): exports of existing helpers, the
  `plan-hash-required` exit mapping, `permissions/` added to the install-directory overlap refusal, and the permissions
  records step in `remove`. None is on the collector stop, start, lock or health path these assertions observe.
- Classification: load-dependent timing failures in step 7 collector process tests (three different ones across three
  full runs: AC-13 in S1 and C1-aborted, AC-07 and AC-10 here), each passing in isolation; not a step 8 regression.
  The local full check is therefore not clean on this machine under load; the required hosted Linux and Windows checks
  on the final PR head are the delivery gate and are recorded separately. Follow-up FU-2: these step 7 tests wait on
  real collector processes with fixed timing and can fail on a loaded machine.
- Cleanup: the temporary test folder left by the stopped run in evidence/010 (`%TEMP%\dayflow-collector-test-yl3akk`)
  was deleted; no other test processes or test scheduled tasks remained.
- All permissions test files passed in this run; their skips are the POSIX-only and symlink (EPERM) cases.
