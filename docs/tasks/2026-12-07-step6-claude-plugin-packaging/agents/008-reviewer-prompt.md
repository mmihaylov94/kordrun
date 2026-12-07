# Code reviewer brief: step 6 plugin packaging (stable snapshot S1)

Task docs/tasks/2026-12-07-step6-claude-plugin-packaging. Repository root c:\Users\mmiha\Programming\kordrun, branch
feat/2026-12-07-step6-claude-plugin-packaging, base main d7cb89e. Snapshot S1: evidence/001-content-s1.json
(fingerprint 0c2e633d5320ab7ecc5c8333221f97b2c405e64528976fb8e5e80f7693427565). Non-audit writes are frozen.

Plan: agents/001-planner-result.md + agents/003-planner-resume-result.md (revision 2; section 3 interface) +
decisions.md (critique dispositions and settlements S-01..S-04). Request: prompts/001.md.

Review independently the complete diff against main and the new file: scripts/plugin-package.mjs, plugin/README.md,
tests/plugin-install.test.mjs, tests/plugin.test.mjs, tests/package.test.mjs, package.json,
.github/workflows/workflow-tools.yml (git diff main -- <paths>; the task directory is audit only). Check against the
plan's acceptance criteria AC-01..AC-11 and AC-13 (the live criteria are run later by the coordinator): correctness,
safety of every filesystem operation on the user's Claude directory (no overwrite or deletion of foreign or edited
content, link/junction handling, atomic install, leftover staging), digest canonicalization and recomputation
soundness, cross-platform behavior (Linux and Windows, Node 22 in CI), absolute-path or secret leakage in messages,
allowlist/exclusion holes, test meaningfulness (would tests fail if the property broke? isolation per AGENTS.md),
and that the CI step cannot rename or hide the required checks. Read only.

Actual check results are not available yet; the coordinator will send them before your gate closes. Report findings as
blocker / major / minor with evidence (file:line) and a concrete fix, and state what you verified.
