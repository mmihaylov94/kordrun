In the link case, the recovery text no longer starts with `git worktree remove --force` on the link path. It now removes only the link first, so git never acts on the link's target. Only `cleanupError` in `<repo>/tools/workflow/project-context.mjs` changed.

When `<parent>/w` failed the path guard (`!guarded`), the steps now read, in order:
1. Check first that `"<w>"` is a link or junction. If it is a real directory not inside `"<parent>"`, do not delete it; inspect it instead. If it is a link, remove only the link itself, never its target: `rmdir "<w>"   (no /s)` on Windows, or `rm "<w>"   (no -r)` elsewhere. The runtime prints the command for the platform it runs on.
2. Only after the link is gone, and only while `git worktree list` still shows `<w>`, run `git worktree remove --force "<w>"`. The path is missing by then, so git removes only that registration.
3. If git still lists that worktree, check that `"<entry>/gitdir"` points to `"<w>/.git"`, then delete only the directory `"<entry>"`. Then delete the now-empty directory `"<parent>"`.

The existing warning line still comes first, the guarded case's text is unchanged, and both cases keep "do not run a repository-wide prune".

As instructed I ran only `node --check` and `npm run validate`, and both pass. No test has exercised this output yet; the test writer's run will be the first.
