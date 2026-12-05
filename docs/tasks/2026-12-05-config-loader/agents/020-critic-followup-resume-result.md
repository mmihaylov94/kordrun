# Critique of plan revision 4 (018-planner-followup-result.md)

I found no blockers. The plan stays within the three findings in `prompts/002.md` and leaves the PR, audit and CI steps to the coordinator. Two findings are major and must be fixed before implementation starts. The rest are minor and cheap to fold in.

## F-1 (major): the order of the `blocked` check is ambiguous, and nothing tests that `outside` wins over `blocked`

**Evidence**
- Plan L38–40 says: "When `readdirSync(current)` fails with ENOENT or ENOTDIR at depth > 0, call `statSync(current)` … ENOENT → missing." It then says the real-path / `outside` check "still runs first".
- In `walkPath`, the readdir failure is caught inside the loop (`config-loader.mjs:345-347`), but the real-path / `outside` check only runs after the loop (`:353-359`).
- So if the implementer reads L38 literally and classifies inside the `catch`, two things go wrong:
  - A dangling link with a descendant becomes `missing` instead of `unresolvable`. The existing F-5 test (`tests/config-loader.test.mjs:2418-2430`, `dangling/inner`, code must not be `path.missing`) would catch this.
  - A link that leaves the repository and passes through a file (for example `escape-dir/secret.md/tasks`) becomes `blocked`, reported as `path.not-directory`, instead of `path.outside-repository`. **No test catches this.** P-10 (`:789-802`) only uses `escape-dir/tasks-below-a-link` and `escape-dir/scratch`, which are missing under a directory, not under a file.
- FU-AC-4 cites "P-10 outside and dangling cases". The dangling cases are actually in F-5, not P-10.

**Correction**
- State the algorithm exactly: in the `catch`, record the failure and `break`. Classify only after `realpathSync.native(current)` has succeeded and `inside()` has passed: stat → not a directory gives `blocked`; ENOENT gives `missing`; any other error gives `unresolvable`.
- Add a lock to FU-AC-4: `tasks.root: 'escape-dir/secret.md/tasks'` and `scratch_dir: 'escape-dir/secret.md/s'` must stay `path.outside-repository`. This uses the P-10 junction setup, so it runs on Windows without extra privileges.
- Name F-5 as a lock in FU-AC-4 / FU-AC-6.

## F-2 (major): the Windows-only case-folding side effect contradicts the contract, and no test covers it

**Evidence**
- Plan L33 accepts that two missing paths differing only by case (`Docs/Tasks/x` vs `docs/tasks`) will now be flagged on Windows only, because `inside()` lowercases when `HOST_CASE_INSENSITIVE` (`config-loader.mjs:329-333`, `:39`).
- `WORKFLOW_CONFIG_CONTRACT.md:308` says case handling is detected "by directory listing, so behaviour is the same on case-sensitive and case-insensitive filesystems". Yet plan L17 claims "No contract change".
- The request says to "Preserve valid missing-directory configurations". This configuration is valid today on both hosts.
- No FU-AC covers this behaviour change.

**Correction (pick one and record it as a coordinator decision)**
- **(a) Preferred:** keep results identical on both hosts when no link is involved. Have `walkPath` report whether the resolved prefix differs from `join(rootReal, ...parts.slice(0, depth))` (exact comparison; the case-mismatch check already guarantees the case matches). Apply the resolved comparison only when either walk crossed a link; otherwise the lexical rule decides.
- **(b)** Keep the plan's approach, but update contract L308 (and `CONFIG_LOADER.md:115`) to say so. Add a test that asserts flagging on Windows and acceptance on Linux, with each host's half skipped truthfully on the other.

## F-3 (minor): the `blocked` trigger still depends on how Windows maps the error code

**Evidence:** plan L38 says "This does not rely on errno mapping on Windows", but the stat only runs when readdir reports `ENOENT` or `ENOTDIR`. Any other code goes to `unresolvable` (`config-loader.mjs:346-347`). That shows up as `path.outside-repository … (EXXX)`, which is the wrong classification, though no raw error escapes.

**Correction:** on any readdir failure at depth > 0, once the real path is confirmed inside the repository, stat the entry. If it is not a directory, report `blocked` whatever the error code. Otherwise keep `unresolvable(originalError)`. FU-AC-5 on Windows CI then confirms the behaviour.

## F-4 (minor): the new messages have no credential-redaction regression rows

**Evidence:** plan L44 uses `'<at>'` in the new message without saying it goes through `echo()` (`config-loader.mjs:48`). Plan L29 says the resolved scratch text uses `echo`. The new `base_ref` message also echoes a value. The F-2 redaction table (`tests/config-loader.test.mjs:2312-2319`) covers none of these three new sites.

**Correction:** require `echo(at)`. Add F2_SITES rows for:
- a credential-shaped file used as an ancestor (`<cred>/tasks` with `<cred>` an existing file);
- a resolved `cross.scratch-in-root` through a link;
- a task record with `base_ref: '<cred>.lock'`. This needs a task-capable row, or a separate test modelled on F-1 at `:2291`.

