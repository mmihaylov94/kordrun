Actual result of D028 (W-dayflow, R2-8), as returned in the completion notification.
Usage reported: 21 tool uses, 492885 ms (cumulative as reported).

---

I've fixed R2-8 in AGENT_AUDIT.md and amended the single commit; the final head is **5d4c7a2d19c76b68ddfad341024f989d3f160500**, parent **5292be18a6266a0950935b89e54d363364c1a74d**. It supersedes aa227c2 and keeps the same message. Nothing was pushed, and all checks pass on both platforms.

**The fix (`docs/AGENT_AUDIT.md`, +7/−5):**
- The sentence saying a worktree without the collector-aware store code "cannot be routed: its sessions stay unknown and are deleted" is gone. It now says the collector's `register` and `status` show `routing` / `no routing` based on whether the checkout contains `tools/workflow/audit-store.mjs` with its layout marker. That file mattered only for the old repository hook.
- It also says the Kordrun plugin hook routes bound sessions through the plugin's own packaged store code, so they are attributed and retained whatever the label shows. The label now only describes the checkout. I checked this in the candidate: the plugin runtime imports its own `./audit-store.mjs` and registers bound sessions in the user store for registered repositories.
- I removed "worktrees without collector-aware hook code" from the "Unknown" row of the retention table, because that row made the same incorrect claim.

**Conflict resolution and config check:** unchanged from my previous report.
- CLAUDE.md now has PR #20's Lists text, with its last sentence replaced by this branch's Kordrun sentence. AGENTS.md and README.md merged automatically and read correctly.
- `kordrun.config.json`, the validator and the tests needed no changes, because PR #20 touched none of the files the config is derived from. E-01..E-10 and V-07 have no deltas.

**R2-9, for the PR body:** the config deliberately leaves out two things:
- The Room schema consistency check, which runs in CI (`android-ci.yml`) and is described in `docs/CI.md`.
- The CI flags on `android-build` (`--no-daemon --stacktrace --continue`); the configured command is plain `./gradlew[.bat] build`.

**Checks on 5d4c7a2:**

| Platform | Three-file `node --test` | `validate.mjs` |
|---|---|---|
| Windows (worktree) | 231 tests: 229 pass, 0 fail, 2 platform skips | exit 0 |
| WSL (fresh bundle clone in `/tmp/dfk3`, node 22.23.5 via mise) | 231 tests: 229 pass, 0 fail, 2 Windows-only skips | exit 0 |

- **Loader** (candidate `e71e3b35…`, run on aa227c2): ok for windows and linux, with no diagnostics or warnings. The project file hash is `b9320620…a17ba`. The config bytes are identical at 5d4c7a2, so I did not re-run it.
- **`docs/tasks`:** `git diff origin/main --stat -- docs/tasks` is empty, and the tree is clean.

**Still open:** the live CLI evidence (`evidence/003-dayflow-live-cli.md`) was produced at 87b0818 with the older candidate `75aaf486…`. The final head is now 5d4c7a2 and the candidate is `e71e3b35…`; whether to re-run the live flow is your call. Nothing else was unexpected.
