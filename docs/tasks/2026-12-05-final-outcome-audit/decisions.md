# Decisions

- No clarification was needed. This is direct Codex work, not an invoked Claude agent workflow. No worker calls, independent review or token measurements are invented.
- Add an outcome record using existing evidence hashing and numbered files. Corrections append; task and follow-up scopes number separately. Reports are authored by the coordinator, not captured from a transcript.
- The workflow and commit instructions require the report. The advisory recorder validates supplied reports, but does not prohibit legacy delivery records lacking an outcome or certify prose completeness. Historical tasks remain readable without backfill.
- Saving an outcome cannot clear pending gates, finish a follow-up or confer CI readiness. Generated status distinguishes these observations.
- The final chat links the saved report; later observed commit/PR/CI facts remain separately identified in chat and the PR, avoiding self-referential closure commits.
- PR #5 was reviewed separately and squash-merged before this feature. Package publication, collector changes and Dayflow migration remain outside scope.
