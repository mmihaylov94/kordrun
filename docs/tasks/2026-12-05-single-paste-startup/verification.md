# Verification and local installation

- Direct Codex review of the instruction diff; no independent agent review claimed.
- Focused plugin integration tests: 8 passed.
- Full npm run check (Windows, Node v26.13.1): 238 tests, 236 passed, 2 platform-related skips, zero failures. Raw output is ignored at dist/single-paste-check.log.
- Native Claude plugin validate --strict --json: success.
- Live Claude Code 2.1.337: routed task paste, direct slash command plus multiline request, and routed bug paste all loaded successfully and preserved both sentinel lines. See startup-checks.json.
- Smoke tests had only Skill/Read tools, hooks disabled and telemetry disabled for those test processes; no project implementation or publishing was performed. These checks establish invocation, not full workflow acceptance.
- Installed artifact: 0.2.0-dev.0.fde8081cdc16, hash fde8081cdc165c2eb614c6e736e0ff5c21bcb745dda28872eddce41ff303efce. Native plugin details confirms discovery. All 24 packaged file hashes verified.
- Previous artifact 0.2.0-dev.0.91de30a5f6cc preserved at C:/Users/mmiha/.claude/kordrun-backups/20261205-single-paste-91de30a5f6cc. Installation used a staged verified artifact and a guarded move with rollback on move failure.
- User settings.json hash was unchanged across activation. No service activation, permission changes, package publication or PR updates.
- PR #3 checkout remained clean on feat/2026-12-05-config-loader. Source changes remain uncommitted in the separate kordrun-single-paste worktree, branch fix/single-paste-workflow-start.
- Start a fresh Claude session to pick up the new skill definitions; an already-loaded skill can retain its previous instructions.
