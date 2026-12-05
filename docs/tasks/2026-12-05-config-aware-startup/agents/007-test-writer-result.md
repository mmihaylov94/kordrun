I wrote the tests for RT-01 to RT-25 and updated the existing plugin and contract tests. I haven't run any of them (not the designated runner yet). All five files pass `node --check`.

## Files
- `tests/config-runtime.test.mjs` (new). It drives `node tools/workflow/plugin-runtime.mjs` in isolated temporary repositories.
- `tests/runtime-fixtures.mjs` (new). The `createProject(t, {config, remoteName})` helper builds a bare remote, isolated git config and a private TMPDIR. TMPDIR lets the tests detect leaked `kordrun-validate-*` directories.
- `tests/plugin.test.mjs`, edited.
- `tests/config-contract.test.mjs`, edited.
- `package.json`, only the `scripts.test` line.

## Test list by RT id
All tests are in `tests/config-runtime.test.mjs` unless noted.
- **RT-01:** feature start, `prepare` output, `launch_arguments`, record and evidence, status and ledger views, summary `enforced` block.
- **RT-02:** bug start gives `fix/…`. `--workflow bug --branch bug/x` is refused with the loader's bug-prefix message, and the checkout is untouched.
- **RT-03:** local reuse, remote-only reuse (tracking `upstream`) and fast-forward. Refusals for `--base` with reuse, divergence and an occupied worktree.
- **RT-04:** `release`, `trunk`, `main`, `master` and `upstream/x` are refused with full snapshot equality.
- **RT-05:**
  - Syntax, schema and scratch-not-ignored variants. Both `prepare` and `start` must print every `diagnostic.message` that `loadConfig` itself reports for that repository.
  - Extra symlink case: a scratch link leaving the repo. It uses a junction on Windows, and skips on EPERM.
- **RT-06:** untracked, modified and staged-only configuration files.
- **RT-07:**
  - Presence mismatch in both directions, with the isolated TMPDIR showing no worktree was created.
  - A compatible difference is accepted, and the evidence project hash equals the target blob hash.
  - A target that is invalid, moves `tasks.root`, or changes the bug prefix is refused. Checks cover scrubbed paths, no leaked worktree or temp dir, and unchanged refs and tree.
- **RT-08:**
  - A `post-checkout` hook gives the prune fallback and the exact §5.2 text for new, existing-remote and existing-local branches.
  - A `post-merge` hook on an already checked-out branch gives the "fast-forwarded … no commits lost" text and no rewind command.
- **RT-09:** a partial directory without `task.json` is refused on start. A configured task with no record, and one without `task.json`, are refused on resume.
- **RT-10:** unchanged resume and tampered evidence.
- **RT-11:** a committed change appends record 2, with only the two new files plus regenerated views. An uncommitted edit is refused.
- **RT-12:** invalid, committed-removal and working-tree-deletion cases.
- **RT-13:** bug-prefix change, newly protected branch, `project.id` change, inconsistent `launch_arguments` edit, and consistent `task.json` edit (B1).
- **RT-14:** exact L-04 text.
- **RT-15:** follow-up, dispatch and result in the custom root. `record` and `bind` are refused after a change until `resume`.
- **RT-16:** raw launch arguments, `applied_overrides` entries, and nulls with no entries on a default start.
- **RT-17:** canary scan over the task directory and the `prepare`/`start`/`resume` output. Covers root/tmp/home paths, a canary `DAYFLOW_AUDIT_HOME` and a credential in `project.name`.
- **RT-18:**
  - Unconfigured resume reports "configuration not recorded".
  - Adoption with a `records/legacy/status.md` backup and the note.
  - Removal afterwards is refused.
  - Adoption after a prior record, with ordinal-numbered evidence and "launch arguments not recorded".
  - L-04 for a `docs/tasks` task under another root.
- **RT-19:** hook, `report`, `report --follow-up`, and fingerprint exclusion, include and compare exit codes. Also an invalid-configuration stop, and the unchanged default exclusion and hash bytes (independent recomputation).
- **RT-20:**
  - Artifact content and a static import/asset closure check.
  - Full installed, relocated flow from an unrelated repo, with defaults hash and `source_hash`.
  - Invalid configuration refused.
