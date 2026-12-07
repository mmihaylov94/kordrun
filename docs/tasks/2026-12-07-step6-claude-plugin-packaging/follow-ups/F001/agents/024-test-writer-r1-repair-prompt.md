# D024: F001 repair round 1, tests for the post-claim safety checks (W-test, resumed)

The independent review (follow-ups/F001/agents/023-code-reviewer-r1-result.md) found no blockers. Its important item
I-1 is accepted: the checks after the POSIX claim in `publish()` (scripts/plugin-package.mjs, around lines 162-172)
have no tests. R1-a and R1-b both refuse at the claim `mkdirSync`, so deleting the identity/emptiness check or the
claim cleanup would still pass every test. You own only `tests/plugin-install.test.mjs`. Do not edit the script.
W-impl is changing only a code comment in it, in parallel.

Add Linux-only tests (skip on win32 with a reason), using the existing `publishOps` seam and the existing helpers.
Use the same style as R1-a/R1-b:

- **R1-d**: `publishOps.mkdirSync` performs the real `mkdirSync(target)` and then writes a file into it. Expect
  `install-collision`. `skills/kordrun` is still that folder (same device and inode) and still holds exactly the
  written file with its content. The verified staging folder is kept and named. No absolute path is in the message.
- **R1-e**: `publishOps.renameSync`, when its destination is `skills/kordrun`, writes a file into the destination and
  then delegates to the real `renameSync`. Expect `install-collision`, and the claim left in place holding only that
  file. The staging folder is kept, verified and named.
- **R1-f**: `publishOps.renameSync` throws an error with `code: 'EXDEV'` when its destination is `skills/kordrun`.
  Expect the error to propagate as it does for other unexpected failures (inspect `installPlugin` and the CLI mapping
  to decide what to assert: not a typed collision). `skills/kordrun` no longer exists, because the installer removed
  its own empty claim. The staging folder is kept.
- **R1-g**: `publishOps.mkdirSync` throws `code: 'EACCES'` for `skills/kordrun`. Expect it rethrown, not typed as
  `install-collision`, with nothing at `skills/kordrun` and the staging folder kept.
- **N-6**: add `publishOps: null` to the R1 usage test (expect `usage`).

Each test must be deterministic, with no timers. Never weaken existing assertions.

Run, as the sole runner for this file:
- Windows: `node --test tests/plugin-install.test.mjs`.
- WSL2 Ubuntu, non-root, Node 22.23.5 via `mise exec node@22.23.5 --`: the same command, in a fresh ext4 clone of the
  repository under `/tmp` with the working-tree `scripts/plugin-package.mjs` and `tests/plugin-install.test.mjs` copied
  in. Guard the script: abort if the clone or `cd` fails, and print `pwd` and `git hash-object` for both files before
  running. Never write into the Windows working tree from WSL.

Report: the tests added (names and what each asserts), the exact counts on both hosts, any test that did not behave as
the review predicted, and anything in the code that looks wrong.
