# D012 — code-reviewer (new) — independent implementation review

Task: docs/tasks/2026-12-05-config-aware-verification (feature, branch
feat/2026-12-05-config-aware-verification, base cba0710). Request: prompts/001.md (authoritative).
Plan: revision 1 (agents/002-planner-resume-result.md) + revision 3 (agents/005-planner-revision-result.md);
user decisions U-1/U-2 and dispositions in decisions.md; clarifications.md. Writer reports:
agents/007-implementer-b-result.md, agents/009-implementer-a-resume-result.md,
agents/010-test-writer-resume-result.md, agents/011-test-writer-fix-result.md (they list deviations
from the plan — judge each). Coordinator evidence: evidence/001 (PowerShell probe),
evidence/002 (AC19 through Claude's shell tools), evidence/gh-samples/.

Frozen snapshot: content manifest evidence/003-content.json (fingerprint c25d8638…). Review the
complete diff against cba0710 and every new file (`git diff cba0710 -- . ':!docs/tasks'` plus the new
tools/workflow/*.mjs and tests/*.mjs). Documentation is not yet updated (a separate drafter is on it);
do not report missing docs except where code/skill text is wrong.

Role: kordrun:code-reviewer, read-only, independent. Report bugs, regressions, security/leak issues,
contract violations (§7 as amended by U-1, §9 CI readiness, Q-01..Q-11, C-05..C-17), unmet
acceptance criteria, missing or hollow tests (tests that mirror implementation, never fail, or skip
silently), skill text that contradicts behaviour or loses an existing gate (branch ownership,
explicit staging, existing-PR reuse, draft-before-update, no force push, no merge,
ready_for_review rule, 15-minute bound), absolute-path leakage, hook-path imports, packaging, and
historical audit compatibility. The full `npm run check` is running now by the coordinator; you will
receive its actual result before this gate closes.

Return findings ranked blocker / major / minor with file:line evidence and a concrete fix, plus a
short list of what you verified as sound. Budget your tool calls so you finish with a report.
