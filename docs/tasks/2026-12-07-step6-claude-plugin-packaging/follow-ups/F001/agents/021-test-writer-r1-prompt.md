# Resume W-test: failing regression for R-1, the Linux installer race (D021, follow-up F001)

Parent task: `docs/tasks/2026-12-07-step6-claude-plugin-packaging`. Round plan: `follow-ups/F001/plan.md` (read it;
the "Settled test seam" and "Tests" sections are your assignment). Context: `follow-ups/F001/context.md`.

## Changed facts since your last round

The PR head is `85bea28`, and `scripts/plugin-package.mjs` is unchanged since your repair-2 tests. The owner's review
found R-1: `installPlugin` checks that `skills/kordrun` is absent, then stages, then calls `renameSync(staging,
target)`. On Linux, POSIX rename replaces an empty destination directory, so a directory created during staging is
silently replaced (new inode, mode 0700 becomes 0755) and the install reports success.

## Assignment

Write the regression tests **before** the fix. The implementer changes the script after you report.

- **Owned file:** `tests/plugin-install.test.mjs` only.
- **Tests to add, exactly as in the plan:**
  - R1-a (Linux, racer via `beforeCopy`)
  - R1-b (Linux, racer at the final publication boundary via the new test-only `publishOps` seam, wrapping
    `mkdirSync` and `renameSync`, with the racer created inside the first call that targets `skills/kordrun`)
  - R1-c (win32, racer via `beforeCopy`)
  - the two `usage` refusals for a malformed `publishOps`
- **Expected reason:** `install-collision`.
- **Assertions:** dev and inode identity, `mode & 0o777 === 0o700` on Linux, the directory left empty, no absolute
  path in the message, and nothing else created in `skills`.
- **R1-b** must also assert that the racer was actually created.
- **Skip conditions:** skip Linux-only tests on win32 and win32-only tests elsewhere. Do not skip for root unless a
  mode assertion genuinely depends on it; state why if you do.

## RED evidence (you are the designated runner for this step)

Run against the unmodified script at `85bea28`:

- **WSL:** clone the Windows checkout into the Linux file system, or copy the test file into a fresh clone of
  `85bea28` on `/tmp`. Run as non-root with Node 22.23.5 (`mise exec node@22.23.5 --`):
  `node --test --test-name-pattern "R1-" tests/plugin-install.test.mjs`. Use your own test names; the filter is up to
  you.
- **Windows:** run the same command in the working tree with Node 26.13.1.

Report:
- each new test's name;
- the observed failure per test, which must be the stated reason (R1-a and R1-b: the install succeeded or replaced
  the inode; R1-c: whatever the current head does);
- the exact commands and environments;
- confirmation that the existing tests in the file still pass on the unmodified script. The R1 tests fail by design.

Do not edit `scripts/plugin-package.mjs` or any other file.

## Join condition

Report when the tests are written and the RED runs are done. If the current head unexpectedly passes R1-c on
Windows, say so: that would mean Windows already refuses with a typed reason, and the plan's win32 part becomes a
message-only change.
