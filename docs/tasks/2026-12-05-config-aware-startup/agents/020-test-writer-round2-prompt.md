# D020 — test writer T1 (resume of W-tests) — repair round 2 test

decisions.md D-06, n1: add a test for a post-checkout hook that exits 1 only on the real switch in
existing-remote mode (branch present only on `upstream`). Assert: the §5.2 output, the
`git branch -d <b>` line followed by the conditional `git update-ref -d refs/heads/<b> <baseCommit>`
fallback, no task files, and nothing rewound. Also extend M1(ii), or an existing worktree-cleanup
test, to check that a pre-existing unrelated prunable worktree entry (a separate linked worktree
whose directory you delete beforehand) is still listed after a refused start, because the prune now
runs only when our temporary entry remains. I1 is implementing concurrently
(agents/019-implementer-i1-round2-prompt.md). Do not run the suites until told that I1 has joined.
`node --check` is fine. Report the new tests.
