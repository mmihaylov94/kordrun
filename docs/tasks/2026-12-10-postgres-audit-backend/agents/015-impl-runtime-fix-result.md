D015 is done: every write the recorder makes for a task in the central store is now fsynced, and repository tasks are unchanged. All four listed test files pass on Windows, run one at a time; I did not run the e2e files.

| Command | Result |
|---|---|
| `node --test tests/batch-record.test.mjs` | 8 tests, 8 pass, 0 fail, 0 skipped |
| `node --test tests/audit-sync.test.mjs` | 21 tests, 21 pass, 0 fail, 0 skipped |
| `node --test tests/audit-optout.test.mjs` | 8 tests, 8 pass, 0 fail, 0 skipped |
| `node --test tests/config-runtime.test.mjs` | 102 tests, 102 pass, 0 fail, 0 skipped |

**How durability is decided:** when a recorder call resolves a task-file root that holds the store's tree marker file, that root is remembered. Writes under it take the durable path. Repository roots are never remembered, so their writes go through exactly the same `writeFileSync(..., { flag: 'wx' })` calls as before. The only addition for repository tasks is one check for the marker file per call.

**What is now durable in `task-record.mjs`:** every write under the store is fsynced, then its parent directory where the platform allows it. On Windows the directory fsync is skipped, as the brief says. This covers:
- record files (single records, batches, config resolutions, task overrides, progress states);
- initial task files (prompt, resolution evidence, first record);
- resolution evidence, including the rename that sets an orphaned file aside;
- the generated views `status.md` and `agents/execution.md` (temporary file, then rename);
- legacy view backups;
- newly created task folders.

Lock files are not fsynced; they are temporary.

**`task-files.mjs`:** durable writes already fsynced the file. They now also fsync the parent directory after an exclusive create or a rename-into-place, and the same applies to the `move` and `mkdir` helpers.

**Other checks:**
- **fsync counts:** a scratch script that counts `fsyncSync` calls during `initializeTask` gave 0 for a repository root and 6 for a store root.
- **Smoke run:** the opted-in flow against a fake service in a separate process (`start`, `record`, `bind`, `hook`, `resume`, `sync`, `sync verify`, `summary --write`, `report`, the not-local refusal) still works. The checkout ends with only the summary file.
- **Collector files:** still identical to main 77db725 (`git diff --quiet` passes).

The directory fsync is never exercised on Windows. It needs a WSL/POSIX run, which I did not do.

Files changed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-files.mjs`
