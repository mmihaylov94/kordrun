# Final outcome reports

Every task, bug and numbered follow-up must preserve a concise final report before returning a
completed, blocked or cancelled outcome to the user. This is a workflow/commit gate, not automatic
transcript capture. The recorder verifies the report's path, scope, numbering and integrity; it
cannot establish whether its prose is complete or true. Independent review and delivery gates remain.

## Save and record

Join or honestly reconcile active workers first. Save the report exactly once as UTF-8:

- Initial task: `outcomes/001.md` inside the task directory.
- Follow-up: `follow-ups/F001/outcomes/001.md` inside the original task directory.
- Later corrections: the next unused three-digit name in the same scope, such as `outcomes/002.md`.

Use exclusive creation; never overwrite a prior report. Link the earlier report when correcting it.
Task and follow-up numbering are independent. After a follow-up starts, new outcomes belong to the
latest round, including later publication observations for that round. Older rounds stay unchanged.

Save this event in the ignored scratch directory and pass it to runtime record:

```json
{
  "type": "outcome",
  "follow_up_id": null,
  "outcome": "completed",
  "evidence_path": "outcomes/001.md"
}
```

For a follow-up use its actual ID and path, for example `"follow_up_id": "F001"` and
`"evidence_path": "follow-ups/F001/outcomes/001.md"`. Outcomes are `completed`, `blocked` or
`cancelled`. The recorder timestamps the event and hashes the report with the existing portable
UTF-8/LF algorithm. It rejects empty reports, missing/unsafe evidence, wrong scopes, reused numbers
and outcomes while workers are active. Generated status links the latest report for the current scope.

This event does not close a follow-up, change delivery/readiness or clear remaining gates. For a
follow-up, record finish separately and use this same report as its evidence; do not duplicate it
into another closure file. Include the follow-up dispositions and repair count in that report.

## Report content

Write for the user, with short paragraphs or a small list. Include:

- Result and delivered changes, or where work stopped.
- Verification actually performed, results, reuse evidence and tests not run.
- Review findings and their disposition; distinguish self-review from independent review.
- Unresolved issues, limitations, pending manual/CI gates and the next action.
- Relevant plan, decisions, checks, review and audit links; commit/PR links only when observed.
- Snapshot boundary: what was known when this report was saved and what may happen afterward.

Preserve the authored report, not a later summary reconstructed from memory. Do not copy secrets,
raw transcripts, environment dumps or machine-local recovery paths into the committed report.
If interrupted before recording, report the gap; never fabricate the missing output or its time.

## Publication without a commit loop

Save and record the report before the delivery commit, including explicit pending publication/CI
items where applicable. The commit skill checks that this report covers the final content. If repairs
change the result, append another numbered report and re-check the affected work. Keep referenced
reports immutable, and link rather than duplicate worker outputs.

The final chat response links to the saved report and states later observed commit/PR/CI results
separately. Those later observations live in the PR body and chat unless a subsequent substantive
audit update saves them. Do not claim that a committed report contains its own commit hash, future
CI results or the exact final chat transcript. Do not create another commit merely to record the
preceding audit commit's checks. Completed means the reported work finished, not that CI passed
or a PR was accepted or merged.

Historical tasks remain readable without outcomes and show "not recorded". Do not backfill them.
On the next continuation, save the new round's outcome using this protocol. Older installed recorders
do not recognize the additive outcome event; use the updated plugin to record or read it.

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

For projects with config version 3 `audit.storage` central, numbered outcome reports (`outcomes/NNN.md`,
`follow-ups/Fnnn/outcomes/NNN.md`) and their hashed outcome records live in the machine-local sync store under `audit_dir`
and are uploaded by `runtime sync`. The optional summary `<tasks.root>/<task-id>.md` (written after each outcome record when
`audit.summary` is true, or by `runtime summary <task-dir> --write`) is the only repository file of such a task.
<!-- /kordrun:central-audit -->
