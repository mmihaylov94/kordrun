<!-- Coordinator note: # D046 result: W-impl-collector, ownership fix (F001), as returned. -->

D046 result: W-impl-collector ownership fix

All six brief items are in place and every listed test run passes. Ownership test cases 1, 2 and 4, which failed on the unfixed code, now pass. Nothing was committed, staged or published, and I edited no tests or docs.

**Changed functions**

`c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.mjs`
- New exports, lines 43-90:
  - `COLLECTOR_APP_DIRS` (:43): `app`, `app.new`, `app.old`, `app.failed`.
  - A private `OWNED_TEMP` regex for the temp files `writeTemporary` leaves behind.
  - `isOwnedInstallEntry(name, stat)` (:52): true for the app folders as real directories, and for `install.json`, `SWITCH_MARKER` and owned temp files as regular files. A link or junction is never owned.
  - `isOwnedAppFile(name, stat)` (:60): true only for a `COLLECTOR_APP_FILES` regular file that is not a link.
  - `foreignInstallEntries(installDir)` (:68): lists the entries Kordrun does not own, as relative names with `/` (e.g. `after.txt`, `app/extra.txt`). It returns `[]` when the directory is absent and `['.']` when the path is not a directory (including a dangling link). It uses lstat for every entry.
- `installCollector`, first-install check at :986. It runs when there is no valid install record and no switch marker. It comes right after the git-checkout check and before `openStore`, staging and `mkdirSync`, so a refusal changes nothing. It refuses with `collector-dir-not-empty` (outcome refused, exit 1) when there are foreign entries. Owned leftovers stay allowed.
- `uninstallCollector` (:1544, removal at :1602). The recursive `rmSync(installDir)` is gone. It now:
  - deletes only owned entries;
  - returns `kept_entries` (also added to the default result);
  - sets `install_removed` only when the directory itself was removed;
  - prints "Removed the collector files; N unrelated entries were kept and the install directory was left in place."

  The overlap check and its position before any change are unchanged.
- New private helpers: `withRetry` (:1616), `removeEmptyDir` (:1626) and `removeOwnedInstallEntries` (:1636). They keep the bounded Windows retries (10 attempts on EPERM, EACCES, EBUSY). In each app folder, only owned files are unlinked and the folder is removed only if empty.
- `APP_COPIES` (:1495) is now built from `COLLECTOR_APP_DIRS`, and the doc comments are updated.

`c:\Users\mmiha\Programming\kordrun\tools\cli\lifecycle.mjs`
- `collectorPreflight` (:308, new branch at :318): an unmanaged directory that exists and has any entry is refused with `collector-dir-not-empty`, using the brief's wording. A path that is not a directory, or a dangling link, gets the same reason with a "not a directory" message. A linked directory that resolves to an empty folder is accepted. `collector-unmanaged` and `collector-in-git-checkout` take precedence, so only one reason is reported. A pending init (`state.collector` set for this directory) counts as managed. This covers `check` and the first `init` preflight.
- `removeForward` (:1059, warning at :1079): when `kept_entries` is not empty it warns `collector-dir-kept`: "The collector was removed; N unrelated entries were kept in its install directory, which was left in place." The message has no paths, the collector component is still `removed`, and `changed` still includes `collector`.

**Acceptance (F001 plan)**
1. `check` and the first `init` refuse with exit 1 in preflight and touch nothing (ownership cases 1 and 2 pass).
2. A pending init is still managed and recoverable (cases 6 and 7 pass).
3. `installCollector` first install refuses foreign entries before staging.
4. Only owned entries are removed, `kept_entries` is reported, and `kordrun remove` warns `collector-dir-kept` while reporting the collector removed (case 4). With only owned entries, the directory is deleted and there is no warning (case 5).
5. Standalone `collector.mjs uninstall` uses the same function, so it behaves the same.

**Test runs**
- `node --test --test-concurrency=1 tests/kordrun-collector-ownership.test.mjs`: exit 0, 7/7 passed.
- `node --test tests/kordrun-cli.test.mjs tests/kordrun-repair.test.mjs`: exit 0, 64/64 passed.
- `node --test tools/workflow/collector.test.mjs`: exit 0, 136/136 passed.
- `node --test tests/package.test.mjs`: exit 1, 1 of 2 passed. The failing test checks that it is run through npm and has nothing to do with this change. Rerun as `npm exec --offline -- node --test tests/package.test.mjs`: exit 0, 2/2 passed.
- A throwaway check against a temp directory (no scheduler) confirmed that a foreign file inside `app/`, a top-level file, a top-level folder and a junction named `app.old` were all kept. The junction's target was untouched, and the directory was deleted when only owned entries were left. Script: `C:\Users\mmiha\AppData\Local\Temp\claude\s\115760940786\scratchpad\d046-unit.mjs`. Its temp folder has been deleted.

**Item 6: other delete sites, and what is still open**
- Every other delete inside the install directory targets an owned top-level name. But the deletes of app folders are recursive, so they would also delete foreign files someone placed *inside* an app folder:
  - lifecycle recover: `rmSync` of `app.old` and `app.failed` (~:1193-1194) and `app.new` (~:1215). The marker removal there is not recursive.
  - collector.mjs `restoreFromMarker`: `removeTree(failed)` and `removeTree(staged)`.
  - the upgrade path: `removeTree(staged)`, `removeTree(old)` and `removeTree(failedCopy)`.
  - the first-install `app`/`staged` cleanup.
- `rmSync` removes a link itself, not its target.
- On first install this cannot happen any more, because the new check also refuses foreign entries inside app folders. That is stricter than the brief's "top-level" wording, and I chose it on purpose.
- For managed upgrades and recovery I left the recursive deletes alone. An owned-only delete there would leave a non-empty `app.old`, and the next rename onto it would fail. Restricting those sites is a design decision for you.
- If `install.json` exists but is invalid, `uninstallCollector` still treats the folder as a collector install and removes only owned entries.
- A first install whose data directory sits inside the install directory is refused once that data directory exists. That layout is unusual, and no test covers it.
