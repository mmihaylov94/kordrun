## Repair round 2: review gate closed (W-reviewer, snapshot 29087709…, read-only)

**Verdict:** N1–N5 are fixed in the files, and no blocker or major finding remains. I am closing the review gate on your round-2 result. I did not run any checks.

### N1–N5 in the files
- **N1, resolved.** `plugin/docs/WORKFLOW.md:157-161` now says "two live samples". It also says a resumed run and an automatic continuation were not refused by the earlier count, and that a full fresh budget was not exercised. This matches evidence 001 and 002 and the contract at :358.
- **N2, resolved.** `plugin/docs/AUDIT.md:62-64` now includes refused reuse (unknown runtime ID or another parent session). This matches the rule enforced at `task-record.mjs:487`.
- **N3, resolved.** `plugin/docs/FOLLOW_UP.md:40` now reads "runtime ID null until the result supplies it", which fits record-before-call.
- **N4, resolved.**
  - `tests/verification.test.mjs:912-939`: `codeOnly()` now treats the contents of `${…}` as code, including nested braces.
  - :941-955: the self-test lets comments, strings and template text pass. It flags `${process.env.X}`, `process['env']`, `globalThis.process`, a destructured `process` and `process` followed by a newline and `.env`.
  - :974: the `dispatch-profile.mjs` guard rejects `\bprocess\b`.
  - Regex literals are still not special-cased. The comment at :910 says so; that is acceptable.
- **N5, resolved.** `docs/WORKFLOW_PLATFORM_ROADMAP.md:58` now says the `model` override for kordrun agents "is documented by Claude Code, not live-observed". The "not established" left on that line refers only to full-budget resumed runs and definition reload, which is accurate.
- **N6** was accepted as it is (D-28); it only affects an error message.

### Gate
- **Basis:** your round-2 `npm run check` exited 0, with 1059 tests, 1040 passed, 0 failed and 19 skipped. Content was the same before and after the run (evidence/009, 010, 011). The scoped `verification.test.mjs` run passed 40 of 40.
- **Outside this gate:** AC17 is still open. The required Linux and Windows CI checks have to pass on the final PR head, and they belong to delivery.
- **Final outcome must say:** the new profile path is covered by fixtures only. The `model` parameter overriding the definition is documented, not live-observed. A full fresh turn budget for a resumed run was never exercised.
