/kordrun:follow-up docs/tasks/2026-12-05-config-aware-startup

Fix both cleanup issues found during review of Kordrun PR #5, add regression tests, refresh the audit, and ensure the required CI checks pass.

Continue the existing task on `feat/2026-12-05-config-aware-startup` and update https://github.com/mmihaylov94/kordrun/pull/5. Do not create a separate PR or merge it.

Use the follow-up workflow now. This message includes both the command and the complete request; do not ask me to invoke the command separately.

## Context and scope

Read the original task’s plan, clarifications, decisions and relevant implementation. Preserve the existing decisions: validate the target configuration in a temporary worktree before switching, and never rewind refs automatically.

Keep this follow-up focused on cleanup correctness, regression tests, affected documentation and audit evidence. Broader workflow optimizations and remaining configuration migrations are outside scope.

Reuse available agents from this task using their actual runtime IDs. Use compact handoffs, parallelize independent work where useful, and retain independent review.

## Issue 1 — cleanup can prune unrelated worktrees

In `tools/workflow/project-context.mjs`, `validateInWorktree()` falls back to repository-wide `git worktree prune` after targeted removal fails.

Checking that Kordrun’s temporary worktree remains registered does not constrain what prune removes.

The reviewer reproduced this in an isolated repository:

- An unrelated worktree had a temporarily missing directory and a prunable registration.
- A post-checkout hook left an untracked file in the validation worktree and exited unsuccessfully.
- Targeted removal failed, triggering the fallback.
- Startup failed, but the unrelated worktree’s registration was also removed.

Replace this with cleanup restricted to the temporary worktree created by the current invocation. Do not perform repository-wide pruning or sweep shared Git metadata. Validate ownership and resolved paths before any destructive cleanup.

## Issue 2 — cleanup failure silently succeeds

Cleanup errors are swallowed. With a simulated `EBUSY` error during temporary-directory removal, the reviewer observed:

- Exit status 0.
- Configuration status `recorded`.
- A leftover temporary directory.
- A leftover worktree registration.
- No error or recovery guidance.

Treat unsuccessful cleanup as a startup failure. Do not proceed to the branch switch or task initialization while the validation worktree remains uncleared. Preserve any original validation failure alongside the cleanup failure.

Provide actionable, narrowly scoped recovery instructions. If an exact local path is necessary for safe recovery, it may appear in the cleanup-error output, but must not enter committed audit evidence. Update the previous “never printed” wording to describe this limited exception accurately.

Do not automatically rewind refs or disturb another worktree.

## Regression tests

Demonstrate the failures before fixing them, then verify the repaired behavior using isolated fixtures.

Cover at least:

1. Cleanup fallback with an unrelated prunable worktree present. Its registration and metadata must remain unchanged.
2. Successful validation followed by a removal failure. Startup must fail before switching branches or writing task records.
3. Failed validation or a failing checkout hook combined with failed cleanup. Both failures must remain diagnosable.
4. Normal successful cleanup, confirming that both the temporary directory and its registration are gone.
5. Existing startup, resume and recovery behavior remains intact.

The first test must actually exercise the fallback; the current tests only prove that unrelated worktrees survive when normal removal succeeds.

Use deterministic fault injection where necessary for removal errors. Clearly distinguish simulated errors from real Windows file-lock testing. Never use my real worktrees or installed plugin as test fixtures.

## Audit, verification and delivery

- Record this exact request, follow-up boundaries, agent dispatches and resumptions, findings, decisions, test evidence and review results using the existing audit protocol.
- Preserve earlier plans, evidence and snapshots. Append corrections rather than rewriting history.
- Refresh the audit reports after the work completes. Keep missing telemetry unavailable and retain provisional coverage warnings.
- Correct the PR description and affected documentation, including the inaccurate “always removed” claim.
- Use one verification runner per stable snapshot. Run relevant scoped checks during repairs and the required checks before delivery; reuse valid evidence where appropriate.
- Commit the focused changes, push the existing feature branch without force, and update PR #5.
- Wait for both required Linux and Windows checks to pass on the final pushed head. Resolve failures within scope.
- Do not merge the PR or replace my installed plugin.

Finish with the fixes, regression-test results, independent review outcome, audit location, final commit, CI results and any remaining limitations.
