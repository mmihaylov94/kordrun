# F001 plan: collector install directory ownership

## Findings

- **F001-1 (init/check accept a foreign non-empty directory).** `collectorPreflight` (tools/cli/lifecycle.mjs:308) refuses
  only when `install.json` or `app/` exists. A directory holding unrelated files passes, and first-time `init` installs into it.
- **F001-2 (remove deletes unrelated files).** `uninstallCollector` (tools/workflow/collector.mjs:1483) deletes the whole
  install directory recursively (:1539) once `install.json` or `app/` exists, taking unrelated files with it.

## Owned entries

Kordrun-owned entries at the top of a collector install directory: the folders `app`, `app.new`, `app.old`, `app.failed`;
the files `install.json`, `install.previous.json` (SWITCH_MARKER); temporary files matching `^\.[0-9a-f-]{36}\.tmp$`
(replaceFile). Inside an `app*` folder only the `COLLECTOR_APP_FILES` names are Kordrun-owned.

## Acceptance

1. `kordrun check` (no installation) and first-time `kordrun init` refuse a collector install directory that exists, is not
   managed by this installation (`state.collector.install_dir`), and contains any entry. The refusal is
   `collector-dir-not-empty` (exit 1). Existing reasons stay (`collector-unmanaged` when `install.json` or `app` is present).
   The refusal happens in preflight: no file, setting, scheduled task, release or state changes, and the directory is untouched.
2. Interrupted setup stays recoverable: a pending init whose `state.collector` names the directory is managed, so rerunning
   `init` or running `recover` is not refused for owned leftovers (`app.new`, `app`, `install.json`).
3. Defense in depth: `installCollector`, on a first install (no `install.json`), refuses when the directory has an entry
   outside the owned set, before anything is staged.
4. `uninstallCollector` removes only owned entries: the `COLLECTOR_APP_FILES` inside each `app*` folder, then the folder if
   empty; `install.json` and `install.previous.json`; owned temporary files. It removes the install directory only if it is
   empty afterward. Unrelated files and folders (top level, or inside `app*`) are kept and reported (names only).
   `install_removed` is true only when the directory itself was removed; a new field `kept_entries` lists the kept names.
   The `kordrun remove` result still reports the collector removed (task removed, collector stopped), adds a warning
   `collector-dir-kept` naming the kept count, and keeps audit data, registrations and unrelated settings intact.
5. The standalone `collector.mjs uninstall` behaves the same (shared function).

## Ownership and sequence

1. W-tests (resume): new regression file `tests/kordrun-collector-ownership.test.mjs`, through the packaged CLI with
   temporary directories and the fixture scheduler; add it to `npm test`. Run it against the current code first and record
   that it fails (reproduction). Owns that file and package.json's test script line only.
2. W-impl-collector (resume): fix in tools/cli/lifecycle.mjs and tools/workflow/collector.mjs only, after the regression
   exists. Runs the new file plus the focused lifecycle and package tests.
3. W-tests: one stable check run of the focused suites (kordrun-collector-ownership, kordrun-cli, kordrun-repair,
   collector.test, package.test) on the joined snapshot.
4. W-reviewer (resume): independent review of the diff and tests.
5. W-docs (resume): USER_WORKFLOWS and AGENT_AUDIT sentences on remove keeping unrelated files and the new refusal.
6. Coordinator: tarball identity, audit, commit, push, CI, PR description.
