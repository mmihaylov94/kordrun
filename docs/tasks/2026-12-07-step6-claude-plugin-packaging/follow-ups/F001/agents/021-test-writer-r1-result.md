<!-- Coordinator note: the test writer's final report for D021 (R-1 failing regression), as returned. -->

The R1 tests are written and RED as intended: three of the four fail on the unmodified script on both platforms, and the fourth, R1-c, is skipped on WSL. Every pre-existing test passes. The failing assertions are the ones the fix should turn green. I edited only `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`.

**Edits to the test file**
- Added `'install-collision'` to the `REASONS` list used by the `refusal` helper, and `statSync` and `renameSync` to the `node:fs` import.
- While adding the R1 tests I found two assertions from my earlier N-2 test that had lost a regex backslash in transit (`/USER_WORKFLOWS.md/`, which was loose). I changed that one to `includes('USER_WORKFLOWS.md')`.

**New tests (all assert reason `install-collision` except the usage test)**
- **R1-a (Linux):** the racer is created through `beforeCopy` with mode 0700.
- **R1-b (Linux):** a `publishOps` wrapper creates the racer inside the first `mkdirSync` or `renameSync` call whose destination is `skills/kordrun`. The test asserts the racer was created, so the seam is wired.
- **R1-c (win32):** the racer is created through `beforeCopy`.
- **R1 usage:** a malformed `publishOps` is refused as `usage` with nothing written. It tries a string, a number, a non-function `mkdirSync`, a non-function `renameSync` and a null `renameSync`.

R1-a, R1-b and R1-c share these assertions:
- same device and bigint inode;
- the directory is still empty;
- mode is 0o700 on Linux;
- `skills` contains only `kordrun`;
- no absolute path in the message;
- the message names `skills/kordrun` and `USER_WORKFLOWS.md`.

They also assert that exactly one verified `.kordrun-install-*` folder is left in place and named in the message. That comes from the plan's collision text and is not in the brief's assertion list.

**RED results**

| Test | WSL (Ubuntu, uid 1000, Node 22.23.5, ext4 `/tmp` clone at 85bea28) | Windows (working tree, Node 26.13.1) |
| --- | --- | --- |
| R1-a | `expected a refusal`: the install succeeded | skipped (win32) |
| R1-b | `expected a refusal`: the install succeeded, because `publishOps` is ignored | skipped (win32) |
| R1-c | skipped | fails: the install throws a raw `EPERM: operation not permitted, rename …` after the retry, with no typed reason (about 4.9 s) |
| R1 usage | `expected a refusal`: the install succeeded | same |

On Windows, R1-c does not already pass. The current head refuses the replacement but only as an untyped `EPERM`, so the plan's win32 part is more than a message change: it needs the typed `install-collision` and the stop-retrying-at-once behaviour.

A separate probe on WSL confirmed the race itself: with the racer created in `beforeCopy`, the install reported `unchanged:false`. The inode changed from 644986 to 644987 and the mode went from 700 to 755.

**Existing tests**
- **WSL:** 73 tests, 69 pass, 3 fail (R1-a, R1-b and the usage test), 1 skipped (R1-c). The Linux-only m6 `unexpected` test ran there and passed.
- **Windows:** 73 tests, 68 pass, 2 fail (R1-c and the usage test), 3 skipped (m6 plus R1-a and R1-b).

**Commands**
- **Windows**, in the repo root with `CLAUDE_CONFIG_DIR` unset:
  - `node --test --test-name-pattern "R1" tests/plugin-install.test.mjs`
  - `node --test tests/plugin-install.test.mjs`
- **WSL:**
  - Fresh clone: `git clone /mnt/c/Users/mmiha/Programming/kordrun /tmp/r1red && git checkout -q 85bea28`
  - Copy the working-tree test file over `tests/plugin-install.test.mjs`
  - `env -u CLAUDE_CONFIG_DIR mise exec node@22.23.5 -- node --test --test-name-pattern 'R1' tests/plugin-install.test.mjs`
  - The same command without the name filter for the full file.

My first WSL attempt ran in the Windows tree on the DrvFs mount because a path variable came out empty. Its results were not kept, and the clone failed before any checkout, so nothing in the repo was touched. The WSL results above all come from the `/tmp` clone. I also cleared a stray `plugin-install.test.mjs` copy from `/tmp` in Git Bash.
