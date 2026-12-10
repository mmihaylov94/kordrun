I'm W-critic (D004, resuming D003). I only read files and edited nothing. No project skills were listed, so I applied none.

I found one blocker and six major issues. The plan's overall shape is sound. But one design choice changes the collectors the request says to keep in place, two parts of the sync design lose data or put audit files back in the repository, and the work needed to keep audit files outside the checkout is underestimated. Where a finding rests on my memory of the `pg` package or GitHub's runner images rather than code I read, I say so.

## Blocker

**B1. Machine file v2 changes the existing collectors and would break the installed ones at pilot time.**
- **Evidence:**
  - `tools/workflow/collector.mjs:33` and `:132-146`: the collector's F-05 identity is a hash over its app files, and that list includes `machine-local.mjs` and `agent-audit.mjs`.
  - Plan §9 has I2 edit `machine-local.mjs` (machine file v2, `resolveAuditCentral`) and, "if needed", `agent-audit.mjs`. Finding M2 shows that `agent-audit.mjs` change is needed.
  - Draft §1 excludes collector changes because they "would change the F-05 collector identity". It misses that these two files are part of that identity. The release checks this identity too (`tools/cli/release.mjs:156`, `:327`).
  - `machine-local.mjs:157-162` refuses any `schema_version` other than 1 and any unknown key. The hook passes that refusal on and writes nothing (`agent-audit.mjs:10`, `:420`).
  - Plan §11 pilot step 2 tells the owner to add `audit_central` to the default `machine.json`. Every collector, hook and CLI already installed (Windows and WSL) would then reject that file and stop capturing telemetry.
- **Correction:**
  - Put the central settings in their own file, for example `%APPDATA%\Kordrun\audit-central.json` (POSIX `$XDG_CONFIG_HOME/kordrun/audit-central.json`), with its own schema version and its own environment override.
  - Read it from a new dependency-free module that is not a collector app file, such as `tools/workflow/audit-central-config.mjs`. It may import helpers from `machine-local.mjs` without changing that file.
  - Leave `machine-local.mjs`, `agent-audit.mjs` and the v1 machine file untouched.
  - Point `service/lib/config.mjs` (§4.4) and the dev/pilot file examples (§6, §11) at the new file.
  - Add a test that the collector identity on this branch equals the one on `main`.
  - If a collector file must change anyway, record it as an explicit decision and list the collector update as pilot work.

## Major

**M1. The upload bookkeeping loses a document that returns to earlier content, and a repeated item list replays an old batch.**
- **Evidence:**
  - Draft §7 counts as pending "every (path, raw sha256) not in the acks". If `status.md` goes from A to B and back to A, A is already acknowledged, so the third revision is never sent.
  - The server would correctly store A as revision 3 (draft §3 says "A, B, A yields three revisions"), but the client never sends it.
  - The batch key is `sha256(audit_id + "\n" + canonical item list)`. A later batch with the same items gets the same key, and the server answers `replayed` with the old result.
  - Result: `sync verify` reports a mismatch, and "complete retrieval" fails.
- **Correction:**
  - A file is pending when its current hash differs from the *latest acknowledged* hash for that path.
  - Give each batch a key containing a client batch number or UUID that is written into the outbox file before sending, for example `sha256(audit_id, machine_id, batch_seq, items)`.
  - Add an A→B→A case to `audit-sync` and `audit-e2e`.
  - Also define how uploaded telemetry rows are tracked. `acks.jsonl` holds only `{path, sha256, ...}`, yet status shows "pending requests"; add `{source_key, batch_id}` entries.

**M2. Binding a session and capturing hook events would still write into the checkout, and the clean-repository check would not notice.**
- **Evidence:**
  - `agent-audit.mjs:220-226`: the binding store directory must be a path relative to the repository.
  - `agent-audit.mjs:249-263`: `bindTask` reads the task directory as `directory(root, taskPath)` and checks the Git branch from the same `root`.
  - `plugin-runtime.mjs:556`: `bindPortable` passes the checkout's own store.
  - `plugin-runtime.mjs:591-596`: `captureHook` reads bindings from the checkout and `task.json` from inside it.
  - `plugin-runtime.mjs:638-647`: with no registered user store, events fall back to `writeEvent` in the checkout's `.kordrun/agent-audit`.
  - Criterion 21 only checks `tasks.root` and files whose hash matches an uploaded revision. Bindings, events and `metrics/` would pass it.
