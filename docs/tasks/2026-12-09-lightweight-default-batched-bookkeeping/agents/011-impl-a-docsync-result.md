The D011 doc reconciliation is done, docs only. `npm run validate` passed. I took every `verify run` and `ci wait` detail from `verify-run.mjs`, `ci-wait.mjs`, `process-runner.mjs` and the runtime help text, which lists both commands.

**What changed:**

- **`plugin/docs/WORKFLOW.md`**, section "verify run and ci wait", rewritten:
  - **`verify run` behaviour:** the per-command time limit (`expected_minutes` x3, otherwise `--timeout-minutes`, default 60, at most 1440) and the process-tree kill with `timed_out: true`.
  - **Withheld streams:** a withheld stream's file holds only `<withheld: leak check>` and its entry has `withheld: true`.
  - **Shell labels:** `pwsh`, `powershell.exe`, `bash.exe` or `/bin/sh`, never a path.
  - **Output:** the `kordrun-verification-run` JSON fields and the four statuses: `recorded`, `resumed` (with the full identity it resumes on), `already-verified` (also returned with `--rerun`) and `changed-during-run` (writes the after-content file, never passes, exit 1).
  - **`verify run` exits:** exit codes 0, 1 and 2 (including `usage.v2-only`). Exit 3 codes are `config-changed-unresolved`, `failed-evidence-exists` and `shell-unavailable`.
  - **`ci wait` options:** defaults and limits, the gates-file keys, and that unchanged polls are noted as `same_as`. Intermediate polls skip the verification check; a head recheck plus a full evaluation make the final decision.
  - **`ci wait` outcomes:** `ci-terminal`, `head-drift`, `pr-state`, `ci-failed`, `unverified`, `timeout`, `observation-failed`, `local-commit`, `invalid-bundle` and `precondition`, plus `pending` with `--once`.
  - **`ci wait` output and exits:** the `kordrun-ci-wait` JSON fields; exit codes 0 to 3, with exit 3 covering `config-changed-unresolved`, `head-unavailable`, `base-branch-unknown` and `gh-unavailable`. Ready is marked only on `ready: true` from `--once`.
- **J2 (same `--context` file):** the two-step device flow now says both calls must pass the same `--context` file with tool versions. Otherwise the route reports `tools-unrecorded` and runs the commands again. This is stated in WORKFLOW.md, AUDIT.md, USER_WORKFLOWS.md and the roadmap note.
- **J1 (lock outside git):** AUDIT.md now says record writes take the task lock inside a git checkout, which is always the case through the runtime and the recorder CLI. Only a direct `recordTask` call on a directory outside any git repository writes without the lock, as before.
- **J5 (Windows withholding):** documented as a limitation in WORKFLOW.md, AUDIT.md, USER_WORKFLOWS.md and the roadmap note. On Windows, any drive path left after scrubbing withholds the whole stream; the exit status is still recorded, and the pilot must show how often this happens.
- **AUDIT.md schema 3 paragraph:** the exact `execution` fields and stream entry fields. Evidence counts as schema 3 only when it has an `execution` section, and `evidence.output-tampered` is named. It also covers the `wait.json` fields; a missing `wait.json` marks an interrupted wait, and a rerun starts a new evidence number.
- **`docs/USER_WORKFLOWS.md`:** the `verify run` and `ci wait` bullets now carry the same statuses, exit 3 codes, outcomes, the `--context` condition and the Windows limitation.

README.md, AGENTS.md, CLAUDE.md, CONFIG_LOADER.md, WORKFLOW_CONFIG_CONTRACT.md, FOLLOW_UP.md, `plugin/README.md` and the four skills already matched B's implementation at their level of detail, so I left them unchanged in this pass.

Files edited in this pass:
- c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md
- c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md
