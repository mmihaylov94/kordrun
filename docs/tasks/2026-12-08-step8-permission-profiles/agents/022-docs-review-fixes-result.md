# D022 result: docs-updater (W-docs, resume of a38bd01cb553969be), D021 documentation findings

Outcome: completed. Edited only `docs/USER_WORKFLOWS.md` and `docs/WORKFLOW_PLATFORM_ROADMAP.md`.

Applied:
1. "When Claude can still ask" intro replaced (documented by Anthropic; *(live)* marks items observed with `claude -p`
   on Windows 11 and WSL2; no interactive prompt observed). Live markers: ask rules (refused under `-p`), deny rules,
   the `claude -p` bullet (evidence 009: unmatched actions refused as "requires approval"), the `bash -c` item (a
   wrapped `git clean -f` ran).
2. Troubleshooting intro: refusal exits 1 (`plan-hash-required` exit 2); changes nothing except `record-not-finalized`
   and a `permissions-write-failed` whose message says the record may be pending.
3. `record-not-finalized` cell reworded as proposed.
4. `managed-unreadable` cell reworded; every clause confirmed in `permissions-settings.mjs` (`MAX_BYTES` 1 MiB,
   unreadable/parse/non-object, failed registry call or missing marker, `JSON.parse` last duplicate wins).
5. Roadmap row 6: "Fixture. Live previews read the host sources (absent on both machines); refusal paths
   fixture-only" / "delivered (fixture-tested); pending: live run with a present managed file or registry value".
6. Push wording: `git push` observed live; `gh pr create` runs under the bare `Bash` allow, not exercised live.
7. a. Deny bullet states U-2. b. Deleted the closing "Live results: see the roadmap step 8 checklist." duplicate.
   c. F-03 row states live CLI consumption of `CLAUDE_CONFIG_DIR` with `claude -p` on Windows 11 and WSL2.
   d. Added `config-home-relative` (emitted by `claudeSettingsFile` in `permissions.mjs:46`).

Skipped: `kordrun-locked`, because the prompt limited it to codes emitted by the three named files; it is raised in
`state.mjs:150` through `withHomeLock`. Coordinator check: `permissions.mjs:183` wraps apply and remove in
`withHomeLock`, so the code does reach users of `kordrun permissions`; added in D023.
