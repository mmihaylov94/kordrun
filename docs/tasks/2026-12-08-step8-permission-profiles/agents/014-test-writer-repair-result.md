# D014 result: W-tests repair round 1 (kordrun:test-writer, resumed)

Received 2026-12-08 (30 tool uses). Summary of the worker's report, every change kept.

Run: `node --test tests/permission-profile.test.mjs tests/permissions-settings.test.mjs tests/kordrun-permissions.test.mjs`
gave 160 tests, 157 pass, 0 fail, 3 skipped. The skips are Windows-host skips: POSIX case-sensitive names, POSIX mode
bits, and file symlink (EPERM). The criterion 13 `preview --remove`/`remove` shape test, which failed earlier, passes
with the landed implementation. No other test files were run. `tests/package.test.mjs`, `permission-profile.test.mjs`
and `kordrun-fixtures.mjs` were not changed this round.

Tightened:
- The apply and remove crash loops cover `beforePending`, `afterPending` and `beforeRename`.
- The M3, file-did-not-exist and M2 pending tests now simulate a killed process with a `killedAtPending` helper. It
  captures the pending record at `afterPending` and writes it back, because an in-process throw now restores the
  record. The assertions are unchanged.
- CLI `record.state` assertions are exact (`absent`, `present`, `invalid`).
- The managed "malformed" drop-in case uses a comment instead of a duplicate key, because duplicates are readable
  under decision 2.

New engine tests (`tests/permissions-settings.test.mjs`):
- Numbers: a big integer, `1.0`, `1e3` and a nested `2.50` are refused by preview, apply and remove as
  `settings-invalid`. Nothing is written and the number is not printed. Canonical files, and files that need no
  re-render, are never refused.
- Managed duplicate keys: readable with last-wins. Invalid JSON, a comment, an array root and an invalid drop-in are
  `unreadable`, and apply refuses `managed-unreadable`. The user-settings parser stays strict.
- Empty `permissions/` removal: it is removed after the last remove, and kept while other or duplicate-kept records
  remain.
- Errors before rename: restore the previous record or delete the pending one, for apply and remove; apply and remove
  converge afterwards.
- Misplaced records: marked `misplaced`, including when the key is current, and never touched.
- Stale `.tmp` cleanup: old matching files are removed in both folders. A fresh file, four non-matching names and a
  matching directory are kept (mtimes set with `utimesSync`).

New CLI tests (`tests/kordrun-permissions.test.mjs`):
- `win32` with stubbed `kordrun-registry:1`: with both hives absent, preview, apply and remove work. A base64
  `allowManagedPermissionRulesOnly` in HKLM or HKCU makes preview and apply refuse `managed-rules-only`, prints no
  value and changes nothing. Status warns and exits 0. Unusable output gives `managed-unreadable`.
- Managed duplicate key readable; invalid JSON gives `managed-unreadable`.
- `permissions remove` leaves no `permissions/`, and `kordrun remove` then deletes the home. A manually left empty
  `permissions/` is cleaned; a non-empty one is kept.
- `permissions-write-failed` at `afterPending`/`beforeRename` for apply and remove: error code only, next
  `kordrun permissions preview`, previous state restored, and the same hash applies afterwards.
- `permissions-record-misplaced` warning with a `misplaced` entry that is never deleted.
- Explicit `--settings` with a relative `CLAUDE_CONFIG_DIR` gives warning `settings-not-default`; without it the
  command refuses `config-home-relative`.
- With a corrupted manifest, `preview --remove` and `remove` work, while preview and apply refuse
  `release-manifest-invalid`.
- USAGE names `--settings`, `--config-home`, `--home` and `--json`.
- `kordrun remove` with an invalid record prints `kordrun permissions status --home` before the npm line and no record
  path.
- `number-not-preserved` detail and the "edit the number" next line; a canonical file applies and restores byte for
  byte.

No new implementation disagreements.
