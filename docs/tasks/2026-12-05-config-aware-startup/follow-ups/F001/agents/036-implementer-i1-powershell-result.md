On Windows, the link-removal step of the recovery text now prints `cmd /c rmdir "<w>"` instead of a bare `rmdir`. A new line right after it warns against the PowerShell forms. Only `cleanupError` in `<repo>/tools/workflow/project-context.mjs` changed, and only for the link case on Windows.

The Windows link step now reads:
```
     if it is a link, remove only the link itself, never its target: cmd /c rmdir "<w>"
     do not use Remove-Item, rmdir -Recurse or rmdir /s for this step: they can delete the link target's contents
```
The warning is on its own line without `<w>`, so the line with `<w>` has no bare `/s`. It still contains `rmdir "<w>"`, and the `git worktree remove` step still comes after it. The POSIX line, the order of the steps and all other text are unchanged.

As instructed I ran only `node --check` and `npm run validate`, and both pass; no test has run against this text yet.
