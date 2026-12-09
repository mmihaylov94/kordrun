# D038 result: race and listing regressions written and run before the lock (W-tests)

Status: completed. Verbatim final report returned by runtime a39ceb39605385e8d. Telemetry from the task notification:
88335 subagent tokens, 14 tool uses, 338050 ms. Note: W-impl-b's pass 1 (D037, still running) had already added the
admission hold and the F3 change when this ran, so the F3 regression was not observed failing before its fix.

---

I wrote `tests/verify-run-race.test.mjs` with the two regressions. Run against the current working tree, the F1 race test fails and the F3 listing test passes (2 tests, 1 pass, 1 fail, about 48 s).

**Race test (F1): fails now, on the assertion about B.** The admission hold is already present in the code, so this is not a missing-hook failure. A reached the hold and no command ran. B then also passed the hold while A was still inside admission, so both processes were admitted. The test stops on:

```
AssertionError: B passed the admission hold while A was still inside admission, so both processes were admitted
```

In the first run, A exited 1 and B exited 0 with status `resumed`. A died on `EEXIST: file already exists, link '...\evidence\001-run\01-unit.json.tmp-...' -> '...\01-unit.json'`, so the two processes collided on the same run directory. In the second run both exited 0 and B printed its own evidence.

I left the assertions unchanged. When it fails, the test also prints each process's stdout, stderr and exit status.

**How the race test works.**
- It uses the existing fake check. The first command appends a line to `.scratch/exec/log.jsonl`, which serves as the counter file, and it holds open until `releaseChecks` writes the release file.
- A starts with `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` set, and the test waits for its `.reached` file.
- B then starts, and the test gives it a bounded grace period (the larger of 6 s and three times A's time to reach the hold).
- The test then writes the hold file, waits for the first command to start, and waits up to 25 s for B to end.
- After that it releases the command and asserts the rest:
  - B exits 3 with kind `kordrun-precondition` and code `run-in-progress`.
  - A exits 0 with status `recorded`, a passing verdict and evidence that `verify check` accepts.
  - Each command ran exactly once.
  - A third call returns `already-verified` with zero new executions.
- Every wait is bounded. `t.after` kills the children and writes the release and hold files.
- It uses the fixture's `SHELL`, so it covers powershell on Windows and posix on Linux. I ran it only here on Windows.

**Listing test (F3): passes, on every platform.** It uses a PID of a process the test started that has already exited, and calls `processAlive(pid, { tree: true, platform: 'win32', sinceMs, listProcesses: () => null })`. It expects `'unknown'` and gets it, so W-impl-b's first pass already covers F3. I added three control assertions:
- With `listProcesses: () => []`, the result is `false`.
- A live PID (`process.pid`) is `true` whatever the listing says.
- With `tree: false`, an ended PID is `false` without touching the listing.

**Assumptions about the lock.**
- With the lock in place, B must neither reach the hold nor exit while A is still held. If W-impl-b's lock-wait bound is shorter than that grace period, B would give up and refuse early. That is acceptable behaviour, and I deliberately did not assert that B stays alive. Tell me the lock-wait bound if you want a tighter check.
- The `processAlive` option name `listProcesses` and its return convention (`null` means failure, `[]` means an empty listing) come from the instruction text. I could not check them against the new code.

I edited no implementation files. W-impl-a still needs to add the file to `package.json`'s test list.

The file is `c:\Users\mmiha\Programming\kordrun\tests\verify-run-race.test.mjs`. I'm ready to run it again once the lock lands.
