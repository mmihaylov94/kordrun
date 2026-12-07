# Resume W-impl: fix R-1, atomic refusal of an existing install destination (D022, follow-up F001)

Parent task: `docs/tasks/2026-12-07-step6-claude-plugin-packaging`. Round plan: `follow-ups/F001/plan.md`; its
"Design (settled)" and "Settled test seam" sections are your specification. The RED evidence is
`follow-ups/F001/agents/021-test-writer-r1-result.md`.

## Changed facts since your last round

- PR head is `85bea28`. Your repair-2 code is unchanged.
- R-1: on POSIX, `renameSync(staging, target)` replaces an empty `skills/kordrun` created after the initial check.
  WSL reproduction: the install reported success, the inode changed and the mode went from 0700 to 0755.
- On Windows the current head refuses, but only after the bounded retry and as a raw `EPERM` (about 4.9 s), with no
  typed reason.
- W-test added tests R1-a, R1-b (Linux), R1-c (win32) and an R1 usage test to `tests/plugin-install.test.mjs`. They
  fail on the current head: R1-a, R1-b and usage on WSL; R1-c and usage on Windows. The tests also expect:
  - exactly one verified `.kordrun-install-*` staging folder left in place after a collision, named in the message;
  - the message to name `skills/kordrun` and `USER_WORKFLOWS.md`;
  - no absolute path in the message.

## Assignment

- **Owned file:** `scripts/plugin-package.mjs` only. Do not edit the tests. If a test looks wrong, say so with
  evidence.
- **New reason** `install-collision`, with one clear sentence: `skills/kordrun` appeared while this install was being
  staged (another install or process created it), it was left unchanged, the staging folder `<name>` is kept, plus
  the recovery pointer. Add it wherever the reason list lives.
- **POSIX (non-win32) publication:**
  1. Claim with `publishOps.mkdirSync(target)`. On `EEXIST`, refuse with `install-collision`. Nothing at the target
     is touched.
  2. Record the claim's dev and inode.
  3. Just before the rename, check that the claim still has that identity and is empty. Refuse with
     `install-collision` if not.
  4. Call `publishOps.renameSync(staging, target)`.
  5. If the rename throws, remove the claim with plain `node:fs` `rmdirSync` only when it still has the recorded
     identity and is empty, then rethrow through the existing error formatting.
- **win32 publication:**
  1. Keep one `publishOps.renameSync(staging, target)` with the bounded retry for transient
     `EPERM`/`EACCES`/`EBUSY`.
  2. On each failure, `lstat` the target. If it now exists, stop retrying immediately and refuse with
     `install-collision`.
  3. No claim directory on win32: Windows already refuses to replace a directory.
- **Test-only seam** `publishOps`, as settled:
  - an optional object whose `mkdirSync` and/or `renameSync` members must be functions; anything else is refused as
    `usage` before anything is written;
  - defaults are `node:fs`;
  - used only for the claim and the final rename;
  - never passed by the CLI;
  - documented in the existing test-seam comment block.
- **Unchanged:** staged re-verify, `identity-mismatch` on a changed artifact, first install, identical reinstall
  (`unchanged: true`), all existing refusals and the CLI output shapes. ASCII only, as before.

## Checks (scoped; you may run them)

- **Windows:** `node --test tests/plugin-install.test.mjs` and `node --test tests/plugin.test.mjs`.
- **WSL**, in a `/tmp` clone of `85bea28` with your script and the test file copied in, non-root, Node 22.23.5:
  - `node --test tests/plugin-install.test.mjs`
  - `node --test tests/plugin.test.mjs`

Report pass/fail counts per host, confirm that R1-a, R1-b, R1-c and the usage test now pass, and confirm that
nothing in the Windows working tree other than your script changed.

## Join condition

Report the diff summary, the final message text and the check results.
