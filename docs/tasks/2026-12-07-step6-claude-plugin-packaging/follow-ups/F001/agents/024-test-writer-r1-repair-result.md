<!-- Coordinator note: the test writer's final report for D024 (F001 repair round 1), as returned. -->

R1-d to R1-g and the N-6 `publishOps: null` case are added to `c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs`, and the whole file passes on both hosts. The Windows run was a different pass than WSL: Windows skips all the new Linux tests, so the post-claim checks are exercised on WSL only. I touched no other file.

**New tests**
- **R1-d:** `publishOps.mkdirSync` creates the real claim, then writes `intruder.txt` into it. Expects `install-collision`. `skills/kordrun` keeps the same device and inode and holds exactly that file with its content, `skills` holds only `kordrun`, and the verified staging folder is kept and named in the message. The message has no absolute path.
- **R1-e:** `publishOps.renameSync` writes a file into `skills/kordrun`, then delegates to the real rename. Expects `install-collision`, with the claim left in place holding only that file. The staging folder is kept, verified and named.
- **R1-f:** `publishOps.renameSync` throws `{code: 'EXDEV'}` for the destination. The error propagates as the raw error: `code === 'EXDEV'` and `reason` is `undefined`, never `install-collision`. `skills/kordrun` is gone because the installer removed its own empty claim, `skills` is empty, and the staging folder is kept and verifies as the candidate.
- **R1-g:** `publishOps.mkdirSync` throws `{code: 'EACCES'}` for the claim. It is rethrown untyped, nothing exists at the target, and the staging folder is kept. There is no timer in any of these tests.
- **N-6:** the R1 usage test now also tries `publishOps: null` and expects `usage`.

All four Linux tests skip on win32 with a reason.

**Counts**

| Host | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| Windows (Node v26.13.1) | 77 | 70 | 0 | 7 |
| WSL Ubuntu (uid 1000, Node 22.23.5, ext4 clone at `/tmp/r1repair`) | 77 | 76 | 0 | 1 |

- **Windows skips:** m6, R1-a, R1-b, R1-d, R1-e, R1-f and R1-g.
- **WSL skip:** only R1-c, which is win32-only.
- **WSL run was guarded:** a failed clone or `cd` aborts and `pwd` is checked. The hashes of `scripts/plugin-package.mjs` and the test file match the Windows working tree: `c8fe8566…` and `1b18cf4b…`. Nothing was written into the Windows tree from WSL.

**Surprises**
- **The pre-rename check is not directly testable through `publishOps`.** I mutated the WSL clone to delete the `if (!ours()) collision();` check before the rename, and R1-d to R1-g all still passed. In R1-d and R1-e a non-empty claim also makes the real rename fail with `ENOTEMPTY`, which the catch turns into the same `install-collision`. I tried a test that swaps the claim for a different folder, but it passed the install: the wrapper can only swap inside `mkdirSync`, before the installer records the claim's identity. A swap inside `renameSync` falls after the check and is the documented residual. That identity check therefore has no test, and I did not keep the swap test. Its only effect now is to give the same refusal one step earlier.
- **Mutants on the other post-claim paths are killed.** Removing the claim cleanup fails R1-f. Dropping the `EEXIST`/`ENOTEMPTY` to `install-collision` mapping fails R1-e. Making every claim `mkdirSync` error a collision fails R1-g. I ran these mutants only in the WSL clone, and the clone's script was restored afterwards.
- **WSL cleans `/tmp` between separate invocations.** I ran each clone and test in a single `wsl.exe` call.

I saw nothing wrong in the code beyond the reviewer's own N-1 timing point.
