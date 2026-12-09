The publication poll is now bounded and Windows-only, and all 5 F002 tests pass. Nothing was committed and the audit was not touched.

**Code (`acquireAdmission` in `tools/workflow/verify-run.mjs`):**
- At publication, EPERM, EACCES or EBUSY from creating the lock is now polled only on Windows. The platform comes from `deps.platform`, defaulting to `process.platform`, so tests can set it.
- Polling stops once these errors have lasted `LOCK_WAIT_MS` (60 s); tests can shorten that through `deps.publishBusyLimitMs`. The timer starts at the first busy error and resets once creation gets past it.
- After the limit, and at once on other platforms, the original error is thrown. No evidence is written and the owner's claim stays in `state.json`, so once the owner has exited, a retry resumes and publishes without executing anything again.
- Admission is unchanged: it fails at once on these errors.

**Tests (`tests/verify-run.test.mjs`):**
- **Persistent EPERM at publication:** `verify run: a persistent EPERM at publication fails after the bound and a retry resumes and publishes without executing (F002)`.
  - The call rejects with EPERM after the injected 300 ms bound.
  - No `*-verification.json` exists, and the claim is still `phase: "publishing"` with the owner's PID.
  - With that PID set to a dead one, the retry through the CLI returns `resumed` with a passing verdict and no new executions.
- **EPERM at admission:** `verify run: an EPERM from the lock file at admission fails at once, before any command runs (F002)`. It makes one lock attempt, no polling, and runs nothing.
- **Existing m2 test:** it now sets `platform: 'win32'`, so it still passes on Linux CI, where the code no longer polls.

**Results:** `node --test --test-name-pattern="F002" tests/verify-run.test.mjs tests/verify-run-race.test.mjs` gave 5 tests, 5 pass, 0 fail, 0 skipped. These cover the race regression, recovery after the owner dies, the brief-EPERM case, and the two new tests.

**Docs:** in `plugin/docs/WORKFLOW.md`, the publication sentence now says:
- polling happens only on Windows, for up to 60 s;
- after that, and at once on other platforms, the owner fails with no evidence written and keeps its claim;
- once it has exited, a retry resumes, executes nothing and publishes.

I removed the earlier "ends at the latest" claim for this path; the 10-minute stale limit now applies only to waiting for a live admission. `docs/USER_WORKFLOWS.md` and `plugin/docs/AUDIT.md` don't describe this polling, so I left them alone.

Files changed:
- tools/workflow/verify-run.mjs
- tests/verify-run.test.mjs
- plugin/docs/WORKFLOW.md
