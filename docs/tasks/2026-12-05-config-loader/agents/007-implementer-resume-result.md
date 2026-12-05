# D007 implementer (resume) result (verbatim report)

---

## D007 implementer resume: T-08 wording fix

The T-08 wording fix is in, and the focused loader test run now passes: 336 of 337 tests pass, 0 fail, and 1 is skipped.

**Change** (only `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs`, line 897): this is the `task.source` diagnostic for a `/task/delivery_mode` entry whose source is not `user-instruction`. Its problem text was:
`delivery can be narrowed only to local-commit, only from a user instruction`
It is now:
`delivery mode: only local-commit, only from a user instruction`
The text now contains the exact T-08 must-contain phrase. The code (`task.source`), `expected` and `fix` are unchanged.

**Verification:**
- `node --check tools/workflow/config-loader.mjs`: OK.
- `node --test tests/config-loader.test.mjs` (run once, from the repository root):
  - tests 337, pass 336, fail 0, skipped 1, cancelled 0, todo 0; about 23.2 s on this Windows machine.
  - The skipped test is `P-10 a file symlink leaving the repository is path.outside-repository`. Creating a file symlink needs privileges here (EPERM). The test writer skips it on purpose, and it is the same gap I reported before.

I did not run `npm test` or `npm run check`.

Your decision is noted: task-file `sources[].label` stays the bare repository path, and I made no change for it.
