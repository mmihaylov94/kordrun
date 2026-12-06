# F001 verification round 2 (final snapshot 85c12e17, after review repair round 2)

**Result: exit 0.** 1080 tests, 1061 pass, 0 fail, 19 skipped (existing platform skips). About 910 s, from
09:42:59Z to 09:58:12Z. Log: [012-full-check.log](012-full-check.log).

## Run

- **Runner:** the coordinator, the only check runner. No other agent was active.
- **Command:** `npm run check` from the repository root.
- **Environment:** Windows 11, Git Bash, Node v26.13.1.
- **Content:**
  - Before: fingerprint 85c12e1704515cb7acee85ae9fe8b012f41388817e9ca62a9439518482a4a8be
    ([011-content.json](011-content.json)).
  - After: `fingerprint --compare` reported the content unchanged.

## What changed since 3c7715b3

Three report strings in `tools/workflow/audit-report.mjs` (n1, D-40). No behavior change.

## Notes

- **Coverage:** fixture tests only. No live Claude session ran the changed recorder or report paths.
- **Not part of the fingerprint:** the task audit directory, which is excluded from the manifest.
- **Limitations:** Linux was not run locally. The hosted Linux and Windows checks belong to the pull request.
