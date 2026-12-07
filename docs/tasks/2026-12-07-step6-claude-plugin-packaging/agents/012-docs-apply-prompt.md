# Docs-updater resume: pass 2 APPLY (with corrections)

APPLY your draft (agents/009-docs-draft-result.md) to docs/USER_WORKFLOWS.md, docs/WORKFLOW_PLATFORM_ROADMAP.md,
README.md, AGENTS.md and CLAUDE.md, with these coordinator corrections:
1. Replace "no Kordrun checkout is needed to verify or install an artifact" with wording that says verify and install
   run from a Kordrun checkout or the private archive, and that the installed plugin does not depend on the source tree.
2. "Upgrade and recovery" also says: `verify` proves an artifact is consistent with itself, not where it came from;
   compare `source_hash` with a trusted value such as the hosted CI line `Kordrun plugin artifact: version=...
   source_hash=...` (review m10). Add the known limit that two installs racing on the same Claude directory can fail
   safely (`unexpected` rename error), with no content lost (m9b). State that links above `skills/kordrun` (for
   example a linked Claude directory) are followed, while a link at `skills/kordrun` itself is refused (M-1).
3. Keep placeholders exactly as drafted for live values (versions, evidence links, statuses); the coordinator fills them.
4. Do not touch plugin/README.md, scripts, tests or the task directory.
Report the files changed and the remaining placeholders.
