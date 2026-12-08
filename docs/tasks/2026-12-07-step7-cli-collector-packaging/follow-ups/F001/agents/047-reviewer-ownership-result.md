<!-- Coordinator note: # D047 result: W-reviewer, ownership review (F001), as returned. -->

D047 result: W-reviewer ownership review

**Verdict:** I found no blocker or major issue. The fix meets F001 acceptance 1, 2 and 4 in code and in the regression tests. Acceptance 3 and 5 are correct in code but untested. I reviewed the current files at the changed locations; I have no shell, so I could not run `git diff` or see the focused check results.

## Answers to the five checks

**1. Can `check` or first `init` change anything before `collector-dir-not-empty`? No.**
- **Where it is checked:** the refusal comes from `collectorPreflight` (tools/cli/lifecycle.mjs:317-331). That runs inside the read-only preflights:
  - `initPreflight`, which runs before `mutating` creates the home, the lock, the state or the release store;
  - the no-state branch of `check`, which only reads.
- **Precedence:** an existing `install.json`, `app` or `.git` gives `collector-unmanaged` or `collector-in-git-checkout` instead, so only one reason is reported (:311-316).
- **Second line of defence:** `installCollector` checks again at collector.mjs:986-996, before `openStore`, staging and `mkdirSync`, and only when there is no install record and no switch marker.
- **Tests:** cases 1 and 2 confirm nothing changes. They check the full snapshot, exact bytes, no home, no state, no plugin, unchanged settings, no task, no scheduler change and no collector started.

**2. Can `remove` still delete something Kordrun does not own? Only in the edge cases listed as minor 1 and the nits below.**
- **What it deletes:** only top-level entries that `isOwnedInstallEntry` accepts (collector.mjs:52-57), and inside `app*` only files that `isOwnedAppFile` accepts (:60-62).
- **How it decides:** every entry is checked with lstat. A link or junction is never treated as owned.
- **Look-alike names are kept:** a regular file named `app`, a folder named `install.json`, and a folder named like an app file inside `app/`.
- **Deletion is non-recursive:** files are removed with `unlinkSync` and folders with `rmdirSync`, which only removes empty folders (:1626-1657).
- **The empty-folder removal is safe** except when the install directory itself is a link (minor 1).

**3. Do interrupted setups stay recoverable? Yes.**
- **Pending init:** a pending init records `state.collector`, so the directory counts as managed (lifecycle.mjs:314).
- **What `installCollector` allows on a first install:** the owned leftovers. That is `app*` holding only the collector files, `install.json`, the switch marker, and the `.uuid.tmp` files from writing `install.json`. Only the collector files are copied into the staging folder (:1042).
- **Switches and managed re-installs are not affected:** the first-install check is skipped when there is a valid install record or a switch marker, so a recorded upgrade or a re-install skips it.
- **Tests:** cases 6 and 7 use a real crash at the `app-renamed` checkpoint.
- **One gap in the tests:** if foreign files appear in the directory between a crash and `recover`, `installCollector` refuses. `initForward` then drops `state.collector` (lifecycle.mjs:708) and finishes plugin-only. That is acceptable, but no test covers it.

**4. Do the tests drive the packaged CLI and assert the acceptance? Yes, they are strong.**
- They run through the packaged base release.
- Cases 1, 2 and 4 failed on 4796461 (D045).
- Case 4 checks:
  - that exactly `after.txt`, `keep` and `keep/data.bin` remain, with their bytes;
  - that the task is gone and the collector stopped;
  - that the data directory, the registration, `project list` and the settings are intact;
  - that the `collector-dir-kept` warning appears.
- Cases 3 and 5 make sure the rules are not too broad.
- Gaps are in minor 3.

**5. Regressions in existing behaviour? None found.**
- **`install_removed` and `kept_entries`:** nothing outside `uninstallCollector` reads `install_removed`. The lifecycle uses only the `kept_entries` count (lifecycle.mjs:1080-1081).
- **Messages:** the lifecycle messages contain no paths. `collector.mjs` still prints paths, as before.
- **Linux:** `collectorPreflight` never runs on Linux.

## Findings

### Minor

**1. A linked install directory: the link is removed and the warning is wrong** (collector.mjs:1596-1609).
- **What happens:** decision 001 accepts an install directory that is a junction to an empty folder. On `remove`, `readdirSync` follows the junction and deletes the owned files in the target. Then `rmdirSync(installDir)` on Windows deletes the junction itself, even when kept entries remain in the target. The result is `install_removed: true` together with `kept_entries`.
- **Effect:** the lifecycle warning says the directory "was left in place", which is false, and a link the user created is deleted. No data in the target is lost.
- **On POSIX:** the same `rmdirSync` on a symlink throws `ENOTDIR` after the owned files are gone. Only standalone `collector.mjs uninstall` can reach this, because Linux has no service.
- **Fix:** lstat the install directory first, and for a link remove the owned entries but never the link.

**2. Deletion retries are weaker than the `rmSync` they replace** (collector.mjs:1616-1657).
- **Read-only files:** `unlinkSync` does not clear the Windows read-only attribute, which Node's `rmSync` does on EPERM. After 10 retries a read-only app file makes `remove` throw and leaves the record pending, and `recover` fails the same way.
- **Pending deletes:** if a just-stopped process still has a deleted file open, the folder is not yet empty. `rmdirSync` then fails with ENOTEMPTY, and `removeEmptyDir` returns false without retrying. The return value for the `app*` folders is also ignored (:1654).
- **Effect:** an empty `app/` can be left behind with `kept_entries: []` and no warning. A later `init` into the same directory is then refused with `collector-unmanaged`, because `existsSync(app)` is true (lifecycle.mjs:315).
- **Fix:** retry ENOTEMPTY when the folder reads as empty, and clear the read-only attribute on EPERM before retrying.

**3. Gaps in the new tests.**
- Acceptance 3 is not tested directly. The CLI preflight refuses first, so `installCollector`'s own check never runs in the suite.
- Acceptance 5 (standalone `collector.mjs uninstall`) is not tested.
- No `remove` test has a foreign file inside `app/`, a junction named like an owned entry, a look-alike name, or a linked install directory. Only D046's throwaway script, since deleted, checked these.
- Each needs only a small test against the collector module or `collector.mjs`.

### Nits
- `existsSync(join(dir, 'app'))` is also true for a regular file named `app`, which then gets the `collector-unmanaged` message ("already holds a collector") instead of `collector-dir-not-empty` (lifecycle.mjs:315, collector.mjs:1551, 1597).
- A folder made in Explorer may contain a hidden `desktop.ini`, which the preflight counts as an entry (:328-329). The refusal is correct, but the user may not see why.
- If an `app` folder is swapped for a junction between the lstat and the `readdirSync`, files in the junction target with collector file names would be unlinked (:1644-1651). This needs a deliberate local race by the same user.
- An lstat error other than "missing" is skipped without being reported as kept (:1644, 1650), so the "0 unrelated entries" message can be inaccurate.
- The ownership list is per release. After an interrupted switch is restored, an `app` from another release could keep a collector file that the running CLI does not list. That keeps a file and shows a warning; it never deletes anything extra.

## Known limit (decision 001)

Upgrade and recovery still delete `app.new`, `app.old` and `app.failed` recursively. The first install now refuses foreign files inside `app*`, so only files someone adds later by hand are exposed. I agree with recording this in the outcome.

None of these findings would make the delivery wrong. The gate stays open until I have the focused check results.
