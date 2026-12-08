# D004 brief: independent critique of the step 8 plan (one pass, read-only)

Task: docs/tasks/2026-12-08-step8-permission-profiles. Critique the final plan in agents/003-planner-resume-result.md
against the request (prompts/001.md), the owner's decisions (questions/002-design-and-isolation.md,
questions/003-profile-model.md; owner decisions are settled, do not re-litigate them, but do flag anything they make
untestable or unsafe to implement), the profile source (evidence/001-owner-profile-source.md), the Claude Code docs
facts (agents/001-docs-research-result.md) and the actual code it cites (tools/cli/main.mjs, tools/cli/lifecycle.mjs,
tools/cli/state.mjs, tools/workflow/claude-settings.mjs, tools/workflow/config-json.mjs, tools/workflow/collector.mjs,
package.json, scripts/release-pack.mjs, tests/kordrun-fixtures.mjs).

Check in particular:
- Whether the cited interfaces exist and behave as the plan assumes (configHomeOf/settingsOf/guardPath/homeOf,
  withHomeLock, parseJson duplicate-key detection, what lifecycle `remove` deletes, the release manifest file list,
  how package `files` and release-pack select files).
- Correctness gaps in ownership tracking, plan-hash staleness, crash recovery, BOM/CRLF handling, managed-policy
  reading (Windows registry via exec, drop-in directory) and CLAUDE_CONFIG_DIR / config-home mismatch logic.
- Whether acceptance criteria are testable as written (fixture vs live), whether any request requirement is
  unaddressed (preview/apply/status/remove, repeatability, preserving pre-existing and user-changed entries, malformed
  or changed-after-preview, managed policy, explicit setup, docs including when Claude can still ask, roadmap, one
  audit), and whether the live plan can actually distinguish ask from deny in `claude -p`.
- Scope creep or unnecessary work.

Return prioritized findings (blocker / major / minor), each with evidence (file:line or doc quote) and a concrete
correction. Do not rewrite the plan or implement anything.
