# D006 result: implementer (kordrun:implementer, verbatim report)

Received 2026-12-08. The harness escaped angle brackets; restored here.

I've built the step 8 permission profile and the `kordrun permissions preview|apply|status|remove` command, and edited only the files assigned to me. The shipped profile matches evidence/001 exactly: 21 allow, 93 deny and 39 ask rules, in order. `npm run validate`, `tests/kordrun-cli.test.mjs` and the package tests pass. I haven't run the three new test files or the full `npm test`, and the record cases of the `kordrun remove` change are untested (see Limitations).

## Files changed
- **New:** `C:\Users\mmiha\Programming\kordrun\tools\cli\permission-profile.v1.json`. Ten groups, each with an id, list, reason and rules: `tools`, `remote-shell`, `git-history-destruction`, `root-home-rm`, `disk`, `publication`, `recursive-delete`, `git-discard`, `gh-deletion`, `registry-deletion`. It has no defaultMode, additionalDirectories, bypass, sandbox, env or hook keys.
- **New:** `C:\Users\mmiha\Programming\kordrun\tools\cli\permissions-settings.mjs` (the engine).
- **New:** `C:\Users\mmiha\Programming\kordrun\tools\cli\permissions.mjs` (the command handler).
- `C:\Users\mmiha\Programming\kordrun\tools\cli\main.mjs`:
  - new options `plan-hash` and `remove`; `ACCEPTS.permissions`, the handler and usage lines;
  - `permissions` added to the positional allow-list;
  - `permissions status` and `permissions remove` keep working with an invalid release manifest; `preview` and `apply` stop (m6);
  - a text output branch with the `+`/`=`/`-`/`!` lines, conflicts, managed state, notes, record, other records and plan-hash;
  - `deps.managedRoot` and `deps.permissionsHooks` are passed through to the handler.
- `C:\Users\mmiha\Programming\kordrun\tools\cli\lifecycle.mjs`:
  - now exports `guardPath`, `configHomeOf`, `settingsOf` and `userHome`;
  - `homeEntries` includes `<home>/permissions`, and the overlap check also refuses an install directory inside it;
  - `exitForReason` maps `plan-hash-required` to exit 2. Every other new reason falls to exit 1, and `not-installed` stays exit 3.
  - `kordrun remove` (and recovery of an interrupted remove) warns `permissions-records-kept` and adds one `kordrun permissions remove --settings <target>` next line per record before `npm uninstall -g kordrun`. It adds `--home` when `--home` was given. The folder is kept, so the home is kept too.
- `C:\Users\mmiha\Programming\kordrun\package.json`: the profile is added to `files`, and the three new test files to `scripts.test`.

## Exported interfaces (`permissions-settings.mjs`)
- `loadProfile(pkgRoot)` returns `{ version, sha256, source, groups, rules: [{ list, rule, group }] }`. The hash is over LF-normalized text without a BOM. Throws `profile-invalid`.
- `validateRule(text)` returns `null` or a problem string. It checks syntax only.
- `readTarget(path)` returns `{ exists, raw, settings, bom, newline }`, plus `bytes`, `sha256` and `mode`.
  - `raw` is a string that keeps a leading BOM as U+FEFF; it is not a Buffer.
  - An absent file gives `exists: false` with null values.
  - Throws `settings-invalid`.
- `planApply({ settings, record, profile })` returns `{ add, present, remove, nextRecord, reformat }`.
  - Optional inputs: `raw`, `target`, `targetKey`.
  - Extra fields: `operation`, `drifted`, `conflicts`, `nextSettings`, `deleteFile`, `file_created`, `changed`.
  - `add` items are `{ list, rule, group }`, `present` items are `{ list, rule, owned }`.
  - `drifted` items have state `missing`, `moved` or `duplicate`; `conflicts` items are `{ kind, list, rule, found_in, found_rule }`.
- `planRemove({ settings, record })` returns `{ remove, drifted, nextRecord }`, where `nextRecord` is null when nothing stays owned. Optional input `raw`; same extra fields as `planApply`.
- `planHash(inputs)` returns hex. `planInputs({ operation, targetKey, targetBytes, recordBytes, profile, plan, managed })` builds the inputs: the operation is included (m4) and the release hash is not.
- `applyPermissions(path, { recordPath, profile, expectedHash, managed, hooks })` and `removePermissions(path, { recordPath, expectedHash, hooks })` both return `{ outcome, changed, settings_changed, plan_hash, plan, record, target, unchanged, reformat, file_created, file_deleted, ... }`.
  - `outcome` is `applied`, `removed` or `unchanged`.
  - The M2 unchanged rule applies regardless of the hash.
- `readManagedPolicy({ platform, managedRoot, exec })` returns `{ status: 'absent'|'present'|'unreadable', rules_only, notes, sources, digest }`. It also takes optional `env` and `profile`.
- `recordPathFor(home, target)`: the record key follows B1. It throws `settings-dir-missing` when the settings folder is missing.
- Additive helpers, for tests: `parseProfile`, `previewPermissions`, `loadRecord`, `readRecord`, `listRecords`, `targetKey`, `looseTargetKey`, `renderSettings`, `parseSettingsBytes`, `settingsNotes`, `canonicalJson`, `toPlain`, `shellArg`, `REGISTRY_SCRIPT`, `REGISTRY_MARKER`, `MANAGED_ROOTS`, `PROFILE_FILE`.
- **Handler:** `permissions(ctx, deps)` in `permissions.mjs`. `details.permissions` holds the planned shape plus `action`, `operation`, `settings`, `conflicts`, `file_deleted`, `unchanged`, `notes`, `other_records` (status and remove), `applied` (status) and `managed.sources`.

