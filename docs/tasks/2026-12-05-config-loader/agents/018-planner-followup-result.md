# Plan revision 4: config-loader follow-up (PR #3), three findings

Read-only planning. Nothing was edited. I read `prompts/002.md`, the assignment in `018-planner-followup-prompt.md`, `AGENTS.md`, and the relevant parts of `config-loader.mjs`, `start-task.mjs`, the schema, the tests and fixtures, `CONFIG_LOADER.md` and the contract. Revisions 1–3 are not reopened.

## Goal
Fix exactly the three findings in `prompts/002.md`:
1. The scratch-in-root check should also compare resolved paths.
2. `walkPath` should reject an existing non-directory used as a parent folder.
3. `base_ref` should be checked with git's ref-format rule.

Each fix gets a regression test that fails before the fix and passes after. The coordinator keeps ownership of the PR description, the audit refresh, commit/push and the CI check.

## Exclusions
- No consumer migration, plugin or collector update, workflow optimisation, publishing or merge.
- No new git command, network access or extra process execution. `gitAllowed` stays unchanged.
- No change to `path.outside-repository` semantics, the lexical scratch rule, `config.task.base` exposure, or the launch-argument / fixed-field comparison.
- No contract change. `WORKFLOW_CONFIG_CONTRACT.md` already says "not equal to or inside `tasks.root`" (§6 and L92/L143); the fix makes the code match it more fully.

## Finding 1: resolved scratch containment
- **How a path is resolved.** `walkPath` also returns `resolved` for the kinds `dir`, `file`, `other` and `missing`:
  - It takes `realpathSync.native` of the deepest existing entry and appends the remaining (missing) segments as written.
  - If nothing exists (depth 0), it uses `join(rootReal, ...parts)`.
  - The existing real-path step after the loop (L353-359) already computes the real path, so no new filesystem calls are needed beyond it.
- **Both fields.** `checkPath` for `tasks.root` and for `tasks.scratch_dir` passes its existing (unused) `describe` holder. Each resolved path is stored on `state`. Either field may be a link, below a link, or missing.
- **Rule 6** (L1246-1255) fires when the lexical test (unchanged) **or** `inside(rootResolved, scratchResolved)` is true. It still only runs when neither pointer is invalid. Any path error (outside, unresolvable, not-directory, the new ancestor case) suppresses it as today.
- **Diagnostic.**
  - Same code `cross.scratch-in-root`, same pointer `/tasks/scratch_dir`, same `related` `/tasks/root`.
  - A lexical match keeps today's text and `detail: null`, so X-06 and the redaction row at L2317 stay unchanged.
  - A match found only through resolution gets `detail: 'resolved'` and the text "`tasks.scratch_dir '<s>' resolves to a location equal to or inside tasks.root '<r>' (… both pointers …)`". The message shows only the values as configured (through `echo`), never absolute host paths.
- **`tasks.root = "."`.** Not reachable: the schema's `relativePath` rejects `.` segments, so `ok()` fails before `checkPath`'s `'.'` shortcut. No special case is needed.
- **Effect on configurations that are valid today.**
  - The outcome changes only where scratch physically lies inside root through a junction or symlink. That is exactly what the finding targets.
  - Side effect: on Windows only, where `inside` ignores case, two **missing** paths that differ only by case (`Docs/Tasks/x` vs `docs/tasks`) are now flagged, because they are the same folder on that host. Linux is unchanged. If either path exists, it is already a `path.case-mismatch` today.
- **Repository containment.** Unchanged: the `outside` and `unresolvable` kinds and their `path.outside-repository` text are kept.

## Finding 2: an existing non-directory parent (ENOTDIR)
- **New walk kind `blocked`**, carrying `at` (the repository-relative prefix that exists, e.g. `file.txt`).
  - When `readdirSync(current)` fails with `ENOENT` or `ENOTDIR` at depth > 0, call `statSync(current)` (follows links). This does not rely on errno mapping on Windows.
  - Not a directory → mark blocked. Stat fails with `ENOENT` → missing, as today. Any other error → `unresolvable(error)`.
  - Order of precedence: the existing real-path / `outside` check still runs first. A dangling link stays `unresolvable` and a link leaving the repository stays `outside`. Then `blocked`, then `missing`.
  - No raw filesystem error can escape.
