# Planner resume brief (D002, W-planner, resume of D001)

Finalize the plan. Changed facts since your draft (agents/001-planner-result.md):
- Owner answers: questions/001.md (attempt 2 is in force).
- Coordinator dispositions of your draft: decisions/002-draft-dispositions.md (read it; it lists what is rejected,
  accepted and the five consequences you must settle).

Return the complete final plan (it replaces the draft; restate unchanged sections briefly by reference to draft section
numbers where nothing changed, but restate fully every section that changes). Settle in particular:

1. The separate private service package: directory, package.json fields (private, name, engines, exact `pg` pin, no
   lifecycle scripts, a `test` script only if useful), committed lockfile, entry command (for example
   `node service/bin/kordrun-audit.mjs migrate|serve|credential ...`), how it imports shared dependency-free modules
   from the root (for example `tools/workflow/audit-hash.mjs`), how the root package/plugin/release exclude it, and a test
   proving the root tarball still installs offline from an empty npm cache with no lifecycle scripts and contains no
   `service/` and no dependencies. Replace draft §4 (pg-wire) entirely; map pg errors to SQLSTATE codes without leaking
   parameters or connection settings; `pg` must be configured from explicit options only (no PG* environment variables or
   pgpass lookups influencing the connection; state how).
2. Machine-local settings: confirm draft §6 machine file v2 `audit_central`, add `database.schema` (default
   `kordrun_audit`), and specify the exact fields the owner fills for the local dev/test run against `kordrun_dev`
   (password files outside repositories). Default machine file location is `%APPDATA%\Kordrun\machine.json` (POSIX
   `$XDG_CONFIG_HOME/kordrun/machine.json`); tests must use their own file via `KORDRUN_MACHINE_FILE` or a test-only
   variable, never the real file implicitly.
3. Harness modes: supplied-server mode (local; `KORDRUN_TEST_PG_MACHINE_FILE` or similar pointing at an owner-created
   machine file; existing `kordrun_migrator`/`kordrun_app` roles; per-run schema `kordrun_test_<hex>` created by the
   migrator and dropped in teardown, also on failure; refuses database `kordrun`; never prints settings) and cluster mode
   (CI; initdb/pg_ctl from a bin directory, creates roles and database). Which tests need which role privileges (for
   example creating per-run schemas needs CREATE on database kordrun_dev for the migrator; state the precondition and the
   failure message if missing). `KORDRUN_TEST_PG=require` in CI.
4. CI: `npm ci --ignore-scripts` in the service package before tests on Linux and Windows shards; locate server binaries;
   shard assignment and time budget.
5. Updated slices/ownership (at most two implementers plus one test writer, disjoint files), updated acceptance criteria
   (renumber; replace AC14 and adjust AC3, AC23-AC25), updated docs list (the documented pilot command must include
   installing the service package and running migrate --status then migrate against `kordrun`), updated risks.
6. Remaining owner questions, if any (only interface- or acceptance-changing ones).
