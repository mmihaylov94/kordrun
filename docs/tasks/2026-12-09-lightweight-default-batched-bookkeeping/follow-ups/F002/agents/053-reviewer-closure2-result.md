**D053 (F002 closure after repair round 2) verdict: closed.** I found nothing remaining. Closure still depends on your focused suite run on this snapshot and on both required hosted checks passing on the committed head.

I read the files only. I could not confirm the snapshot fingerprint `f0dd8c45…` without a git tool, and I ran nothing.

**Your four checks**
- **Polls only on Windows, and only for a limited time: yes.**
  - Polling needs all three of: the publication call, `platform === 'win32'`, and EPERM, EACCES or EBUSY (`tools/workflow/verify-run.mjs:400`).
  - It stops once those errors have lasted `LOCK_WAIT_MS` (60 s), counted from the first busy error (`:402-403`). The timer resets once lock creation gets past the error (`:407`).
  - Real runs cannot switch this off by accident. `deps.platform` falls back to `process.platform` (`:387`), and the runtime never sets `deps.platform` for verify run. The only `platform` in `tools/workflow/plugin-runtime.mjs` (`:327`) belongs to a different object, not these deps.
- **Rethrows with the claim recoverable: yes.**
  - After the limit, or at once on other platforms, the original error is thrown (`:405`).
  - At that point the lock was never created, so there is nothing to release. The throw comes before the `try`/`finally` at `:660-665`, which is correct.
  - No evidence has been written, and the claim stays at `phase: "publishing"` with the owner's PID. Once the owner exits, the resume path publishes with nothing re-executed.
  - `tests/verify-run.test.mjs:253-285` asserts all of this: the rejection after a 300 ms limit, more than two attempts, no evidence file, the claim kept, and a retry that returns `resumed` with a passing verdict and no new executions.
- **Admission unchanged: yes.** Admission's wait is finite, so `busy` is always false there and the error is thrown on the first attempt. `tests/verify-run.test.mjs:287-297` covers it: one lock attempt, nothing run.
- **Docs match: yes.**
  - `plugin/docs/WORKFLOW.md:293-297` says Windows only, up to 60 s, then failing with no evidence while keeping the claim, then a retry after the owner has exited.
  - The 10-minute stale limit at `:291-292` now applies only to waiting for a live admission, which is accurate.
  - `docs/USER_WORKFLOWS.md` and `plugin/docs/AUDIT.md` don't describe this polling, so they don't contradict it.

**Tests on Linux:** the brief-EPERM test (`tests/verify-run.test.mjs:233`) and the two new tests set `platform: 'win32'`, so they exercise the polling code on Linux CI too.

**Unverified**
- The snapshot fingerprint.
- Your focused suite run on this snapshot, and Linux results until hosted CI runs.

**Carried, not blocking:** the two D049 test nits (no test for the second window; the 60 s self-release of the publication hold) and the F001 break-file limit.
