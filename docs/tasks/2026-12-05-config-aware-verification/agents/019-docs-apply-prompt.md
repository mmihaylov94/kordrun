# D019 — docs-updater (resume, APPLY mode) — apply the reviewed documentation patch

Apply your D013 draft (agents/013-docs-draft-result.md) to the listed files, corrected for repair
round 1 (decisions.md "Implementation review dispositions" and K-5, K-6; reports
agents/015-implementer-a-fix-result.md, 016, 018). Corrections to fold in:

- Your two uncertainties are resolved: `verify check` exits 1 for failed or incomplete current
  evidence (confirmed in code/tests); state the actual `NON_CHECK_RULES` allowlist members from
  tools/workflow/ci-readiness.mjs in contract §15.
- New verdict `review-only` (no command or additional check ran): exit 0 only when current and
  every applicable review-only rule is reviewed; it is never "verification passed"; ci-readiness
  accepts it only with no pending review-only rule (K-6).
- Platform (M-1 as modified): selection and `argv_sha256` use the live resolution for the current
  platform; `platform-differs` only when evidence platform ≠ current platform; resume/startup
  unchanged (a platform difference is still reported, not recorded).
- Windows PowerShell 5.1 redirection writes UTF-16/BOM: both modules decode UTF-16 by BOM and strip
  a UTF-8 BOM, and accept the `gh : ` stderr wrapper; skills say to capture through the Bash tool or
  PowerShell 7.
- `ci-readiness`: PR state not OPEN → blocked `pr-not-open`; missing state → unverified
  `pr-state-unknown`; an unparseable earlier task.json becomes an unreadable gate to settle.
- VALIDATION_CASES §18 new subsection: Q-03a/Q-03b — check tests/ci-readiness.test.mjs titles again
  (the test writer reported Q-03a/Q-03b coverage in D010); name them only if a title carries them.
- Contract §15: add "protected_branches compare exactly" is already there; do not change it (m-8
  rejected).

APPLY mode: edit only docs/CONFIG_LOADER.md, docs/USER_WORKFLOWS.md, docs/WORKFLOW_CONFIG_CONTRACT.md,
docs/workflow-config/VALIDATION_CASES.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, AGENTS.md, CLAUDE.md,
README.md, plugin/docs/WORKFLOW.md, plugin/docs/AUDIT.md. Do not touch contract §3 or the schema.
Describe only delivered behaviour; claim no hosted CI result. Report the exact files changed and any
deviation from the draft.
