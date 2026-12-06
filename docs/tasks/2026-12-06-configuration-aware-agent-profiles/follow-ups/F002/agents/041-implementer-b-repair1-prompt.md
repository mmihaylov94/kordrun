Resume as W-impl-b for F002 repair round 1. You own `plugin/docs/AUDIT.md` for this round; do not edit code or tests.

Changed facts (agents/039-reviewer-f002-result.md f2; decision D-48): the reviewer accepted your stated limitation but
it is not in the docs. In the report paragraph of `plugin/docs/AUDIT.md` (about :314-325), after the sentence on
task-wide activation counting, add one sentence stating the limit: in a follow-up export the rows are windowed, so an
activation outside the window that has no local raw events (for example from another clone or machine) cannot be
counted, and the dispatch may then stay attributable. Keep the existing wording otherwise; make no live claim.

Return the exact added sentence with `file:line`. No checks are needed for a docs-only edit.
