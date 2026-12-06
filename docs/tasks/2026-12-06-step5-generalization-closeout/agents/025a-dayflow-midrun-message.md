Mid-run message from the coordinator to W-dayflow during D025 (review round 2, R2-8): in the rebased Dayflow branch,
correct docs/AGENT_AUDIT.md (around lines 122-125). It says a worktree without collector-aware hook code "cannot be
routed: its sessions stay unknown and are deleted". With the Kordrun plugin hook, bound sessions are routed through the
plugin's own audit store, so they are kept; the statement now applies only to the collector's register/status display.
Reword it accurately. R2-9 (Room schema check and android-build flags not in the config) needs no change; mention it
in your report so the PR body can list it.
