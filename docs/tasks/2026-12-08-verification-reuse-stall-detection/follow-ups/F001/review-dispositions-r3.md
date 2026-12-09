# F001 review dispositions, gate

Review: [agents/042-reviewer-recheck-result.md](agents/042-reviewer-recheck-result.md) (snapshot bedcaa70…, decision: close). Earlier dispositions ([review-dispositions-r1.md](review-dispositions-r1.md), [review-dispositions-r2.md](review-dispositions-r2.md)) stay as recorded.

- F1, F2: resolved (F001-C1a, F001-C1b), verified by [evidence/005-checks-f3.md](evidence/005-checks-f3.md).
- N2 (Minor): disclosed as a known limitation, not repaired. A user or usage-limit wait left open from before the outcome still decides the classification during a CI wait opened after it (`waiting-user` or `usage-limit-pause` instead of `waiting-ci`); in the rare case of a usage-limit wait with a reset still ahead it can read `probable-stall` after reset plus grace. It needs a wait that was never ended, which the guide already says to record; before F001 these cases read `idle`, which was also wrong. A fix needs waits scoped per follow-up scope in `waitsFromRecords` and the classifier, which this round deliberately did not take (both repair rounds for the finding set are spent). Follow-up candidate.
- N3 (Nit): no action; the state assertion already proves which CI wait is chosen.
- Known limitation from round 2 stays: an unended CI wait keeps counting in `measures.wait_ms`.
