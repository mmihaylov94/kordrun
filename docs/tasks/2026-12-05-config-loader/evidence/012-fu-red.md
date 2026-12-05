# Follow-up RED evidence (regressions before the fixes)

- Runner: test writer D021 (designated sole runner); raw output [012-fu-red.log](012-fu-red.log), copied verbatim
  from the ignored scratch `.kordrun/fu-red.log` by the coordinator. Redaction (reason: local account path in a
  public repository): stack-trace prefixes `file:///C:/Users/<account>/Programming/kordrun/` are replaced by
  `file:///<repo>/`; nothing else is changed. The same redaction applies to
  [013-fu-implementer-run.log](013-fu-implementer-run.log).
- Command: `node --test tests/config-loader.test.mjs`, cwd repository root, Windows 11, Node v26.13.1.
- Content: HEAD `cc45159`; `tools/workflow/config-loader.mjs` unchanged from HEAD (sha256 `5d92d879…bceb8`);
  `tests/config-loader.test.mjs` with the new FU tests (sha256 `f562cbc6…4f93`); `tests/config-fixtures.mjs`
  unchanged (sha256 `0494d102…7a72`). Hashes taken by the coordinator after the run with no intervening writes.
- Totals (from the log): tests 380, pass 365, **fail 13**, skipped 2, cancelled 0.
- Failing, as intended (each fails because the unfixed loader returns `ok:true` / lacks the new diagnostic or call):
  FU-AC-1, FU-AC-2, FU-AC-3, FU-AC-5 (ancestor), FU-AC-5 (suppression), FU-AC-8 (new), FU-AC-8 (every mode),
  FU-AC-9, FU-AC-11, FU F-4 ×3 (redaction sites), and the extended S-08 / S-10 real-git row
  (`base_ref origin/invalid.lock` accepted).
- Skipped (pre-existing tests, not FU): P-10 file symlink and F-4 symlink loop — `EPERM` on this host.
  No FU link test skipped (junctions were created).
- Locks passing before the fix are listed in the test writer's report
  [agents/021-test-writer-followup-result.md](../agents/021-test-writer-followup-result.md).
