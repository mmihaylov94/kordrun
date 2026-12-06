I added the limitation sentence to the report paragraph in `plugin/docs/AUDIT.md`. It sits right after the sentence on task-wide activation counting, which ends "…follow the export window." Nothing else in the paragraph changed, and as agreed I ran no checks for this docs-only edit.

The added sentence, at `plugin/docs/AUDIT.md:319-321`:

> In a follow-up export the rows are windowed, so an activation outside the window that has no local raw events (for example from another clone or machine) cannot be counted, and the dispatch may then stay attributable.

It begins at the end of line 319, and the next sentence ("A dispatch with no lifecycle evidence stays attributable…") now starts on line 322.
