# D028 result (W-docs, APPLY, repair round 2, completed)

Exact final report copied from the completion notification. Reported usage: 13 tool uses, 31589 ms, 182080 subagent
tokens.

---

I applied the N2 and C12 edits to all three files. I ran no tests. The `baseline_review` behavior is written from the C12 decision, not from code. `device-scope.mjs` doesn't implement it yet (the C11 branch is still there), so the docs describe it ahead of Implementer A.

**N2 (`docs/USER_WORKFLOWS.md`, device section)**
- `device.targeted-needs-case` now covers the targeted requirement.
- `device.scope-needs-case` is now only for an empty `expanded` or `full` scope.
- The wording is now "no reused case from inspectable version 2 evidence".
- The rule list is introduced with "include the following" and points to `tools/workflow/device-scope.mjs` for the full list.
- I added `device.none-with-cases`, `device.reuse-case-unknown`, `device.reuse-automatic-not-neutral`, `device.retry-unknown` and `device.retry-limit-exceeded` to that list.

**C12**
- **`docs/USER_WORKFLOWS.md`:**
  - A paragraph says that when `shared_paths` is declared, `device: null` is checked like scope `none`.
  - It gives `device.expansion-required` when a baseline shows a shared-path change, and `device.expansion-unverifiable` when there is no baseline.
  - It describes the optional `baseline_review: {reviewer, rationale}`, which lets `none` or `targeted` pass with no baseline and never overrides an observed change.
  - The `not-applicable` bullet and the expansion remedy now mention it.
- **`plugin/skills/test/SKILL.md`:** the "fill `device` only when device acceptance applies" sentence now says to always write a device section when `shared_paths` is declared (at least scope `none` with a reason), and to add `baseline_review` when there is no prior.
- **`plugin/docs/AUDIT.md`:** the device fields line now mentions `baseline_review` and the null-device rule. It also lists `device.expansion-required`, `device.expansion-unverifiable`, `device.targeted-needs-case` and `device.scope-needs-case`.

I found no test that asserts text in the test skill or `AUDIT.md` (see my earlier draft report). Two details are unconfirmed: the `device_status` semantics for a missing section under declared shared paths (I kept `not-applicable`), and whether Implementer A's final code names the remedy the same way.

Files changed:
- `c:\Users\mmiha\Programming\kordrun-verification\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\skills\test\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun-verification\plugin\docs\AUDIT.md`
