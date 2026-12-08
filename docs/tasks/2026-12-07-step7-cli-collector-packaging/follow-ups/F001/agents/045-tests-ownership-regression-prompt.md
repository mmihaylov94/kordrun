# D045: W-tests, follow-up F001 regression tests for collector install directory ownership

Follow-up round F001 on the step 7 task, PR #12, head 4796461. Read the plan:
docs/tasks/2026-12-07-step7-cli-collector-packaging/follow-ups/F001/plan.md (findings F001-1, F001-2 and acceptance 1-5).

## Reported defect (user reproduction with the PR tarball, temporary directories, simulated Windows scheduler)

- `kordrun init --install-dir <dir>` succeeded although `<dir>` already held an unrelated file.
- `kordrun remove` then succeeded and deleted that file and another unrelated file added after setup.
- Code: `collectorPreflight` (tools/cli/lifecycle.mjs:308) refuses only for `install.json` or `app/`;
  `uninstallCollector` (tools/workflow/collector.mjs:1483, :1539) removes the install directory recursively.

## Assignment

Write a new test file `tests/kordrun-collector-ownership.test.mjs` that drives the **packaged CLI** (the installed `kordrun`
from the built tarball, as tests/kordrun-cli.test.mjs does), using `createWorld` from tests/kordrun-fixtures.mjs: temporary
directories, the fixture scheduler and a non-default port. Add the file to the `npm test` script in package.json, right
after `tests/kordrun-plugin-only.test.mjs`. You own only these two files; do not change product code.

Required cases (assert exact outcomes, not just exit codes):

1. **check refuses a foreign non-empty directory.** Pre-create the install dir with an unrelated file `notes.txt` (known
   content) and an unrelated subfolder with a file. `kordrun check <tgz> --json` with the world's location flags (and
   `--task-name`, `--port`) refuses with reason `collector-dir-not-empty`, exit 1. The directory's listing and file bytes
   are unchanged; no Kordrun home state, no plugin, no scheduled task was created.
2. **first init refuses it before any change.** Same directory; `kordrun init ... --json` exits 1 with
   `collector-dir-not-empty`. Afterwards: directory listing and bytes unchanged; no `installation.json`, no plugin under the
   Claude directory, no fixture scheduler task, no telemetry or settings change, no release store.
3. **an empty pre-existing directory is accepted** (init succeeds) so the refusal is not over-broad.
4. **remove keeps unrelated entries added after a managed install.** After a successful managed `init`, add an unrelated
   file `after.txt` and an unrelated subfolder `keep/` with a file at the top of the install dir. `kordrun remove --json`
   succeeds (exit 0, collector component `removed`). Afterwards: the scheduled task is gone and the collector is stopped
   (nothing answers on the port); `app/`, `install.json` are gone; `after.txt` and `keep/` with their bytes remain; the
   install dir itself remains (not empty); the audit data directory and the project registration (register a project
   before remove) remain; unrelated keys in the Claude settings file remain. Expect a warning `collector-dir-kept`.
5. **remove deletes the directory when only owned entries exist** (the existing behavior, now explicit): after a managed
   install with nothing added, remove leaves no install directory.
6. **interrupted setup stays recoverable.** Use the existing crash-checkpoint mechanism the other tests use (for example a
   checkpoint after `app-renamed` during first init) so a pending init leaves owned entries in the directory; then
   `kordrun recover` (or a repeated `init`, whichever the product supports for a pending init) is **not** refused with
   `collector-dir-not-empty` and completes. If no such crash hook is reachable through the packaged CLI, say so and test the
   nearest packaged path instead; do not fake it.

Then run only this file against the **current, unfixed** code (packaged as the tests build it) and record which cases fail
and how. Cases 1, 2 and 4 are expected to fail now (that is the reproduction); 3, 5 and 6 may pass. Do not weaken
assertions to pass.

## Return

- Path and a short description of each test.
- The exact command you ran, the exit code, and the pass/fail per test with the failure messages (trimmed) that show the
  reproduction.
- Any case you could not drive through the packaged CLI, with the reason.
- Start your final message with the line `D045 result: W-tests ownership regression`.
