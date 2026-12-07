# F001: installer publication race (R-1), reproduction, fix and regression checks (runner: coordinator)

Follow-up F001 (follow-ups/F001/prompt.md). Base: PR #11 head 85bea28. The fix content is snapshot F001:
evidence/015-content-f001.json, fingerprint 2a75cea234e738e45d0926a634b351ac02c80308b1a0d805b07a7f09cf268efd. Outside
this task audit it changes only `scripts/plugin-package.mjs` (blob 513e7a5 → afed73b), `tests/plugin-install.test.mjs`
(blob 9e843d3) and `docs/USER_WORKFLOWS.md`.

## Reproduction (reported by the review, confirmed here)

On 85bea28, `installPlugin` checks that `skills/kordrun` is absent, stages and re-verifies the artifact, then calls
`renameSync(staging, target)`. POSIX `rename(2)` replaces an existing empty destination directory. A directory created
at `skills/kordrun` during staging was therefore replaced: the install reported success, the original inode was gone and
the mode changed from 0700 to 0755. The test writer reproduced this in WSL (D021, follow-ups/F001/agents/021-test-writer-r1-result.md;
probe: inode 644986 → 644987, mode 700 → 755). On Windows the same race was not a replacement, but the install retried
for about five seconds and then threw a raw, untyped `EPERM` whose message contained the absolute staging path.

## Fix (D022, follow-ups/F001/agents/022-implementer-r1-result.md)

Final publication is now `publish()` in `scripts/plugin-package.mjs`:

- POSIX: claim `skills/kordrun` with `mkdirSync(target)`, which is atomic and fails with EEXIST when anything is
  already there. That is reported as `install-collision`. The installer records the claim's device and inode
  (bigint), checks that the path is still that empty, non-symlink directory, and only then renames the staging folder
  over its own claim. If the rename fails, the installer removes the claim only if it is still its own empty folder.
  EEXIST or ENOTEMPTY are reported as `install-collision`.
- Windows: `rename` never replaces a directory, so the single rename stays. A failed attempt now checks the
  destination at once: if `skills/kordrun` exists, the install stops retrying and refuses with `install-collision`.
- Whatever already sits at `skills/kordrun` is never written, moved or re-permissioned. The verified staging folder is
  kept and named in the message, so recovery is manual and explicit (docs/USER_WORKFLOWS.md, "Concurrent installs").
  The message contains no absolute path.
- Staged-artifact verification, first install, identical reinstall and all earlier refusals are unchanged.
- Known residual, documented in the code and in USER_WORKFLOWS.md: on POSIX, a process that deletes this installer's
  own fresh, empty claim and puts its own empty folder there between the identity check and the rename could still
  be replaced. Node offers no no-replace rename (`renameat2(RENAME_NOREPLACE)`). Nothing that exists before
  publication, or is created at the path while the installer holds its claim, can be replaced.
- New test seam `publishOps` (optional `mkdirSync`/`renameSync`), used only for the claim and the final rename. A
  malformed value is refused as `usage`.

## Regression tests (D021, tests/plugin-install.test.mjs)

- R1-a (Linux): `beforeCopy` creates `skills/kordrun` with mode 0700 after the initial absence check.
- R1-b (Linux): a `publishOps` wrapper creates `skills/kordrun` with mode 0700 inside the first publication call that
  targets it (the claim `mkdirSync` in the fix, or the final `renameSync` in the old code), then delegates to node:fs.
  This exercises the publication boundary itself.
- R1-c (win32): as R1-a, with Windows semantics.
- R1 usage: malformed `publishOps` values are refused before anything is written.
- Each collision test asserts all of the following:
  - the refusal is typed `install-collision`;
  - the same device and bigint inode as the racer directory;
  - the racer directory is still empty;
  - mode 0700 on Linux;
  - `skills` holds only `kordrun`;
  - the message names `skills/kordrun` and USER_WORKFLOWS.md and has no absolute path;
  - exactly one verified `.kordrun-install-*` staging folder is kept, named in the message.

## Results

