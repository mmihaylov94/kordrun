<!-- Coordinator note: the implementer's final report for D022 (R-1 fix), as returned. -->

R-1 is fixed in `c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs`: an install now refuses with the new typed reason `install-collision` when `skills/kordrun` appears while it is being staged, and never replaces it. R1-a, R1-b, R1-c and the usage test now pass on their platforms, and nothing failed on either host.

**Results**

| Host | `tests/plugin-install.test.mjs` | `tests/plugin.test.mjs` |
| --- | --- | --- |
| Windows (working tree, Node 26.13.1) | 73 tests: 70 pass, 0 fail, 3 skipped | 13 of 13 pass |
| WSL (non-root, Node 22.23.5, `/tmp` clone of `85bea28` with my script and the current test file copied in) | 73 tests: 72 pass, 0 fail, 1 skipped | 13 of 13 pass |

- **Windows:** R1-c and the usage test pass. The 3 skips are R1-a, R1-b and the Linux-only `unexpected` test. The refusal comes straight away: in a direct probe the whole build-and-install run took under 2 s, instead of the raw `EPERM` after about 4.9 s.
- **WSL:** R1-a, R1-b and the usage test pass; the only skip is R1-c (win32 only). I removed the `/tmp` clone afterwards.

**Diff summary** (against `85bea28`: 47 lines added, 5 removed)
- **New `publish` step for the final move into `skills/kordrun`:**
  - **POSIX:** it claims the target with `publishOps.mkdirSync(target)`, and `EEXIST` means a collision. It then records the claim's device and inode. Just before the rename it checks the claim is still that directory and still empty, then calls `publishOps.renameSync(staging, target)`. If the rename fails, it removes the claim with plain `rmdirSync`, but only if the claim is still ours and empty.
  - **win32:** one rename with the existing bounded retry. After every failed attempt it checks the target, and if anything is there it stops at once with `install-collision`. No claim folder is made.
- **One addition beyond the brief:** if the POSIX rename fails with `EEXIST` or `ENOTEMPTY`, which means something was written into the claim in that last window, it is refused as `install-collision` instead of `unexpected`. Any other rename error is rethrown as before.
- **`renameWithRetry`:** gained optional rename and after-failure arguments. Build still calls it with the defaults, so build is unchanged.
- **New test-only `publishOps` option on `installPlugin`:**
  - Its `mkdirSync` and `renameSync` members are optional and default to `node:fs`.
  - A non-object, or a member that is present but not a function (including `null`), is refused as `usage` before anything is written.
  - The command line never passes it, and it is documented in the seam comment block.
- **Residual window:** a comment records the one race that remains on POSIX. A process that deletes the installer's own fresh claim and puts an empty folder in its place in that moment could still be replaced, because Node has no rename that refuses to replace.
- **Unchanged:** staged re-verification, first install, identical reinstall and every existing refusal. The script has no central list of reasons, so there was nowhere else to add the new one. The file is still ASCII only.

**Final message text** (Windows, staging folder name varies per run)
```
kordrun-plugin: install-collision: skills/kordrun appeared while this install was being staged (another install or process created it); it was left unchanged. The verified staging folder .kordrun-install-<uuid> in the Claude configuration directory was kept; remove it manually once no install is running. Candidate 0.2.0-dev.0.d2f83c14b7b2. See docs/USER_WORKFLOWS.md "Upgrade and recovery".
```
Afterwards the Claude directory held only `skills` and the one staging folder.

**Working tree:** the only file I changed is the script. `docs/USER_WORKFLOWS.md`, `agents/execution.md`, `status.md` and `tests/plugin-install.test.mjs` were already modified before I started, and the task audit files are untracked. I did not run the package test or `npm run validate`.
