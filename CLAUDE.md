# Kordrun

Read [AGENTS.md](AGENTS.md) for shared instructions and [README.md](README.md) for the current status.

The imported Dayflow agents, skills and hooks under `templates/dayflow/.claude/` are inactive.
The portable user-level plugin lives in plugin/; install it explicitly as described in
[USER_WORKFLOWS.md](docs/USER_WORKFLOWS.md), then use `/kordrun:task` or `/kordrun:bug` in a fresh
conversation. The config loader exists (docs/CONFIG_LOADER.md) but no workflow consumes it yet, so the
bootstrap still refuses an active kordrun.config.json. Do not activate the old templates or replace
the working Dayflow collector. Follow the installed protocol and preserve project-local task audits.

The source repository is public. npm publication remains disabled by `private: true`; local
packaging does not authorize publishing a package or release. Follow AGENTS.md for delivery gates.