- **RT-21:** `tests/plugin.test.mjs`. It now checks `launch_arguments` and no `root` in the start output. The two old refusal texts became "commit or restore kordrun.config.json" and "adds kordrun.config.json … start from a checkout of that commit". The CRLF copy now includes the new modules, defaults, schema and `package.json`.
- **RT-22:** `--base`, `--branch` and wrong-branch resume, for configured and bootstrap tasks.
- **RT-23:** an append during an active dispatch and after a published delivery leaves state unchanged. `record --input` with a `config-resolution` event is rejected.
- **RT-24:** run on the installed artifact. Checks the "not applied; installed value used" profile list, hook `configured_model` coming from the record, `requested_*` null, and null after the evidence is tampered.
- **RT-25:** unit tests for `changedSources` and `summary` (platform drift).
- **`tests/config-contract.test.mjs`:** the artifact assertion is inverted (loader, defaults, schema and `package.json` present; no config file and no `docs/tasks`). `tests/config-runtime.test.mjs` is added to the expected test list. `package.json` `scripts.test` includes it too.

## Plan ambiguities I had to interpret
1. **`update-ref` argument order.** Plan §5.2 gives `git update-ref refs/heads/<b> <baseCommit> <localCommit>` for existing-local, which would move the ref forward. I assert the rewind form `<localCommit> <baseCommit>`, which restores the old commit conditional on the new one. I also assert it comes after `git switch`. A literal plan implementation fails this test, and the coordinator should decide which is right.
2. **Stdout JSON shapes.** I assumed:
   - `prepare` prints `{configured, scratch_dir, store_dir}`.
   - `start` and `resume` print JSON with a `configuration` member. For configured tasks it has `status`, `project_id`, `changed_sources`, `warnings`, `enforced`, `guidance`, `unmigrated` and `profiles`.
   - The `profiles` entries have the shape `{role, field, configured, installed, status}`.
   - For unconfigured resume, `configuration` is the string "configuration not recorded".
3. **Function signatures.** `changedSources(prev, next)` takes two `resolution` objects. `summary({resolution, warnings, latest, installedProfiles, notes})` takes `latest` as a `configResolutions` entry and `installedProfiles` as `role → {model, effort, max_turns}`. I load `project-context.mjs` by dynamic import, so only the RT-25 tests fail if these are wrong.
4. **Partial-directory refusal (RT-09).** Because the tree-clean check comes first, I use a directory containing only empty subdirectories, so git sees a clean tree and the "incomplete initialization" message is reachable.
5. **Source-run profiles.** From the source tree, `pluginRoot` has no `agents/` directory, so the profile-list and hook-profile tests (RT-24) run against the installed artifact.
6. **Where diagnostics go.** I check combined stdout and stderr rather than a specific stream.
7. **Start-time `changed_sources`.** I only assert it is an array, because the plan doesn't pin its value for the start record.

## Expectations that depend on exact message text
- **Fixed by the plan:**
  - `commit or restore kordrun.config.json`
  - `(adds|removes) kordrun.config.json`
  - `start from a checkout of that commit`
  - `incomplete initialization; remove it`
  - `initialization incomplete` (case-insensitive)
  - `task.json is immutable` and `restore it from git`
  - `task identity (project.id, task ID) is fixed; restore project.id or start a new task`
  - `kordrun.config.json is missing on <branch>` and `never resumes unconfigured`
  - `configuration changed since the last resolution; run runtime resume`
  - `Configuration evidence is written only by the runtime.`
  - `configuration changed since the last resolution` (record note)
  - `configuration adopted at this resume; earlier configuration not recorded`
  - `unchanged since record N`
  - `launch arguments not recorded`
  - `platform differs from the recorded resolution (recorded X, current Y)`
  - `not applied; installed value used`
  - The L-04 text and the §5.2 lines ("Startup stopped after switching:", "No task files were written.", "Nothing was rewound automatically.", "Current state: branch … previously …", the "was fast-forwarded … no commits lost" line).
- **From the loader, asserted as written:**
  - `bug work requires a branch starting with the configured`
  - `branch is refused (rule: protected-branch)`
  - `launch-argument value does not match the value recorded in task.json`
  - `record is outside tasks.root`
- **Loose guesses:**
  - Tamper detection matches `/changed audit evidence|evidence/i`.
  - The occupied-worktree refusal matches `checked out|used by worktree|another worktree|occupied`.
  - The RT-04 refusal patterns are `protected`, `default.branch`, `main`, `master` and `upstream/`.

## Risks to check when I run them
- Hooks run through `sh` on Windows.
- Whether `report --follow-up F001` works with zero observed events.
- Whether `status.md` has a `Configuration:` line and the `Stage:` line format.

I made no edits outside my owned files.
