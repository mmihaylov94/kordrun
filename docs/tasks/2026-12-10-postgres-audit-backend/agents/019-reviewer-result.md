I found no blockers. There are 3 major findings (a cleartext token path, a byte-identity check that skips in CI, and an unverified TLS mode) and 10 minor ones. The gate cannot close yet: I have not received the `npm run check` results from WSL or Windows, and I did not run anything myself (read-only).

I had no shell, so I could not run `git diff`. I read the new files directly and the modified files only in the areas below. I checked byte-identity of the shared path and hash rules against the installed plugin copy at `C:\Users\mmiha\.claude\skills\kordrun\tools\workflow\task-record.mjs`, not against main 77db725. `pathOK` and the evidence hash match that copy exactly.

## Blockers
None found.

## Major

**M1. The client's loopback check lets the bearer token travel over plain HTTP to a non-loopback host.**
- `tools/workflow/audit-sync.mjs:426`: `const LOOPBACK = host => ... || /^127\./.test(host);`
- Any host name starting with `127.` (for example `127.0.0.1.nip.io` or `127.example.com`) counts as loopback. Line 432 then allows `http://` and line 438 sends `authorization: Bearer <token>` in cleartext.
- This bypasses the stated client policy ("refuses http:// to a non-loopback host"). The service side already uses a strict pattern (`service/lib/pg-config.mjs:48-49`).
- Fix: require `net.isIP(host) === 4` plus `^127\.`, or `localhost`/`::1`, or reuse one shared strict helper. Add a unit vector for `127.example.com`.

**M2. The "`kordrun status` byte-identical to main" test skips in both required checks, so criterion 25 is not verified for status.**
- `tests/audit-optout.test.mjs:163-165` skips when 77db725 is not in the clone.
- Both CI checkouts (`.github/workflows/workflow-tools.yml:34-38` and `131-135`) use the default `fetch-depth: 1`, so the commit is never there. D011 also saw it skip locally.
- The collector-identity recompute against 77db725 skips in CI the same way; the pinned-constant part still runs, which the plan allows.
- Fix: set `fetch-depth: 0` (or `git fetch --depth=1 origin 77db725`) in both checkouts, or commit the expected status output as a fixture. Turn the skip into a failure under CI (`KORDRUN_TEST_PG=require` or `CI`).

**M3. Criterion 14, "both TLS modes work in cluster mode", looks unverified.**
- `tests/pg-harness.mjs:193` builds clusters with only `tls ? 'verify-full' : 'disable'`. No path in the harness creates a `require` connection to the service.
- I did not read `audit-service.test.mjs` (see the last section), so `require` may be covered there. Please confirm, or add a `require` sub-test.

## Minor

1. **Hook regression for projects that did not opt in.** `plugin-runtime.mjs:532-536`: every unbound hook event in any repository now runs `centralBindingFor` and therefore `resolveAuditCentral`. An invalid `audit-central.json` or a relative `KORDRUN_AUDIT_CENTRAL_FILE` now makes those events print "metadata was not captured", where before they returned silently. It also adds file reads to every hook. Fix: check `auditSync.centralOptInBytes(root)` first (a raw read, not the loader), or return false on errors when the checkout has not opted in.

2. **`kordrun status` section gating.** `audit-sync.mjs:663-669` (`syncSectionWanted`) returns true when resolution throws. An invalid `KORDRUN_AUDIT_SYNC_HOME` or relative central-file variable therefore shows the section with no central settings and no store, contrary to criteria 21 and 25. Fix: return false on error unless the file is present.

3. **Torn ack line corrupts the next ack.** `audit-sync.mjs:67-70` and `579` append to `acks.jsonl` even when the last line has no trailing newline, so the first new ack is glued onto the torn fragment and lost. It self-heals only because the loop sends one more batch. The test at `tests/audit-sync.test.mjs:231-245` claims "without corrupting later acks" and passes only because of that resend. Fix: prefix `\n` when the file is non-empty and does not end in a newline, and assert one round in the test.

4. **Some files are skipped without any report.** `audit-sync.mjs:275` drops files that fail `pathOK` (a trailing dot or space, `:`, reserved names). They are never uploaded, never shown in status, and `sync verify` can still say `complete`. Fix: report them as blocked with a reason and make `verify` exit 1.

5. **Store writes in `audit-sync.mjs` skip the directory fsync.** `atomicWrite` and `writeDurable` (`audit-sync.mjs:56-66`) do not fsync the parent directory after create or rename. `task-files.mjs:59-71` and `task-record.mjs:53-75` do. Outbox, state, index and layout entries may not survive power loss on POSIX. Fix: add the same `syncDirectory(dirname(path))`. D015 also notes that the POSIX directory fsync has never been run.

6. **The client never checks body size against the server limit.** `audit-sync.mjs:492-507` caps documents at 16 MiB raw, which is about 21.4 MiB in base64, then adds up to 5000 requests with `raw` objects. Nothing checks the 32 MiB server limit (`service/lib/validate.mjs:11`). A 413 is treated as permanent (`audit-sync.mjs:509`) and stops automatic sync for the task. Fix: track the serialized size while adding items and keep it at about 24 MiB or less.

7. **A failed credential write leaves an orphan credential.** `service/lib/credentials.mjs:56-66`: the comment says "After the commit a failed write ... revoke it", but no revoke happens. The file is also not fsynced before close (`writeSync` at line 58, then `closeSync`). The secret is lost, so this is not exploitable, but the comment is wrong and `credential list` keeps a dead active key. Fix: fsync the file, and on a post-commit write failure insert a revocation (reason `out-write-failed`) or report the `key_id` to revoke.

