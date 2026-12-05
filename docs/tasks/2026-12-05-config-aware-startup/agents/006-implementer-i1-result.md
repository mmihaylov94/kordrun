I've implemented my slice (start, resume, bind, record, report, fingerprint and hook in the runtime, the `start-task.mjs` split, and the new `project-context.mjs`). The legacy suite passes unchanged and my smoke run of the configured flow passed every check. `tests/plugin.test.mjs` currently has two failures, both in T1's files (details under Verification). I edited only my three files and published nothing.

## What it does
- **start**: follows plan §5.1 in order. The checkout's `kordrun.config.json` must be committed and valid. Read-only planning comes before the fetch, and a config-presence difference between checkout and base stops it before any worktree exists. A configured target is validated in a temporary worktree under the OS temp directory; that worktree is always removed (prune as fallback) and its path is never printed. Checks run again after the switch, and nothing is ever rewound. Configured tasks are written by I2's `initializeTask`; bootstrap tasks are written with `task.json` last.
- **Start output**: no longer prints the absolute `root`. It adds a `configuration` member: a summary built from `resolution.effective` only, or the string `"configuration not recorded"` for bootstrap.
- **resume**: re-resolves every time and stops on every condition in plan §5.3:
  - B1 compares against the first `config-resolution` record.
  - An unchanged resume appends nothing; a change to the project file or shared label appends one record.
  - Platform drift appears only as a note.
  - A historical task in a now-configured repo adopts configuration with `adoptLegacy: true`.
  - An unconfigured repo reports `"configuration not recorded"`.
- **bind / record**: for configured tasks they run the same checks, then refuse if configuration changed since the latest record. `tasksRoot` is passed through.
- **report / fingerprint**: in a configured repo the project must load; report also requires the task to be under `tasks.root`, and fingerprint excludes exactly `tasks.root`.
- **hook**: for configured tasks, `configured_model` and `configured_effort` come from the latest verified record, or null on any error. It never runs the loader.
- **prepare**: prints `{configured, scratch_dir, store_dir}`. It writes no exclude entry for a configured scratch directory.
- **Coordinator correction applied**: the optional existing-local line now prints `git update-ref refs/heads/<b> <localCommit> <baseCommit>` after the `git switch` line. I ran that printed command in a real repo and it restored the ref.

## Exact user-facing messages
- `commit or restore kordrun.config.json; resolutions record committed configuration only`
- `the selected base/branch adds|removes kordrun.config.json; start from a checkout of that commit (git switch --detach <baseCommit>) or a worktree`
- `the selected base/branch changes enforced configuration (<fields>); start from a checkout of that commit (git switch --detach <baseCommit>) or a worktree`
- `task was initialized with configuration; kordrun.config.json is missing on <branch>; restore the committed file. A configured task never resumes unconfigured.`
- `initialization incomplete: task.json declares configuration but no config-resolution record exists; inspect and remove the incomplete task directory, then start again.`
- `task.json is immutable; restore it from git`
- `task identity (project.id, task ID) is fixed; restore project.id or start a new task`
- `configuration changed since the last resolution; run runtime resume <task> first`
- `record is outside tasks.root; changing tasks.root with existing records is unsupported in v1` (comes from the loader on resume; the runtime prints the same text for report)
- `Task directory <taskPath> exists without task.json (incomplete initialization); remove it before starting again.`
- `Cannot work on a protected branch (repository.protected_branches). Choose a task branch.`
- Diagnostic failures print one headline, then each `diagnostic.message`, then `warning: <message>` lines.
- The post-switch text is plan §5.2 with the correction above. When the branch was already checked out it prints "…fast-forward only, no commits lost." and offers no rewind.

## Deviations from the plan
1. **Enforced-setting check (an addition).** Start also refuses before the switch if the target's remote, default or protected branches, new-task base, prefixes, `tasks.root`, `scratch_dir` or `project.id` differ from the checkout's. The loader has no feature-prefix rule, so without this the RT-07(d) "changes a prefix" case would get through.
2. **Uncommitted-config refusal scope.** It applies to prepare, start, resume, bind and record, but not to report or fingerprint, so a configuration edit can still be fingerprinted.
3. **Message order.** In runtime mode the incomplete-directory check runs before the clean-tree check, so that message can actually appear. Legacy order is unchanged.
4. **Agent definitions.** The profile comparison reads `<pluginRoot>/agents/` and falls back to `plugin/agents/` when run from source.
5. **Extra exports beyond §6:**
   - `start-task.mjs`: `writeTask`, `taskMetadata`, and a `beforeResolve` option on `planTask`.
   - `project-context.mjs`: `requireCommitted`, `diagnosticsError`, `diagnosticLines`, `installedProfiles`, `taskSource`, `BOOTSTRAP_POLICY`, `UNMIGRATED`.
   - `plugin-runtime.mjs`: `resumePortable`.
   - `summary()` also takes `status`, `taskPath`, `record`, `evidence` and `changedSources`.

## Verification
- `node --test tools/workflow/workflow.test.mjs`: 53 passed, 2 skipped, 0 failed (run after the final edits).
- **Smoke run**: an ad-hoc script in temporary repos (remote `upstream`, default branch `trunk`, `tasks.root: work/audit`, `.scratch`, prefixes `feature/`/`fix/`, protected `release`). All checks passed, covering:
  - start, prepare, bind, hook, record, report and fingerprint in the custom root;
  - resume unchanged, refused on an uncommitted edit, appended after a committed change; record refused until resume;
  - B1, the root move, removed config, the bug prefix, and the release/trunk/main/upstream refusals;
  - presence mismatch, an incompatible target, a compatible target;
  - a `post-checkout` hook, which exercised both the temporary-worktree cleanup fallback and the post-switch failure text;
  - profiles marked "not applied" and the hook taking `sonnet` from the record;
  - bootstrap start/resume, then adoption followed by an unchanged resume;
  - no temporary paths in the output, no validation directories left behind, and the worktree list back to one.
- **`tests/plugin.test.mjs` (run once for context)** has two expected failures in T1's files. The CRLF-copy test needs the new modules added to its copy list, and the old `/not supported/` refusal text has changed. The installed-artifact test passed.

## Limitations
- Tested on Windows only; Linux has not been run.
- The already-checked-out failure path and detached-origin output were checked with a unit check, not end-to-end.
- A historical task without the `task.json` marker counts as configured by scanning `records/`. Deleting every record would make it look unconfigured again.
- If that scan throws inside the hook, `configured_*` is recorded as null.

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs
- Smoke script (not part of the repo): C:\Users\mmiha\AppData\Local\Temp\claude\s\803292449111\scratchpad\smoke.mjs
