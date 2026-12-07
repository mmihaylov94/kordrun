# Docs-updater brief: pass 1, packaged plugin README (APPLY mode)

Task docs/tasks/2026-12-07-step6-claude-plugin-packaging; plan = agents/001-planner-result.md + agents/003-planner-resume-result.md
(section 3 interface) + decisions.md. Repository root c:\Users\mmiha\Programming\kordrun.

APPLY mode. Edit only plugin/README.md (it is packaged, so it is part of the artifact digest; keep it short, plain and
accurate). It should state: what the plugin provides (/kordrun:task, /kordrun:bug, /kordrun:follow-up with one-message
entry, supporting test/commit/ci skills, seven agents, lifecycle hooks that capture only bound sessions); that project
configuration and instructions come from the consuming repository (configured and unconfigured behavior as it says
today); how it is built and installed from a Kordrun checkout or the private archive (`npm run plugin:build`,
`npm run plugin:verify -- <artifact-dir>`, `npm run plugin:install -- --artifact <artifact-dir> [--config-home <absolute
Claude directory>]`, default CLAUDE_CONFIG_DIR then ~/.claude); that an identical install is a no-op and an edited,
foreign or different version is refused with nothing changed, pointing to docs/USER_WORKFLOWS.md "Upgrade and recovery"
in the Kordrun repository for the manual upgrade boundary; that no npm publication exists. Do not claim live
verification, supported versions or anything not in the settled interface. Keep docs/FOLLOW_UP.md reference. Report
the exact final text.
