<!-- Coordinator note: actual final report of D011 (runtime af5bd8e22fce47edd), saved verbatim. -->

All three D011 items are done. The combined run `node --test tests/plugin.test.mjs tests/verification.test.mjs tests/ci-readiness.test.mjs` passed 102 of 102 with 0 failures and 0 skipped. I did not run `npm run check`.

**1. `tests/plugin.test.mjs`**
- I added `command-render.mjs`, `verification.mjs`, `delivery.mjs` and `ci-readiness.mjs` to the hardcoded runtime-file list in the CRLF identity test. That is the only change to the file.
- The file passes on its own.

**2. `tests/verification.test.mjs` runtime**

| Run | Time |
|---|---|
| Before | 382 s, 38 subtests |
| After, run alone | 88.1 s, 33 subtests |
| After, in the combined run | 126.8 s for the configured-flow test |

- The 126.8 s was measured while three test files ran concurrently on the same machine.
- Alone, the file is just under the ~90 s target, so there is little headroom.
- **What changed:** one shared configured repository and one cached selection and manifest. The validation matrices now use the exported pure functions (`validateDecisions`, `evidenceShapeDiagnostics`, `leakPointers`), plus a small set of CLI cases per exit code. The 17 invalid-evidence variants are built together and checked through concurrent read-only `verify check` calls (`checkMany` in `tests/verification-fixtures.mjs`).
- **Coverage:** the subtest count dropped because I merged several into one. No assertion was removed or weakened, and the leak scan keeps the CLI cases.
- **Hosted job:** I have not measured the 15-minute Windows job. If it is tight, the largest remaining costs are the reuse test (7 s), the installed-artifact test (7 s) and the invalid-evidence test (5.6 s).
- **Fixture fix:** `checkMany` in `tests/verification-fixtures.mjs` contained a literal newline inside a string, which was a SyntaxError. It is now a template literal.

**3. Earlier same-branch task whose latest delivery record lacks `open_items`**
- **Helper:** `recordLegacyDelivery` in `tests/verification-fixtures.mjs` records a checkpoint and a delivery through the real CLI. It then deletes `open_items` from the stored delivery record, the same way `workflow.test.mjs` does for its legacy case.
- **`tests/delivery-context.test.mjs`:** a new test checks the `earlier_tasks` output.
- **`tests/ci-readiness.test.mjs`:** a new subtest checks `observed.branch_tasks` and `carried_gates`.
- **What the runtime returns:**
  - **Earlier task with items recorded:** the checkpoint items stay listed as `open_items: ['…']` with `reconciled: false` and `source: 'delivery'`. ci-readiness turns them into a pending, unsettled carried gate.
  - **Earlier task with no items recorded:** it is listed as `reconciled: false` with `open_items: []`, so it creates no gate.
- **Answer to your question:** that second case is unreconciled-without-gate, but only when nothing was recorded. A delivery record cannot hide items an earlier checkpoint already recorded.
- **Is this a defect?** I think not, and I did not treat it as one. The test asserts the behaviour as it is.

**Other results**
- I found no implementation defects. Every failure along the way was a mistake in my own test or fixture code.
- **Gaps unchanged from the D008 report:**
  - The real `./gradlew.bat` is forbidden.
  - The PowerShell tool session is the coordinator's AC19.
  - There is no workflow-YAML discovery.
  - `integration_id` is not enforced.
  - `task.extra_verification` has no project-level setter.
  - A reuse chain longer than 10 is untested.
  - The Windows batch `%x` diagnostic is untested on Linux.
  - pwsh and Linux bash probes were not run locally.
- **For the coordinator and implementer A:** `package.json` should list the five new test files, and `tests/package.test.mjs` asserting that is outside my ownership.

Files are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `plugin.test.mjs`
- `verification.test.mjs`
- `verification-fixtures.mjs`
- `ci-readiness.test.mjs`
- `delivery-context.test.mjs`
