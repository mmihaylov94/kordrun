# D016: W-impl repair round 2 (re-check D015 findings)

Read agents/015-reviewer-recheck-result.md. The S2 full check was stopped unfinished by the coordinator; S3 replaces it.
Fix both findings in your owned files only; W-tests writes tests in parallel against these exact names:

1. `restoreRecord` returns whether the restore succeeded. When an apply or remove fails before the rename and the
   restore also fails, the refusal stays `permissions-write-failed` but its message says the settings file was not
   changed and the permissions record may still be pending, and `next` includes `kordrun permissions status`. When the
   restore succeeds, keep today's message. For errors that are not during a write (status, preview or reading the
   target), use reason `permissions-io-failed` instead of `permissions-write-failed`, same shape (error code only,
   exit 1, `next: kordrun permissions preview` or `status` as fits). Never include paths or error text.
2. In `kordrun remove`, before trying to remove an empty `<home>/permissions/`, call `cleanStaleTemporaries` on it
   with the same 10-minute rule. If the directory still cannot be removed (not empty), add warning
   `permissions-dir-kept` with no path in the message (`next`: inspect `<kordrun-home>/permissions` written literally).

Scoped checks only (`node --check`, targeted permissions tests; W-tests may be mid-edit). Report fixes with file:line.
