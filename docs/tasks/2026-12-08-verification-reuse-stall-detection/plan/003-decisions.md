# Decisions 003 — coordinator choices (not user answers)

| ID | Decision | Reason |
| --- | --- | --- |
| C1 | Work in the linked worktree `../kordrun-verification` instead of the main checkout. | The main checkout is on the merged step 8 branch with untracked step 8 CI evidence (`evidence/ci/003/`); `runtime start` refused the dirty tree ("use a separate worktree; nothing was stashed"). That evidence is left untouched for the owner. |
| C2 | Emulator retry limit default 2 retries, configurable 0–3 (draft Q4). | The request asks for bounded retries; the planner's recommendation is conventional and the value is configurable. |
| C3 | Dayflow comparison from a self-contained fixture plus read-only citation of committed Dayflow evidence; no live Dayflow Gradle or device run (draft Q5). | The request asks for "a Dayflow-shaped fixture" compared "with the recorded slower runs"; a live run would need a Dayflow config change, which is outside this repository and was not requested. |
| C4 | This task's own audit does not use the new `progress`/`progress-state` record types. | The installed runtime (0.2.0-dev, recorded in task.json) rejects unknown record types; installing the new build mid-task is not authorized. Progress for this task is reported in checkpoints and the outcome. |
| C5 | Turn-limit partial of D001 resumed with an explicit evidence-reading budget (D002). | Same worker, preserved partial; the protocol requires resume, not a replacement. |