## Reason codes
- **Refusals (component `permissions`, exit 1):** `plan-stale`, `settings-invalid`, `settings-dir-missing`, `settings-changed`, `record-invalid`, `record-mismatch`, `record-not-finalized`, `managed-rules-only`, `managed-unreadable`, `config-home-mismatch`, `profile-invalid`.
- **Exit 2:** `plan-hash-required` (component `usage`), and `usage` for `--plan-hash` on preview or status, `--remove` outside preview, and unknown actions.
- **Warnings:** `settings-not-default`, `permissions-records-elsewhere`, `permissions-records-kept` (from `kordrun remove`).
- **Extra warnings I added:** `permissions-drifted` and `permissions-conflicts`. Status also warns `managed-unreadable`, `managed-rules-only`, `record-invalid`, `record-mismatch` and `settings-dir-missing` instead of refusing.

## Deviations and interpretations for you to accept or reverse
1. **HKCU:** I followed M8's conservative union, so HKCU counts even when an admin source exists, and a note says so. Plan criterion 10 ("HKCU is ignored when an admin source exists") contradicts this; the dispositions win, so the test writer must not assert criterion 10 literally.
2. **`preview --remove` works without an installation**, like `remove`, so leftover rules can be previewed after uninstall. Plain `preview` and `apply` still exit 3.
3. **Status refuses on a malformed settings file** (exit 1). It only reports an invalid or mismatched record, per the plan's wording.
4. **When the registry can't be checked:** a PowerShell failure or unrecognized output makes the managed status `unreadable`, which refuses `apply`. The existing fixture exec stub returns `'null'` for `powershell.exe`, so CLI tests with `platform: 'win32'` must stub the registry output. The format is `kordrun-registry:1`, then one line per hive: `HKLM:absent|error|value:<base64>` and the same for `HKCU`. Without an `exec` at all, the registry is skipped and a note says so.
5. **Extra test seams:** besides `afterPending` and `beforeRename`, the hooks include `beforePending` and `beforeFinalize`. A failure at finalize is reported as `record-not-finalized`.
6. **Owned rules the user changed:**
   - A rule that is missing, edited or moved is reported once in `drifted` and then dropped from the record.
   - A duplicated rule is reported and stays in the record.
   - An owned profile rule that the user deleted is added again by `apply`, and the preview shows it.
7. **Restoring the record:** after a `settings-changed` refusal, the previous record bytes are put back. Injected crashes leave the pending record in place, so M3 reconciliation can be tested.
8. **`allowManagedPermissionRulesOnly`** is checked both at the top level and under `permissions`, to be conservative.

## What I ran
- `npm run validate`: passed.
- `node --test tests/kordrun-cli.test.mjs tests/package.test.mjs`: 31 passed, 1 failed. The failure was only the package test's "Run package tests through npm test" precondition. `npm run test:package` then passed 2 of 2.
- Comparing the shipped profile with evidence/001: all three lists match exactly in order.
- A live, read-only registry read on this Windows 11 host: the script ran and both hives are absent. Pointed at an existing key, the same script returned the value correctly.
- Engine smoke run in temp folders:
  - BOM and CRLF are kept, `__proto__` and secret markers survive, and remove restores the file byte-exact;
  - `plan-hash-required` and `plan-stale` refuse, and a second apply is unchanged whatever the hash;
  - a created file is deleted again, and an all-present apply changes no bytes;
  - `settings-changed` restores the record;
  - crashes during apply then remove, and during remove then apply, converge with no duplicates;
  - drift, duplicate, conflict and older-profile cases behave as designed;
  - seven malformed inputs refuse;
  - B1 works through a junction.
- CLI smoke run through `main()` with the guard on and fake `USERPROFILE`/`HOME`:
  - exit 3 without an installation, and the usage errors;
  - preview is read-only, its text lines are right and secrets are never printed;
  - apply, unchanged and status work;
  - the mismatch refuses in both directions and `--settings` warns;
  - managed rules-only and unreadable policies refuse, and a bare Bash deny produces a note;
  - status and remove work after `installation.json` is deleted, and other records are reported;
  - the guard refuses the default location.

  The scratch scripts are `C:\Users\mmiha\AppData\Local\Temp\claude\s\526225895123\scratchpad\engine.mjs`, `...\cli.mjs` and `...\managed.mjs`. In the engine run, one assertion in the "crash after pending" case failed, and it was my script's wrong expectation, not a product bug. Removing restored `{}` exactly, because apply had created the containers. I didn't correct the script, so that run still reports `FAIL` there.

## Limitations
- **Untested here:**
  - the three new test files (they belong to the test writer, who is still writing them) and the full `npm test`;
  - the new `kordrun remove` warning and next lines with real records;
  - file mode preservation on POSIX (this is a Windows host);
  - HKLM/HKCU values that actually exist on a machine; only stubbed shapes were tested.
- **Invisible to Kordrun:** server-managed settings and launch flags. A fixed note in the output says so.
- **Text output length:** status and preview print every profile rule, 153 lines when they are all present.
