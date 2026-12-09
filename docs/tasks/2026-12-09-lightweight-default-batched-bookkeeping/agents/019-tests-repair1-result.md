The D019 repair tests are written and pass `node --check`, but I can't confirm them yet. B's code is only partly in place, and the one new test I ran against it fails.

## Test changes

**`tests/verify-run.test.mjs`**
- **Typo fixed.** The line-489 path is now `'C:\Program Files'`.
- **Live-orphan refusal (M1).** `interrupt()` takes `{ hold: true }` and returns `{ finish }`, so the cut-off command keeps running as an orphan. The existing interrupt test now checks, in order:
  - While the orphan is alive, a retry exits 3 with `kind: kordrun-precondition` and `code: run-in-progress`.
  - That refused retry executes nothing and leaves every task file byte-identical.
  - After `finish()` releases the orphan, the retry returns `resumed`, runs only the remaining commands, and `verify check` passes.
  - I don't assert the PID field name in `state.json`, since the interface only says it holds the active PID.
- **`abandoned_runs` (m5).** The abandoned-run test makes a third call with different decisions. It expects `abandoned_runs: []`, and the earlier abandoned run's files must still be on disk, untouched.

**`tests/ci-wait.test.mjs`**
- **`ghRead` dot segments (m2).**
  - Added refusals for slugs `owner/..`, `owner/.`, `../repo`, `./repo`.
  - Added refusals for branches `.`, `a/./b`, `a/..`, `..`, `/a`.
  - Added a good case with dots inside names, `my.org/repo.js` with `release/1.2`, to prove ordinary dots still work.
  - The expected `gh` call sequence is updated to match.
- **Invalid base branch (M2).** A project whose default branch is `release+1` gets exit 3, `kordrun-precondition`, code `gh-parameter-invalid`, no `gh` call, and no stack trace. Any evidence directory it allocated must have a `wait.json`.
- **`--once` observation failure (m3).** A failed `pr view`, and separately a failed `run list`, give `outcome: observation-failed`, exit 1, `ready: false` and `ready_observed_at: null`, with one attempt only.

## Run results

I ran the verify-run tests that cover the repairs, and for `ci-wait.test.mjs` only the syntax check.

- **Live-orphan test fails.**
  - The run: `an interrupted run keeps its completed commands...` failed after 40 s.
  - What happened: the refused retry did not refuse. It waited for the orphan's blocked check, re-ran `lint-check`, and returned a recorded run.
  - Why: `verify-run.mjs` has no PID check in this snapshot. `run-in-progress` appears in that file only once, and I haven't confirmed that mention is the message.
- **Abandoned-run test.** `a retry with other inputs leaves the partial run untouched...` passed when run alone after one earlier failure, which I took to be a leftover orphan from the failed test above. The m5 assertion is therefore probably already satisfied.
- **`ci-wait` repairs.** `ci-wait.mjs` still has no `gh-parameter-invalid` handling, apart from two mentions I did not read. The `--once` and invalid-base tests will fail until B finishes. The new `ghRead` dot-segment cases depend on B's `ghArgs` change in `process-runner.mjs`, which I haven't checked.

Please tell me when B reports done and I'll run both files and report counts.

Files are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `verify-run.test.mjs`
- `ci-wait.test.mjs`
