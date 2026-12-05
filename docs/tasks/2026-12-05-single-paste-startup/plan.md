# Single-paste workflow startup

Direct Codex maintenance, not a run of the full Claude workflow. No role-agent calls are claimed.

1. Keep this fix separate from PR #3 in fix/single-paste-workflow-start, based on main 9fb106b.
2. Permit Claude to load task/bug skills for the user's explicit request, including a pasted command and multiline prompt.
3. Preserve the entire request, existing-task follow-up scope, fresh-context rule and audit binding. Do not require a separate command/prompt exchange or nested session.
4. Check packaging and native Claude invocation. Preserve the previous installed artifact and activate the verified replacement without changing user settings or services.

## Decisions

- Root cause in the shipped definitions: both entrypoints used disable-model-invocation: true, restricting Claude's Skill-tool route. They now use false; descriptions and the shared protocol still require an explicit user request for the full workflow. Ordinary coding requests and discussion do not authorize execution.
- Direct slash dispatch and Claude-routed pasted prompts are both supported. Skill loading for the same request is not unrelated prior context requiring /clear.
- A task directory followed by multiline text means a follow-up to that task; preserve the original task identity and append the new prompt. Record an installed-version change as new session evidence, not by rewriting task.json.
- No command runner, config loader, collector, permissions or model-profile changes. No change to PR #3's checkout.
- This explicitly authorized local installation is a one-time managed replacement with backup, not a new automatic upgrade feature. The normal installer's refusal to overwrite remains intact.

## Sources

Claude skill invocation controls: https://code.claude.com/docs/en/skills#control-who-invokes-a-skill

Read the current skill definitions, shared protocol and packaging code. The native CLI used for validation was Claude Code 2.1.337.
