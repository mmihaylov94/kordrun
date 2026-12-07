D041, W-docs (resumed): follow-up F001 changed the task write lock's takeover rule and diagnostics. Update the documentation to the delivered behaviour, in APPLY mode.

Parent task: docs/tasks/2026-12-06-step5-generalization-closeout. Round: follow-ups/F001. Read these first:
- follow-ups/F001/plan.md and decisions.md (F-D1 to F-D4)
- follow-ups/F001/agents/038-implementer-a-lock-result.md (exact behaviour and message templates)
- the code itself: `tools/workflow/task-record.mjs`, from `taskWriteLockPath` to `withTaskLock`

Delivered behaviour, in short (verify it against the code):
- Lock schema 2 records `process_space`:
  - linux: host, boot ID and PID namespace;
  - win32 and darwin: host and boot instant, with 120 s tolerance;
  - otherwise unidentifiable.
- A held lock is taken over only when the caller is in the same process space and `process.kill(pid, 0)` gives ESRCH.
  The stale note says "checked in the same process space".
- There is no age or timeout takeover (the 10-minute rule is gone).
- These all exit 3 `task-locked` with nothing changed and a manual recovery instruction: older (schema 1), malformed
  or partly written locks; a foreign process space (another OS, WSL distribution, container, machine or boot); an
  unidentifiable own space; an uncertain process check; and an invalid lock file (non-regular, a link, too big or
  unreadable).
- The recovery: remove `<git-dir>/kordrun/locks/<name>.lock` only when sure that no Kordrun command is running on the
  task in any environment that shares the checkout, then retry.
- Messages never print a host name, the checkout root or the git directory, linked worktrees included. Other
  filesystem errors on the lock show `<git-dir>`.
- R3-1 (content computed before the lock) is unchanged and stays a known limit.

Files you own; edit only these:
1. `docs/WORKFLOW_CONFIG_CONTRACT.md` §15, the "Task write lock" bullet (line ~381):
   - Replace the stale rule with the process-space rule, no timeout, and uncertain means `task-locked`.
   - Explain how older and malformed lock records are handled and the safe manual recovery.
   - Say that diagnostics carry the label only.
   - Remove the WSL host-name and linked-worktree known limits, which this round fixes. Keep R3-1 as a known limit.
2. `docs/WORKFLOW_PLATFORM_ROADMAP.md`, the "Known limits (closeout)" paragraph (line ~73): the same delta. Add a short
   note that follow-up F001 fixed them, linking `docs/tasks/2026-12-06-step5-generalization-closeout/follow-ups/F001/`.
3. `plugin/docs/WORKFLOW.md` (lines ~139-143): the stale-lock wording, and what to do on `task-locked`.
4. `plugin/docs/AUDIT.md` (lines ~168-169): the stale rule.
5. `plugin/skills/task/SKILL.md`, `plugin/skills/bug/SKILL.md` and `plugin/skills/follow-up/SKILL.md`, the exit 3
   sentence. Add a minimal clause: never remove the lock yourself; when the message says ownership cannot be checked,
   show it to the user and let the user confirm and remove the lock. Keep each skill's wording otherwise identical.
6. `docs/workflow-config/VALIDATION_CASES.md`: update OV-24, and add OV-25 to OV-27 after OV-24, matching W-tests'
   test names. Read `tests/override-runtime.test.mjs` for the current titles; W-tests may still be finishing it, so
   use what is there and report any mismatch.
7. Search README.md, docs/USER_WORKFLOWS.md and docs/CONFIG_LOADER.md for the stale-lock rule; update only if it
   is described there.

Do not edit code, tests or the task audit. Do not claim CI or checks that you have not seen.

Report: the exact diff per file, and anything in the code that contradicts this summary.
