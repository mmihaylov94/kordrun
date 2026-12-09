I fixed the evidence publication race. The new regression failed on the old code and passes with the fix, and the focused run ended with 34 tests, 30 pass, 0 fail, 4 skipped. Nothing was committed, pushed or written to the audit.

**Failing-first output** (`node --test --test-name-pattern="F002" tests/verify-run-race.test.mjs`, with the publish hold wired but the fix not yet applied):
- Test: `verify run: a call during the owner's publication is refused run-in-progress and the owner publishes once (follow-up F002)`
- `AssertionError [ERR_ASSERTION]: B must be refused while A publishes` (actual 0, expected 3)
- B: exit 0, `{"kind":"kordrun-verification-run","status":"resumed","evidence_path":"evidence/001-verification.json"}`
- A: exit 1, stderr `EEXIST: file already exists, link '...\evidence\001-verification.json.tmp-...' -> '...\evidence\001-verification.json'`

**Fix:**
- After the last command, the owner now writes `active = {runner_pid: ownPid, child_pid: null, command_id: null, sequence: null, started_at, phase: 'publishing'}` instead of clearing it. The existing `runInProgress` check already treats that as a live owner through the runner PID, so B gets `run-in-progress`.
- The after-run manifest and the evidence text are still built outside the lock.
- The owner then takes the admission lock, writes `NNN-verification.json`, clears `active`, and releases the lock in a `finally`. `checkEvidence` and the output happen after the release, and no command runs under the lock.
- A call holding the lock therefore sees either a live owner or the committed evidence. That also closes the plan's second window, where the evidence file could appear between a retry's recheck and its active-run check.
- The owner waits for the lock without a time limit. Admission runs no commands, and a lock older than 10 minutes is recovered as stale, so the wait always ends.
- An owner that dies while publishing is recovered by the existing resume path: its PID is dead and every result is complete, so the retry executes nothing and publishes.
- The test-only hold `KORDRUN_TEST_VERIFY_PUBLISH_HOLD` uses the same helper as the admission hold, generalized to take the variable name, and is inert unless set. It pauses after the claim is written, before the lock is taken.

**Tests:**
- **Race regression** (above): with the fix, B is refused with exit 3 `run-in-progress` and executes nothing. A then exits 0 with `recorded` and a passing verdict. Exactly one `*-verification.json` exists, each command ran once, and C returns `already-verified` without executing anything.
- **Recovery test**, `verify run: a run whose owner died while publishing is resumed, executes nothing and is published (F002)`:
  - It runs once, deletes the evidence file, and plants a `publishing` claim with a dead runner PID.
  - The retry returns `resumed` under the same evidence number with a passing verdict, executes nothing, and leaves `active` null.

**Focused run** (`node --test tests/verify-run.test.mjs tests/verify-run-race.test.mjs`): the 4 skips are the D028 and F4 symlink tests (EPERM here), the R3 SIGTERM test (POSIX only), and criterion 24 (Git Bash is always found on this machine). Both F002 tests pass.

**Docs:** one or two sentences each in the existing admission paragraphs of `plugin/docs/WORKFLOW.md` and `docs/USER_WORKFLOWS.md`.

**Limitations:**
- This was verified only on Windows; Linux runs in hosted CI.
- If an admission holder hangs while still alive (for example on the test admission hold), the owner keeps waiting until that lock is 10 minutes old and gets recovered as stale.
- The break-file limit from F001 still applies: two calls that judge the same leftover break file stale at the same moment can both proceed.

Files changed:
- tools/workflow/verify-run.mjs
- tools/workflow/plugin-runtime.mjs
- tests/verify-run-race.test.mjs
- tests/verify-run.test.mjs
- plugin/docs/WORKFLOW.md
- docs/USER_WORKFLOWS.md
