# Verification and installation

- Windows, Node 26.13.1. `npm run check`: 242 tests, 240 passed, 2 skipped, 0 failed.
  The skips cover Unix executable modes and file symlinks unavailable to this Windows account.
- First scoped plugin run: 11 passed, 1 existing launcher test timed out at its unchanged 20-second
  limit. The subsequent full suite passed that same test without raising the timeout. All four new
  follow-up tests passed in both runs. No performance guarantee is inferred from this.
- New tests cover numbered round lifecycle, preserving original evidence, rejecting unknown/changed
  runtime IDs, active-worker transitions, reconstructed-session replacement, merged-task rejection,
  event-time vs arrival-time selection, explicit sessions, cumulative/round separation, late requests,
  and refusing refresh that would lose previously observed source events.
- Content-addressed plugin built and validated with Claude's `plugin validate --strict --json`.
  `success: true`, manifest errors/warnings empty. Public-directory license/icon/marketplace advice
  remains outside this private local package task; no submission or public distribution occurred.
- Live Claude read-only startup checks passed for both direct slash dispatch and pasted text routed
  through Skill. Both retained the task path and both subsequent prompt lines. The routed case
  called `kordrun:follow-up` exactly once; direct dispatch was already expanded and did not reinvoke.
  Sanitized evidence: [startup-checks.json](startup-checks.json). Hooks/telemetry were disabled only
  for these test processes. They performed no workflow execution, agent calls, file edits or delivery.
- Verified installed user plugin: `0.2.0-dev.0.0cee2423a022`, 26 files. Content hash:
  `0cee2423a0226f4d7a8a022950d23efec036a5ac2cc58b81bfd2fe44eb4e313c`.
  Claude discovery lists follow-up among six skills, with seven existing agents and six hooks.
- Explicit staged upgrade preserved the previous verified plugin under the user's Claude
  `kordrun-backups/20261205-follow-up-fde8081cdc16` directory. Settings hash stayed unchanged.
  No collector/service, credential or permission changes. The generic installer still refuses
  overwriting a different version; this does not implement automatic upgrades.

## Review and limits

Direct implementation and self-review; no independent agent review or full live follow-up execution
is claimed. State transitions/identity reuse are exercised through isolated recorder/runtime tests;
actual agent availability depends on the original Claude parent session. No cache-hit or token-saving
claim. Round metrics are provisional observed windows, not exact request-to-round attribution.

Source is on `fix/single-paste-workflow-start`, based on main at `9fb106b`. PR #3 remains in the
separate configuration-loader checkout; its branch/files were not changed by this work. Source changes
and these notes are uncommitted. No PR was created and no remote CI ran for this local change.

To use the installed command in an existing original session, refresh plugin discovery with
`/reload-plugins`, then paste `/kordrun:follow-up docs/tasks/<task-id>` and the full request together.
Do not clear the original task context. A newly opened conversation records reconstructed context
and replaces unavailable workers rather than claiming reuse.
