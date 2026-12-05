# F001 plan (coordinator)

Request: [prompt.md](prompt.md). Preserved decisions: C1 (validate the target in a temporary worktree
before switching, never rewind refs) and C2. Out of scope: workflow optimizations and remaining
configuration migration.

## Findings

- **F1-1 (Issue 1).** The `validateInWorktree()` fallback runs repository-wide `git worktree prune`
  (project-context.mjs, cleanup in `finally`). The listing check does not limit what prune
  removes, so an unrelated prunable registration is deleted.
- **F1-2 (Issue 2).** Cleanup errors are swallowed (`catch {}` in `finally`). A failed cleanup still
  lets startup switch branches and record configuration (exit 0), and leaves the directory and the
  registration behind with no guidance.

The owner's review reproduced both with evidence, so no separate investigation is needed. Failing
regressions come first.

## Design (settled for the implementer)

1. **Own only what this invocation created.** After `git worktree add`, whether it succeeded or
   failed, identify our administrative entry from `<worktree>/.git` ("gitdir: …") or from a listing
   match on our exact path. Before any destructive step, verify all of the following:
   - its real path is inside `git rev-parse --git-common-dir`/worktrees;
   - its `gitdir` file resolves to `<our worktree>/.git`;
   - our worktree's real path is inside our `mkdtemp` parent (`kordrun-validate-*` under the OS temp
     directory).
2. **Targeted removal sequence.** First `git worktree remove --force <our worktree>`. `--force`
   applies only to this unclean temporary worktree; for example, it removes files left by a hook.
   Only if that fails, run the fallback: remove our worktree directory and our single
   administrative entry, after the checks in step 1. Never use `git worktree prune`, and never touch
   other entries or shared metadata. Remove the `mkdtemp` parent last.
3. **Cleanup failure is fatal.** If anything of ours remains (the directory, the parent, the
   registration or the administrative entry), validateInWorktree throws a cleanup error. Start stops
   before the switch and before any task write. The original validation outcome stays diagnosable
   in the same output: the diagnostics of a failed load, the error of a failed `worktree add` or
   hook, or a note that validation succeeded.
4. **Recovery output.** It may print the exact temporary paths and the administrative entry, as an
   explicit and limited exception to "never printed". It gives narrowly scoped commands (for example
   `git worktree remove --force <path>`, and removing only the named administrative directory after
   checking its gitdir file). It never prints a repository-wide `git worktree prune`. These paths
   never enter task records or evidence: the start failure writes nothing, and the tests check
   that no committed-audit location receives them.
5. No change to the C1 order, ref handling, resume or the §5.2 post-switch text.

## Fault injection (tests)

Use deterministic fault injection with a test-only preload, which needs no production switch. The
child node process starts with `--import <generated preload>`. The preload wraps `fs.rmSync` or
`child_process.execFileSync` (for chosen git subcommands), then calls `module.syncBuiltinESMExports()`
so that the runtime's named imports see the wrapper. An environment variable that only the preload
reads selects the fault, for example EBUSY on rmSync of a `kordrun-validate-*` path, or a non-zero
`git worktree remove`. Simulated faults are labelled simulated. Real Windows file-lock behaviour
remains untested and is documented as such.

## Work, ownership and order

1. **W-tests (RED):** write regressions 1–4 in tests/ and run them against the current code. Expected
   result: 1 and 2 fail, 3 fails or is undiagnosable, 4 passes. Save the run as RED evidence. The
   test writer is the only runner at this point.
2. **W-impl-i1 (fix):** project-context.mjs, plus plugin-runtime.mjs if start needs changes for the
   combined error.
3. **W-tests (GREEN):** run the regressions and the affected suites (`config-runtime`, `plugin`,
   `config-contract`, `workflow`).
4. **W-reviewer (targeted, independent)** and **W-docs (draft, read-only)** in parallel on the
   frozen snapshot. Docs to correct: "always removed", "never printed", and the prune fallback in
   WORKFLOW.md, USER_WORKFLOWS.md, CONFIG_LOADER.md, contract §15, VALIDATION_CASES §18 and
   verification limits. The PR body is corrected by the coordinator.
5. Docs apply, final checks by one runner (`validate`, the affected suites, package), commit, push
   without force (the PR goes back to draft first), CI on the final head, then ready. No merge.

## Acceptance

- Regressions 1–4 pass after the fix and failed (1–3) before it, with RED evidence recorded.
- No `git worktree prune` in the runtime.
- A cleanup failure gives exit ≠ 0 with no switch, no task directory and no records. The output
  contains both failures and narrowly scoped recovery commands.
- Existing suites pass. Docs and the PR body make no "always removed" claim.
