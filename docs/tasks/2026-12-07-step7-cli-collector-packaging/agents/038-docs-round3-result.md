<!-- Coordinator note: Final report from W-docs for D038, as returned. -->

All four D038 documentation changes are in the three allowed files. I changed no roadmap status, made no commits and ran no tests.

**`docs/USER_WORKFLOWS.md`**
- **First-`init` exit 6:** the exit-code list now says exit 6 also covers a first `init` whose collector install threw (outcome `restore-failed`, collector state `install-failed`). It sits next to the existing exit 4 wording.
- **`marker-not-file`:** a new paragraph says that if `install.previous.json` is a folder or a link, every changing command exits 1 with nothing changed. `status` warns, `doctor` counts it as a problem, and `next` prints the manual step. I did not quote the code's exact manual-step text, so the paragraph says to remove it by hand after checking it.
- **Overlap rule:** an install folder inside `releases/` is now also refused, with the reason that the release store is pruned.
- **Plugin-only audit store:** a new paragraph covers `check`, `init`, `update`, `rollback` and `doctor`.
  - They check the store the plugin runtime uses: `--data-dir` (`check` and `init` only), otherwise `KORDRUN_AUDIT_HOME`, the machine-local file or the default.
  - They refuse `incompatible-audit-layout` or `audit-store-unresolved` with exit 1, and `doctor` reports them as problems.
  - Under the trial guard with nothing set there is no store to check.

**`docs/AGENT_AUDIT.md`**
- The "Packaged collector update and restore" section now has the first-`init` exit 6 case, with no previous collector to restore and `kordrun recover` in `next`.
- It also has the `marker-not-file` refusal (exit 1, `status` warns, `doctor` problem, manual step in `next`).
- The overlap text now includes "lies inside `releases/`".
- A new paragraph states the plugin-only audit store rule.

**`docs/WORKFLOW_PLATFORM_ROADMAP.md`**
- Checklist row 4 (compatibility and `check`) now lists `tests/kordrun-plugin-only.test.mjs`, with a note that plugin-only installations check the audit store layout. No other row names the step 7 test files in a way that needed it.

The `doctor` behavior comes from the implementer's report for D035, which says it did not see `doctor` report an incompatible layout in a run. I did not read the `tests/kordrun-plugin-only.test.mjs` file, so the "(fixture-tested)" status for row 4 depends on that test passing.
