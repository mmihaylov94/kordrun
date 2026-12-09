# D042 result: race regression passes with the lock (W-tests)

Status: completed. Verbatim final report returned by runtime a39ceb39605385e8d. Telemetry from the task notification:
91215 subagent tokens, 3 tool uses, 72567 ms.

---

With the admission lock in place, `node --test tests/verify-run-race.test.mjs` passed both times (2 tests, 0 fail, 0 skipped). The ENOENT cleanup failure is gone.

**The fix.** In the `t.after` hook of the race test, the release-file write and the hold-file write are now each wrapped in a try/catch. They tolerate a project directory that the fixture cleanup has already removed. The children are still killed afterwards. I did not touch any assertion.

**Run 1** (total 22.2 s):
```
✔ verify run: two simultaneous runs cannot both execute, the second is refused run-in-progress (follow-up F001, F1) (21917.6ms)
✔ processAlive: a failed Windows process listing is unknown, never not running (follow-up F001, F3) (102.9ms)
ℹ tests 2  ℹ suites 0  ℹ pass 2  ℹ fail 0  ℹ cancelled 0  ℹ skipped 0  ℹ todo 0
ℹ duration_ms 22246.2503
```

**Run 2** (total 33.0 s):
```
✔ verify run: two simultaneous runs cannot both execute, the second is refused run-in-progress (follow-up F001, F1) (32335.9ms)
✔ processAlive: a failed Windows process listing is unknown, never not running (follow-up F001, F3) (443.0ms)
ℹ tests 2  ℹ suites 0  ℹ pass 2  ℹ fail 0  ℹ cancelled 0  ℹ skipped 0  ℹ todo 0
ℹ duration_ms 33016.9327
```

The race test took 22 s and 32 s while the machine was loaded, against about 40 to 48 s for the earlier run without the lock. That earlier run included a 25 s wait for the second process to end.

I changed only `c:\Users\mmiha\Programming\kordrun\tests\verify-run-race.test.mjs`.
