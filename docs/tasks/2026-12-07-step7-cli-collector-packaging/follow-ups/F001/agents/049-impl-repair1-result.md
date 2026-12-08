<!-- Coordinator note: # D049 result: W-impl-collector, repair 1 (F001), as returned. -->

D049 result: W-impl-collector repair 1

All four D047 findings are fixed in my two files. The full ownership test file (16/16, including the new D050 tests) and `collector.test.mjs` (136/136) pass on the final code. Nothing was committed, staged or published, and I edited no tests or docs.

**Changes**

`c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.mjs`
1. **Minor 1, linked install directory** (`uninstallCollector`, :1598-1618):
   - The install directory is now checked with lstat first (:1604).
   - For a link or junction, owned entries inside the target are still removed, but the link itself is never removed. Since the code no longer calls `rmdir` on a link, ENOTDIR cannot occur on POSIX.
   - The link is reported as kept with the entry `'.'`, `install_removed` stays false, and the message says it was left in place.
   - The doc comment now explains `'.'`.
2. **Minor 2, retries:**
   - `withRetry` (:1634) takes an `onError` hook. For owned files, `unlink` runs `chmodSync(path, 0o666)` on EPERM before the next attempt, to clear a read-only flag.
   - `removeEmptyDir` (:1648) retries ENOTEMPTY/EEXIST with the same budget of 10 attempts, but only while `readdirSync` shows the folder empty. It stops at once when entries exist. An EPERM that remains after `withRetry`'s own attempts now returns false instead of throwing.
   - `removeOwnedInstallEntries` (:1665): an `app*` folder that cannot be removed is added to `kept_entries`, unless a kept entry inside it already explains why. A folder that cannot be read is also kept.
   - If the install directory itself was emptied but cannot be removed, `'.'` is reported so the warning still appears.
3. **Nit, regular file named `app`:** a new `looksLikeInstall` (:1623) counts `app` only when it is a real directory (lstat, not a link). It is used in the overlap check (:1552) and in the remove branch (:1598). The first-install check already treated such a file as foreign.
4. **Nit, lstat errors:** a `lstatOrKeep` helper in `removeOwnedInstallEntries` adds any entry whose lstat fails with anything other than ENOENT to `kept_entries` (top level and inside `app*`). Such entries are no longer skipped.

`c:\Users\mmiha\Programming\kordrun\tools\cli\lifecycle.mjs`
- `collectorPreflight` (:316): `app` counts as an existing collector only when it is a real directory. A file or link named `app` now gets `collector-dir-not-empty` instead of `collector-unmanaged`.
- `removeForward` (:1083): the count in the `collector-dir-kept` warning leaves out `'.'`. When `'.'` is the only kept entry, the same reason carries a message with no paths: "The collector was removed; its install directory could not be removed (it is a link, or still in use) and was left in place."

**Test runs**
- `node --test --test-concurrency=1 tests/kordrun-collector-ownership.test.mjs`:
  - First run: exit 1, 15/16. The failing test was "acceptance 3: owned leftovers ... accepted by a first installCollector", with a TypeError on `config.task_name` inside the product. I could not reproduce it with a standalone script or a targeted rerun (`--test-name-pattern="acceptance 3"`: 3/3 passed). W-tests was editing this file in parallel (D050) at the time, so the failure most likely came from a file caught mid-edit, but that is not proven.
  - Rerun after `collector.test.mjs` finished: exit 0, 16/16 passed. That covers the 8 CLI cases (including D050's "regular file named app ... collector-dir-not-empty") and the 8 module and CLI cases: acceptance 3 and 5, a foreign file inside `app/`, a file named `app` or a folder named `install.json` being kept, a junction named `app.old` being kept with its target untouched, and the linked install directory.
- `node --test tools/workflow/collector.test.mjs`: exit 0, 136/136 passed.
- A throwaway check confirmed:
  - a junction install directory leaves the link in place, reports `['.']` and empties its target;
  - a file `app` without `install.json` is left alone;
  - a file `app` with `install.json` is kept as `app`;
  - read-only owned files are removed.

  Its temporary folders (links first) have been deleted. Script: `C:\Users\mmiha\AppData\Local\Temp\claude\s\115760940786\scratchpad\d049-unit.mjs`.

**Still open**
- The read-only test only shows that removal works on this machine. Node on Windows may clear the read-only flag on its own, so the new `chmod` step was not shown to be what made it work.
- Unlinking an owned file still throws after its retries are used up, as the old `rmSync` did. Lifecycle then keeps the pending record, so `kordrun recover` applies.
- The D046 note on the recursive deletes of `app*` folders during managed upgrades and recovery is unchanged; that decision is still yours.
