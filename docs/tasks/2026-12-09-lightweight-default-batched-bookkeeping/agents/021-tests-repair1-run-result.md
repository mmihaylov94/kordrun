All 43 tests in `tests/verify-run.test.mjs` and `tests/ci-wait.test.mjs` pass now, and the live-orphan test passes on this machine.

`node --test tests/verify-run.test.mjs tests/ci-wait.test.mjs` gave 44 tests, 43 pass, 0 fail, 0 cancelled, 1 skipped, in about 253 s.

The skip is `verify run: without a usable shell ... shell-unavailable (criterion 24)`. Git Bash sits at its default location on this host, so the test cannot hide it; that is unchanged from before.

## What passes

- **Live orphan (M1):**
  - The interrupt test passes in 18 s (it took 40 s while the PID check was missing).
  - While the orphan was alive, the retry exited 3 `run-in-progress` and ran nothing. After release, the retry resumed and ran only the remaining commands.
  - The abandoned-run test also passes, including the new check that `abandoned_runs` is `[]` on a later call (m5).
- **Invalid `gh` parameter (M2):**
  - The test no longer sets an invalid default branch, because the config loader rejects that at runtime start.
  - It now configures `repository.slug = 'owner/..'`, which the loader accepts.
  - `ci wait` exits 3 `gh-parameter-invalid`, makes no `gh` call, prints no stack trace, and any evidence directory it created has a `wait.json`.
  - I did not call `ciWaitMain` with injected dependencies, because the slug route reaches the same check through the real CLI.
- **`--once` failures (m3):** a failed `pr view` and a failed `run list` both give `observation-failed`, with one attempt each.
- **Dot segments (m2):** the extra `ghRead` refusals for slug and branch dot segments pass, along with the good case that has dots inside names.
- **Typo:** the line-489 `'C:\Program Files'` fix is in.

I kept all assertions as written.

## Files
Both are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `ci-wait.test.mjs`
- `verify-run.test.mjs`

I did not run the other suites, and the full `npm run check` has not been re-run on this snapshot.
