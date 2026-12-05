# Status

Implemented, locally verified and installed in the Windows Claude user profile.
The owner authorized commit, push and a PR on 2026-12-05; see prompts/002.md.
Branch: feat/user-level-workflows. Publication and current-head Linux/Windows check observations
are tracked in this branch's GitHub PR and its description, avoiding an extra audit-only CI loop.
The PR must remain draft until all applicable checks for its current head pass. Merge is not automatic.

Next after review/merge: use /kordrun:task in a fresh conversation for the configuration loader task.
Dayflow keeps its legacy workflow until its explicit migration. The Linux VM needs a separate install.
Live feature/bug behavior and VS Code interaction remain acceptance work; plugin discovery alone does
not establish that those live runs passed. See verification.md for evidence and coverage limits.
