**D049 (F002) verdict: conditional pass.** The fix is correct against all six acceptance criteria. I found no blocker or major issue: two minor findings and three nits.

I read the working-tree files. I have no git tool, so I could not confirm the diff scope against `1d326cd` or the fingerprint `4e6ca086…`. Like you asked, I ran nothing. D047 was already answered in my previous message, and that verdict stands.

**Acceptance criteria**
1. **Claim held through publication: met.**
   - After the last command the owner writes `active = {...idle, phase: 'publishing'}` with its own `runner_pid` (`tools/workflow/verify-run.mjs:611`).
   - It writes the evidence and clears the claim only while holding the lock (`:643-649`).
   - A retry holding the lock either finds the evidence (already-verified, `:513-525`) or finds a run with no evidence and a live runner, which gives `run-in-progress` (`:241-247`).
   - This also closes the plan's second window: the evidence can no longer appear between a retry's recheck and its active-run check.
2. **Commands and after-run manifest outside the lock: met.** The manifest is built at `:616-623`, before the lock is taken at `:643`. `releaseAdmission` runs in `finally`, so a failed write still releases the lock.
   - If the evidence write throws, the claim stays with the owner's PID. Once the owner exits, the next call resumes the run.
   - If clearing the claim throws, the evidence already exists, so `runInProgress` skips that run.
3. **Recovery: met.** If the owner dies, its claim has a dead PID and no child, so the next call resumes the run with every result done, executes nothing and publishes (`:617`, `:588`). Interrupted-run recovery and evidence reuse are unchanged.
4. **Unbounded wait: no deadlock.**
   - Nothing that holds the lock ever waits on the owner: admission refuses, and another owner's publication only writes.
   - A live holder is broken as stale after 10 minutes (`:326`).
   - A lock left behind by the owner's own admission counts as stale, because it carries the owner's own PID, so the owner cannot block itself.
   - `changed-during-run` publishes the same way and still exits 1 (`:652-655`).
5. **Regression test: met** (`tests/verify-run-race.test.mjs:167-214`).
   - It checks that A reached the hold before B starts.
   - B runs synchronously without the hold variable.
   - It asserts exactly one `*-verification.json`, each command run exactly once, and C getting already-verified.
   - The hold is undefined unless the variable is set (`tools/workflow/plugin-runtime.mjs:686-688`).
   - The recovery test is `tests/verify-run.test.mjs:200-224`.
6. **Docs: partly met.** See minor 1.

**Minor**
1. **`plugin/docs/AUDIT.md` no longer matches the code.** It was not updated, and three things are now wrong or missing:
   - `:385` says `evidence/verify-run.lock` exists "only while one call is being admitted". It is now also held during publication.
   - `:381` says `state.json` records only the active child PID. It now holds the owner's claim, including `phase: "publishing"`.
   - `:390-391` documents `KORDRUN_TEST_VERIFY_ADMISSION_HOLD` as test-only, but the new `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` is not mentioned, although the D044 nit set that convention.

   Fix: amend those sentences. Optionally, add "and during publication" to `plugin/skills/test/SKILL.md:72-74`.
2. **A Windows file error at publication still makes the owner report an error (not reproduced).** `acquireAdmission` rethrows any lock-creation error other than EEXIST (`verify-run.mjs:388-391`). Before F002 that could only happen before any command ran. Now it can happen at `:643`, after every command has run.
   - On Windows, a briefly locked or delete-pending lock file (another call releasing it, or an antivirus scan) can fail with EPERM, EACCES or EBUSY.
   - The owner then exits with an error even though every command ran once. That is the same kind of symptom F002 set out to fix. A retry does recover (resume, nothing executes).
   - Whether it happens in practice depends on how Windows and Node delete files, which I did not check.

   Fix: treat EPERM, EACCES and EBUSY like EEXIST and poll, at least when `waitMs` is `Infinity`. Or fix it later and record why.

**Nits**
- `plugin/docs/WORKFLOW.md:279` and `docs/USER_WORKFLOWS.md:548-549` still define `run-in-progress` as a live child process only. The new sentences (`WORKFLOW.md:289-292`, `USER_WORKFLOWS.md:554-556`) are accurate, but those definitions now undersell it. `WORKFLOW.md:290` could also mention the 10-minute stale limit on the wait.
- The second window is closed by design, but no test covers it; the regression only exercises the first window.
- A's publication hold releases itself after 60 s. If B took longer than that under heavy load, the test would fail rather than falsely pass.

**Unverified**
- That the diff covers exactly the six listed files, and the snapshot fingerprint.
- The failing-first output, which I have only from `follow-ups/F002/agents/048-impl-b-publish-result.md`.
- The focused suites on this snapshot, which you are running.
- Linux behaviour: the implementer verified only on Windows.

**Gate conditions**
- Your focused run of `tests/verify-run.test.mjs` and `tests/verify-run-race.test.mjs` on this snapshot shows 0 failures, with both F002 tests and the F001 lock tests passing.
- Minor 1 is fixed, or carried with a reason. Minor 2 is fixed, or recorded as a known limitation.
- Both required hosted checks pass on the committed head (`ci wait --timeout-minutes 45`).
