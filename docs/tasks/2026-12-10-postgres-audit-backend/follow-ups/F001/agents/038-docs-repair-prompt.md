# F001 docs after repair round 1 (D038, W-docs, APPLY)

The review repairs changed journal behavior. Sources: agents/036-impl-runtime-repair-result.md and
decisions/003-review-dispositions.md; check against tools/workflow/audit-sync.mjs. Update docs/AUDIT_BACKEND.md only:
- Journal order: a batch is the longest prefix of open entries in journal order. A record's cited evidence is
  journaled before the record. Replace "journal order" wording that implies something else.
- Permanent rejection: the refused batch, with its revision bytes, stays in sync/<task-id>/rejected/. Its journal
  entries are released. Automatic sync pauses for that task. Repair the file, then run `runtime sync` explicitly; the
  current bytes are journaled again. Fix the old "manual repair" text to match.
- Unreadable journal entries move to sync/<task-id>/set-aside/ and are counted as journal_set_aside in status, sync and
  verify output.
- The per-task journal.lock, with stale takeover.
- m4: the journal keeps one full copy per revision until it is acknowledged, so it grows during a long outage; leftover
  temporary files are removed by the scan.
- verify against a service without the request-keys route reports unavailable (exit 3, request-keys-unsupported).
Report the exact changes.
