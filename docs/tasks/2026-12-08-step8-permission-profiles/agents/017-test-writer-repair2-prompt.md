# D017: W-tests repair round 2 (tests for D016)

Read agents/015-reviewer-recheck-result.md and agents/016-implementer-repair2-prompt.md (W-impl implements it in
parallel with exactly those names). In your owned test files only, add:
1. Apply and remove: an error before rename plus a failing record restore (inject through the existing hooks or a
   stubbed fs seam; if no seam exists, make the records directory unwritable only where the platform allows and skip
   with a reason otherwise) gives `permissions-write-failed`, a message saying the record may still be pending,
   `next` containing `kordrun permissions status`, no path or error text, and the settings bytes unchanged. A restore
   that succeeds keeps the existing assertions.
2. A read error in status or preview gives `permissions-io-failed` (error code only, exit 1).
3. `kordrun remove` with `<home>/permissions/` holding only an old `.kordrun-permissions-x.tmp` deletes the home; with
   a fresh one (or another file) it warns `permissions-dir-kept` with no path in the message.
Never weaken existing assertions. Then, once W-impl's D016 code is in (check that `permissions-io-failed` exists in
tools/cli/permissions.mjs before running), run only the three permissions test files and report counts.
