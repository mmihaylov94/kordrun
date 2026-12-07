# Docs-updater resume: pass 2 DRAFT (read only)

Same task. DRAFT mode: edit nothing; return an exact proposed patch (unified diff or exact replacement blocks).
Inputs: the plan (agents/001-planner-result.md, agents/003-planner-resume-result.md, decisions.md), the implemented
interface (scripts/plugin-package.mjs; agents/004-implementer-result.md), plugin/README.md (your pass 1).

Draft for docs/USER_WORKFLOWS.md: rewrite "Install locally" for the build / verify / install --artifact flow from a
checkout or the private archive, config home precedence (--config-home, CLAUDE_CONFIG_DIR, ~/.claude) and output
fields; add a section titled exactly "Upgrade and recovery" (the installer's refusal messages point to it): identical
install is a no-op; edited, foreign, different-version and legacy (schema 1, for example 0.2.0-dev.0.2c26b796b737)
installs are refused with nothing changed; the manual upgrade boundary (disable the plugin, move the old folder out of
skills/ to keep it, install, verify, restart or /reload-plugins; roll back by reversing the move); leftover
`.kordrun-install-<uuid>` folders are reported and removed manually; an edited dist/claude-plugin/<digest> can be
deleted and rebuilt; automatic upgrade/rollback and CLI/collector packaging are step 7+. Add a "Supported versions"
subsection with placeholders the coordinator will fill from live evidence: terminal CLI version, VS Code extension
version and its bundled CLI, Node 22+, Windows 11 live acceptance, Linux (WSL2 Ubuntu and hosted ubuntu-24.04)
identity/fixture/CI only. Draft for docs/WORKFLOW_PLATFORM_ROADMAP.md: a step 6 checklist table (same columns and status
vocabulary as the step 5 checklist) with the 14 rows from the draft plan plus AC-24..AC-29 where they belong, statuses
left as `pending: <gate>` placeholders for live rows; update the header status line and step 6 text without claiming
anything delivered that is not yet evidenced. Draft README.md and AGENTS.md/CLAUDE.md status sentence changes only if
they are now inaccurate (they must stay consistent with each other). Keep the existing style. Report the proposed
patch and list every placeholder.
