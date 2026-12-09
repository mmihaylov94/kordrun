# D045 result: stale-lock break file, run-status-unknown limit, hold note (W-impl-b, repair 1)

Status: completed. Verbatim final report returned by runtime a68c3a960cf1fc832. Telemetry from the task notification:
271129 subagent tokens, 23 tool uses, 413119 ms.

---

The repair round is done, and the single requested run of `node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs` passed: 32 tests, 28 pass, 0 fail, 4 skipped, about 290 s. The race test and the two criterion 20 tests that failed last time all pass in this run. Nothing was committed.

**m1 (stale-lock window):**
- Recovering a stale lock now first takes an exclusively created `evidence/verify-run.lock.break`.
- Holding it, the recoverer reads the lock again. It sets the lock aside and deletes it only if it is still the lock judged stale: the same token, or still empty or unreadable. Acquisition is then retried by exclusive creation.
- While a stale lock exists, nobody can create a new one, its dead holder can't release it, and other recoverers are locked out. So the file that gets moved is always the one judged stale.
- I removed the put-back path, and the now-unused exclusive option of `moveTaskFile`.
- A break file left by a dead recoverer is removed by the same rule: dead PID, our own PID, older than 30 s, or empty or unreadable for 5 s. It is re-read before removal.
- **Remaining limit, documented:** two calls that judge the same leftover break file stale at the same moment can both proceed. That needs a recoverer that died inside its few file operations, plus calls running at the same time.
- The stale-lock test now also plants a dead process's break file, and asserts that no `verify-run.lock*` file is left behind.

**m2:** `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`, `plugin/skills/test/SKILL.md` and `docs/USER_WORKFLOWS.md` now say plainly what happens when the process listing keeps failing:
- Every verify run for the task stays refused, including calls with other inputs.
- There is no override.
- Recovery is to restore the Windows PowerShell `Get-CimInstance` process listing, after making sure the recorded command has ended.

**Nit:** `AUDIT.md` now says that `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` is test-only, writes `<path>.<pid>.reached`, and pauses until `<path>` exists, for at most 60 s.

The admission description in `WORKFLOW.md`, `AUDIT.md` and the test skill now matches the code, including the break file and its limit.

**Skipped tests:**
- The D028 symlink test and F4's symlink part, because creating symlinks fails with EPERM here.
- The R3 SIGTERM test, which is POSIX only.
- Criterion 24, because Git Bash is always found on this machine.

Files changed this round:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\test\SKILL.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
