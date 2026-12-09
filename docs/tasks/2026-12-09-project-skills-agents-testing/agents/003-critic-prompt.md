# D003 plan critic brief (W-critic, kordrun:plan-critic, new)

Task: docs/tasks/2026-12-09-project-skills-agents-testing (feature, full route by escalation, see
decisions/001-route-escalation.md). Exact request: prompts/001.md. Plan under review:
agents/002-planner-result.md (planner D001/D002). Repository has no kordrun.config.json.

Critique this plan once, independently, against the request and the actual code. Do not re-plan the
whole task or repeat the planner's investigation; verify the claims that matter by reading the cited
code (tools/workflow/task-record.mjs, dispatch-profile.mjs, config-loader.mjs, project-context.mjs,
plugin-runtime.mjs, audit-report.mjs, scripts/plugin-package.mjs, scripts/test-shards.mjs,
config-defaults.v1.json, the v2 schema, plugin/agents, plugin/docs).

Coordinator context: Q3 (shared test-writer default sonnet/medium) is settled by the request text
("Use Sonnet at medium effort as the routine default and preserve project overrides"). Q1 and Q2 are
being put to the user in parallel with your review; assume the planner's recommended defaults unless
your evidence shows they are wrong.

Focus on, in priority order:
1. Request coverage gaps (skills: path+purpose only, on-demand read, resume reuse, manual-only,
   translation/copywriting/unrelated coverage; agents: eligibility, existing slot, independent review,
   route limits, fallback, audit of role vs identity + skill selection + reported application, existing
   handoff/result batches; testing: lightweight stays with implementer, compact handoff, Sonnet/medium
   with overrides, same-worker repairs, failing-first for bugs, verification reuse; tests; replay; docs).
2. Incorrect assumptions about the code (record validation, replay determinism and byte-identical views,
   profile evidence recomputation, resolution shape, how the hook/report attribute agents, packaging
   inclusion list, test shard assignment, whether changing config-defaults.v1.json invalidates existing
   fixtures or committed hashes).
3. Risky interface choices (backward compatibility, minimum runtime, specialist profile/turn-cap
   handling, skill hash checks at record time making recording brittle, unconfigured behavior).
4. Whether the replay measures something real rather than restating the policy encoded in the test.
5. Ownership overlaps or missing files between the two implementer slices and the test-writer slice,
   and whether the slices are sized to finish within normal turn limits.

Report prioritized, actionable findings (blocker / major / minor), each with file:line evidence and a
concrete correction. Keep it compact. Read-only.
