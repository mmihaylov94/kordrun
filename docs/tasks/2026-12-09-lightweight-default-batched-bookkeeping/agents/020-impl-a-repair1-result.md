The repair round 1 doc corrections are applied, and `npm run validate` passed. B's repair is not in the code yet: there is no `run-in-progress` or `gh-parameter-invalid` in `verify-run.mjs` or `ci-wait.mjs`. So the four new behaviours are written from decisions/003 and the D020 brief, and someone needs to compare them with the code once B finishes.

**Drafter patches** (agents/016), applied as written:
1. **WORKFLOW.md:**
   - Intermediate polls now carry the pending reason `verification-not-checked` and the output has `verification_checked: false`; with `--once`, or once CI is terminal, a full evaluation decides.
   - The output list gains `verification_checked`, plus `code`, `message` and `details` for a `precondition` outcome.
2. **USER_WORKFLOWS.md, `ci wait` bullet:** the same note about intermediate polls and `verification-not-checked`.
3. **USER_WORKFLOWS.md:** the typo `C:Program Files` is now `C:\Program Files`.

**m7 (WORKFLOW.md Routes, AUDIT.md Route):** any `prompts/NNN.md` saved by the runtime, initial or resumed, is valid evidence for a default route.

**m8:**
- Scrubbing turns the user name into `<user>` as a whole word, so on hosted GitHub runners every word `runner` changes. It also redacts the value of any environment variable whose name contains KEY, TOKEN, SECRET or PASSWORD (6 or more characters) wherever it appears. This is stated in WORKFLOW.md, AUDIT.md and USER_WORKFLOWS.md.
- `ci wait` saves `gh` output unscrubbed, as the manual protocol did, so check-run text can contain runner paths. Same three files.

**B's repair behaviours:**
- **`run-in-progress` (exit 3)** (WORKFLOW.md, USER_WORKFLOWS.md, AUDIT.md):
  - `state.json` records the active child PID while a command runs, and a retry while that process is alive runs nothing.
  - SIGINT, SIGTERM, SIGHUP or exit kills the command's process tree.
  - A hard kill (SIGKILL, or closing the console on Windows) can leave an orphan running until it ends.
- **`gh-parameter-invalid` (exit 3)** (WORKFLOW.md, USER_WORKFLOWS.md):
  - The repository slug or base branch fails the `gh` parameter checks, for example a `.` or `..` segment.
  - It is checked before polling, and `wait.json` is written if an evidence directory was allocated.
- **`--once`:** a failed PR or run read gives `observation-failed` (WORKFLOW.md, USER_WORKFLOWS.md).
- **`abandoned_runs`:** lists only the runs this call abandoned; earlier ones stay discoverable on disk (WORKFLOW.md, USER_WORKFLOWS.md).

Files edited:
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
