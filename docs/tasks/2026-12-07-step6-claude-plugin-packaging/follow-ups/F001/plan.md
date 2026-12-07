# F001 plan: atomic refusal of an existing install destination (R-1)

## Requested delta

The final publication of `skills/kordrun` must atomically refuse an existing destination, including one created
immediately before publication. The installer then reports the collision clearly and preserves the existing
directory, its contents and its mode. These must not change:
- staged verification;
- first install;
- identical reinstall (`unchanged: true`);
- the Windows behaviour.

No CLI or artifact-format changes.

## Design (settled)

Node has no `renameat2(RENAME_NOREPLACE)`. POSIX `rename(dir, emptyDir)` replaces the empty directory, so a check
followed by a rename can never be atomic.

- **POSIX (non-win32):**
  1. Claim the destination with `mkdirSync(target)`. This is atomic and fails with `EEXIST` whenever anything exists
     at the path, including a directory created a moment earlier.
  2. `EEXIST` means a collision: refuse with the new reason `install-collision` and touch nothing at the target.
  3. Otherwise the target is a fresh empty directory this installer created. Record its dev and inode, then
     `rename(staging, target)` replaces only that claim.
  4. Before the rename, as defence in depth, check that the claim still has the recorded identity and is empty.
     Refuse with `install-collision` otherwise.
  5. If the rename fails for any reason, remove the claim only when it is still ours (same dev and inode) and empty,
     then report.
  6. **Residual, documented:** a process that deletes the installer's own fresh claim and puts its own empty
     directory in its place within that window could still be replaced. That needs deliberate removal of another
     process's directory, not mere creation, and Node offers no single no-replace rename.
- **win32:** keep the single `rename(staging, target)`. Windows refuses to replace an existing directory. If the
  rename fails and `skills/kordrun` now exists, stop retrying at once and refuse with `install-collision`. Other
  transient `EPERM`/`EACCES`/`EBUSY` errors keep the bounded retry.
- **On collision**, the staging folder this run created and verified stays in place, exactly as with the existing
  staged-copy refusal. It is named in the message and reported as a leftover by the next install. The existing
  directory is never written, chmod-ed, renamed or removed.
- **Message:** `kordrun-plugin: install-collision: skills/kordrun appeared while this install was being staged
  (another install or process created it); it was left unchanged. …` plus the staging folder name and the recovery
  pointer. No absolute paths, as with every message.

## Settled test seam (test-only, never passed by the CLI)

- `installPlugin(..., { publishOps })` takes an optional object with `mkdirSync` and/or `renameSync` functions,
  defaulting to `node:fs`.
- The installer uses it for every filesystem call that creates or replaces `skills/kordrun` during publication: the
  POSIX claim `mkdirSync(target)` and the final `renameSync(staging, target)` on every platform. The cleanup of the
  installer's own claim is not wrapped and uses `node:fs`.
- A value that is not an object, or a member that is not a function, is refused as `usage` before anything is written.

## Tests (W-test; RED on the current head first)

Add to `tests/plugin-install.test.mjs`:

- **R1-a (Linux-only; skipped on win32), racer after the initial check:**
  - `beforeCopy` creates `skills/kordrun` with mode 0700 (`mkdirSync`, then `chmodSync(0o700)`) and records dev,
    inode and mode.
  - The install must throw `reason === 'install-collision'`.
  - Afterwards: same dev and inode, `mode & 0o777 === 0o700`, `readdirSync` empty, the message contains no absolute
    path, and `skills` contains only `kordrun`.
- **R1-b (Linux-only), final publication boundary:**
  - `publishOps` wraps `mkdirSync` and `renameSync`. On the first call whose destination path (`mkdirSync` arg 0,
    `renameSync` arg 1) resolves to `skills/kordrun`, the wrapper first creates the racer directory (0700, recorded
    as above), then delegates.
  - Same assertions as R1-a, plus that the racer was actually created (the seam is wired).
  - On the current head the option is ignored, so the install succeeds and the test fails. A fix that only adds a
    second existence check before a plain rename also fails, because the racer appears inside the rename call after
    any check.
- **R1-c (win32-only), racer through `beforeCopy`:** the install refuses with `install-collision`. The directory still
  exists, is empty, and its identity is unchanged (`statSync` with bigint `ino`).
- **Usage refusals:** a non-object `publishOps` and a non-function member are refused as `usage`, and nothing is
  written.
- **Existing tests stay as they are:** first install, identical reinstall, staged re-verify, `beforeCopy`, `deviceOf`.

**RED evidence:** run R1-a and R1-b in WSL (non-root, Node 22.23.5) and R1-c on Windows against the unmodified
`scripts/plugin-package.mjs` at `85bea28`. Each must fail for the stated reason.

## Implementation (W-impl, after RED)

- **Owned files:** `scripts/plugin-package.mjs` only.
- **Docs (coordinator):** the `docs/USER_WORKFLOWS.md` refusal table gains a row for `install-collision`, and "Known
  limit" is rewritten from the new behaviour with the residual. `plugin/README.md` is unchanged (it lists no
  reasons), so the artifact identity is expected to stay `d2f83c14…`; this is confirmed by a rebuild.

## Checks

- **Focused, on Windows and WSL:** `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs
  tests/package.test.mjs` (the package test through npm), plus `npm run validate`.
- **Identity:** `plugin:build` from a fresh clone of the fix commit on Windows and WSL; `source_hash` compared with
  `d2f83c14…`.
- **Full suite:** runs in hosted CI on both required checks. `npm run check` is not repeated locally for this
  one-file installer fix (AGENTS.md: full checks for full tooling changes; scoped checks per stable snapshot).

## Review and delivery

- **Review:** W-review resumed with the diff, RED and GREEN evidence. Up to two repair rounds for R-1.
- **Delivery:**
  1. Convert PR #11 to draft before pushing, as the commit skill requires for updates to a ready PR.
  2. Commit and push to the recorded branch.
  3. Update the PR body.
  4. Wait for the required Linux and Windows checks on the final head and run the readiness evaluation.
  5. Mark the PR ready again only if both pass.

  The PR stays open; nothing is merged.
