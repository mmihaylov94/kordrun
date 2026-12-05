I applied the draft to every file it named. All edits went in, with the coordinator's corrections, and nothing failed to match. I did not run any tests or checks.

**Files changed**
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\FOLLOW_UP.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\bug\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\follow-up\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\README.md`
- `c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md`
- `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md`
- `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md`
- `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_AUDIT_RECORDS.md`
- `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun\README.md`
- `c:\Users\mmiha\Programming\kordrun\AGENTS.md`
- `c:\Users\mmiha\Programming\kordrun\CLAUDE.md`

**How I applied the corrections**
1. **Edit 7.4:** only the contract §10 heading changed, to "(delivered for task startup and resume)". The trailing parenthetical is gone.
2. **Start is stricter (D-05.1):** WORKFLOW.md, CONFIG_LOADER.md, USER_WORKFLOWS.md, the contract §15 "Target validation" bullet and the VALIDATION_CASES deviations say that start refuses a target whose enforced settings or `project.id` differ from the checkout, even when its file is valid.
3. **Report and fingerprint (D-05.2):** these commands need a valid file but not a committed one. I corrected this in WORKFLOW.md, CONFIG_LOADER.md, USER_WORKFLOWS.md and the contract §15. It replaces the "committed" claim in the README and AGENTS/CLAUDE wording, which now say only "valid".
4. **Worktree failures:** a hook or filter failure in the temporary worktree refuses start with nothing checked out. A failure during the real switch prints the "stopped after switching" output.
5. **m6:** WORKFLOW.md, CONFIG_LOADER.md and USER_WORKFLOWS.md say to run `prepare` before `start`. In an unconfigured repository, a prompt saved in `.kordrun/` before `prepare` makes `start` report a dirty tree.
6. **AUDIT.md redaction:** credential-shaped strings are attributed to the loader's resolution redaction (CONFIG_LOADER.md, Redaction), not to `task-record.mjs`.
7. **VALIDATION_CASES §18:** I added an RT-21 row for `tests/plugin.test.mjs` bootstrap compatibility and the limitation that loader task-layer diagnostics at start are normally pre-empted by runtime refusals (`planTask` and the enforced-setting check). Only invalid-target cases reach the worktree diagnostics.
8. **CI and platform:** no statement about Linux and no CI result. The text only says hosted CI results belong to the PR.

**Things to know**
- The RT-21 row says it covers refusal texts, `launch_arguments` present and no `root` in the start output, taken from plan RT-21. I did not re-read `tests/plugin.test.mjs` to confirm those exact assertions.
- The "Tests ran on isolated temporary repositories" claim rests on the T1 and I1 reports, and I did not check it independently.
- The skill files' MD041 lint warnings come from the frontmatter and were there before my edits.
- Every `plugin/**` edit changes the plugin artifact digest, as expected for this task. Prose-only edits still need the frozen manifest comparison and the review gate.