| Run | Host and environment | Content | Command | Result |
| --- | --- | --- | --- | --- |
| RED, Linux | WSL2 Ubuntu, non-root (uid 1000), ext4 `/tmp` clone of 85bea28, Node v22.23.5 | 85bea28 script (blob 513e7a5) + new tests | `node --test --test-name-pattern=R1 tests/plugin-install.test.mjs` | exit 1; 4 tests, 0 passed, **3 failed** (R1-a, R1-b, usage: "expected a refusal"), 1 skipped (R1-c) |
| RED, Windows | Windows 11, Node v26.13.1, scratch clone of 85bea28 | same | same | exit 1; 4 tests, 0 passed, **2 failed** (R1-c: "typed reason expected, got undefined: EPERM … rename" after 5.7 s; usage: "expected a refusal"), 2 skipped (R1-a, R1-b) |
| Narrowing mutant, Linux | as RED, Linux | fix with the POSIX branch replaced by `if (lstatOrNull(target)) collision(); ops.renameSync(staging, target);` (a second existence check plus a plain rename) | same | exit 1; R1-a **passed**, R1-b **failed** ("expected a refusal"), usage passed; a fix that only narrows the window is caught by R1-b |
| GREEN focused, Windows | Windows 11, Node v26.13.1, working tree (script blob afed73b) | snapshot F001 | `node --test tests/plugin-install.test.mjs tests/plugin.test.mjs` | exit 0; 86 tests, 83 passed, 0 failed, 3 skipped (R1-a, R1-b and one existing POSIX-only test); 83 s |
| GREEN focused, Linux | WSL2 Ubuntu, non-root, ext4 `/tmp` clone of 85bea28 with the 3 changed files copied in (script blob afed73b, test blob 9e843d3), Node v22.23.5 | snapshot F001 | same | exit 0; 86 tests, 85 passed, 0 failed, 1 skipped (R1-c); R1-a, R1-b and usage passed |
| Package, Windows | as GREEN, Windows | snapshot F001 | `npm exec --offline -- node --test tests/package.test.mjs` | exit 0; 1 test, 1 passed; 10.9 s |
| Package, Linux | as GREEN, Linux | snapshot F001 | same | exit 0; 1 test, 1 passed |
| Validate, both hosts | as GREEN | snapshot F001 | `npm run validate` | exit 0; "Workflow definitions and required files are valid." |

## Artifact identity

`scripts/plugin-package.mjs`, the tests and USER_WORKFLOWS.md are not in the plugin artifact, so the tested identity
does not change. Rebuilt from snapshot F001 with `node scripts/plugin-package.mjs build` and checked with `verify`:

| Host | version | source_hash | files | install_record_sha256 |
| --- | --- | --- | --- | --- |
| Windows 11, Node v26.13.1 | 0.2.0-dev.0.d2f83c14b7b2 | d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86 | 42 | 333c1e68559ebc2e86baef3b86e0f53b6bb937320182f6af1ff22fbe8aadad85 |
| WSL2 Ubuntu, Node v22.23.5 | 0.2.0-dev.0.d2f83c14b7b2 | d2f83c14b7b2c26b5ebe229323c4ea93d70a4effb82000a1e27544a451bfbd86 | 42 | 333c1e68559ebc2e86baef3b86e0f53b6bb937320182f6af1ff22fbe8aadad85 |

This is the same candidate identity as evidence/007-identity-install.md and the live runs. No live client run was
repeated, because the installed artifact is byte-identical.

## Coordinator incident during these checks

A first RED/mutant script assumed an earlier WSL clone under `/tmp` still existed. WSL had restarted, so its `cd`
failed and the script ran in the Windows working tree mounted at `/mnt/c`. It overwrote the working-tree
`scripts/plugin-package.mjs` with the 85bea28 version, and its results were discarded. The fix was restored from the
coordinator's full saved diff with `git apply`. The restored blob is afed73b, the same as the post-implementation
diff's `index 513e7a5..afed73b` line. The test file and docs were not touched. All RED, mutant and Linux GREEN rows above
come from a single, guarded rerun, which aborts if the clone or `cd` fails and prints the working directory and blob
ids. The Windows GREEN row ran on blob afed73b before the incident, and the working-tree blob was afed73b again after
the rerun.

Logs stayed in the ignored scratch directory; these lines are copied from them, with local paths left out.
