# F001 docs after repair round 2 (D042, W-docs, APPLY)

Repair round 2 changed the journal behaviour again. Sources: agents/040-impl-runtime-repair2-result.md and
decisions/004-rereview-dispositions.md. Check every statement against tools/workflow/audit-sync.mjs. Update
docs/AUDIT_BACKEND.md only:
- N1, rejections: only a 409 or 422 (refused content) moves the batch to `sync/<task-id>/rejected/` and releases its
  journal entries. Any other 4xx (for example 401, 403, 404, 405 or 413) keeps the batch in the outbox with its
  journal entries and pauses automatic sync with the error code. Status and sync output show `rejected.retained: true`,
  and verify stays incomplete. After the cause is fixed (for example the credential), an explicit `runtime sync`
  sends the same batch again.
- N2, the lock: any `journal.lock` older than 30 s is taken over, whatever process or boot left it. Every wait on the
  lock gives up after 5 s. A sync scan stops at the first busy lock, and the sync reports `journal_busy: true`. If
  nothing else is left to send, it reports `status: pending` with `reason: journal-busy`.
- N3, pauses: during a pause after a content refusal, automatic sync keeps scanning. The refused path and hash pairs
  count as already known, so the bad bytes are not journaled again, but files agents write directly still are.
  Remove any text saying the pause skips scanning. An explicit sync scans without those pairs: a repaired file is
  uploaded, and an unchanged bad file is sent again and refused again.
- m1: only entries that fail to parse or fail the consistency check move to `set-aside/`. A temporary read error
  leaves the entry in place; if it is first in line, the sync reports `status: pending` with `reason:
  journal-read-failed` and retries later.
Make the smallest edits that keep the document accurate, and do not claim live acceptance. Report the exact changes.
