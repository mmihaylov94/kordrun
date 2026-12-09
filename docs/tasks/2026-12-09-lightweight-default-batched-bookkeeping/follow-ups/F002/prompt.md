/kordrun:follow-up Fix the verification evidence publication race on PR #16. Continue on the existing branch and keep this follow-up focused on the race.

After the final command, `verifyRunMain` clears the active state before writing the final verification evidence. I paused the original process in that gap and started a second process with the same task and snapshot. The second returned `resumed` and wrote the evidence. The first then exited with `EEXIST`, even though the command passed and ran exactly once.

Keep the original run’s claim active through evidence publication. Coordinate the completion transition with admission so a retry sees either an active owner or committed evidence. Preserve recovery when the owner genuinely exits before publishing. Keep command execution outside the lock.

Add a deterministic two-process regression at the publication boundary. While the first is paused, the retry should return `run-in-progress`. The first should then publish successfully, and the next retry should return `already-verified`. Assert one command execution and one final evidence record. Rerun the focused verification regressions, including interrupted-run recovery.

Append the reproduction, fix, and test evidence to the existing audit. Update PR #16’s description and confirm both required Linux and Windows checks pass on the final head. The existing Dayflow pilot evidence can stand. Leave the PR open for review.
