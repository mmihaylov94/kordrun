<!-- Coordinator note: Final report from W-docs for D040, as returned. -->

I applied the post-acceptance documentation update to the six files. I did not run any tests or commands, and I claim no CI results.

**Wording corrections**
- The brief says "fourth" repair round. Following your correction, the roadmap says "third", and calls it extra and user-authorized.
- I could not tell from the evidence which mode (Windows service trial or portable) ran the temporary schema 1 plugin refusal. Evidence 014 and 015 each list `check-legacy-plugin` as passed. Row 15 says "in both the service trial and the portable run" and cites both.
- For row 5, I took "edited installed file refused by `verify`" from your brief and cited evidence 014. I did not read that part of 014, so please confirm it.

**`docs/WORKFLOW_PLATFORM_ROADMAP.md`**
- Header: "live acceptance is pending" now reads "acceptance ran in isolated live runs (step 7 checklist)".
- Step 7 progress: I added an *Acceptance* paragraph.
  - It covers the frozen candidate S4 (`a20d5ff`) in the isolated Windows service trial (evidence 014), the WSL2 portable run (015) and the read-only checks (018), with a link to 017.
  - It names the accepted release `0.3.0-dev.0.r1a01452ef3fa` (release_hash `1a01452e…`) and says later commits are documentation only, so the final tarball's release_hash differs.
  - It says the extra repair round fixed plugin-only store compatibility, and that hosted CI is not part of this acceptance.
- Checklist rows:
  - Row 3 is `delivered (live-checked)`: the same release_hash and sha256 from a fresh Windows clone, a CRLF-forced clone and a fresh WSL2 clone (013, 018).
  - Row 5 is `delivered (live-checked)`. LF and CRLF copies gave one version (013), and an edited installed file is refused by `verify` (014). The collector's own start-time refusal of an edited file stays `delivered (fixture-tested)` and says so.
  - Row 13 is `delivered (live-checked)`: isolated prefix, `init` to `remove` (014, 015), and `kordrun` resolved on PATH (018).
  - Row 14 is `delivered (live-checked)`: a healthy collector at each version, events recorded and reported across the upgrade, the failed T3 update restored with exit 5, rollback, and `remove` keeping the data (014).
  - Row 15 is `delivered (live-checked, read-only)`: the schema 1 plugin refused as `different-version`, the legacy collector refused with an empty Claude directory, and the temporary schema 1 plugin refused by `check`.
  - Rows 16 and 17 are unchanged.

**`README.md`, `AGENTS.md`, `CLAUDE.md`**
- Each one phrase changed to "accepted in isolated live runs (roadmap step 7 checklist)". Nothing else in them changed.

**`docs/USER_WORKFLOWS.md` and `docs/AGENT_AUDIT.md`**
- **M3:** `marker-not-file` now applies to `init`, `update`, `rollback`, `recover` and `check`. `remove` and the other changing commands refuse only when they first recover a pending record. This replaces "every command that changes the installation".
- **M1:** for a plugin-only installation with a pending record, a store problem also blocks `recover` and `remove` (exit 1, nothing changed). The fix is to correct the environment variables or the machine-local file.
- **N1:** `DAYFLOW_AUDIT_HOME` is added after `KORDRUN_AUDIT_HOME` in the plugin-only resolution order.
- **N2:** `--data-dir` on `check` or `init --no-collector` checks that store, but later commands and the plugin runtime resolve the store from the environment, so pass the same store both ways.
