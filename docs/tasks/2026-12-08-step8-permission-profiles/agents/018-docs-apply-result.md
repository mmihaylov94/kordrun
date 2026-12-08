# D018 result: W-docs APPLY (kordrun:docs-updater, resumed)

Received 2026-12-08 (15 tool uses). Summary of the worker's report.

Applied in the six assigned files only; every edit succeeded. The worker re-read no file after editing and ran no test.
- docs/USER_WORKFLOWS.md: new "Permission profile" subsection under "Packaged command line". It covers the contents,
  copyable commands, what apply and remove keep (including the re-add sentence) and repeatability. The troubleshooting
  table includes the D018 additions (`number-not-preserved`, `permissions-write-failed`, `permissions-io-failed`,
  `permissions-record-misplaced`, `permissions-dir-kept`, and the corrected `managed-unreadable` and
  `settings-not-default`). "When Claude can still ask" is documented, not observed, and includes the `claude -p` note.
  No live claims.
- docs/WORKFLOW_PLATFORM_ROADMAP.md: Updated 2026-12-08; neutral step 8 status; "Next" moved to step 9. A step 8
  Progress paragraph and a 13-row checklist: rows 8, 9 and 10 pending; row 11
  `pending: not exercised in step 8 (telemetry message text: follow-up FU-1)`; rows 12 and 13 pending; row 4 also
  names `permissions-write-failed`. The F-03 row has a step 8 status and is not closed.
- README.md, AGENTS.md, CLAUDE.md: step 8 "fixture-tested; live acceptance is recorded in the roadmap step 8
  checklist". README drops step 8 from its not-delivered list.
- docs/WORKFLOW_CONFIG_CONTRACT.md: the section 7 note and the section 12 row describe the static, user-level profile,
  independent of `commands` and applied only by `kordrun permissions apply`.

Worker notes:
- It applied its own D011 text from its conversation (it did not open the saved draft file).
- It did not document `config-home-relative` beyond the `settings-not-default` note.
- It inferred the checklist test-file mapping from file names.

Coordinator check: `config-home-relative` is already documented at USER_WORKFLOWS.md line 34. The `kordrun remove`
warnings are covered in `tests/kordrun-permissions.test.mjs` (D014, D017). Documentation review of the final snapshot
remains checklist row 12.
