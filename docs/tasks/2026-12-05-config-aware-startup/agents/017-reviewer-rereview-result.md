My gate closes on the code: all review findings are closed, deferred or recorded, and I found two new minor issues that don't block. The full `npm run check` on the final snapshot, after the docs are applied, still needs to run, as `evidence/005-verification-round1.md` itself says. I reviewed only the repair delta, using targeted reads, and ran nothing myself; the results below are the ones you supplied.

## Original findings

| Finding | State | Evidence |
| --- | --- | --- |
| **M1(a)** failing hook after a real switch | Closed | `plugin-runtime.mjs:190-199`. After `applyTask` fails, it compares the live branch and HEAD with `original`. If either moved without `afterSwitch`, it prints the §5.2 text with git's stderr lines. If nothing moved, the error passes through unchanged (an occupied worktree still gets git's refusal). The `error.stderr` text survives because `applyTask` re-throws the same error object. Test M1(i) checks the state line, the D-03 commands, no "Command failed" and no task files. |
| **M1(b)** worktree cleanup when `add` fails | Closed | `project-context.mjs:90-104, 124-131`. `attempted` is set before `git worktree add`, so remove, then directory deletion, then `prune` always run. The first stderr line goes through the existing `scrub` (both separator forms, created and real path). If git printed nothing, the exit status is shown. Test M1(ii) checks one worktree, an empty `.git/worktrees`, no leaked temp directory and no temp path. |
| m1 literal BOM | Closed | `plugin-runtime.mjs:411` and `task-record.mjs:299` now use `\uFEFF`. |
| m2 deviations recorded | Closed | `decisions.md` D-05. |
| m3 `report` argument | Closed | `plugin-runtime.mjs:404` checks the argument's shape before the `tasks.root` check. The m3 test confirms L-04 appears only for a well-formed path outside the root. |
| m4 configured detection | Closed | `plugin-runtime.mjs:71-88`. The marker, any `config/NNN-resolution.json`, a `config/` that can't be listed, a config record, or any unreadable record each count as configured, so it fails closed. The m4 tests cover a deleted trailing record and a deleted only record, with and without the configuration. Side effect, as I1 noted: in an unconfigured repo, a bootstrap task with a corrupt record now stops with the missing-configuration error instead of the integrity error. It still stops, so this is acceptable. |
| m5 hook cost and lazy import | Closed | See the lazy-import notes below. |
| m6 bootstrap start order | Docs only | Not reviewed here; it comes with the doc diff. |
| m7 missing `task.json` message | Closed | `taskAt` at `:58-61` prints the missing-directory and "incomplete initialization" texts. RT-09 is strengthened: no ENOENT and no root, temp or home path on resume, bind and record. |
| m8 test gaps | Partly closed | Added: hook-exit tests (real switch and validation worktree) and the detached-origin recovery line. Still open: start-time worktree diagnostics from the task layer (`cross.bug-prefix`, `task.outside-root`) are never reached because earlier checks refuse first, and nothing has run on Linux yet (pending CI). |
| m9 duplicate verification | Deferred | Cost only (D-04). Acceptable. |

**Lazy import (m5).** At `plugin-runtime.mjs:17-18`, the top-level `await import('./project-context.mjs')` is skipped only when the process is the direct `hook` entry.
- That condition is the same one the file uses at `:425` to decide whether to run `main` at all.
- The hook branch of `main` (`:386-393`), `captureHook`, `isConfiguredForHook` (`:90`, no record scan) and `recordedProfile` never touch `ctx`.
- Every other path that uses `ctx` runs only when `ctx` is loaded: a non-hook CLI command, or an in-process importer such as the tests.
- RT-24 runs `hook` through the installed CLI, so it exercises the lazy path, and it still gets `configured_model: 'sonnet'` from the record.
- Packaging still covers the module: `project-context.mjs` is on the allowlist, and RT-20's closure check matches the quoted `'./project-context.mjs'` literal.

## New findings (minor, non-blocking)

- **n1. Recovery text for a reused remote branch after a failed switch.** If the hook fails after `git switch --no-track -c` in existing-remote mode, the `--set-upstream-to` step never runs (`start-task.mjs:179-181`). The printed `git branch -d <b>` (`project-context.mjs:247-248`) then compares against `trunk` instead of the upstream. Git can refuse it as "not fully merged", and no fallback is printed.
  - Fix: print the same conditional fallback as new mode, `(if git reports it unmerged: git update-ref -d refs/heads/<b> <baseCommit>)`.
  - Add a hook-exit test for existing-remote mode.
- **n2. Comment artefact.** `plugin-runtime.mjs:216` reads "S11: safe ctx.summary from …", left over from a find-and-replace. Cosmetic only.
- **Note on `git worktree prune`.** The prune fallback (`project-context.mjs:129`) is now reached on any failed `add`. Prune also removes admin entries for the user's other unlocked worktrees whose directories are missing. The plan approved this fallback. A possible refinement is to prune only when `git worktree list --porcelain` still shows our path.

## Test results relied on

- **Pre-repair full check** (`7eacc0eb`): 730 tests, 726 pass, 0 fail, 4 skipped (Windows-only).
- **Repair snapshot** (`59ae8ea2`):
  - runtime, plugin and contract suites: 113/113;
  - workflow and agent-audit: 94 of 96, with 2 Windows-only skips;
  - package test: 1/1.
- **Reuse of the earlier full check:** I accept it for the suites the changed files don't touch.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-aware-startup\decisions.md`
