**D051 (F002 closure) verdict: not closed yet.** m1 and the doc nits are fixed, and m2 is fixed for a brief error. But the check you asked for fails: a persistent error makes the publication wait spin forever. That is one remaining minor finding with a small fix.

I read the files only. I could not confirm the snapshot fingerprint `233029bd…` without a git tool, and I ran nothing.

**Fixed**
- **m1 (AUDIT.md):** `plugin/docs/AUDIT.md:381-394` now covers the owner's claim and `phase: "publishing"`, the lock existing during admission and publication, and `KORDRUN_TEST_VERIFY_PUBLISH_HOLD`. `plugin/skills/test/SKILL.md:74-75` now covers the lock taken again during publication.
- **Doc nits:** the `run-in-progress` definitions now include an owner that is publishing and a call being admitted (`plugin/docs/WORKFLOW.md:279-280`, `docs/USER_WORKFLOWS.md:548-550`). `WORKFLOW.md:291-292` now mentions the 10-minute stale limit.
- **Admission unchanged:** the new polling applies only when `waitMs === Infinity` (`tools/workflow/verify-run.mjs:396`), which only publication passes. Admission's wait is finite, so it still fails on these errors, before anything runs.
- **m2, brief error:** `tests/verify-run.test.mjs:227-249` injects one EPERM at the first publication attempt and asserts the owner records, publishes and releases the lock.

**Remaining (minor): the publication poll has no bound** (`verify-run.mjs:396`)
```js
if (waitMs === Infinity && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) { await sleep(pollMs); continue; }
```
- **No bound:** the `continue` skips the lock read, the stale rules and the wait check. With a persistent EPERM, EACCES or EBUSY, the owner polls forever and prints nothing.
- **Other calls blocked:** the owner's claim is held by a live PID, so every other verify run on the task is refused `run-in-progress` until someone kills the owner. After the kill, recovery by resume works.
- **Persistent cases:** a Windows file stuck delete-pending while some process keeps a handle open, or a permission change. On Linux, EACCES is a real permission error, not a busy file, and the code polls it on every platform.
- **Docs mismatch:** `WORKFLOW.md:291-292` says the wait "ends at the latest" after 10 minutes and that the polling is "on Windows". Neither holds for this path.
- **Fix:**
  - Record when the first busy error was seen and clear it once lock creation gets past that error.
  - Throw the original error once busy errors have lasted past a limit: `LOCK_WAIT_MS`, or `LOCK_MAX_AGE_MS` to match the stale rule. A retry then resumes and publishes with nothing re-executed.
  - Optionally poll only on win32.
  - Add a test with a persistent injected EPERM and a small limit (asserting the call throws or exits non-zero and leaves the claim recoverable), and correct `WORKFLOW.md:292`.
- **If you accept it instead:** record it as a known limit, and correct the "ends at the latest" wording in `WORKFLOW.md:291-292`.

**Nit:** no test confirms that admission still fails on an injected EPERM. That is the guard for "admission unchanged", which I checked only by reading the code.

**Unverified:**
- The snapshot fingerprint.
- That the m2 test fails without the fix: D050 says it did not check this.
- Your focused suite run on this snapshot.
- Linux behaviour: the implementer verified only on Windows.

**Closure conditions:**
- The remaining minor is fixed, or accepted as a recorded limit with the doc wording corrected.
- Your focused run of `tests/verify-run.test.mjs` and `tests/verify-run-race.test.mjs` shows 0 failures.
- Both required hosted checks pass on the committed head (`ci wait --timeout-minutes 45`).
