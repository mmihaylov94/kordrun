I found 1 major issue and 9 minor ones, and no blockers. The gate stays open until you send me the `npm run check` result. I ran no checks myself: this agent has only read, glob and grep tools, so I couldn't run `git diff`. I rebuilt the base from older plugin builds (`dist/follow-up-worktree-20261205/claude-plugin/b640e91e…/tools/workflow/*` and `~/.claude/skills/kordrun/tools/workflow/start-task.mjs`) and compared them by reading.

## Major

**M1. A post-checkout hook that exits non-zero breaks the recovery text and the worktree cleanup.**
Git's documentation (githooks(5)) says the post-checkout hook's exit status becomes the exit status of `git switch`/`checkout`. Git also runs that hook after `git worktree add`, and I believe it returns the hook's status there too. A common real case is a Git LFS repository on a machine without `git-lfs` installed.

- **(a) Wrong recovery output after a real switch.** `start-task.mjs:173-185` sets `mutated = true` only after `git switch` returns successfully. If the hook fails, the branch is already created and checked out, but `afterSwitch` is never set. `plugin-runtime.mjs:178-181` then re-throws the raw git error instead of printing the "Startup stopped after switching" text from plan section 5.2. The user is left on the new branch with no state line and no manual commands.
- **(b) A stale worktree entry is left behind.** In `project-context.mjs:97-99`, a failing `git worktree add` leaves `added = false`. The `finally` block at `:119-127` then only deletes the parent directory, and never runs `git worktree remove` or `git worktree prune`. The `.git/worktrees/<name>` entry stays registered (it shows as prunable in `git worktree list`). This breaks acceptance criterion 4 / C1 ("always removed, prune as fallback"). The error at `:98` also hides the cause.
- **Fix:**
  - In `applyTask`'s catch, or in `startPortable`, compare the live `branch --show-current` and `HEAD` with `original`. If either changed, raise the `stopped(...)` output. `failureOutput` already reads the live state.
  - In `validateInWorktree`, mark the attempt before calling `add`, so the remove → `rmSync` → `prune` path runs whenever the parent directory holds a worktree. Optionally include the first line of git's stderr, with the temporary path scrubbed.
  - Add tests with `exit 1` post-checkout hooks: one for the real switch and one for the validation worktree.

## Minor

1. **Literal BOM characters in regexes.** `plugin-runtime.mjs:391` and `task-record.mjs:299` contain an invisible U+FEFF character inside `/^…/`. The base version of line 391 used `\uFEFF`. It works today, but an editor or formatter could silently strip it. Use `\uFEFF`.
2. **Two implementer deviations are not recorded in `decisions.md`.** That file has only D-01 to D-03.
   - Deviation 1 (`plugin-runtime.mjs:165-169, 206-211`) refuses start whenever the target differs in any enforced field, including an unrelated `protected_branches` or `scratch_dir` change. That is stricter than the RT-07(c) intent.
   - It does prevent a real inconsistency: `task.json`'s `configuration.project_id` comes from the checkout, so a `project.id` change would otherwise fail resume later. It is justified, but needs a decision entry and a doc note.
   - Deviation 2 (report and fingerprint skip the committed-file check) also needs recording.
3. **Misleading `report` message.** In `plugin-runtime.mjs:356`, a missing or malformed `report` argument in a configured repository prints the L-04 "outside tasks.root" text. Validate the argument first.
4. **Adopted tasks can look unconfigured.** For an adopted task without the `task.json` marker, the configured check rests only on `hasConfigRecords` (`plugin-runtime.mjs:67-78`). That function skips unreadable records, and deleting the trailing config-resolution record(s) makes the task look unconfigured. Fix: also treat existing `config/NNN-resolution.json` files as configured, and treat a parse error as configured, as the hook already does at `:324`.
5. **Hook cost.**
   - Every hook process now loads `config-loader.mjs`, because `project-context.mjs` imports it statically.
   - For bootstrap tasks without the marker, every `kordrun:` agent event parses every record file (up to 2 MiB each) under a 5-second timeout.
   - Fix: check for the `config/` directory before scanning, or import the loader lazily.
