# D006 — implementer I1 (new) — runtime start/resume/bind/record, start-task split, project-context

Task: docs/tasks/2026-12-05-config-aware-startup (branch feat/2026-12-05-config-aware-startup).
Plan: agents/004-planner-resume-result.md (final, revision 2). Read it fully; §5 (sequences,
exact failure output, resume, bind/record/report/fingerprint/hook, summary) and §6 interfaces are
your specification. Request: prompts/001.md (scope only). Decisions: decisions.md, clarifications.md.

Role: kordrun:implementer. Owned files (edit nothing else):
- tools/workflow/plugin-runtime.mjs
- tools/workflow/start-task.mjs
- tools/workflow/project-context.mjs (new; the only runtime caller of loadConfig)

Code against the frozen §6 interfaces of task-record.mjs, agent-audit.mjs, audit-report.mjs and
fingerprint.mjs, which implementer I2 is writing concurrently. Do not edit those files; if you need
a different interface, stop and report. Use config-loader.mjs as is (do not modify it).

Must hold: legacy startTask/main/launchSpec behavior and written bytes unchanged (workflow.test.mjs
passes unchanged); bootstrap runtime path unchanged except launch_arguments, task.json written
last and no absolute `root` in start output; configured path per §5.1 with the temporary detached
worktree outside the repository (mkdtemp under os.tmpdir, real path not inside root), cleanup in
finally with prune fallback, temporary path never printed/recorded; post-switch verification and
the exact §5.2 text; no stash/reset/force/automatic ref rewind; resume per §5.3 incl. B1
immutability, m9, C2 adoption with adoptLegacy, L-04 text from the loader; bind/record refusal on
changed sources; fingerprint/report tasksRoot; hook configured_* from latestConfigResolution with
null fallback; summary built from resolution.effective only (never `config`), with enforced /
guidance / profiles (not applied; installed value used) / unmigrated and platform drift.

Verification: you may run `node --test tools/workflow/workflow.test.mjs` and ad-hoc smoke runs in
temporary repositories under the OS temp directory (never inside this checkout, never touching
~/.claude). Do not run `npm run check` or tests/ suites (shared runner later); do not edit tests.
Report: implemented behavior, exact user-facing messages, deviations from the plan, scoped
results, limitations.
