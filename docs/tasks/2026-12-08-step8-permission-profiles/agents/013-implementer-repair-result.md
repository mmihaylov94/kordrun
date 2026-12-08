# D013 result: W-impl repair round 1 (kordrun:implementer, resumed)

Received 2026-12-08 (34 tool uses). Summary of the worker's report, all fixes and limits kept.

All seven D012 findings are fixed per the D013 decisions, in owned files only. Scoped runs: the three permissions test
files 108 pass, 3 platform skips (while W-tests was editing them); `tests/kordrun-cli.test.mjs` 30/30.

1. Numeric fidelity: new export `numbersPreserved(text)` (`tools/cli/permissions-settings.mjs:218-239`; returns false
   for literals that change on re-render, such as `12345678901234567890`, `1.0`, `1e3` and `-0`, and skips strings).
   `prepare()` refuses only when the plan rewrites an existing file (`:615-616`). The refusal is `settings-invalid`
   with `detail: 'number-not-preserved'` for preview, apply and remove. The handler copies `detail` and adds a next line
   (`tools/cli/permissions.mjs:205-209`). The number itself is never printed.
2. Managed sources are parsed with plain `JSON.parse`, last duplicate wins (`permissions-settings.mjs:709-715`). Only
   rejected text or a non-object root counts as unreadable. User settings stay strict.
3. An empty `permissions/` is removed after the last record, or after a failed write deletes a pending record that had
   no predecessor (`permissions-settings.mjs:529-547`). `kordrun remove` removes an empty `permissions/` before the
   empty-home check (`tools/cli/lifecycle.mjs:1073-1077`).
4. Any error between the pending record and the rename restores the previous record bytes, or deletes the pending
   record, then rethrows (`permissions-settings.mjs:667-675`). Non-Kordrun errors become `permissions-write-failed`
   (exit 1, error code only, `next: kordrun permissions preview`) (`permissions.mjs:196-203`).
5. A misplaced record is always listed in `other_records` with `state: 'misplaced'`, with warning
   `permissions-record-misplaced`. It is never adopted or deleted and does not trigger `permissions-records-elsewhere`
   (`permissions.mjs:75-97`).
6. (a) With an explicit `--settings`, a relative `CLAUDE_CONFIG_DIR` no longer refuses. It warns `settings-not-default`
   instead (`permissions.mjs:37-50`, `:160-161`). Without `--settings` it still refuses `config-home-relative`.
   (b) `preview --remove` is exempt from an invalid manifest (`tools/cli/main.mjs:204-206`). (c) USAGE shows
   `[--home D] [--json]` (`main.mjs:66`). (d) Invalid records in `permissions-records-kept` get the next line
   `kordrun permissions status` (plus `--home`), with no record path (`lifecycle.mjs:1082-1086`).
7. New export `cleanStaleTemporaries(dir, nowMs)` (`permissions-settings.mjs:550-562`) deletes regular
   `.kordrun-permissions-*.tmp` files older than 10 minutes and ignores errors. Apply and remove call it on the settings
   folder and `<home>/permissions` after the hash check, before writing (`:648-650`).

Verification: `node --check` on the four modules; `npm run validate`; a scratch script with one check per fix through
the engine and `main()`, all passing. Two older scratch checks now fail because they asserted the replaced behavior
(empty `permissions/` kept; pending record left after a `beforeRename` failure); both changes are intended.

Not done: 6d and the lifecycle empty-folder removal with real records under `kordrun remove` were not exercised (they
need a release build). No `status` warning for files whose numbers cannot be rewritten; status never refuses for it.
