# Kordrun local workflows

Paste /kordrun:task or /kordrun:bug and the full multiline prompt as one message in a fresh
Claude Code conversation. Claude can load the explicitly requested workflow itself; no second
invocation or separate prompt is needed.
This plugin follows project instructions. Without kordrun.config.json it uses origin's default branch,
docs/tasks/ and feat/ or bug/ branches. With a committed, valid one, task startup and resume enforce
its remote, branches, task root and scratch directory and record config-resolution evidence; its other
settings are guidance only. See docs/WORKFLOW.md.
Install from the Kordrun source with npm run plugin:install. No registry publication is needed.

Use /kordrun:follow-up <task-dir> plus the full prompt in the original conversation for
bounded corrections. Actual agents are resumed when available; replacements are recorded honestly.
Read docs/FOLLOW_UP.md. Original audit history is preserved, with numbered follow-up rounds.
