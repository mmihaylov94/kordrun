# F001 evidence 003: coordinator observation before the review (withheld from the reviewer)

Written after reading the D024 diff and before D026 returned. It was not given to the reviewer, so that the
review stays independent. It is compared with the review findings in decisions.md D-08.

- `ownedAdminEntry` (project-context.mjs) has a listing-path fallback, used when `<worktree>/.git` is missing
  but our path is still registered. If no candidate proves ownership and `.git/worktrees` holds exactly one
  entry, it returns that entry as `{ entry, proven: false }`. That entry may belong to an unrelated worktree.
  `cleanUpValidation` never deletes it, so Issue 1 holds. But the leftover check `exists(admin.entry)` would
  then report the unrelated entry as "administrative entry (ownership not proven; not removed)". That gives
  a cleanup failure even when nothing of ours remains, and the recovery text names the unrelated entry. Only
  the printed gitdir check stands between the user and deleting it. Suggested correction: return an
  unproven entry only when it came from our own `.git` marker, otherwise `null`.
- Not a safety issue: when ownership cannot be checked (rev-parse fails), the cleanup is reported as failed,
  even if `git worktree remove --force` succeeded. This is conservative and acceptable.