- **Correction:**
  - Implement tree-aware binding and capture in `plugin-runtime.mjs` or the new sync module, using the per-project `bindings/` and `capture/` folders. Do not change `agent-audit.mjs` (see B1).
  - Add an e2e assertion that after opted-in runs `git status --porcelain --ignored` shows only `<tasks.root>/<task-id>.md` in each fixture repository, and that neither `.kordrun/` nor `.dayflow/` exists.

**M3. Splitting the repository root from the audit root touches far more code than the plan lists, and nothing structurally prevents regressions.**
- **Evidence:**
  - `task-record.mjs:1898`: the recorder's `main` takes its root from `git rev-parse --show-toplevel`.
  - `task-record.mjs:1560-1561`: the task lock is located through `git rev-parse --git-dir`.
  - `recordTask` receives `repository` checks that need the repository, while its file operations need the audit root.
  - `start-task.mjs:232`: `join(root, taskPath)`.
  - `audit-report` writes `join(root, taskPath, 'metrics')` (`agent-audit.test.mjs:610`).
  - `verify-run.mjs:609` runs commands with `cwd: deps.root`, which must stay the repository.
  - `plugin-runtime.mjs:338` (`listBranchTasks`) and `:372-487`: every file helper takes a single `root`.
- **Correction:**
  - Introduce one injected task-file abstraction with its own root and use it in `consumerDeps`, `recordTask`, `start-task`, `audit-report` and `bindPortable`.
  - Keep `deps.root` as the repository for Git commands and the command working directory.
  - When `auditRoot === repoRoot`, behavior is unchanged by construction.
  - Add a source-scan test that fails on new `join(root, taskPath` patterns in production modules.
  - List these call sites in I2's brief as required work, not uncertainties (§14).

**M4. The "supported entry points" are only partly covered, and the skills still tell Claude to commit audits to the repository.**
- **Evidence:**
  - `plugin/skills/commit/SKILL.md:50` exports `report <task-dir>` into the task directory.
  - `plugin/skills/ci/SKILL.md:130` calls for "audit-only commits".
  - `plugin/docs/OUTCOMES.md` requires numbered outcome reports.
  - Plan §11 reduces the skill changes to "`audit_dir` for opted-in tasks" and leaves them to the docs drafter after the code-final snapshot.
  - The e2e uses runtime commands only, and nothing maps them to `/kordrun:task`, `/kordrun:bug` or `/kordrun:follow-up`.
  - The legacy start-task CLI (`start-task.mjs:232`) would still create the task folder in the repository.
- **Correction:**
  - Make the opted-in branches of the skills a coded deliverable with acceptance checks (task, bug, follow-up, commit, ci, OUTCOMES.md, AUDIT.md).
  - Add a table to §7.2 mapping each entry point to the exact runtime commands the e2e runs: start feature, start bug, resume, bind, follow-up recorder transitions, batch record, verify run, report, delivery-context, outcome.
  - Make the legacy start-task CLI refuse opted-in projects with exit 3.
  - State in the final report that live slash-command invocation and Claude's permission prompts for writing under `audit_dir`, which is outside the checkout, are untested and remain for the pilot.

