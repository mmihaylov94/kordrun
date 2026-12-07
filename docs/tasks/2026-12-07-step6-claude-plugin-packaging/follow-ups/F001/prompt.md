/kordrun:follow-up docs/tasks/2026-12-07-step6-claude-plugin-packaging

Fix the Linux installer race on Kordrun PR #11 in the existing step 6 task and feature branch. Reuse the task context and preserve the earlier audit records.

In `scripts/plugin-package.mjs`, `installPlugin` checks that `skills/kordrun` is absent before staging the verified artifact. If another process creates an empty directory at that path during staging, the final rename can replace it on Linux. The review reproduced this in WSL using the existing `beforeCopy` test seam. The installer reported success, replaced the original inode, and changed the directory mode from `0700` to `0755`.

Make the final publication atomically refuse an existing destination, including one created immediately before publication. A second existence check followed by a plain rename leaves the race open. Report the collision clearly and preserve the existing directory, its contents, and its permissions. Preserve staged artifact verification, first-install behavior, identical reinstall behavior, and the existing Windows guarantees.

Add a deterministic Linux regression test that fails on the current PR head. Create an empty destination after the installer’s initial check and verify that the install refuses the collision, preserves the original inode and mode, and leaves the directory empty. Exercise the final publication boundary so the test also catches a fix that only narrows the race window. Run the focused packaging and installer tests.

Append the reproduction, fix, regression results, and any change to the tested artifact identity to the existing step 6 audit. Refresh the PR description with the fix and verification evidence. Commit and push to the existing branch, then wait for both required Linux and Windows checks to pass on the final PR head. Report the head SHA and CI links, and leave PR #11 open for review.
