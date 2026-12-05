All seven repair items (M1 a/b, m1, m3, m4, m5, m7) are fixed in my three owned files. The legacy suite and both smoke runs pass.

## Changes
- **M1(a) failing hook after a real switch** (`plugin-runtime.mjs`, start): if the switch errors, I now compare the live branch and HEAD with the original. If either moved, start prints the §5.2 recovery output with the corrected rewind commands instead of the raw git error. Nothing is rewound. `start-task.mjs` and the legacy `startTask` behaviour are unchanged.
- **M1(b) temporary worktree cleanup** (`project-context.mjs`, `validateInWorktree`): the attempt is now marked before `git worktree add`. Remove, then delete the directory, then `git worktree prune` runs whenever a worktree may have been registered, including when `add` itself fails. The error includes the first line of git's stderr with the temporary path scrubbed. If git printed nothing, it shows the exit status instead.
- **m1**: the literal U+FEFF in the `--prompt-file` regex is now `\uFEFF`. No CR or BOM characters remain in my three files.
- **m3**: `report` checks the shape of its task argument before the `tasks.root` check.
- **m4**: a task counts as configured if any of these hold:
  - the `task.json` marker is present;
  - any `config/NNN-resolution.json` file exists (or `config/` can't be listed);
  - a `config-resolution` record exists;
  - any record file can't be read.
- **m5**: the hook decides "configured" from the marker or `config/` resolution files only, with no record scan. `plugin-runtime.mjs` now imports `project-context.mjs` lazily through a top-level dynamic import that is skipped when the process is the `hook` entry. So hook processes never load `project-context.mjs` or `config-loader.mjs`, and `configured_*` still falls back to null.
- **m7**: `taskAt` maps a missing directory or a missing `task.json` to the messages below, with no raw ENOENT and no absolute path.

## New messages
- `Could not create the temporary validation worktree for the selected base/branch (<scrubbed first stderr line> | git exited with status <n>; a post-checkout hook or filter may have failed); nothing was checked out.`
- `Startup stopped after switching: git reported a failure after changing the checkout (for example a failing post-checkout hook). No task files were written.` This is followed by git's stderr lines and the usual state line and manual commands.
- `Supply one task directory: docs/tasks/<task-id> (or <tasks.root>/<task-id> for a configured task).` (report)
- `Task directory <taskPath> does not exist.`
- `Task directory <taskPath> exists without task.json (incomplete initialization); remove it before starting again.`

## Scoped results
- `node --test tools/workflow/workflow.test.mjs`: 53 passed, 2 skipped, 0 failed, on the final files.
- **New smoke script** (temporary repos under the OS temp directory): all checks passed, covering:
  - a post-checkout hook that always runs `exit 1`: refused before the switch, only the main worktree listed, no temporary path printed;
  - a hook that fails only in the real tree: §5.2 output with `git switch trunk` and `git branch -d …`, branch left switched, no task files written;
  - the same failing hook in a bootstrap repo: §5.2 output;
  - `report` with a missing or malformed argument;
  - a directory missing `task.json`;
  - a hook process with a module-resolution logger, which showed neither `config-loader.mjs` nor `project-context.mjs` loading while `configured_model` still came from the record;
  - an adopted task with its config-resolution record deleted, which is still treated as configured;
  - no validation directories left behind.
- **First smoke script** re-run as a regression check: all checks passed.
- I didn't run `tests/` or `npm run check`.

## Limitations
- The lazy import uses top-level `await` in `plugin-runtime.mjs`. A static import-closure check that only scans `import … from` lines won't see `./project-context.mjs`; the file is in the package allowlist either way.
- If git's own stderr on a failed `worktree add` contained a path other than the temporary one, it would be echoed. Normally it contains none.
- In an unconfigured repo, a bootstrap task with an unreadable record is now treated as configured, so resume reports the missing-configuration error instead of the record-integrity error. Either way it stops.
- Tested on Windows only.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs (no changes this round)
- Smoke script: C:\Users\mmiha\AppData\Local\Temp\claude\s\803292449111\scratchpad\smoke2.mjs