- **`tasks.root` / `tasks.scratch_dir`** (`'directory-if-present'`) report:
  - code `path.not-directory`, `detail: 'ancestor'`
  - problem: "`path '<value>' cannot be a directory because '<at>' exists and is not a directory`"
  - expected: "`a directory (it need not exist yet) whose existing ancestors are directories`"
  - fix: "`rename the file or choose another directory`"
  - The existing direct case (`afile.txt`) keeps `detail: null` and its text.
- **Other callers keep their current codes on purpose**, to keep the scope tight. Each one is written explicitly so `blocked` never falls through to a different branch:
  - `'file'` paths (docs, procedures) treat `blocked` as `path.missing` ("file does not exist", which is true).
  - Command `cwd` (L694-696) treats `blocked` as `path.missing`.
  - The task-record read (L885) already sends any non-file kind to "task.json is missing". Keep it.
  - User-instruction evidence (L1004) already rejects any non-file kind with `task.evidence`. Keep it.

## Finding 3: `base_ref` ref format
- **The check.** After the `branch` check (L913-917), and only when `fields.base_ref` passed `BRANCH_PATTERN`, run `checkRef(state, fields.base_ref)`. This is the same `refs/heads/<name>` form as the project `tasks.new_task.base`, and it is already allowlisted.
  - `bad` → `task.record` at `/base_ref`, problem "`base_ref '<x>' is rejected by git check-ref-format`", expected "`a name accepted by git check-ref-format`", and `valid = false`.
  - Any other status → `git.unverifiable` at `/base_ref` via `unverifiable('check-ref-format', status)`, and `valid = false`.
- **All branch modes are checked**, the same as `branch`. `start-task.mjs` (L99-120) records `base_ref` for every mode: `refs/heads/…` (existing-local), `refs/remotes/<remote>/…` (existing-remote or a newer remote), and `--base` or the default (new). All of these pass `refs/heads/<name>` format, so supported bases are kept.
- **`config.task.base`** is unchanged: `base_ref` only for `branch_mode: new`, otherwise `null` (L1316).
- **Git calls.** This adds one extra `check-ref-format` call per task load. No test does an exact `deepEqual` on the call list for task loads (I checked: only L173 and L2493, both of which expect an empty list).

## Acceptance criteria
"Fails before" means the new assertion fails on the current loader (today it returns ok:true or a different code). "Locks" means a characterisation test that passes both before and after.

| ID | Criterion | Before |
|---|---|---|
| FU-AC-1 | `scratch_dir` alias (junction/`dir` symlink) → `docs/tasks` (equal) gives `cross.scratch-in-root` with `detail:'resolved'` and both pointers | fails |
| FU-AC-2 | Alias → `docs/tasks/scratch` (inside), and `scratch-alias/new/deeper` where `new` is missing, are both flagged | fails |
| FU-AC-3 | `tasks.root` is itself a link (`audit-alias` → `docs/tasks`) with `scratch_dir: docs/tasks/scratch` is flagged | fails |
| FU-AC-4 | A scratch alias → a directory inside the repo but outside root (e.g. `.workflow/scratch`) is accepted; X-06 lexical cases and text unchanged; P-10 outside and dangling cases unchanged | locks |
| FU-AC-5 | `tasks.root: file.txt/tasks` and `scratch_dir: file.txt/scratch` (plus a deeper `file.txt/a/b`) give `path.not-directory` with `detail:'ancestor'`, naming `file.txt`; no exception | fails |
| FU-AC-6 | Truly absent directories with valid parents (`realdir/new/deeper`, `not-yet/created`) are accepted; F-11 and S-11 unchanged | locks |
| FU-AC-7 | Docs path `file.txt/x.md` stays `path.missing`; cwd `file.txt/sub` stays `path.missing` | locks |
| FU-AC-8 | New-mode `base_ref: origin/invalid.lock` gives `task.record` at `/base_ref`, ok:false, config null; existing-local `refs/heads/feat/x.lock` likewise | fails |
| FU-AC-9 | `check-ref-format` returning an unexpected status for `base_ref` only gives `git.unverifiable` at `/base_ref` | fails |
| FU-AC-10 | Valid `origin/main`, `prepared-base`, `refs/heads/feat/x`, `refs/remotes/origin/feat/x` are accepted; `config.task.base` is `origin/main` for new and `null` for existing modes | locks |
| FU-AC-11 | Every recorded git call matches `ALLOWED_GIT` (`assertGitAllowlisted`); `gitAllowed` source unchanged | locks |
| FU-AC-12 | `CONFIG_LOADER.md` describes the resolved scratch rule, the ancestor case and `base_ref` validation | n/a |
| FU-AC-13 | Focused tests green; one full `npm run check` green on the stable snapshot; Linux and Windows CI green on the final head (coordinator) | n/a |

