# Review dispositions, repair round 2 (re-review: agents/025-reviewer-recheck-result.md; checks: agents/024-check-runner-s2-result.md)

S2 verification: `npm run check` exit 1 (1900 tests, 1851 pass, 1 fail AC-13 collector-started, 48 skipped;
evidence/004-checks-s2.md, correction 005); `tests/kordrun-recovery.test.mjs` standalone 17/17 pass. Classified by
decision C13 as pre-existing intermittent local failure; not reported as a pass.

| Finding | Disposition | Owner | Action |
| --- | --- | --- | --- |
| Original 12 findings | Closed (reviewer verdicts) | — | — |
| N1 `device: null` skips shared-path rules | Accept; decision C12 | Impl A + tests + docs | Null evaluated as `none` when shared paths are declared; optional `baseline_review` for no-baseline `none`/`targeted`; review never overrides `expansion-required`. |
| N2 device-rule list wording | Accept | Docs | Fix `device.targeted-needs-case` name, "no reused case from inspectable version 2 evidence", list all device codes or say "include". |
| AC-13 | C13 | — | Report in outcome and PR; hosted checks decide. |

Repair round count: 2 of at most 2. Unresolved blockers after this round produce a checkpoint, not a new agent.

## Re-review of round 2 (agents/030-reviewer-recheck2-result.md)

- N1 closed, N2 closed, fixture changes do not weaken coverage, no regressions found.
- Nit (empty review text assertion accepts two codes; code always yields `device.shape`): documented, not fixed. Both
  repair rounds are used, the assertion still fails if blank text were accepted, and changing a test after the S3
  freeze would need another full run. Listed as a follow-up in the outcome.
- Gate: pending the S3 `npm run check` result.
