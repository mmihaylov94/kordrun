# D025 — test writer (resume of W-tests) — F001 GREEN run on the frozen snapshot

I1 has fixed the cleanup in tools/workflow/project-context.mjs (follow-ups/F001/agents/024-implementer-i1-fix-result.md).
The snapshot is frozen at fingerprint 48345a8bed5495e7cc0241a812485e4e8b4e4ec0952a2c19922285f93f5448a3
(follow-ups/F001/evidence/002-content.json). You are the only runner on it. The reviewer and the docs drafter
are read-only in parallel.

1. Small test-only edits are allowed, and they change the snapshot, so make them **before** running:
   - Rename RT-08 (tests/config-runtime.test.mjs:438) and update its comment at :453. They still say
     "prune fallback", but that fallback no longer exists: a dirty temporary worktree is now removed by
     `git worktree remove --force`. Keep the assertions unless they are wrong for the new behaviour; never
     weaken them.
   - If a needed assertion is missing, add it. In particular, regression 1 must prove that the fallback path
     really ran after the fix: the simulated `worktree remove` failure is logged, and the unrelated entry and
     its metadata are unchanged.
2. Then run, once, on the resulting content, and report the exact commands and counts:
   - `node --test --test-name-pattern "F001" tests/config-runtime.test.mjs`
   - `node --test tests/config-runtime.test.mjs tests/plugin.test.mjs tests/config-contract.test.mjs`
   - `node --test tests/workflow.test.mjs`, if that file exists; otherwise name the suite in package.json
     `scripts.test` that covers start-task and record it.
   Save each run's full output to a file in the coordinator scratch directory
   (C:\Users\mmiha\AppData\Local\Temp\claude\s\803292449111\scratchpad\green-*.txt) and give the paths.
3. Report, compactly:
   - any test edits, with the reason;
   - per-item status of regressions 1–4 after the fix, set against the RED results;
   - the suite counts;
   - which faults are simulated and which hook is real;
   - limitations.

If a run fails, do not change production code: report the failure exactly.
