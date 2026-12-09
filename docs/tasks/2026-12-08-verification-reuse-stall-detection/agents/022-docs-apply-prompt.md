# D022 — resume W-docs: APPLY mode (project docs and status lines)

APPLY mode: edit only the files listed here. Base your edits on your own draft (`agents/017-docs-draft-result.md`)
plus the changes since S1 listed below. Another docs worker (W-docs-plugin) edits `plugin/` and
`docs/WORKFLOW_AUDIT_RECORDS.md` in parallel; do not touch those.

Your files:
- `docs/USER_WORKFLOWS.md`: insert your item 1 section, updated for:
  - C11: `device.expansion-unverifiable` (a `none`/`targeted` scope with declared shared paths and no baseline — no
    `--prior` and no reused case — is refused; remedy: broader scope or `--prior`);
  - `device.scope-needs-case` (`expanded`/`full` need at least one case);
  - `environment_issue` on a case result only with `invalid` or `precondition-unmet`;
  - completed runs with invalid results count toward retries and `blocked-environment`;
  - CI readiness also blocks any unknown `device_status` (`device-unknown-status`);
  - `reads_neutral_paths` also applies through coverage (a covering command runs if it or any command it covers reads
    neutral paths);
  - documented limitations: the retry budget is per `retry_of` chain and `retry_of` is runner-reported; prior depth
    counts every prior hop (remedy: pick an earlier prior or none); when several declared waits are open the least
    alarming wins (an open agent wait can mask an overdue command wait); a usage-limit wait declared after the fact
    reclassifies the whole overlapping stall interval;
  - confirm your "wait far past its expected time" wording against `tools/workflow/progress.mjs` reason text.
- `README.md`, `AGENTS.md`, `CLAUDE.md` (read the current text first; keep the three consistent), and the roadmap
  note in `docs/WORKFLOW_PLATFORM_ROADMAP.md` (item 4).
- `docs/WORKFLOW_CONFIG_CONTRACT.md`, `docs/CONFIG_LOADER.md`, `docs/workflow-config/VALIDATION_CASES.md` (item 2,
  respecting the AC-21 constraint you found: no v2 rows in section 3, new section after 15).

Do not claim live acceptance. Budget turns: use few, large edits; read only what you must to place text. Do not run
tests. Report files changed and anything you could not confirm.
