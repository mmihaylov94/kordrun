# Evidence 014: hosted CI on the first PR head, Linux failure and diagnosis

- PR #13 (draft), head c771e4b6500bcbef9ea1d31d70752a065955db11. Workflow run 48129395074.
  - Workflow tooling checks (Windows): pass, 10m21s.
  - Workflow tooling checks (Linux): fail, 3m38s; `# fail 3`.
  - Saved observations and the evaluator decision (`blocked`, check-failing; required set from the ruleset: both
    checks, provider 15368): `evidence/ci/001/`.
- The three Linux failures, all in `tests/kordrun-permissions.test.mjs`:
  - "repair 4: a non-Kordrun error before the settings rename is permissions-write-failed …" (`afterPending: no
    <settings path>`, line 957),
  - "repair round 2: afterPending failure plus a failing record restore …" and the beforeRename variant
    (`apply: no <settings path>`, line 1139).
- Reproduced in WSL2 with Node 22.23.5. A temporary debug copy of the test (deleted afterwards) printed every output
  line containing the forbidden paths: the only one is the JSON detail `"target": "<settings path>"`
  (`result.details.permissions.target`), shown by every permissions command by design. The refusal messages and the
  `next` lines contain no path; no home or temporary-root path appears.
- Why Windows passed: JSON output escapes backslashes, so `run.text.includes('C:\…')` is always false on Windows; the
  assertion was not effective there. Classification: test defect in the step 8 tests (too broad on POSIX, ineffective
  on Windows), not a product leak. Missed locally because the local full checks ran on Windows only and the WSL live
  runs did not run the test suite.
- Repair: D025 (test-writer) narrows the check to everything except the intended target field and tests both raw and
  JSON-escaped forms, so it is effective on both platforms.
