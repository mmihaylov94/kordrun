D044, W-tests (resumed): F001 repair round 1 of 2. Harden your lock tests (review finding F5) and cover the new takeover claim file (finding F2).

Review: follow-ups/F001/agents/042-reviewer-lock-result.md. Dispositions: follow-ups/F001/decisions.md F-D5. You own
`tests/override-runtime.test.mjs`. W-impl-a is changing the takeover in parallel (prompt
follow-ups/F001/agents/043-implementer-a-repair1-prompt.md). The interface:
- The claim file is `<lock>.takeover`, created `wx` while a dead-owner lock is taken over and removed afterwards.
- An existing claim gives exit 3 `task-locked`, with the reason containing `taking over`, and leaves both files
  unchanged.
- The recovery text contains `<git-dir>/kordrun/locks/<name>.lock.takeover` and `git rev-parse --git-dir`.
- The stale note is unchanged.

1. **F5 host name.** Do not forbid the real host name as a plain substring of text that contains the fixed message
   template. Either run the CLI under a preload that fakes `os.hostname()` with a unique token and forbid that token, or
   forbid it only after removing the fixed template text. No RC-11-style false failures.
2. **F5 dead PIDs.** Expected-success takeovers (OV-24 own-space dead owner, and similar) must not depend on a
   just-exited PID staying unused. Use the deterministic `KILL_OUTCOME` preload, so the PID check reports ESRCH, with a
   PID guaranteed not to be the runtime's own. Expected-refusal cases may keep real dead PIDs, because a reuse only makes
   them refuse more.
3. **F5 OV-25a.** Assert that the refusal reason is the "another process space" one, not just any `task-locked`.
4. **F2 coverage.**
   - A dead same-space lock with an existing claim file is refused (`taking over`), and both files keep their bytes.
   - A successful takeover leaves neither a claim file nor a `.stale-` file.
   - A directory at the claim path is refused.
   - Assert the recovery text substrings above.
   - If practical, a deterministic two-contender takeover: the second contender is spawned inside the first one's claim
     window by a preload, and only one of them enters.
5. After W-impl-a's code lands (the coordinator will tell you), run `node --test tests/override-runtime.test.mjs` once
   as the sole runner and report the exact counts. Also show that the new F2 tests fail on the D038 code (before D043),
   for example by checking them against `git stash`-free copies in your scratch clones.

Write `<scratch>` instead of the session scratch directory path in your report. Report: the diff summary, what each
change proves, and the results.
