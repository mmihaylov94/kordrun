# D011 implementer (repair round 1) result (verbatim report)

---

## D011 implementer repair round 1: report per finding

All 14 implementer findings are fixed in my three owned files. `node --test tests/config-loader.test.mjs` passes: 358 tests, 356 pass, 0 fail, 2 skipped. I did not touch tests, and I did not run `npm test` or `npm run check`.

No exported names, option shapes, result shapes, diagnostic codes or `detail` values changed. The D-01 and X-07 golden strings are byte-identical (re-checked). The AC-1 constraints still hold:
- `process.env` appears only in `createGitAdapter({ env: process.env })` at `config-loader.mjs:379`.
- `spawnSync` is used only inside `createGitAdapter` (`:179`).
- There is no `process.platform`, `process.cwd` or `homedir`.

Line numbers below are for `tools/workflow/config-loader.mjs` unless another file is named.

### Per finding
- **F-1 (credential values in resolution).**
  - The whole `resolution` object now goes through `redactValue` (`:1320`). That covers `configured_profiles`, `repository_slug`, task source labels and evidence in `sources`, `applied_overrides`, `superseded_overrides` and `remote_head_default`.
  - The record label is now `task:${echo(recordPath)}`, and evidence labels go through `echo`.
  - **Behaviour change:** `validEvidencePath` (`:822`) no longer rejects credential-shaped evidence paths. They are accepted and shown as `<redacted>`. The test writer's new F-1 regression requires this; it failed until I changed it.
  - Smoke: a credential-shaped model, slug and `tasks.root` give `ok:true` and the sample does not appear in the resolution.
- **F-2 (unchecked echoes).**
  - Added one helper, `echo` (`:48`): it returns `<redacted>` for credential-shaped text and escapes control characters otherwise.
  - It is now used at every site the reviewer listed: ref.format name and prefix, the case-mismatch / outside / missing / not-file problems (`:603-618`), scratch.not-ignored, resolved cwd, the task.record branch, task.outside-root `expected`, evidence `expected` texts, the bug-prefix problem, `expected` and fix, the remote-head warning, branch-refusal reasons, unknown-command IDs, scratch-in-root, id.duplicate and command IDs.
  - `known ids` now lists only keys matching the ID pattern (`:1206`).
- **F-3 (content could make loading throw).** The check-ignore allowlist regex is now `^[^/\0][^\0]*\/kordrun-probe$` (`:127`). With real git, `-scratch` gives `scratch.not-ignored`, and `ok:true` once it is ignored.
- **F-4 (raw fs errors).**
  - `walkPath` (`:324`) no longer throws. `readdirSync`, `realpathSync.native` and `statSync` errors become kind `unresolvable` with an errno reason.
  - `checkPath` reports that kind as `path.outside-repository` with the problem `path '<x>' cannot be resolved to a real path inside the repository (<CODE>)` (`:611`). I reused the existing code instead of adding a new one.
  - `readBoundedFile` (`:352`) catches errors. An unreadable `task.json` or evidence file becomes a diagnostic. An unreadable project file is still rethrown (`:407`), because that is a permissions problem in the environment.
- **F-5 (dangling links).** An entry that appears in a directory listing but whose real path cannot be resolved (dangling or looping link) is refused as above, for every field, instead of being treated as missing. Smoke: dangling junctions as `tasks.root`, `scratch_dir` and a docs path each give that diagnostic.
- **F-6 (batch suffix bypass).** Trailing dots and spaces are stripped from argv[0]'s basename before the extension test (`:710`). This applies at load and in `resolveCommandArgv`. `run.bat.` and `npm.cmd ` now give `arg.batch-metachar`.
- **F-7 (cascade suppression).** `projectOr` now computes validity with `isInvalid` in both branches (`:1115`). `lowerLayerValue` returns `'invalid'` for the shared fallback when an ancestor failed (`:1099`). With `branch_prefixes: 5` plus a bug task on `fix/x`, and with `concurrency: 5` plus a cap override, only the `schema.type` error remains.
- **F-8 (inherited git variables).** The child environment drops, case-insensitively: `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT` and `GIT_CONFIG_KEY_n` / `GIT_CONFIG_VALUE_n` (`:137-171`). Smoke: with `GIT_DIR` and `GIT_WORK_TREE` pointing at another repository, a real repo still loads, and a non-repository root throws `ERR_KORDRUN_NOT_REPOSITORY`.
- **F-9 (git.exe from the repository root).**
  - On Windows hosts (detected through `path.sep`), `gitExecutable` (`:149`) finds git only in absolute PATH entries (drive or UNC). It tries `.com` and then `.exe`, in PATHEXT order. Relative PATH entries and the cwd are never searched.
  - If git is not found, it throws `ERR_KORDRUN_GIT_UNAVAILABLE`. The lookup runs on the first allowed call and is cached.
  - Other hosts still spawn `git`.
  - Smoke: junk `git.exe` / `git.com` files in the root did not affect loading. `PATH: '.;relative'` throws `ERR_KORDRUN_GIT_UNAVAILABLE`.
  - Remaining limit for the docs: git itself may still resolve helpers on its own.
- **F-10 (drive-less Windows root).** On Windows hosts the root must start with a drive letter or a UNC prefix, otherwise `ERR_KORDRUN_ROOT_NOT_ABSOLUTE` (`:278`). This means `/repo` is now also refused on Windows hosts; previously `isAbsolute` accepted it.
- **F-11 (tasks.root or scratch_dir is a file).** If `tasks.root` or `scratch_dir` exists, it must be a directory, otherwise `path.not-directory` with the problem `path '<x>' exists but is not a directory` (`:620-628`).
- **F-13 (literal U+FEFF).** `config-json.mjs:158` now uses the `'\uFEFF'` escape. No other invisible characters remain; the visible `≤` in golden strings and `—` in comments are left as they are.
- **F-14 (slow uniqueItems).** `uniqueItems` uses a map for primitive items (`config-schema.mjs:330`) and keeps `deepEqual` for objects. 20,001 check names load in about 85 ms. Per-branch git spawns are unchanged, as the disposition allows.
- **F-16 (G-01b fix text).** An unknown permission-like key directly under a command (`allowed_tools`, `permissions`, `allow`, `deny`, `allowed_commands`, and similar) gets the fix `remove the key; configuration grants no permission` (`config-schema.mjs:209-218`).

### Wording changes (codes unchanged)
- New problem texts: the unresolvable-path text under F-4, the `path.not-directory` text under F-11, `task.json could not be read`, and `task.json resolves outside the repository or cannot be resolved`.
- `<redacted>` can now appear inside task labels (`task:<redacted>`) and inside echoed values.

### Checks run
- `node --check` on all three modules: OK.
- `node tools/workflow/validate.mjs`: valid.
- Scratch smokes:
  - `smoke1` (both examples on both platforms, real git): ok, no root leak.
  - `smoke2` (goldens and error cases): output identical to the earlier run apart from the D007 wording change.
  - `smoke3` (AC-1 errors, freezing, determinism, P-10, D-q, C-11, A-02, drift, static scan): unchanged.
  - New `smoke4.mjs` (regression for every finding above): all behave as described.
- `node --test tests/config-loader.test.mjs` (the one permitted run, after the F-1 evidence adjustment): tests 358, pass 356, fail 0, skipped 2.
  - The skips are P-10 file symlink and F-4 symlink loop; both need symlink privileges on this machine (EPERM). So the ELOOP path is only covered by reasoning here, not by a run.

Scratch scripts are in `C:/Users/mmiha/AppData/Local/Temp/claude/s/675494600276/scratchpad`.
