# D010 brief: independent code review of step 8 (read-only)

Task: docs/tasks/2026-12-08-step8-permission-profiles. Snapshot S1, content fingerprint `d58743bc198a…`
(evidence/003-content-manifest.json). Review the complete diff against `origin/main` 1ff07ab:

- New: tools/cli/permission-profile.v1.json, tools/cli/permissions-settings.mjs, tools/cli/permissions.mjs,
  tests/permission-profile.test.mjs, tests/permissions-settings.test.mjs, tests/kordrun-permissions.test.mjs.
- Changed: tools/cli/main.mjs, tools/cli/lifecycle.mjs, package.json, tests/package.test.mjs.

Against: plan 002 (agents/003-planner-resume-result.md) as amended by plan/003-critique-dispositions.md (amendments
win); owner decisions in questions/003-profile-model.md and the profile source evidence/001-owner-profile-source.md;
coordinator decisions recorded in agents/008-test-writer-run-prompt.md and agents/009-implementer-fix-prompt.md and
agents/009-implementer-fix-result.md (10-rule collapse threshold accepted); AGENTS.md rules (private package, no
lifecycle scripts, explicit inclusion list, isolated tests, no secrets).

Focus: correctness of ownership tracking and removal (pre-existing and user-changed entries kept), plan-hash staleness
and the unchanged rule, crash/pending reconciliation, malformed and changed-after-preview handling (no user edit is
ever overwritten), BOM/CRLF/mode, record key (B1), target resolution and mismatch (M5), managed policy reading (no
false refusal, registry handling, never writes), redaction (no foreign settings values printed), CLI wiring and exit
codes, `kordrun remove` changes, packaging, and that tools/workflow/claude-settings.mjs, collector app files and
command-render.mjs are untouched. Check test quality (meaningful assertions, no weakened checks, platform skips
justified) and whether any acceptance criterion 1-14 lacks a test.

The full `npm run check` is running separately on this snapshot; the coordinator will give you the actual result
before your gate closes, so report test-dependent conclusions as provisional. Report findings as blocker / major /
minor with file:line evidence and a concrete fix. Read-only.
