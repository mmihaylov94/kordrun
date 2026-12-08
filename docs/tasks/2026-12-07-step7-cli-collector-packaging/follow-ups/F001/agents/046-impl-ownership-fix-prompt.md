# D046: W-impl-collector, follow-up F001 fix for collector install directory ownership

Follow-up round F001 on the step 7 task, PR #12, head 4796461. Plan and acceptance:
docs/tasks/2026-12-07-step7-cli-collector-packaging/follow-ups/F001/plan.md (findings F001-1, F001-2; acceptance 1-5).
Regression tests (written by W-tests in D045, failing on the unfixed code): tests/kordrun-collector-ownership.test.mjs.
The D045 result with the reproduction is at follow-ups/F001/agents/045-tests-ownership-regression-result.md.

## Assignment

You own tools/cli/lifecycle.mjs and tools/workflow/collector.mjs only. Do not edit tests or docs.

1. **Owned-entry helper** in collector.mjs (export it for lifecycle): the top-level owned set of a collector install dir is
   the folders `app`, `app.new`, `app.old`, `app.failed`, the files `install.json` and `SWITCH_MARKER`
   (`install.previous.json`), and temporary files from `writeTemporary` (`/^\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/`).
   Inside an `app*` folder only `COLLECTOR_APP_FILES` are owned. Use lstat: a link is never owned (never follow it).
2. **collectorPreflight** (lifecycle.mjs:308): when the install dir is not managed by this installation (the existing
   `managed` test) and it exists and has any entry, refuse with reason `collector-dir-not-empty` and a message like "The
   collector install directory is not empty and this Kordrun installation does not manage it; choose an empty or new
   directory. Nothing changed." Keep `collector-unmanaged` for an existing `install.json` or `app` (do not report both for
   the same directory; the more specific one wins). A path that exists but is not a directory is refused too. This runs in
   both `check` and first `init` preflight, before any change. A pending init (state.collector set) is managed, so
   interrupted setup stays recoverable.
3. **installCollector** first install (`previous` is null): before `mkdirSync`/staging, refuse with
   `collector-dir-not-empty` (outcome refused, nothing changed) when the dir has any top-level entry outside the owned set.
   Owned leftovers of an interrupted first install (`app.new`, `app`, `app.old`, temp files) stay allowed.
4. **uninstallCollector**: replace the recursive `rmSync(installDir)` with removal of owned entries only:
   - in each `app*` folder, unlink the `COLLECTOR_APP_FILES` that are regular files, then `rmdir` the folder only if empty;
   - unlink `install.json`, `SWITCH_MARKER` and owned temp files when they are regular files;
   - `rmdir` the install dir only if it is empty afterward.
   Return `install_removed` true only when the directory itself was removed, and a new `kept_entries` array (relative names,
   for example `after.txt`, `keep`, `app/extra.txt`). Print a short line naming the kept count. Keep the existing overlap
   check (MA2) and its order. Keep retries for Windows locks on the files you delete (bounded, as before).
5. **removeForward** (lifecycle.mjs:1043): when `kept_entries` is non-empty, add a warning `collector-dir-kept`
   ("The collector was removed; N unrelated entries were kept in its install directory, which was left in place.").
   The collector component stays `removed`. Do not print paths outside a `next` line (messages replace absolute paths).
6. Check the other call sites that delete inside the install dir (recover at lifecycle.mjs:1150-1180, restoreFromMarker,
   cleanup of app.old/app.failed) still touch only owned entries; report if any does more.

Run: the new test file, then `node --test tests/kordrun-cli.test.mjs tests/kordrun-repair.test.mjs`,
`node --test tools/workflow/collector.test.mjs` and `node --test tests/package.test.mjs`. Report each command, exit code
and counts. Do not weaken or edit tests; if a test expectation conflicts with the plan, report it.

## Return

Changed functions with file:line, how each acceptance item is met, the check results, and anything left open. Start your
final message with the line `D046 result: W-impl-collector ownership fix`.
