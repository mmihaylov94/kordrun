# D036 — implementer I1 (resume of W-impl-i1) — PowerShell-safe link removal in the recovery text

Re-review D034 (follow-ups/F001/agents/034-reviewer-rereview-result.md, the remaining minor finding) was accepted
in decisions.md D-09. In `cleanupError` (tools/workflow/project-context.mjs, about line 271), the Windows
link-removal step prints `rmdir "<w>"   (no /s)`. In PowerShell, `rmdir` is the `Remove-Item` alias, which can
prompt and recurse into a junction target.

Change only that Windows line. Print `cmd /c rmdir "<w>"`, and add that `Remove-Item`, `rmdir -Recurse` and
`rmdir /s` must not be used, because they can delete the link target's contents. Keep the POSIX line
`rm "<w>"` (no -r), the order and all other text. The test writer's assertions look for `rmdir "<w>"` on a line,
followed later by any `git worktree remove` lines, and no bare `/s` token or `rm -r` on lines containing `<w>`.
So word the warning without a bare `/s` token on the same line as `<w>`; put it on its own line if needed. Run
`node --check` and `npm run validate` only, and report compactly.
