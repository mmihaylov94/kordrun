<!-- Coordinator note: actual final report of D030 (runtime af5bd8e22fce47edd), copied from the
task notification; no change. -->

All five files pass with no failures. I found no implementation defects and weakened no assertion. I did not run `npm run check`.

| File | Tests | Pass | Fail | Skip | Duration |
|---|---|---|---|---|---|
| `tests/ci-readiness.test.mjs` | 85 | 85 | 0 | 0 | 104 s |
| `tests/command-render.test.mjs` | 20 | 20 | 0 | 0 | under 1 s |
| `tests/shell-probe.test.mjs` | 38 | 24 | 0 | 14 | 16 s |
| `tests/verification.test.mjs` | 39 | 39 | 0 | 0 | 65 s |
| `tests/delivery-context.test.mjs` | 21 | 21 | 0 | 0 | 80 s |

The 14 shell-probe skips are PowerShell 7 and Linux bash, which this host doesn't have. Git Bash and Windows PowerShell 5.1 ran.

**Changes this round**
- **Own error corrected:** my `in_progress` assertion error was already fixed, and the test now passes.
- **B's diagnostic codes:** the invalid-exclusion cases now assert the code as well as exit 2 and the pointer:
  - `exclusion-workflow-not-applicable` for a workflow outside the inventory or not applicable.
  - `exclusion-workflow-not-skipped` for no skipped run, only an unrecognised run, or an unreadable run list.
  - `bundle-exclusions` for both or neither of `check` and `workflow`.
  - `exclusion-duplicate` for a workflow listed twice. This case is new.
- **Fixture fallout:** only the M-2 encoding test was affected by the provider binding. It now supplies a consistent UTF-8 BOM `check_runs` source. The `verification.test.mjs` installed-artifact (AC14) step and `delivery-context.test.mjs` needed no change.
- **B's deviation 2, fail-closed choices:**
  - A matching run that is skipped or neutral is blocked with `required-check-skipped`.
  - A matching run in an unknown status or conclusion is unverified with `check-unverified`.
  - A same-name rollup CheckRun with no on-head check run is unverified with `check-provider-mismatch`.
  - Check runs from an earlier commit never count for the intended head.
- **B's deviation 1, mirrored legacy entries:**
  - A legacy `checks[]` entry with an `app_id` and the same name in `contexts` gives exactly one bound requirement. A status context does not satisfy it.
  - A `contexts` name with no `checks[]` entry stays unrestricted alongside the bound one.

All of this is in `c:\Users\mmiha\Programming\kordrun\tests\`: `ci-readiness.test.mjs`, `ci-fixtures.mjs`, `command-render.test.mjs`, `shell-probe.test.mjs` and `verification-fixtures.mjs`.
