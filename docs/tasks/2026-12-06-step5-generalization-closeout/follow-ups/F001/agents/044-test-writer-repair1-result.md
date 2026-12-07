All 31 tests in `tests/override-runtime.test.mjs` pass on the integrated tree: 31 run, 31 pass, 0 fail, 0 skipped, 342.6 s. I ran only that file, as the sole runner, on Windows. I changed no production code and committed nothing. Linux and WSL were not run.

## What changed (`tests/override-runtime.test.mjs` only)

**F5, host name.**
- The runtime under test now reports a unique fake host name, `kordrun-host-canary-q4z8`.
  - `useFakeHost(p)` sets `NODE_OPTIONS` to import a preload that fakes `os.hostname()`, and sets `KORDRUN_TEST_HOSTNAME`. The `startedLocked` wrapper applies it to the lock tests (OV-23, 24, 25a-c) and OV-26.
  - The locks the tests build carry the same fake host through `ownSpace()` and `oldLockRecord`, so "same process space" still holds.
- `expectLocked` now forbids that token in stdout and stderr. The old check forbade the real host name when it was 6+ characters, and a host called `machine` would have matched the fixed message words.

**F5, dead PIDs.**
- The expected takeovers no longer use `deadPid()`.
  - They cover OV-24 override, OV-24 resume, OV-22's killed-writer lock, and the new OV-28.
  - They use `killOutcome(p, code, pid)`, which forces `process.kill(pid, 0)` to throw ESRCH. The PID is the test runner's by default, and OV-22 uses the killed writer's recorded PID, so a reused PID cannot affect the result.
  - The runner is alive, so it can never be the runtime's own PID.
- Refusal cases keep real dead PIDs. A reuse there only makes the runtime refuse more.

**F5, OV-25a.** Both races now assert the refusal reason matches `cannot check that holder: it ran in another process space`, not just `task-locked`.

**F2 and F6b recovery text.** `expectLocked` now also requires `<git-dir>/kordrun/locks/<name>.lock.takeover` and `git rev-parse --git-dir` in every refusal, and the lock-path checks cover the `.takeover` label.

**New OV-28a, claim file.** It checks the following, each by override and by resume where relevant:
- A dead same-space lock with an existing claim is refused with a reason containing `taking over`. The claim can hold valid JSON, be empty, or hold garbage. The lock, the claim and all task files keep their bytes.
- A directory at the claim path is refused with a reason that mentions `claim`. The directory is left alone and the lock bytes are unchanged.
- Once the claim is gone the takeover succeeds with the exact stale note.
- After a successful takeover, `readdirSync(locks)` is empty, so no claim and no `.stale-` file remains. This is also asserted in OV-24.

**New OV-28b, deterministic two-contender takeover.**
- A preload on the first process hooks `fs.unlinkSync`. When the first process is about to remove the stale lock and its claim exists, it synchronously runs a second contender with a different override.
- The second is refused with `taking over` and only the first enters. The records, evidence, `resume` unchanged and `report` all confirm this. The refused contender then retries successfully.

## Before-fix evidence (D038-like copy)
I used a scratch clone with the current tree, but `takeOverLock` reverted to rename-and-compare and the recovery text reverted to the D038 wording. I ran `OV-2[3-8]`: 9 tests, 1 pass, 8 fail.
- **OV-28a:** first failure is `0 !== 3`. An existing claim is ignored and the takeover proceeds.
- **OV-28b:** first failure is `the second contender ran inside the first one's claim window`, because no claim window exists.
- **OV-23, OV-24, OV-25a, OV-25b, OV-25c and OV-26:** each fails first on the missing `.lock.takeover` recovery text.
- **OV-27:** the one that still passes.

## Notes
- The D038-like copy is my reconstruction, since no D038 snapshot was kept, so it reflects my best reading of that takeover rather than the exact old file.
- OV-28b relies on the unlink-time hook. Against code that lacks the claim window it fails at the "second contender ran" assertion rather than showing a double entry.
- Scratch clones are in `<scratch>/f001/`: `d038` is the new one, and `clone`, `stub` and `stubx` are from earlier.

Changed file: `c:\Users\mmiha\Programming\kordrun\tests\override-runtime.test.mjs`
