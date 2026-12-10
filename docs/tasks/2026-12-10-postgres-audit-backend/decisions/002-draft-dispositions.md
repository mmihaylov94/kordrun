# Dispositions of the planner draft (agents/001-planner-result.md) before finalization

Owner answers (questions/001.md, attempt 2) override the draft where they differ. Coordinator choices are marked as such.

| Draft item | Disposition | Basis |
| --- | --- | --- |
| §4 in-repo wire-protocol client (`tools/audit/pg-wire.mjs`) | Rejected | Owner Q2: "Use the pure-JavaScript pg package for the central ingestion service and migration command. Pin it with a lockfile in a separate private service package. Keep the existing Kordrun CLI, Claude plugin, and Windows/WSL collector tarball installable offline from an empty npm cache with no lifecycle scripts." |
| §6 / Q1 opt-in in committed project config (schema v3 `audit`) | Accepted | Owner Q3: "Project config (Recommended)" |
| §9 / Q3 local disposable server via WSL install | Rejected | Owner Q1: use the owner's server databases. Coordinator reading: development and local real-PostgreSQL runs use `kordrun_dev` with per-run disposable namespaces that are dropped afterwards; `kordrun` is never touched by tests and is migrated only by the owner during the pilot. CI keeps disposable clusters on the runners. |
| Q2 credential issuance as migrator admin subcommands, app role read-only on credentials | Accepted (coordinator choice) | Least privilege for the service role, matches "kordrun_app runs the service with only the permissions it needs". |
| Q4 telemetry upload from the read-only collector store | Accepted (coordinator choice) | The request lists telemetry among stored evidence; collector code stays unchanged. |
| Q5 summary at `<tasks.root>/<task-id>.md` | Accepted (coordinator choice) | One file per task, covered by the existing fingerprint exclusion; no extra config field. |
| Everything else in the draft | Carried into finalization, subject to the critic | — |

Consequences for the final plan (to be settled by the planner):
1. A separate private service package (for example `service/` with its own package.json, exact-pinned `pg`, a committed
   package-lock.json, `private: true`, no lifecycle scripts) holds the service, migrations, migration and credential
   commands. The root package, plugin artifact and release tarball do not depend on it, do not ship it and stay installable
   offline from an empty npm cache with no lifecycle scripts; a test asserts this.
2. The runtime sync client stays dependency-free (Node http/https/fetch) in the root package.
3. Real-PostgreSQL tests need two harness modes: a supplied-server mode for local runs against `kordrun_dev` using the
   existing migrator and app roles, settings read from a machine-local file outside the repository, a per-run schema name
   (`kordrun_test_<hex>`) created and dropped by the run, and a hard refusal of the database name `kordrun`; and a cluster
   mode for CI that creates a throwaway cluster, roles and database. Migrations therefore take the schema name as a
   parameter (default `kordrun_audit`), and the service reads it from machine-local configuration.
4. CI installs the service package with `npm ci --ignore-scripts` (network allowed there) before the real-PostgreSQL tests.
5. The owner must create the machine-local settings and password files; the docs and the final report state exactly which
   file and fields. The coordinator never reads or prints their contents.
