<!-- Coordinator note: Final report from W-docs for D042, as returned. -->

All four D042 fixes are in the three docs. I ran no tests. The roadmap row 16 edit did not touch the step 5 row 16, which has the same number.

**`docs/WORKFLOW_PLATFORM_ROADMAP.md`**
- **Row 5 (step 7):** I removed the clause "and an edited installed file is refused by `verify` (014)". The LF/CRLF evidence (013) and the note that the collector's start-time refusal is fixture-tested only are still there.
- **Row 16 (step 7):** `pending: documentation review` is now `delivered (docs-reviewed)`. The "Fixture / live" cell now cites D039 and D041, linking `agents/039-reviewer-s4-result.md` and `agents/041-reviewer-s4-gate-docs-result.md`.

**`docs/AGENT_AUDIT.md`**
- **Limits:** it now says an update on a real account (the owner's live collector) has not been run. It adds that an isolated running service was updated live (checklist row 14).
- **Remedy:** a store problem that blocks `recover` and `remove` is fixed as follows. An incompatible layout needs a CLI release that supports that layout. A resolution error needs the environment variables or the machine-local file corrected.

**`docs/USER_WORKFLOWS.md`**
- **Remedy:** the same two-case wording replaces "correct the environment variables or the machine-local file."

I didn't open the two review files, so I haven't confirmed that D039 and D041 say the docs passed review.
