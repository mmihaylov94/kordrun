# D040: W-docs (resume, APPLY), post-acceptance documentation update

Acceptance of S4 (commit a20d5ff) is done. Read evidence/017-check-and-acceptance-s4.md, evidence/018-live-identity-path-real-account.md,
decisions/011-round3-review-dispositions.md and agents/039-reviewer-s4-result.md (findings M1, M3, N1, N2). Apply:

1. **Roadmap step 7 checklist** (docs/WORKFLOW_PLATFORM_ROADMAP.md), with links to the task evidence files:
   - Row 3: `delivered (live-checked)`: the same release_hash and tarball sha256 from a fresh Windows clone, a CRLF-forced
     clone and a fresh WSL2 clone (evidence 013, 018).
   - Row 5 live part: LF and CRLF copies gave one collector version (evidence 013) and an edited installed file is refused
     by `verify` (evidence 014): live-checked. The collector's own start-time refusal of an edited app file is
     fixture-tested only; say so.
   - Row 13: `delivered (live-checked)`: `npm install -g --offline --ignore-scripts` into an isolated prefix, init to
     remove with the installed command (evidence 014, 015), `kordrun` resolved on PATH (evidence 018).
   - Row 14: `delivered (live-checked)` (evidence 014): name what it showed (healthy collector at each version, events
     recorded and reported across the upgrade, the failed T3 update restored with exit 5, rollback, remove keeping data).
   - Row 15: `delivered (live-checked, read-only)` (evidence 018), plus the temporary schema 1 plugin refusal in both modes.
   - Row 16: leave `pending: documentation review` (the review of this update follows).
   - Row 17: unchanged (hosted checks).
   - The step 7 progress paragraph: state that acceptance ran on the frozen S4 candidate in an isolated Windows service
     trial and a WSL2 portable run, the accepted release identity (`0.3.0-dev.0.r1a01452ef3fa`, release_hash `1a01452e...`)
     and that later commits change only documentation, so the final tarball's release_hash differs (link evidence 017).
     Mention that a fourth (extra, user-authorized) repair round fixed plugin-only store compatibility.
2. **README.md, AGENTS.md, CLAUDE.md**: replace "fixture-tested, with live acceptance pending in the roadmap step 7
   checklist" (or the equivalent wording) with "fixture-tested and accepted in isolated live runs (roadmap step 7
   checklist)". Change nothing else in those files.
3. **USER_WORKFLOWS.md and AGENT_AUDIT.md** (decision 011):
   - M3: the `marker-not-file` refusal applies to `init`, `update`, `rollback`, `recover` and `check`, and to `remove`
     and the other commands only when they first recover a pending record; replace "every command that changes the
     installation".
   - M1: for a plugin-only installation with a pending record, a store that cannot be resolved or has an unsupported
     layout also blocks `recover` and `remove` until it is fixed (exit 1, nothing changed); name the fix (the
     environment variables or the machine-local file).
   - N1: add `DAYFLOW_AUDIT_HOME` to the plugin-only resolution order (after `KORDRUN_AUDIT_HOME`).
   - N2: one sentence: `--data-dir` on `check` or `init --no-collector` checks that store, but later commands and the
     plugin runtime resolve the store from the environment, so pass the same store both ways.

Edit only those six files. Do not claim hosted CI results. Report the exact changes. Keep your turns few.
