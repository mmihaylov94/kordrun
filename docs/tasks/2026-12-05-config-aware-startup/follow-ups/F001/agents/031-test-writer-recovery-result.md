Step 1 is done and I ran nothing. The only command was `node --check` on `tests/config-runtime.test.mjs`, which parses cleanly. I'm waiting for your message that I1 has finished `cleanupError` before the single run (step 2).

I added the recovery assertions at the end of "F001 (simulated link swap) a temporary worktree path replaced by a link to another worktree is never removed through git", in `<repository root>/tests/config-runtime.test.mjs`. The guarded-case assertions are unchanged.

- **Finding `<w>`:** the test pulls our `<parent>/w` path out of the output with `/[^\s"']*kordrun-validate-[^\s"'\\/]+[\\/]w(?=["'\s]|$)/g`. It requires exactly one distinct path, so paths like `<w>\.git` don't match.
- **Link-only removal step:** some line must contain `rmdir "<w>"` or `rm "<w>"`, with the path quoted exactly as printed.
- **Ordering:** every line containing `git worktree remove` must come after that step's line.
- **Nothing recursive on `<w>`:** no line containing `<w>` may have a bare `/s` token or an `rm -r`-style flag.

If I1's text puts the path unquoted or changes the wording, the first assertion fails. The failure message prints the full output.
