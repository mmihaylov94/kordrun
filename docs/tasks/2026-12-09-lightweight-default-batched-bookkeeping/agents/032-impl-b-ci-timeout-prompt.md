# D032: implementer B, Windows CI job timeout (resume)

Read evidence/008-ci-windows-timeout.md in this task directory.
- Linux now passes on head `5c6393a`.
- The Windows job was cancelled at its `timeout-minutes: 15` limit after 15 min 12 s, with no failing test.
- Recent Windows durations: 13m46s, 14m11s, 14m00s, then the timeout.

## Decision (coordinator)
Raise the job timeout in `.github/workflows/workflow-tools.yml` from 15 to 30 minutes. That gives about 2x headroom
over the current Windows time; Linux runs in about 4 minutes. Change nothing else: not the job names, the matrix, the
triggers, the steps or the suites. Splitting or speeding up the suite is out of scope; mention it as a follow-up if you
see an easy win.

## Do
- Owned file: `.github/workflows/workflow-tools.yml`, one line. Update the comment next to it if one explains the
  limit.
- Confirm that nothing else reads the real workflow's timeout:
  - tests/ci-inventory.test.mjs uses verbatim fixture copies;
  - tools/workflow/validate.mjs only checks that the file exists.
- Run:
  - `node --test tests/ci-inventory.test.mjs`
  - `node tools/workflow/validate.mjs` (or `npm run validate`)
- Report the commands and results. Do not commit or push.

## Return
The diff, the check results, and any other place that names the 15-minute limit outside docs/tasks.
