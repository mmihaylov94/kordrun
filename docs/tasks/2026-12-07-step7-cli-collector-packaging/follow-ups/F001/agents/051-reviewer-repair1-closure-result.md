<!-- Coordinator note: # D051 result: W-reviewer, repair 1 closure (F001), as returned. -->

D051 result: W-reviewer repair 1 closure

**Verdict:** All five D047 findings slated for fixing in decision 002 are closed in code, and I found no new code defect. The gate closes once the focused check results come in, provided they pass. Two small wording gaps remain in the docs, listed below. I reviewed the current files; I have no shell, so I could not diff against the snapshot fingerprint.

| D047 finding | Status | Evidence |
|---|---|---|
| Minor 1: a linked install directory | Closed | Details below. |
| Minor 2: weaker deletion retries | Closed | Details below. |
| Minor 3: test gaps | Closed | D050 added 8 module and CLI tests: acceptance 3 (a foreign top-level entry, a foreign file inside `app/`, owned leftovers allowed), acceptance 5 (standalone uninstall through `main()`), a foreign file inside `app/` on remove, look-alike names, a junction named `app.old`, and a linked install directory. D049's first-run failure was D050's test helper passing only one task name, not a product defect, and was fixed without weakening any assertion. |
| Nit: a regular file named `app` | Closed | `looksLikeInstall` (collector.mjs:1623-1629) and `collectorPreflight` (lifecycle.mjs:316-317) count `app` only when it is a real folder, not a link. A file or link named `app` now gets `collector-dir-not-empty`. |
| Nit: lstat errors not reported | Closed | `lstatOrKeep` (collector.mjs:1672-1677) adds any entry whose lstat fails, other than "missing", to `kept_entries`, at the top level and inside `app*`. |

**Minor 1, linked install directory.** The code checks the install directory with lstat (collector.mjs:1604). For a link or junction it removes only the owned entries in the target and never calls `rmdir` on the link (:1608-1612). It reports the link as `'.'` with `install_removed: false`. The ENOTDIR crash on POSIX is gone.

**Minor 2, retries.** Each of the three concerns you raised is safe:
- **The read-only `chmod` touches only owned files.** It runs only inside `unlink` (:1667-1670), and `unlink` is called only on entries already confirmed as owned (:1683, :1691).
- **The ENOTEMPTY retry cannot loop or delete foreign content.** It is capped at 10 attempts, about 4.5 s in total (:1648-1661). It calls only a non-recursive `rmdirSync`, and it stops as soon as the folder lists any entries.
- **An `app*` folder that cannot be removed is reported in `kept_entries`** (:1694-1696). An emptied top-level folder that cannot be removed is reported as `'.'` (:1614).

**`'.'` in the lifecycle output.** Lifecycle leaves `'.'` out of the count. When `'.'` is the only kept entry, it still warns `collector-dir-kept` with a path-free message (lifecycle.mjs:1083-1086).

## Remaining findings

**Minor (docs only): two statements don't match the final behaviour.**
- **The `app` refusal is worded too broadly.** USER_WORKFLOWS.md:199 and AGENT_AUDIT.md:164 say a directory that "holds `install.json` or `app`" is refused as `collector-unmanaged`. Only an `app` folder counts now; a file or link named `app` is refused as `collector-dir-not-empty`.
- **The linked install directory isn't mentioned.** USER_WORKFLOWS.md:246-247 and AGENT_AUDIT.md:167-168 say the install directory is removed only if it is empty afterwards. In fact, a linked install directory is never removed, even when empty: its target is emptied of owned entries and the link stays. Also, `collector-dir-kept` is now raised whenever the directory cannot be removed (a link, or still in use), not only when unrelated entries remain.

**Nits (none affects safety):**
- **A same-user race on `chmod`.** If an owned file were swapped for a link between the lstat and the `chmod`, `chmodSync` would follow the link and change the target's read-only flag. It could change a file's mode but never delete it. This is the same race class decision 002 already accepted.
- **Older Windows delete behaviour.** If deleted files still appear in the folder listing, the `app` folder is reported as kept. The warning then counts it as an "unrelated" entry although it is Kordrun's own folder. A later `init` into that folder is refused as `collector-unmanaged` until the empty `app` folder is deleted. The warning does appear, so the user is told.
- **A folder named `install.json`.** It still counts as an install (`existsSync`) in the preflight's `collector-unmanaged` check and in `looksLikeInstall`. It is never deleted (it is kept as not owned), so only the refusal reason is off.
- **Read-only removal is unproven.** D049 notes the read-only test does not show that the new `chmod` step is what makes removal work, because Node may clear the flag on its own.

None of these makes the delivery wrong. The two docs gaps can be fixed in a docs-only edit without another review round.
