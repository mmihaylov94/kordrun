# Kordrun local workflows

Paste /kordrun:task or /kordrun:bug and the full multiline prompt as one message in a fresh
Claude Code conversation. Claude can load the explicitly requested workflow itself; no second
invocation or separate prompt is needed.
This bootstrap plugin follows project instructions, uses origin's default branch, docs/tasks/
and feat/ or bug/ branches. Configuration integration into this bootstrap is not implemented. See docs/WORKFLOW.md.
Install from the Kordrun source with npm run plugin:install. No registry publication is needed.

Use /kordrun:follow-up docs/tasks/<task-id> plus the full prompt in the original conversation for
bounded corrections. Actual agents are resumed when available; replacements are recorded honestly.
Read docs/FOLLOW_UP.md. Original audit history is preserved, with numbered follow-up rounds.
