I found no blocker or major issues in the follow-up code. The gate stays open for two reasons: I haven't been given the actual `npm run check` result yet, and the `CONFIG_LOADER.md` changes are still only a draft.

**How I reviewed.** I only had file read and search tools, so I could not run `git diff cc45159`. Instead I read the current state of every changed area named in plan rev. 4, the dispositions and the implementer report. I also searched for every caller of the changed functions. I ran no checks, as instructed. That leaves one thing for you to confirm: that the diff has no hunk outside those areas, especially none in `gitAllowed` (L119-131). Its current content is still the four read-only subcommands.

## What I checked and found correct (`tools/workflow/config-loader.mjs`)
- **`walkPath` order (L341-380):**
  - A failed directory listing is only recorded, then the loop stops (L349).
  - The link and containment check runs next and returns unresolvable or outside first (L355-360). Only after that does a listing failure get classified (L361-371): a non-directory is `ancestor-not-directory`, a missing entry is `missing`, anything else is unresolvable with the listing error.
  - `escape-dir/secret.md/tasks` and dangling links therefore keep `path.outside-repository`.
  - Every `readdirSync`, `realpathSync.native` and `statSync` call is caught, so no raw filesystem error escapes.
- **`resolved` and `linked`:**
  - Both come from `realpathSync.native` and are compared exactly against `join(rootReal, …)`. `rootReal` is also from `realpathSync.native` (L407), and existing segments match the directory listing exactly, so link-free paths compare equal on both hosts.
  - For a missing descendant, the missing segments are appended to the real path of the deepest existing entry (L379).
  - Paths are compared case-insensitively only on Windows, inside `inside()`.
- **Rule 6 (L1279-1299):**
  - The text match runs first, with unchanged text and `detail: null`. The resolved comparison applies only when one of the two paths crosses a link.
  - It is still skipped when either field has a path error, and the new ancestor error marks the field as failed (L646-649).
  - Every echoed value goes through `echo()`: L647, L948 and L1292.
- **`base_ref` (L945-950):**
  - It is checked in every branch mode, through the existing allowlisted `check-ref-format refs/heads/<name>` call.
  - A rejected name is `task.record` and an unexpected status is `git.unverifiable`, both at `/base_ref`.
  - `config.task.base` is unchanged (L1361).
- **Other callers:** file paths and command `cwd` map the new case to `path.missing` explicitly (L653, L722). Reading `task.json` (L912-919) and the evidence check (L1037-1046) keep their old outcomes.
- **Tests:**
  - Each "(fails before)" test failed before the fix (012-fu-red.log, 13 fails) and asserts the exact code, pointer, `detail` and text.
  - The lock tests would catch these likely mistakes: classifying before the containment check, dropping the `linked` guard (on Windows), comparing only scratch, appending missing segments to the configured path instead of the real path, a wrong `at`, checking only new mode, and turning an unexpected status into a format verdict.
  - Skips are truthful: `tryLink` skips only on EPERM, and no follow-up test skipped.
  - `tests/config-fixtures.mjs` is unchanged (same hash `0494d102…` in RED and in the 015 snapshot).
- **Scope:** the changes cover only the three findings.

## Findings
- **R-1 (minor, verification evidence).**
  - **Problem:** `evidence/014-fu-green.log` records no file hashes, unlike `012-fu-red.md`, so the green run can't be tied to the reviewed snapshot (loader `d6812b0c…`, tests `eae7ed59…`). The RED run also used a different test file (`f562cbc6…`): after RED, the new-mode input in the FU-AC-8 "every branch mode" test was swapped from `origin/bad..ref` to `origin/feat.` (decision C-16), and that swapped case never failed on its own. It would fail before the fix, because the old pattern accepts `origin/feat.` and the old loader never checked `base_ref` with git.
  - **Fix:** add a `014` note giving the sha256 of the three files at the green run and confirming they match 015. Add a line to `012-fu-red.md`, without rewriting it, noting the C-16 swap and the reasoning above.
- **R-2 (minor, FU-AC-12 open).**
  - **Problem:** `docs/CONFIG_LOADER.md` is unchanged in the snapshot (a search finds no "ancestor" or "resolves to a location"). `agents/025-docs-followup-result.md` is only a draft.
  - **Draft accuracy:** I checked its edits 2-4 against L646-649, L945-950 and L1279-1294, and they are accurate.
  - **Fix:** apply the draft, then have the final text reviewed against the code.
- **R-3 (nit, PR body).** The third "remaining limitation" in plan rev. 4 (Windows flagging missing paths that differ only by case) no longer applies after disposition F-2; the test at `tests/config-loader.test.mjs` L2651 locks the reverse. **Fix:** leave it out of the PR body.
- **R-4 (nit, optional coverage).** Three cases have no test:
  - `tasks.root` missing below a link, for example `audit-alias/new` with scratch `docs/tasks/new/s`.
  - Listing failing on an existing directory, which returns unresolvable (L370). This is hard to trigger on both platforms.
  - A Linux-only ancestor that is a file symlink inside the repository (`filelink/tasks`), which would lock that the check at L366 follows links.

## Not a finding (unverified, outside this scope)
From what I recall of git's source, real `git check-ignore` refuses a path that passes through a symbolic link ("beyond a symbolic link", exit 128). If so, a symlinked `scratch_dir` on Linux would already give `git.unverifiable` with real git, alongside the new diagnostic. This behaviour existed before the follow-up and I could not run git to confirm it; it may be worth a line in the PR's limitations.

## Gate status
Not closed. Still open:
- the actual full `npm run check` result;
- R-2 (docs applied and re-checked);
- Linux symlink behaviour, which has only run on Windows so far;
- Linux and Windows CI on the final head (yours).

Files:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
- c:\Users\mmiha\Programming\kordrun\tests\config-loader.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\014-fu-green.log
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\012-fu-red.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\agents\025-docs-followup-result.md
