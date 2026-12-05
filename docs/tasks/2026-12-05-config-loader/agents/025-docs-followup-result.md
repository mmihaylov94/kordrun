**Proposed patch for `docs/CONFIG_LOADER.md` (DRAFT, nothing edited)**

I checked it against `tools/workflow/config-loader.mjs` in the working tree (`walkPath`, `checkPath`, the cwd check, the `base_ref` check and cross-field rule 6) and against plan 018 as corrected by dispositions 004. I did not run any tests.

Every old text below is a verbatim, unique line or span of the file.

**Edit 1: add-on `detail` values (L79).** The old text is the end of the Schema bullet:
```
An unknown permission-like key under a command (for example `allowed_tools`) gets the fix "remove the key; configuration grants no permission".
```
The new text keeps that sentence and adds this one after it:
```
An unknown permission-like key under a command (for example `allowed_tools`) gets the fix "remove the key; configuration grants no permission". Two codes have a further `detail` value: `ancestor` for `path.not-directory` and `resolved` for `cross.scratch-in-root` (both described below).
```

**Edit 2: path rules (L83).**
Old:
```
  - An existing `tasks.root` or `tasks.scratch_dir` must be a directory (`path.not-directory`); neither needs to exist.
```
New:
```
  - An existing `tasks.root` or `tasks.scratch_dir` must be a directory (`path.not-directory`); neither needs to exist. If an existing ancestor is not a directory (`file.txt/tasks`, `file.txt/a/b`), the code is also `path.not-directory`, with `detail: ancestor` and the problem naming the existing non-directory prefix. A link that leaves the repository, or that cannot be resolved, is still reported first as `path.outside-repository`. A docs, procedure or command `cwd` path below an existing file stays `path.missing`.
```

**Edit 3: task record (L86).**
Old:
```
- Task: `task.record`, `outside-root`, `unknown-field`, `forbidden-field`, `source`, `fixed-field`, `evidence`, `value`, `evidence-mismatch`, `cap-exceeded`.
```
New:
```
- Task: `task.record`, `outside-root`, `unknown-field`, `forbidden-field`, `source`, `fixed-field`, `evidence`, `value`, `evidence-mismatch`, `cap-exceeded`.
  - The recorded `base_ref` is checked with `git check-ref-format refs/heads/<name>`, the same form as `branch` and the project base, in every branch mode. A rejected name is `task.record` at `/base_ref`. An unexpected git status is `git.unverifiable` at `/base_ref`. `config.task.base` is unchanged: `base_ref` for `branch_mode: new`, otherwise null.
```

**Edit 4: scratch-in-root (L87).**
Old:
```
- Cross-field: `cross.concurrency`, `bug-prefix`, `base-reuse`, `branch-refused` (detail: `main`, `master`, `head`, `default-branch`, `protected-branch`, `remote-head-default`, `remote-prefix`, `refs-prefix`), `unknown-command`, `scratch-in-root`. `known ids` in `cross.unknown-command` lists only keys that match the ID pattern.
```
New:
```
- Cross-field: `cross.concurrency`, `bug-prefix`, `base-reuse`, `branch-refused` (detail: `main`, `master`, `head`, `default-branch`, `protected-branch`, `remote-head-default`, `remote-prefix`, `refs-prefix`), `unknown-command`, `scratch-in-root`. `known ids` in `cross.unknown-command` lists only keys that match the ID pattern.
  - `scratch-in-root` applies the lexical rule first (`detail: null`). When `tasks.root` or `tasks.scratch_dir` crosses a link or junction, it also compares the resolved paths and reports `detail: resolved` if scratch resolves to a location equal to or inside root. A missing descendant is resolved through its deepest existing ancestor. Without a link the lexical rule alone decides. The message shows the configured values, never a host path. A path error on either field suppresses the rule, as before.
```

**Edit 5: known limitations (after L117).**
Old:
```
- A path validated here can still change before a consumer uses it; the loader checks once per call.
```
New:
```
- A path validated here can still change before a consumer uses it; the loader checks once per call. Link resolution, including the resolved `scratch-in-root` comparison, is a load-time snapshot: a link created or changed afterwards is not seen.
- Mounts that `realpath` does not expose (for example bind mounts) are not detected, so a scratch directory that reaches `tasks.root` through one is not flagged.
- On Windows the listing-based path walk does not resolve 8.3 short names, so a short-name spelling of an existing entry is not matched. This applies to every path field, not only the new checks.
```

**Accuracy check of the other files**

- **`README.md`:** No statement is inaccurate. It does not mention path, scratch or `base_ref` behavior.
- **`AGENTS.md`:** No statement is inaccurate. L13 only points to the loader docs and says consumer migration is still undelivered.
- **`CLAUDE.md`:** No statement is inaccurate. It says the loader exists, no workflow consumes it, and the bootstrap refuses an active config. That is still true.
- **`docs/WORKFLOW_CONFIG_CONTRACT.md`:** No sentence is factually wrong, so I propose no contract change.
  - L92 and L143 say `scratch_dir` is not equal to or inside `tasks.root`. The resolved check satisfies this more fully.
  - L93 says "branch names pass `git check-ref-format`". `base_ref` is now checked too, which does not contradict it.
  - L301 says the task record fields come from `task.json`, which still holds.
  - L40 and L308 describe `path.outside-repository` and `path.case-mismatch`, which are unchanged.
  - The contract does not mention `path.not-directory` ancestors, so nothing there is stale.

**Existing `CONFIG_LOADER.md` text that stays accurate**
- L61 already lists `check-ref-format refs/heads/<name>`, and the `base_ref` check uses only that call.
- L97 says `base_ref` is compared for a new branch. That comparison is unchanged.
- L3 and the "Not delivered" section say consumers are not migrated. My patch leaves that untouched.

**Uncertainty**
- The extra `check-ref-format` call per task load is not documented separately. The L61 allowlist already covers it.
- Windows-only: two missing paths that differ only by case are flagged only if a link is crossed. Plan 018 noted the link-free case as a side effect, but disposition F-2 (option a) removed it. The code at L1290 confirms the `linked` guard, so the patch correctly does not mention a case-variant limitation.
