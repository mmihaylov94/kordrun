# D040 result: admission lock (W-impl-b pass 2)

Status: completed. Verbatim final report returned by runtime a68c3a960cf1fc832. Telemetry from the task notification:
248990 subagent tokens, 43 tool uses, 1595432 ms.

---

Pass 2 (the admission lock) is in place, but `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` ended with 32 tests: 25 pass, 3 fail, 4 skipped. I reran each failure in isolation, and none of them comes from the lock; the details are under "Check results". Nothing was committed.

**The lock** (`evidence/verify-run.lock`):
- **Creation:** exclusive creation of the file itself (`wx`, so O_EXCL / CREATE_NEW), never a temporary file linked into place. It holds the holder's PID, a token, and the acquisition time.
- **What it covers:**
  - the completed-evidence recheck, using a fresh listing of `NNN-verification.json` taken under the lock, so a run that finished in the meantime is reused;
  - the `run-in-progress` and `run-status-unknown` checks;
  - `scanRuns`;
  - the claim: allocating the run, writing the content manifest and the first `state.json` with `runner_pid`, or the resume state write.
- **Release:** a try/finally releases it before the first command starts and on every return or throw inside admission. It only removes the file if the token is still its own.
- **Hold:** the admission hold now sits inside the locked region, so B blocks on the lock and only reaches the hold after A has claimed. Right before claiming, the holder re-checks that the lock is still its own; if not, it refuses `run-in-progress`.
- **Contention:** while the holder is alive, the other call polls every 100 ms for up to 60 s. It then refuses with exit 3 `run-in-progress`, details `{admission: true, holder_pid, waited_ms}`, and writes nothing. Both bounds can be injected through `deps.admissionWaitMs` and `deps.admissionPollMs`.
- **Stale locks:** a lock counts as stale in any of these cases:
  - its holder PID is dead;
  - the PID is our own, meaning a previous process with the same PID left it;
  - it is older than 10 minutes;
  - it stays empty or unreadable for 5 s.

  A stale lock is renamed aside under a unique name, so only one of two recoverers gets it. The recoverer then checks what it moved: a live lock that someone created in the meantime is put back by exclusive link, anything else is deleted. Acquisition is then retried by exclusive creation, so two recoverers never both win.
- **Remaining gap:** the put-back can lose to a third concurrent creator. The holder's re-check right before claiming shrinks that window but doesn't fully close it.
- **Shell check:** a missing shell is now refused before the lock or the evidence directory is created, when there is no completed evidence to reuse. Otherwise it is refused under the lock, after the recheck, so `already-verified` still works without a shell.
- **New task-file helpers** in `plugin-runtime.mjs` (`createTaskFile`, `removeTaskFile`, `moveTaskFile`) refuse links and paths outside the task. They are exposed through `consumerDeps`.
- **Unchanged:** resume, the abandoned-run listing, the R1 rule and already-verified reuse. The criterion 18 and 19 tests pass.

**New tests in `tests/verify-run.test.mjs`:**
- `verify run: an admission lock left by a dead process is recovered and the run proceeds (F001 F1)`: runs through the CLI. It asserts exit 0 and `recorded`, and that no `verify-run.lock*` file remains.
- `verify run: a live admission holder makes another call wait a bounded time, then refuse run-in-progress and write nothing (F001 F1)`: runs in-process with a 400 ms wait bound. It asserts the details, that nothing ran, that no file was written or removed, and that the holder's lock bytes are unchanged.
- The F3 test now uses a shared in-process helper.

**Docs:**
- `plugin/skills/test/SKILL.md`: a `run-status-unknown` line and a short description of the lock.
- `plugin/docs/WORKFLOW.md` and `docs/USER_WORKFLOWS.md`: the lock and the contention refusal.
- `plugin/docs/AUDIT.md`: the lock file in the evidence layout.

**Check results:**
- **Race test:** it fails, but only in its own cleanup hook, with `ENOENT ... .scratch\hold\admission` at `tests/verify-run-race.test.mjs:102`. The fixture's cleanup removes the project first, then the test's hook writes the hold file into the removed directory. I ran a scratch copy that differs only by try/catch around those two cleanup writes, and it passes: B is refused `run-in-progress`, each command runs once, and the third call returns `already-verified`. W-tests needs to make those two writes tolerant; I didn't edit the file.
- **F3 listing test:** passes.
- **All my new tests:** pass, except F4's file-symlink part, which skips here on EPERM.
- **The two criterion 20 tests** failed in the combined run while the machine was heavily loaded (828 s for the run, against about 3 min normally).
  - The over-limit test passes when run alone; it failed only on its "under 50 s" timing check.
  - The `--timeout-minutes` test also fails with HEAD's versions of my three tool files, so the lock didn't cause it. The test's timer preload cuts any timer of 60 s or more to 1.5 s. In a scratch reproduction, `unit` was recorded `timed_out: true` after 2.1 s with empty output, because starting the fake check took longer than 1.5 s under the current load. It passed in my earlier runs and should pass again when the machine isn't busy. That timing margin belongs to the test owner.
- **The 4 skips:** the D028 symlink test and F4's symlink part (EPERM here), the R3 SIGTERM test (POSIX only), and criterion 24 (Git Bash is always found on this machine).

Files changed:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs (pass 1 only)
- c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
