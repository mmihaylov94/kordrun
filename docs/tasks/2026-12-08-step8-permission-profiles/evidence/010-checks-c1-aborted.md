# Evidence 010: `npm run check` on candidate C1, aborted after a hang

- Snapshot: C1, content fingerprint 38397d66… (evidence/007-content-manifest-c1.json), the live-tested candidate.
- Environment: Windows 11 Home 10.0.26300, Node from nvm4w; started by the coordinator 2026-12-08 13:45 (+02:00) in
  the background, with other load on the machine (Dayflow collector, Codex processes).
- Log stopped growing at 14:23. At 18:58 the run was still alive: `node --test` was running
  `tools/workflow/collector.test.mjs` (process isolation, `--test-timeout=0`) and waiting on a test collector it had
  started at 14:16 (`collector.mjs run --data-dir %TEMP%\dayflow-collector-test-yl3akk\audit-home --port 55780`).
- The coordinator stopped only the check's own processes (npm run check, npm test, the node --test runner, the
  collector.test.mjs child and its test collector and worker). The real Dayflow collector and unrelated processes were
  left running. The recorded `exit=127` is the result of that stop, not a test verdict.
- Before the hang, one failure was reported: `tests/kordrun-recovery.test.mjs` "AC-13: an update that dies after
  app-renamed is restored by kordrun recover, whole release and nothing left behind" (43.9 s), the same step 7 test
  that failed under load in evidence/004 and passed in isolation. The failure detail was not printed because the run
  never reached its summary. All other completed tests, including every permissions test file that had run, passed.
- `tools/workflow/collector.test.mjs`, `tools/workflow/collector.mjs` and `tests/kordrun-recovery.test.mjs` are not
  changed by step 8.
- This run does not close the check gate. The full check is run again on unchanged content.
