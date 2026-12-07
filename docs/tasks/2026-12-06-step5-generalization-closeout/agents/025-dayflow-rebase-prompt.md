W-dayflow: rebase the Dayflow PR branch onto the new Dayflow main and re-verify. Work only in the worktree
C:/Users/mmiha/Programming/dayflow-kordrun-config (branch feat/2026-12-06-kordrun-config, local commit 87b0818, never
pushed). Never touch the main checkout C:/Users/mmiha/Programming/dayflow; it is in active use by the owner.

Facts: origin/main is now 5292be1 (Dayflow PR #20, Lists with scheduling, merged after 2885467). A read-only
`git merge-tree --write-tree --name-only main feat/2026-12-06-kordrun-config` reports a content conflict in
CLAUDE.md; AGENTS.md and README.md auto-merge.

Steps:
1. Fetch is not needed (origin/main is already 5292be1 locally). Rebase the branch onto origin/main and resolve
   CLAUDE.md (keep both PR #20's text and this branch's Kordrun guidance; re-read the AGENTS.md/README.md auto-merge
   results for sense). Keep one commit with the same message. No push, no force, no gc/prune/worktree commands.
2. Re-check the active kordrun.config.json against the new main: new or changed Gradle modules or commands, CI
   workflow names or jobs (.github/workflows), docs that AGENTS.md now asks agents to read (docs[] and `when`), agent
   definitions and caps (.claude/agents/dayflow-*.md), manual gates, branch policy. Update the config, validator and
   tests only where the new main requires it; report E-01..E-10 and V-07 again with any delta.
3. Re-run the Dayflow checks on the rebased commit: the three-file `node --test` run and `node tools/workflow/validate.mjs`
   on Windows (worktree) and on WSL (a fresh bundle clone in /tmp, as before; node 22 via
   `mise exec node@22.23.5 --`). Run the Kordrun loader from the current Kordrun candidate
   (C:/Users/mmiha/Programming/kordrun/dist/claude-plugin/e71e3b350687f54e4335ed3a83b0e2ec09905256391cba3957639e1e853a7f0b)
   for windows and linux on the rebased config and report ok/diagnostics.
4. Confirm `git diff origin/main --stat -- docs/tasks` is empty on the rebased branch.

Report: the new commit SHA and parent, the conflict resolution summary, any config/validator/test changes with
reasons, E-01..E-10/V-07 deltas, the test and validator results per platform, loader results, and anything unexpected.