## Test design
- **Location.** All new tests go in `tests/config-loader.test.mjs` with the prefix `FU-`. Each link test uses its own `freshRoot(t, …)` so the shared `ROOT` is not affected.
- **Links.** Use `tryLink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')` with an absolute target. Skip with `t.skip(made.reason)` only when the platform refuses (`EPERM`). Other errors still throw.
- **Ignore status.** The alias's git-ignore status comes from `fakeGit({ ignored: [...] })`.
- **FU-AC-9.** A small wrapper adapter returns status 128 only for `check-ref-format refs/heads/origin/<x>` and passes everything else to `fakeGit`. This is a local helper in the test; `config-fixtures.mjs` only changes if a shared helper is clearly needed.
- **Optional.** Add `origin/invalid.lock` to the real-git agreement test (L2194).

## Ownership and sequencing (coordinator's proposal confirmed, with one change)
1. **Test writer** owns `tests/config-loader.test.mjs` (and `tests/config-fixtures.mjs` only if needed). They write all the FU- tests, run `node --test tests/config-loader.test.mjs` on the unfixed loader, and record which tests fail (FU-AC-1, 2, 3, 5, 8, 9) and which characterisation tests pass.
2. **Implementer** owns only `tools/workflow/config-loader.mjs` and makes everything pass using focused runs.
3. **Docs drafter** owns `docs/CONFIG_LOADER.md` and edits only:
   - L80/L83: ancestors must be directories
   - L87: the resolved scratch-in-root rule and `detail: resolved`
   - L86 or the task section: `base_ref` ref-format check
   - known limits

   **Change from the proposal:** the drafter can start in parallel with step 2, because the files don't overlap and this plan fixes the text. The reviewer then checks the docs against the final code.
4. **Review gates** follow the installed workflow, then **one full `npm run check`** on the stable snapshot.
5. **Coordinator** handles the PR body, audit, commit/push and CI on both platforms.

## Remaining limitations (to state in the PR)
- Resolution is a snapshot taken at load time. Links created or changed after loading are not seen.
- Bind mounts and other mounts that `realpath` does not expose are not detected.
- The Windows-only flagging of case-variant missing paths described in Finding 1.

## Open questions
Nothing blocks. Two choices are recommended and left for the coordinator to confirm:
- The new `detail` values `resolved` and `ancestor`.
- Keeping `path.missing` for file and cwd callers when a parent is a file.

## Relevant files
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs (L329 `inside`, L338-364 `walkPath`, L529 `checkRef`, L606-652 `checkPath`, L689-700 cwd, L885 / L903-917 / L1004 task phase, L1246-1255 rule 6, L1316 `config.task.base`)
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs (L99-120)
- c:\Users\mmiha\Programming\kordrun\docs\workflow-config\project-config.v1.schema.json (L149-153 `relativePath`)
- c:\Users\mmiha\Programming\kordrun\tests\config-loader.test.mjs (S-11 L711, P-10 L789-819, D-h L1467, X-06 L1838, F-11 L2497)
- c:\Users\mmiha\Programming\kordrun\tests\config-fixtures.mjs (`makeTask` L169, `fakeGit` L92, `tryLink` L296)
- c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md (L80-87)
