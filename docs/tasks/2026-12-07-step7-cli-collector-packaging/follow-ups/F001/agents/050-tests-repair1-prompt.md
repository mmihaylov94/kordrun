# D050: W-tests, F001 repair round 1 tests

Review D047 (follow-ups/F001/agents/047-reviewer-ownership-result.md, minor 3) found gaps in
tests/kordrun-collector-ownership.test.mjs. Dispositions: follow-ups/F001/decisions/002-review-dispositions-repair1.md.
W-impl-collector fixes minor 1, minor 2 and two nits in parallel (D049) in collector.mjs and lifecycle.mjs. You own only
tests/kordrun-collector-ownership.test.mjs; add a second `describe` block that tests the collector module and the
`collector.mjs` CLI directly. Use temporary directories and the fixture scheduler or a fake one; never a real task or a
default port.

Add:
1. **Acceptance 3:** `installCollector` on a first install (no `install.json`) refuses a directory with a foreign
   top-level entry and with a foreign file inside `app/`, with `collector-dir-not-empty`, before anything is staged
   (no `app.new`, no store created if possible to observe, directory bytes unchanged). Owned leftovers (`app.new` with
   collector files, an owned `.uuid.tmp`) are accepted.
2. **Acceptance 5:** standalone `collector.mjs uninstall` (or `uninstallCollector` with the CLI's options) keeps an
   unrelated top-level file and folder and removes the owned entries.
3. **Remove edge cases** via `uninstallCollector`: a foreign file inside `app/` is kept (`kept_entries` has
   `app/<name>`, `app/` remains); a regular file named `app` and a folder named `install.json` are kept; a junction
   (Windows; symlink elsewhere, skip if it cannot be created) named `app.old` is kept and its target untouched.
4. **Linked install directory** (D049 minor 1): the install dir is a junction/symlink to a folder holding owned entries
   plus a foreign file: owned entries in the target are removed, the foreign file remains, the link itself remains,
   `install_removed` is false.
5. **Regular file named `app`** in a pre-existing directory: `kordrun check` (packaged CLI, as the other cases) refuses with
   `collector-dir-not-empty`, not `collector-unmanaged`.

Then run the file. Tests that depend on D049 may fail until it lands; report which, and rerun after the implementer
finishes if you can see its changes. Do not weaken assertions.

Start your final message with the line `D050 result: W-tests repair 1`.
