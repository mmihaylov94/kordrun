# D030 — implementer I1 (resume of W-impl-i1) — F001 round 1 completion: safe recovery text for the link case

Coordinator finding while integrating D028/D029, raised by the test writer (029-test-writer-repair-result.md,
"Notes"). It completes F1 within repair round 1; it is not a new review round. When `guarded` is false,
`cleanupError` (project-context.mjs:262-266) still prints `git worktree remove --force "<w>"` and "delete the
directory <parent>". `<w>` is a link or junction to another worktree, so a person who copies the first command
would make git force-remove the link's target. A recursive delete of the parent with some tools could also follow
the junction. The warning line alone is not enough.

Change only `cleanupError` in tools/workflow/project-context.mjs. When `!guarded`, the recovery steps become, in
order:
1. Remove only the link itself, never its target. On Windows: `rmdir "<w>"` (no /s). On POSIX: `rm "<w>"` (no
   -r). Say to check first that it is a link, and that if it is a real directory not inside the parent, it must
   not be deleted; in that case the user should inspect it.
2. Only after the link is gone, while `git worktree list` still shows `<w>`: `git worktree remove --force "<w>"`.
   The path is then missing, so git removes only that registration.
3. The existing gitdir-checked entry line, then delete the now-empty `<parent>`.

Keep the guarded text unchanged. Keep "do not run a repository-wide prune". Run `node --check` and
`npm run validate` only, and report compactly.
