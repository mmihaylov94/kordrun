# Plan

## Revision 1 — draft (D001, planner W-planner)

The full draft is the planner's verbatim report: [agents/001-planner-result.md](agents/001-planner-result.md)
(sections 1–11: goal, exclusions, decisions D-a…D-p, API, diagnostics, merge design, ownership, AC-1…AC-19,
validation-case mapping, verification and documentation plan; contradictions C-1…C-7; Q1).

## Revision 2 — finalized by reference (coordinator, after clarification)

Nothing material changed after the clarification, so the planner was not resumed (protocol step 3).
Revision 2 = revision 1 plus these settled points:

- Q1 answered (a): the docs owner edits only the schema `title` and root `$comment`; keywords, field set
  and both examples stay byte-identical; `provenance/` is not edited. See [clarifications](clarifications.md).
- D-n (case-insensitive branch refusal for main/master/default branch) is accepted as mirroring the
  current launcher behaviour (`tools/workflow/start-task.mjs:54,84-85`), not a new policy.
- Decisions D-a…D-p and contract-gap dispositions C-1…C-6 stand as drafted, subject to the critique.

Next: one independent critique (D002) of revision 2.

## Revision 3 — corrected after critique (D003, same planner W-planner, resumed)

Plan revision 3 is the planner's verbatim delta: [agents/003-planner-resume-result.md](agents/003-planner-resume-result.md),
applying every disposition in [reviews/001-plan-dispositions.md](reviews/001-plan-dispositions.md).
Its section 4 is the settled interface for parallel implementation and testing. Coordinator settlement of
its attention points (decision C-05):

- A-1 accepted: example (i) is normalised to the §8 format; docs record it as an implementation decision.
- A-2 accepted: D-05 fix text `create kordrun.config.json at the repository root`; listed as a deliberate deviation.
- A-3 accepted: case-only mismatches use `path.case-mismatch` / `differs only by case` (still an error).
- A-4 accepted: AC-20(a) substitution-back pin against provenance `extracted_sha256`.
- Ownership change: the two schema string edits (D-u) move from the docs updater to the **implementer**, so
  AC-20 can pass during the stable verification wave; the docs updater keeps all prose. Everything else as written.

This revision is final. Next: implementer and test writer in parallel (disjoint files).
