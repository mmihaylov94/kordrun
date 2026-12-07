D042, W-reviewer (resumed): independent review of follow-up F001 (task write lock takeover and lock diagnostics). This review gates delivery.

Parent task: docs/tasks/2026-12-06-step5-generalization-closeout. Round: follow-ups/F001. Snapshot (content
fingerprint, task audit excluded): `2bb2856f07a448351fa5cc3bc6b775d69c1b4cd00efac79b0588876f60b5d827`; manifest at
follow-ups/F001/evidence/003-content.json. Base: PR head `8a2146f`. Review the uncommitted working-tree diff
(`git diff 8a2146f`).

Read these:
- follow-ups/F001/prompt.md (the owner's request and acceptance)
- plan.md, decisions.md (F-D1 to F-D4) and context.md
- evidence/001-reproduction.md (the bug, live) and evidence/002-live-probe-d038.md (the live probe of the fix)
- agents/038 (implementer), 040 (tests, with before-fix failures and 29/29 on Windows) and 041 (docs) results

Changed files:
- `tools/workflow/task-record.mjs` (lock section)
- `tests/override-runtime.test.mjs`
- `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md`, `docs/workflow-config/VALIDATION_CASES.md`
- `plugin/docs/WORKFLOW.md`, `plugin/docs/AUDIT.md`
- `plugin/skills/{task,bug,follow-up}/SKILL.md`

Check in particular:
1. Can any path still let a second writer enter while the first may be alive? Consider:
   - the takeover race between two contenders;
   - the rename-and-compare;
   - the re-create after a takeover;
   - EPERM and other errors;
   - PID reuse;
   - the 120 s `booted_at` tolerance on win32/darwin, and the `Date.now()`/`uptime` drift;
   - linux boot_id/pid_namespace when either is unreadable;
   - WSL1 vs WSL2;
   - a container sharing a host name;
   - schema 1 and malformed records.
2. Does dead-owner recovery still work in the same space, on Windows and on linux? The coordinator's live probe
   covered both; check the code agrees.
3. Redaction:
   - Can any lock diagnostic (held, uncertain, invalid file, other filesystem errors, the stale note, error properties)
     reach CLI output or recorded evidence with a host name, the checkout root or the git directory, linked worktrees
     included?
   - Are all CLI paths that can raise a lock error mapped to exit 3 `task-locked` or redacted? Check override, resume
     and any other caller of `withTaskLock`.
4. The tests:
   - Do they prove the reported race deterministically?
   - Would they fail on the old code (see 040's before-fix table)?
   - Are any assertions weak, platform-skipped without reason, or flaky (timing, random suffixes: remember RC-11)?
   - Note that the Linux branches have not yet run; the coordinator runs the full checks on Windows and WSL next.
5. Docs and skills:
   - Do they match the code?
   - Is the older or malformed lock handling documented?
   - Is the manual recovery safe?
   - Is R3-1 still stated as a known limit?
6. Scope: Dayflow, the installed plugin and the collector must be untouched, and R3-1 not reopened.

Read-only. Report findings with severity (merge blocker, should fix or minor), each with file:line evidence and a
concrete failure scenario, and state your verdict.
