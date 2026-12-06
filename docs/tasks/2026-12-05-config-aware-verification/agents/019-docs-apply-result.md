<!-- Coordinator note: actual final report of D019 (runtime a33480d2e62277284), saved verbatim. -->

The D019 documentation patch is applied to all ten listed files. I ran no tests or checks, and the docs claim no hosted CI results.

**Files changed** (all under `c:\Users\mmiha\Programming\kordrun`):
- `docs/WORKFLOW_CONFIG_CONTRACT.md`: status line, the §7 PowerShell form and its exit-status rationale, the probe wording, the §13 progress note, and a new §15 block on verification, delivery and CI readiness. I did not touch §3 or the schema.
- `docs/CONFIG_LOADER.md`: consumed-by bullet, coverage line and "Not delivered" list.
- `docs/USER_WORKFLOWS.md`: new "consumed after startup" bullet and a trimmed "not migrated" bullet.
- `docs/workflow-config/VALIDATION_CASES.md`: §6 golden PowerShell string, C-05 row, a new §18 coverage subsection, and the named deferrals.
- `docs/WORKFLOW_PLATFORM_ROADMAP.md`: new progress paragraph and an updated "Not delivered" list.
- `AGENTS.md`, `CLAUDE.md`, `README.md`: status and unmigrated lists made consistent.
- `plugin/docs/WORKFLOW.md`: guidance bullet and a new "Configured verification, delivery and CI" subsection.
- `plugin/docs/AUDIT.md`: verification evidence file and the `verify check` paragraph under "Reusing verification".

**Corrections folded in from D019:**
- **Exit codes:** `verify check` exits 1 for failed, incomplete or stale evidence, as confirmed in `verification.mjs`. The draft's uncertainty about this is closed.
- **Allowlist:** §15 now names the `NON_CHECK_RULES` members from `ci-readiness.mjs`: `deletion`, `creation`, `update`, `non_fast_forward`, `pull_request`, `required_linear_history`, `required_signatures`, `commit_message_pattern`, `commit_author_email_pattern`, `committer_email_pattern`, `branch_name_pattern`, `tag_name_pattern`.
- **`review-only` verdict (K-6):** documented as exit 0 only when current and every applicable review-only rule is reviewed, never "verification passed", and `pending` in `ci-readiness` while a review-only rule is pending.
- **Platform (M-1):** selection and `argv_sha256` use the live resolution for the current platform. `platform-differs` appears only when the evidence platform differs from the current one. Startup and resume are unchanged.
- **UTF-16 and `gh : `:** input decoding and the stderr wrapper are documented, with the advice to capture through the Bash tool or PowerShell 7.
- **PR state and earlier tasks:** a PR that is not open is `blocked` (`pr-not-open`), and a missing state is `unverified` (`pr-state-unknown`, K-5). An unparseable earlier `task.json` becomes an unreadable gate to settle.
- **Q-03a and Q-03b:** the titles at `tests/ci-readiness.test.mjs` lines 609 and 618 carry them, so §18 names them as covered. The draft's "not claimed" note is removed.
- **m-8:** the `protected_branches` exact-compare text in §15 is unchanged.

**Deviations from the draft:**
- I did not apply the "exit 1 unverified" caveat from draft block 10.
- The `delivery-context` and `ci-readiness` statements rest on the 007 and 009 reports plus the code I grepped. I did not read the 015, 016 and 018 reports and relied on D019's list.
- The local Windows PowerShell 5.1 and Git Bash probe results are not stated in the docs. The contract says hosted confirmation belongs to the pull request.

The earlier D013 draft report is still open, and this apply supersedes it.
