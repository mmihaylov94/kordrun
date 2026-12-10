I've implemented all eight steps of the brief (including the D011 fixes), but four things are unverified or still open: the crash windows, fsync for recorder writes in the store, the WSL run, and three existing tests that need list updates from W-tests. An end-to-end smoke run of the opted-in flow against a fake service passed, and most focused test files pass.

**Open items and test updates needed (W-tests or the coordinator)**
- **`tests/config-v2.test.mjs`:** 2 of 25 tests fail because they still assert that only versions 1 and 2 are supported. Supporting version 3 is the change itself, so these assertions need updating.
- **`tests/plugin.test.mjs`:** 1 of 13 fails ("artifact identity ignores checkout CRLF differences"). That test copies a fixed list of runtime files and is missing the four new modules and the v3 schema.
- **Local skip:** the "`kordrun status` is byte-identical to main 77db725" test in `tests/audit-optout.test.mjs` skipped here: it reports 77db725 as not in this clone, though the likelier cause is its `git archive`/`tar` step failing. So byte-identity of status was only checked indirectly, by the installed-home status test.
- **Crash windows (a)–(g) and A→B→A:** not exercised by me. The `KORDRUN_TEST_SYNC_EXIT_AFTER` hook (`outbox`, `send`, `ack`) exits with code 75 and is not run yet; `tests/audit-sync.test.mjs` does not exist yet.
- **Durability:** files written through `task-files.mjs` and the store's own files are fsynced. Records and evidence that `task-record.mjs` itself writes into the store are not fsynced.
- **Not checked:** WSL/POSIX runs, real PostgreSQL against the real service, live slash commands, and Claude permission prompts for writes under `audit_dir`.

**Focused tests (run one file at a time, except that `workflow.test.mjs` overlapped with one `config-runtime` run by mistake)**

| Command | Result |
|---|---|
| `node --test tests/config-runtime.test.mjs` | 102/102 pass |
| `node --test tools/workflow/workflow.test.mjs` | 53 pass, 2 skipped |
| `node --test tests/audit-invariants.test.mjs` | 19/20 pass; the commit-skill block then failed, I fixed the wording, and the rerun of that test passes |
| `node --test tests/audit-config.test.mjs` | 20 pass, 1 skipped (POSIX file modes) |
| `node --test tests/audit-optout.test.mjs` | 7 pass, 1 skipped (see above) |
| `node --test tests/legacy-cli.test.mjs` | 20/20 |
| `node --test tests/batch-record.test.mjs` | 8/8 |
| `node --test tests/historical-resume.test.mjs` | 4/4 |
| `node --test tests/legacy-capture.test.mjs` | 10 pass, 3 skipped |
| `node --test tools/workflow/agent-audit.test.mjs` | 49/49 |
| `node --test tests/config-v2.test.mjs` | 23/25 (see above) |
| `node --test tests/plugin.test.mjs` | 12/13 (see above) |
| `node tools/workflow/validate.mjs` | valid |

The smoke run (`C:\Users\mmiha\AppData\Local\Temp\claude\s\342734756274\scratchpad\smoke\smoke.mjs`, fake service in a separate process) covered `start`, `record`, `bind`, `hook`, `resume`, `sync`, `sync verify`, `sync status`, `summary --write`, `report`, and the not-local refusal (exit 3). Afterwards `git status --porcelain --ignored --untracked-files=all` showed only the summary file, with no `.kordrun/` or `.dayflow/`. The seven collector files are untouched.

**What was built**
1. **`audit-hash.mjs` and `audit-central-config.mjs`** (delivered first). `task-record.mjs` now imports `pathOK`, the evidence algorithm and `sha256Utf8Lf` from `audit-hash.mjs`, so both compute the same hash. `resolveAuditCentral` takes flags keyed by dotted leaf names, e.g. `{ 'database.schema': 'x' }`.
2. **Config version 3:** the new schema file is version 2 plus `audit`; the loader accepts it, and versions 1 and 2 resolve as before. The loader also gained an optional absolute `task.root`, so task files can be read from the store. `project-context.mjs` gains `auditCentral()`.
3. **`task-files.mjs`** (`taskFiles`, `repositoryTaskFiles`). `path()` now refuses `..`, `.`, backslashes and anything else that would leave `auditRoot` (the D011 defect). Every call site in your §5.1 table now goes through it; `deps.root` stays the repository. The task lock moves to `<store>/projects/<id>/locks` (labelled `<audit-store>/locks/<name>.lock`) whenever the tree marker file exists, and `task-record.mjs` `main` accepts `{ files }`. The source-scan regex now matches only the two allowlisted `start-task.mjs` lines.
4. **`audit-sync.mjs`:** the store layout, `centralTaskFiles`, `bindCentral`, hook lookup and capture, pending set, outbox, acks, restart sequence rule, sync lock, backoff (1/2/4/8/15 minutes), rejections, files over 2 MiB marked blocked, and the bounded automatic sync. It adds `audit_sync` to JSON output and prints one stderr line after `record`. The `sync`, `sync --all`, `sync status`, `sync verify` and `summary [--write]` commands work, and the summary is written automatically after outcome records when `audit.summary` is on. Batch bodies include `batch_seq` and `batch_uuid`, and IDs come from `randomUUID()`, matching the landed service.
5. **Legacy start-task CLI:** refuses opted-in projects with exit 3 `audit-central-unsupported` and writes nothing. `prepare` creates nothing in the checkout for them.
6. **`kordrun status`:** the "audit sync" section appears only when the central settings file or a store `layout.json` exists. It shows counts, times and codes only, never the URL or paths.
7. **Plugin package:** the four modules and the v3 schema are added. `validate.mjs` needed no change.
8. **Skill and doc blocks:** added to all ten files, appended at the end of each.

**Deviations from the plan**
- **`verification.mjs`** (not in my ownership list): version 3 configs would otherwise lose the version 2 verification features, because that file checked for `schema_version === 2`. I added a `v2Config` check covering 2 and 3. Its evidence listing also read the repository directly; it now goes through `deps.listTaskDir`.
- **Audit ID location:** the audit ID is stored only in `index/<task-id>.json`, not in `task.json`, so the loader-validated, hashed `task.json` stays unchanged.
- **Sync directory:** `audit-sync-unavailable` means no sync directory can be resolved. A resolvable directory that doesn't exist yet is created.
- **Hook path:** it now loads `audit-sync.mjs`. For a session with no binding in the checkout it checks whether `<sync_dir>/layout.json` exists; an invalid central settings file then prints the usual "metadata was not captured" line.
- **Reports:** for opted-in tasks, `report` writes metrics into the store and uses the task's telemetry from the store.
- **Help text:** the runtime help gained two lines describing `sync`/`summary`.

**Files changed**
- New:
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-hash.mjs`
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-central-config.mjs`
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-files.mjs`
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs`
  - `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\project-config.v3.schema.json`
- Edited, under `c:\Users\mmiha\Programming\kordrun\`:
  - `tools\workflow\`: `plugin-runtime.mjs`, `task-record.mjs`, `start-task.mjs`, `audit-report.mjs`, `project-context.mjs`, `config-loader.mjs`, `verification.mjs`
  - `tools\cli\`: `main.mjs`, `lifecycle.mjs`
  - `scripts\plugin-package.mjs`
  - `plugin\skills\`: `task`, `bug`, `follow-up`, `commit`, `ci` and `test` (each `SKILL.md`)
  - `plugin\docs\`: `AUDIT.md`, `WORKFLOW.md`, `FOLLOW_UP.md`, `OUTCOMES.md`

No project skills were listed, so none were applied.
