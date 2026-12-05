I fixed review finding m1: `tools/workflow/task-record.mjs` had a literal U+FEFF character inside a regex, and it now uses the `\uFEFF` escape instead. The scoped tests pass.

**The change.** It is one edit on line 299 of `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`, in `resolutionEvidence`:
- Before: `.replace(/^<literal U+FEFF>/, '')`
- After: `.replace(/^\uFEFF/, '')`

The regex matches the same thing as before, so behaviour does not change. Nothing else was edited. I made the edit with a small script that refuses to run unless exactly one line has a literal U+FEFF and the expected pattern appears once on it. That script is `C:\Users\mmiha\AppData\Local\Temp\claude\s\803292449111\scratchpad\fix-bom.mjs`.

**Other owned files.** I scanned all five owned files for a literal U+FEFF after the fix. All are clean, and this line was the only one that had it:
- `tools/workflow/task-record.mjs`
- `tools/workflow/audit-report.mjs`
- `tools/workflow/agent-audit.mjs`
- `tools/workflow/fingerprint.mjs`
- `scripts/plugin-package.mjs`

**Result.** `node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs` ran 96 tests: 94 passed, 0 failed, and 2 were skipped. The skips are the same Windows-only ones as in the first round (executable bits and file symlinks). I did not run anything else.