**M5. On PostgreSQL 13 or 14 the app role can still create tables in the `public` schema, so the least-privilege checks can mislead.**
- **Evidence:**
  - The plan allows servers from 13 up (§3).
  - On 13 and 14, everyone has CREATE on schema `public` by default (this is PostgreSQL's default, not something in the code).
  - The `role_checks` (§4.8) and the harness preconditions (§7.1) only check CREATE on the database and on the audit schema.
  - CI clusters on 16 or 17 would hide this, so local runs and CI would disagree.
- **Correction:**
  - Run every denial test inside the audit schema.
  - Add a `role_checks` and precondition entry "the app role cannot CREATE in schema public", with the fix `REVOKE CREATE ON SCHEMA public FROM PUBLIC` documented for `kordrun_dev` and `kordrun`.
  - After connecting, the harness also checks `current_database() <> 'kordrun'`, on top of the name check in the file.

**M6. Packaging rules contradict what ships, and the harness's database client is unspecified.**
- **Evidence:**
  - `package.json:26`: `files` already includes `tests/*.mjs`, so `tests/pg-harness.mjs` and the real-PostgreSQL tests ship in the tarball.
  - §7.2 audit-packaging item 3 and criterion 25 say no shipped file may import `pg`.
  - §7.1 cluster mode creates roles and databases without saying how: `pg` from `service/node_modules`, or `psql`.
- **Correction:**
  - Name the harness's admin client.
  - Define the scan exactly: no static `from 'pg'` or `require('pg')`, and dynamic loading only through a computed path under `service/node_modules`, with the allowed files listed.
  - Fold the audit-packaging checks into `tests/package.test.mjs` and `tests/release.test.mjs`, which already pack and install offline. That avoids a second pack plus `release:pack` per run.

## Minor

1. **`pg` isolation details** (from my memory of `pg` 8.x; I1 should confirm in the pinned source):
   - `pg` uses `config[key] || env || default`, so an empty or false explicit value falls back to the `PG*` variable. Clearing the `PG*` variables is the real protection; checking that every key is present proves nothing.
   - Use `/^PG/i`, because Windows environment names are case-insensitive.
   - Clear them in `lib/db.mjs` too, not only in the bin script.
   - Set `servername` only for host names, not IP addresses: an IP triggers Node warning DEP0123 on stderr, and the cluster TLS tests use 127.0.0.1.
2. **Windows runners:**
   - The runner image sets `PGDATA`, `PGROOT` and `PGBIN`, and possibly `PGUSER` and `PGPASSWORD` (unconfirmed). Pass `-D` explicitly and start initdb and pg_ctl with the `PG*` variables removed.
   - Write port, listen address and socket settings into `postgresql.conf` instead of the fragile `pg_ctl -o "... unix_socket_directories=''"` quoting.
3. **`kordrun status`:** a section that always prints "service configured or not" (§5, draft §7) changes the output for every user. Show it only when central settings or a sync directory exist.
4. **Files over 2 MiB:** draft §7 skips them silently, so the only copy stays local and the audit is incomplete. Report them as blocked in status and in `sync verify`, or refuse them when written.
5. **Path rules between slices:** the service cannot import `task-record.mjs`, but draft §5 needs its path rules. Move them into a shared dependency-free module owned by I2 (for example `audit-hash.mjs`) and add a test that both sides agree.
6. **Ownership:** nobody owns `tools/workflow/validate.mjs`, which enumerates files (`validate.mjs:131`). Assign it to I2. "Per run" schema should mean per test file, and the migration lock key should derive from the schema name so concurrent files don't block each other.
7. **CI timing:**
   - The 240 s estimate for e2e on Windows looks low next to `config-runtime` (376.8 s) and `override-runtime` (318.9 s) in `scripts/test-shards.mjs:35,45`.
   - Consider splitting e2e into two files, and grouping the files that need the service into fewer shards so `npm ci` runs only there.
   - Keep the 15-minute shard timeout.
8. **Generated views:** status.md and execution.md are kept only as they were at sync time. Document this in AUDIT_BACKEND.md and leave intermediate view states out of the "complete retrieval" claim; the records stay authoritative.
9. **Summary file:** the summary sits directly under `tasks.root`. Confirm that `listBranchTasks` and other scanners ignore plain files there.

## Scope that could be cut to reduce PR risk

- Search (full-text and literal) and the `tsvector` column: the request doesn't ask for search.
- Client-side hydration on resume when there is no local copy (`audit-unavailable`): a process restart keeps the local store, so the request is met without it. Keep the service's resume index.
- `runtime sync export` on the client: the service export covers retrieval.
- The separate audit-packaging test (see M6).
- Optionally, run the schema test on Linux only, but keep e2e on both platforms.

## Files

- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\agents\002-planner-result.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-10-postgres-audit-backend\agents\001-planner-result.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\machine-local.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\agent-audit.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\package.json
- c:\Users\mmiha\Programming\kordrun\scripts\test-shards.mjs
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml
- c:\Users\mmiha\Programming\kordrun\plugin\skills\commit\SKILL.md
- c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md