8. **Conflicting commit-skill instructions.** `plugin/skills/commit/SKILL.md:59-62` ("Review the staged diff, including task records ... do not split the audit from its feature") and `79-81` (audit closure commit) still read as unconditional. The central-audit block (`86-94`) is only appended at the end, and the invariants test only checks that the block exists. Fix: add an inline "(central storage: see below; stage no task records, no audit closure commit)" in steps 4 and 7. I did not check the other skills for the same pattern.

9. **Evidence that changes before its first upload stops sync.** If an evidence file changes before it is first uploaded, the cited version never reaches the server. The record then gets 422 `evidence-missing` (`service/lib/ingest.mjs:157-162`), which is permanent and stops automatic sync. This follows the plan, but it should be documented in `AUDIT_BACKEND.md` with the recovery step.

10. **`task_json` is set only at task creation** (`ingest.mjs:117-118`). If `task.json` arrives in a later batch than the one that created the task, `tasks.task_json` stays NULL; the document revision itself is still stored. Fix: document it, or leave the column advisory.

Nit: `service/lib/pg-config.mjs:100` sets `replication: undefined`, which pg treats as unset and so falls back to `PGREPLICATION`. The scrub covers it, but the "always set explicitly" comment overstates it; use `false`.

## Areas I reviewed and found consistent with the plan
- **Service:** the `/^PG/i` scrub runs before the dynamic `pg` import and before every pool is created. Configuration is explicit, with no `connectionString`. The password is always non-empty. `servername` is set only for host names. Error mapping drops message and detail. The logger filters keys and redacts token-like values. `bindPolicy` refuses a non-loopback bind without TLS. Startup refuses a superuser, schema ownership or CREATE, and database CREATE.
- **Credentials and authentication:** tokens are stored as sha256 and compared with `timingSafeEqual` (dummy hash on a miss). The credential file is created exclusively with mode 0600, outside repositories. The project check (403) runs on every authenticated route. Every query is filtered by `project_id`, and another project's task returns 404.
- **Ingestion:** one transaction. Locks are taken in a consistent order (batch, then task, then slug), so I see no deadlock cycle. Replay checks the exact body hash, and a different body is a 409. Records are immutable, revisions are created only on changed content, evidence is matched against stored or same-batch revisions, unknown tokens are NULL, the three time columns are separate, and the configured/requested/observed columns are separate.
- **Migration 0001:** owned by the migrator. The app role gets USAGE and SELECT, plus INSERT on ingestion tables only, with no UPDATE, DELETE or TRUNCATE. Append-only triggers cover every data table. The lock key is derived from the schema. `role_checks` includes `app-no-create-public`.
- **Sync:** the pending rule (latest ack per path), the batch key, the outbox, the restart sequence rule, the rejection handling, the backoff cap and the sync lock match §5.2. Crash windows (a)–(g), A→B→A, rejection, 5xx, blocked files, not-local and sync-unavailable each have a test in `audit-sync.test.mjs` against the fake service.
- **Harness:** refuses `kordrun` both before connecting and after (`current_database()`), never prints settings, and gives children an environment without `PG*`. Schemas are per file and always dropped.
- **Legacy CLI:** refuses opted-in projects with exit 3 `audit-central-unsupported`.
- **CI and packaging:** shard 1 holds no service files, and `test-shards check` enforces that. `pg` is pinned exactly at `8.23.1`, the service package is private, and it has no scripts.

## Acceptance criteria I consider unmet or unverified
- **25:** status byte-identity is skipped in CI (M2). The hook edge (Minor 1) and status gating edge (Minor 2) bend it slightly.
- **14:** `require` TLS in cluster mode is unconfirmed (M3).
- **20:** POSIX durability is incomplete in `audit-sync` (Minor 5), and the directory fsync has never run on POSIX.
- **27, 31:** these depend on actual check results, which I have not received. The Windows `PGBIN` locate step is still unconfirmed on the hosted runner.
- **19, 18, 11, 10 (end to end):** I did not read the real-PostgreSQL e2e, service or schema tests, so whether they assert these meaningfully is unverified.
- **24:** the final report still has to state that live slash commands and Claude permission prompts for writes under `audit_dir` remain untested.
- **29:** the docs drafter's work (D018) is not delivered yet.

## Areas I did not review
- **Tests:** `audit-service.test.mjs`, `audit-schema.test.mjs`, `audit-e2e-feature.test.mjs`, `audit-e2e-bug.test.mjs`, `audit-invariants.test.mjs` (source-scan allowlist, `pg` import scan, skill blocks), `audit-config.test.mjs`, `audit-service-unit.test.mjs`, and the edits to `package.test.mjs`, `release.test.mjs`, `plugin.test.mjs` and `config-v2.test.mjs`.
- **CLI:** the status section in `tools/cli/main.mjs` and `lifecycle.mjs`.
- **Runtime modules:** `audit-report.mjs`, `verification.mjs`, `project-context.mjs`, `config-loader.mjs`, the v3 schema and `scripts/plugin-package.mjs`.
- **Call-site migration:** the rest of `plugin-runtime.mjs` (consumer deps, verify run, override, progress, `listBranchTasks`, report sources).
- **Packaging:** `service/package-lock.json` integrity and the full lifecycle-free and `files` check of the root `package.json`.
- **Skill and doc blocks:** all except the commit skill.
- **pg internals:** the env-fallback list against the pinned pg 8.23.1 source.

Project skills: the brief listed none, so none were applied.

Main files referenced:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\audit-sync.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-optout.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\audit-sync.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\pg-harness.mjs
- c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml
- c:\Users\mmiha\Programming\kordrun\service\lib\credentials.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\ingest.mjs
- c:\Users\mmiha\Programming\kordrun\service\lib\pg-config.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\commit\SKILL.md