## F-5 (minor): FU-AC-10 does not cover every base start-task can record

**Evidence:**
- start-task accepts `--base` matching `/^[A-Za-z0-9][A-Za-z0-9._/-]*$/` with no `..`, described as "an explicit branch, tag or commit" (`tools/workflow/start-task.mjs:49-50`). It records it verbatim in new mode (`:117-119`).
- So a commit SHA, a tag such as `v1.2.3`, and `HEAD` are all legitimate recorded values. FU-AC-10 lists only `origin/main`, `prepared-base`, `refs/heads/…` and `refs/remotes/…`.
- I believe `git check-ref-format refs/heads/HEAD` exits 0 (only `--branch` rejects `HEAD`), but I did not verify this.

**Correction:**
- Add a 40-character SHA, `v1.2.3` and `HEAD` to FU-AC-10, all expected to be accepted.
- Make the "optional" real-git agreement change (plan L86, test at `:2194`) required. It should run `check-ref-format` through the adapter for `origin/invalid.lock` (rejected) and for `HEAD`, a SHA and `refs/remotes/origin/feat/x` (accepted). This proves real git and `refNameValid` (`tests/config-fixtures.mjs:73-77`) agree on the new inputs.

## F-6 (minor): Windows 8.3 short names make "resolve the existing ancestors" unsound

**Evidence:**
- `walkPath` decides whether a segment exists by checking the directory listing (`config-loader.mjs:349-351`). Listings contain long names only.
- So `AUDIT-~1/scratch` (the short name of `audit-tasks`) is treated as missing, and its resolved path is `rootReal\AUDIT-~1\scratch`. That is not inside `rootReal\audit-tasks`, so it is accepted, even though on disk it is the same folder.
- The same gap already exists for `path.outside-repository` (`ESCAPE~1/x` where `escape-dir` is a junction). The values pass the schema and `path.rule` (`~` is allowed; see P-08 at `:780`).

**Correction:** either add a single `lstatSync(join(current, part))` probe at the first missing segment, treating "exists but not listed" as `unresolvable`, or list it in the PR and `CONFIG_LOADER.md` known limitations next to bind mounts (plan L101-104).

## F-7 (minor): test-design details needed for "fails before" to hold

- **FU-AC-1 / FU-AC-2:** the link target (`docs/tasks/scratch`) must exist before the junction is created. A junction to a missing target is dangling, so it gives `path.outside-repository`, not `cross.scratch-in-root`, and the test proves nothing. Say this in the test design.
- **FU-AC-9:** the 128 status must apply to a `base_ref` value that is not also a project `tasks.new_task.base`. DAYFLOW checks `refs/heads/origin/main` in the project phase (`tests/config-loader.test.mjs:696`). Use for example `origin/unverifiable-base`, and assert there is exactly one `git.unverifiable`, at `/base_ref`, and none at `/tasks/new_task/base`.
- **FU-AC-8:** for the existing-local case, also assert `config === null`. `config.task.base` is `null` in existing modes (`config-loader.mjs:1316`), so `ok:false` is the only observable difference.

## F-8 (minor): naming

The new walk kind `blocked` has the same name as the existing helper `blocked(state, pointer)` (`config-loader.mjs:715`), which is used in the commands loop (`:661`). Use `ancestor-not-directory` (matching `detail: 'ancestor'`) to avoid confusion when reading the code.

## Checked and found sound

- **`base_ref` in all branch modes:** every form start-task writes (`refs/heads/<b>`, `refs/remotes/origin/<b>`, `--base`/default) passes `refs/heads/<x>` format, given start-task's own checks (`start-task.mjs:49-61`, `:99-120`) and its `rev-parse --verify`. It also passes the allowlist (`config-loader.mjs:124`, since `BRANCH_PATTERN` forces an alphanumeric first character).
- **Existing tests:** no existing test uses `checkRefStatus` or `refValid` with a task (`tests/config-loader.test.mjs:674` has no task). No test does an exact `deepEqual` on a task load's call list (`:173` and `:2493` expect an empty list). The extra git call does not break existing assertions.
- **Resolved scratch rule and existing tests:** with `inside()` using root + separator, X-06 (`:1838-1844`, including `docs/tasks-scratch`), F-11 (`:2497-2506`) and S-11 (`:711-713`) are unaffected.
- **Docs and scope:** the docs edits are in scope. `CONFIG_LOADER.md:79` and `:87` already list `detail` values, so the new `ancestor` and `resolved` values belong there. There is no scope creep beyond the optional real-git row, which F-5 recommends making required.
- **Platform skips:** junctions on Windows and symlinks on Linux skip only on EPERM, so the FU tests should normally not skip on either CI host. The PR should report skip counts from the actual test output rather than expected ones.

Relevant files:
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\agents\018-planner-followup-result.md
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\start-task.mjs
- c:\Users\mmiha\Programming\kordrun\tests\config-loader.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\config-fixtures.mjs
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md
- c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md