6. **Start order changed for bootstrap tasks.** `prepare`, which adds the `/.kordrun/` exclude, now runs after the clean-tree check (`plugin-runtime.mjs:142-143` vs `start-task.mjs:83`). Running `start` with a prompt in `.kordrun/` without a prior `prepare` now fails with "not clean". The skills say to run `prepare` first, so document this.
7. **Absolute paths printed in some errors (existing behaviour, outside the RT-17 scope).** A missing `task.json` prints a raw ENOENT error with an absolute path (`taskAt`, `:59`), and an occupied-worktree refusal prints git's stderr path. RT-09 sub-test 3 accepts `/task\.json|initialization|ENOENT/`, which is weak. Map a missing `task.json` to the "incomplete initialization" text and assert that text.
8. **Test gaps.**
   - At start, the loader's task-layer diagnostics from the worktree step (`cross.bug-prefix`, `task.outside-root`) are never reached. `planTask` and deviation 1 refuse first (RT-02 and RT-07(d) accept either text), so only the "invalid target" case exercises the worktree diagnostics path.
   - The "previously detached" recovery line is untested.
   - Non-zero hook exits are untested (see M1).
   - All runs were on Windows only.
9. **Duplicate work.** `verifyConfigured` reads and verifies every record twice (`readTaskRecords`, then `configResolutions`), and `bindPortable` loads the configuration twice (once directly, once through `prepare`). This only costs time.

## What I checked and found correct

- **Start ordering:** read-only planning and the clean-tree check come before `prepare`, the fetch and `set-head`. The presence check happens before any worktree. Target validation completes before the switch, and the post-switch project re-resolution happens before any write. No stash, reset, force, `--ignore-other-worktrees` or automatic rewind exists anywhere.
- **Recovery text:** the update-ref order matches the D-03 correction (`project-context.mjs:252`). The already-checked-out case prints "no commits lost" with no rewind command.
- **Temporary worktree:** created with `mkdtemp` under the OS temp directory, and refused if it would sit inside the repository. Paths are scrubbed in all common spellings, and successful-load warnings contain no absolute paths. The prune fallback runs when the hook leaves files behind (the M1 case aside).
- **Commit point:** `task.json` is written last in both runtime modes. Cleanup removes only what this run created (`initializeTask` and `writeTask` with task-json-last). The legacy order and field set are unchanged.
- **Resume:** B1 compares the task-layer hash (the loader's source label equals `<taskPath>/task.json`; `config-loader.mjs:882, 1376`) plus `effective.task` against the first record. The checks are all in place:
  - an uncommitted config edit (m9) is refused;
  - a missing file stops a configured task;
  - `project.id` is checked against both the marker and the latest record;
  - L-04 comes from the loader;
  - C2 adoption goes through `adoptLegacy`;
  - only the project file and the shared label trigger an append;
  - platform drift is a note only;
  - bind and record are refused after a change until resume runs.
- **Recorder:**
  - `record --input` rejects the event type.
  - Stored events must have exactly the planned fields, with ordinal and task-id checks.
  - The state branch is a no-op.
  - Evidence is written with `wx` and never overwritten.
  - The leak guard rejects raw config, machine values and the root path.
  - Views of tasks without config records are unchanged from the base.
- **Summary:** built only from `resolution.effective`; field paths match `config-loader.mjs:1344-1393`. Profiles are compared against the installed agent definitions.
- **Hook:** reads only the latest verified record, falls back to null on any error, and never runs the loader. RT-24's tamper case gives null.
- **Supporting commands:**
  - fingerprint keeps the default exclusion and hash bytes;
  - bind and report keep their default-root messages;
  - packaging adds every file before the digest, throws on a name collision, and includes the generated `package.json`.
- **Legacy compatibility:** the legacy `startTask` behaviour and output are the same as the base. Your git snapshot shows `workflow.test.mjs`, `config-loader.mjs` and the schema unmodified.
- **Tests:** the RT tests assert what they name (refusal snapshots, byte identity, evidence hashes, redaction canaries, relocated artifact). The changes in 009 to accept other refusal texts match how the code actually behaves.

## Not covered

- The docs (the docs draft is still pending).
- `audit-report` internals beyond path validation, and the collector.
- A byte-level check of `workflow.test.mjs` against the base.
- Linux and Windows CI.
- The `npm run check` result.
