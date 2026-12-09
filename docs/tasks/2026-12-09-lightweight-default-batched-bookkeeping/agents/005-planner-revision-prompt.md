# Planner revision (D005, W-planner, resume)

Your plan (agents/002-planner-result.md) was critiqued (agents/004-critic-result.md). The user's answers
are in questions/001.md (all three recommendations accepted). The coordinator's dispositions are in
decisions/001-critique-dispositions.md: every finding is accepted with the stated correction.

One further coordinator fact: the owner's user-level permission profile (tools/cli/permission-profile.v1.json)
allows the Bash/PowerShell tools broadly and denies specific patterns (remote shells, git history
destruction, ...). Commands executed inside `verify run` are not matched against those Claude rules
individually; the boundary is "only command argv from the committed, unmodified kordrun.config.json
(version 2), plus the one coordinator call". Document that boundary; do not add a permission rule.

Return plan revision 2 as your final report, written to be handed to implementers directly:
1. The complete renumbered acceptance criteria list (all criteria, revised and new), each testable.
2. Interfaces that changed (route enforcement table per workflow and scope, batch hash and lock,
   record lock error code, verify run two-step device flow, annotations, timeout and changed-during-run,
   EncodedCommand, scrub set, ghRead templates, ci wait point-in-time ready, intermediate-poll option,
   unconfigured support); unchanged interfaces by reference to revision 1.
3. Ownership (two implementer slices + one test-writer slice, disjoint files; name the pinned shared
   contracts between slices), verification plan, and the replay design (old-path steps with citations
   to the skill lines, new-path steps, fixed clock and poll count, counts table columns, measured
   anchor from the PR #15 audit).
Keep it compact; do not re-explain rationale already in the critique. Avoid new code exploration unless
an interface truly depends on it.
