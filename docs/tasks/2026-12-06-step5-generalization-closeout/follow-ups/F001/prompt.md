/kordrun:follow-up docs/tasks/2026-12-06-step5-generalization-closeout

Continue [Kordrun PR #10](https://github.com/mmihaylov94/kordrun/pull/10) on its existing branch. Keep this repair in the existing step 5 task and append the next numbered follow-up. This message includes the command and complete request. Start directly.

**Fix the lock takeover bug.** I reproduced it in a disposable checkout shared by Windows and WSL. A live WSL process acquired the task lock. Windows reported the same hostname, but its process check returned `ESRCH` for the WSL PID. Kordrun treated the lock as stale and let the Windows writer enter while WSL was still holding it. See `staleReason` in `tools/workflow/task-record.mjs`.

Use process liveness to reclaim a lock only when the caller can establish that it can check the owner’s process. A hostname match alone is insufficient. If ownership is uncertain, return `task-locked` with a safe recovery instruction. Preserve recovery for a demonstrably dead owner and document how to handle older or malformed lock records. A timeout alone must not let a second writer enter while the first may still be active.

**Redact lock diagnostics.** Cover both a held lock and an invalid lock file. In a linked worktree, the Git directory can be outside the checkout, so scrubbing the checkout root misses it. Use a safe label such as `<git-dir>/kordrun/locks/<name>.lock`. Verify that neither the absolute checkout path nor the shared Git directory appears in the CLI output or recorded diagnostic evidence.

**Verify and deliver in this run.**

- Reproduce the race before fixing it. Add a deterministic regression for a held lock with the same hostname and a PID the caller cannot see. Confirm the second writer is refused, the first keeps ownership, and the audit remains valid. Cover confirmed dead-owner recovery and linked-worktree path redaction. Repeat the real Windows/WSL probe in a disposable checkout if available, and distinguish that evidence from fixtures.
- Run scoped tests during the repair, then the full required checks on stable content. Have the change independently reviewed and resolve findings in this follow-up.
- Append the reproduction, decisions, regression evidence, refreshed telemetry report and numbered outcome to the step 5 audit. Update PR #10’s description with the fix, actual validation and latest outcome link. Preserve the earlier audit.
- Push to the existing PR branch without force. Verify that both required Linux and Windows CI checks pass on the final commit, then recheck the head before marking the PR ready. Leave the merge for me. Keep Dayflow PR #21 and the installed plugin and collector outside this repair.

Finish with the PR link, final commit, regression results, final CI status and audit link.
