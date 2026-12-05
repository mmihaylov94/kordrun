I've implemented all five owned modules against the plan §6 interfaces, with no signature deviations. Existing callers behave the same through the defaults (`tasksRoot='docs/tasks'`, `exclude='docs/tasks'`), and existing error messages are unchanged under those defaults. `node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs` gave 96 tests: 94 passed, 0 failed, and 2 skipped (both Windows-only skips for executable bits and file symlinks).

## What changed, by file

**`tools/workflow/task-record.mjs`**
- Every entry point now takes a `tasksRoot` option: `readTaskRecords`, `readFollowUp`, `renderTask`, `recordTask` and `main(argv, cwd, {tasksRoot}={})`. A task path must be exactly one `[a-z0-9][a-z0-9-]*` segment directly under the root.
- `normalize(input, mode='input'|'stored')`:
  - In input mode a `config-resolution` event is rejected with "Configuration evidence is written only by the runtime." This covers `record --input`.
  - In stored mode the event must have exactly the §6 fields: `phase` start/resume, `changed_sources` a unique subset of `kordrun.config.json`/`shared`, and `resolution_path` matching `^config/[0-9]{3}-resolution\.json$`.
- Reading records now also checks, for each `config-resolution` record, that `task_id` equals the directory id and that the NNN ordinal is correct.
- `stateFor` has an explicit no-op branch for `config-resolution`, so it never throws "Join active dispatches".
- Generated views:
  - The ledger row reads `config-resolution | — | <phase> / project <id> / changed: <labels|none>`, with links.
  - Status gets a `Configuration:` line only when such records exist. For an adopted task it adds "Records before N: configuration not recorded."
  - When `config-resolution` is the only event type, Stage is "Initialized; configuration recorded" and Next is "Begin the workflow from prompts/001.md."
- `initializeTask(root, taskPath, {taskBytes, prompt, resolution, warnings, tasksRoot})` creates the task directory exclusively. It writes in this order: prompt, `config/001-resolution.json`, `records/000001.json`, the views, and `task.json` last.
  - It returns `{record, evidencePath, recordPath}`. Both paths are repository-relative. `recordPath` is an extra member beyond §6; it changes nothing for existing callers.
  - On failure it removes only the files and directories this call created, including tasks-root parents it made.
  - It removes the repository path from error messages before rethrowing.
- `appendConfigResolution(root, taskPath, {phase='resume', resolution, warnings, changedSources, note, adoptLegacy, tasksRoot})` checks the views before writing anything. It writes the evidence with `wx` and refuses to overwrite a stray NNN file.
  - It deletes the new evidence only while no record file can reference it.
  - With `adoptLegacy`, handwritten views are backed up to `records/legacy/`.
  - `changed_sources` is stored in a fixed order.
- `configResolutions(root, taskPath, {tasksRoot})` verifies the full history. Each evidence file must have exactly `{schema_version:1, kind:'kordrun-config-resolution', resolution, warnings}`. Also, `resolution.task_id` must equal `event.task_id` and the directory id, and `resolution.project_id` must equal `event.project_id`.
- `latestConfigResolution(root, taskPath, {tasksRoot})` reads the records listing backwards and verifies only the latest `config-resolution` record and its evidence (hash and identity). It does not check the ordinal. It returns `null` when there are no such records, and **throws** on integrity errors, so the hook caller (I1) has to catch and turn that into null.
- Extra safety checks on evidence (my addition): it rejects a `config` key, any non-null and non-`<redacted>` value in `resolution.effective.machine`, and any appearance of the checkout's absolute path, whether raw, real or using forward slashes.

**`tools/workflow/agent-audit.mjs`**
- `bindTask(root, taskPath, sessionId, {tasksRoot='docs/tasks'})`. `STORE` and `userStoreDir` are unchanged.

**`tools/workflow/audit-report.mjs`**
- Bindings and saved snapshots now use a generic safe-path check: no `..`, `.`, backslash, colon or control characters, and the last segment must be lowercase.
- A requested task must sit directly under `tasksRoot`.
- `aggregate`, `exportReport`, `exportSaved` and `main(argv, root, {tasksRoot}={})` pass `tasksRoot` through, including to `readFollowUp`. `--all`/`--saved` output stays under `.dayflow/`.

**`tools/workflow/fingerprint.mjs`**
- `safePath(value, exclude)` is now exported.
- `manifest(cwd, {exclude})`, `fingerprint(cwd, opts)`, `validateManifest(v, {exclude})`, `compareManifests(a, b, {exclude})` and `main(argv, cwd, {exclude})` take the option.
- An unsafe exclusion throws "Unsafe fingerprint exclusion." `hashFiles` is untouched.

**`scripts/plugin-package.mjs`**
- The artifact now also contains:
  - `config-loader`, `config-schema`, `config-json` and `project-context` `.mjs`
  - `tools/workflow/config-defaults.v1.json`
  - `docs/workflow-config/project-config.v1.schema.json`
  - a generated `package.json` holding `{"name":"kordrun","version":<source version>,"private":true}`
- All of these are added before the digest, and a path collision throws. The check is real: the plugin's `docs/**.json` pattern could otherwise clash with the schema path.

## Other checks
I ran an ad-hoc script in a temporary repository using `tasksRoot` `work/audit`. It is at `C:\Users\mmiha\AppData\Local\Temp\claude\s\803292449111\scratchpad\i2-check.mjs` and all its assertions passed. It covered:
- **Initialization:** cleanup after rejected input, the absolute-path and machine-value guards, a duplicate-directory error with no absolute path, and the view texts.
- **Records:** input-mode rejection (API and CLI), a resume append during an active dispatch followed by an accepted result, and a tampered latest evidence file throwing.
- **Legacy adoption:** refused without `adoptLegacy`, with no config directory left behind; accepted with it, and the backup was written.
- **Custom root:** bind, report, saved export, and binding paths from other roots accepted by aggregation.
- **Fingerprint:** excludes `work/audit/` and includes `docs/tasks/x`; a manifest made under a different exclusion is rejected.
- **Packaging:** the build is deterministic, contains the new files, and the generated `package.json` is correct. A copy of the artifact placed away from the source loaded the loader and its assets; it returned the same diagnostics as running from source.

## Limitations
- I did not run `npm run check` or anything under `tests/`, as instructed. As a result, `plugin.test.mjs` and `config-contract.test.mjs` will need T1's planned updates: the CRLF copy must include the new files, and the artifact assertions flip.
- The build only succeeds while `tools/workflow/project-context.mjs` (I1's file) exists. It does exist in the checkout now.
- My packaging check used an invalid configuration, so I did not compare `shared_defaults.sha256` between artifact and source on a fully valid configuration; RT-20 covers that. Both sides hash with CRLF-to-LF normalization, so they should match.
- There is no recovery tool for a stray `config/NNN-resolution.json` left by a crash; the error message tells the user to inspect it by hand.
- In the current checkout, `plugin-runtime.mjs` does not call any of the new interfaces yet; that wiring is I1's.
