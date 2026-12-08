# D023: W-docs (resume), APPLY mode

You drafted the step 7 docs patch in D014 (agents/014-docs-draft-result.md). Apply it now, updated for repair round 1.
The candidate is commit 52559bf (snapshot S2). Read the current code where you need to confirm behavior.

## Apply

1. **The D014 draft**, sections 1-5. Recheck every replaced line against the current file before editing.
2. **m9** (decisions/005): in AGENT_AUDIT, with F-05, document that `rollback` and `status` recompute the collector
   identity with the current algorithm. An install whose identity used a different algorithm (a `1.0.0+` version)
   gets `app_changed: null` and a "predates F-05; not checked" note instead of a version mismatch.
3. **Decision 006** (decisions/006-shared-label-compatibility.md):
   - CONFIG_LOADER.md line 120: resume appends only for a changed project file, a changed shared defaults hash or
     changed task overrides. Keep line 40, which describes the label value `shared:<package version>`, and add that the
     label is informational.
   - docs/workflow-config/VALIDATION_CASES.md: update L-06 and the deviations note on line 422. HR-02 now fails when the
     shared defaults file changes, not on a package version bump.
   - tests/fixtures/README.md: update the "historical-resume/" paragraph the same way.
4. **Behavior changed in repair round 1.** Confirm each item in agents/016 and 017 and the code, then reflect it in the
   "Packaged command line" section and the exit-code table:
   - `check` now inspects the plugin and collector read-only against the candidate, including the hook check, and
     accepts `--release-hash H`. Its other flags: `--config-home`, `--install-dir`, `--port`, `--task-name`,
     `--no-collector`.
   - `verify --tarball --release-hash` compares the hash.
   - `release_hash` now covers the compatibility data and the collector version.
   - `init` exits 4 with outcome `installed` when the collector part failed after the plugin was installed; it exits 1
     only when nothing changed.
   - Restores wait up to 30 s regardless of `--wait-seconds`, capped at 120 s.
   - `collector-location-overlap` refusal.
   - A thrown collector error during update or rollback ends in exit 5 (restored and healthy) or exit 6 (`kordrun
     recover`).
   - `report` does not accept `--data-dir`.
   - Messages redact absolute paths.
   - The health wait makes a final probe after its deadline, and `status` retries a missed probe once (D021).
   - Copyable commands must include `kordrun check <tgz> --release-hash <hash>` before installing, and then
     `npm install -g --offline <tgz>`.
5. **Roadmap checklist.**
   - Keep `pending: acceptance run` for every live row. Do not claim any live result: the acceptance runs happen after
     this patch.
   - Fixture rows may say `delivered (fixture-tested)`. The coordinator confirms them against the S2 `npm run check`.
   - Add the repair-round tests to the relevant rows: tests/kordrun-repair.test.mjs, tests/kordrun-stall.test.mjs and
     the RT-25 update.

## Ownership

You may edit only these files:
- docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/CONFIG_LOADER.md
- docs/workflow-config/VALIDATION_CASES.md, tests/fixtures/README.md
- README.md, AGENTS.md, CLAUDE.md

You must not edit code, tests or the task audit.

## Rules

- Keep the house style: short, plain sentences, and the existing heading levels.
- Do not invent flags: every command you document must exist in tools/cli/main.mjs `ACCEPTS` and its usage text.
- Use no machine paths and no personal data.
- Do not commit.

Return:
- Files changed, with a one-line summary each.
- Every documented command checked against `ACCEPTS`.
- Anything left pending.
