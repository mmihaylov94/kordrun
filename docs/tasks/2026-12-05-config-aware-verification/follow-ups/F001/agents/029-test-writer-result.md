<!-- Coordinator note: actual final report of D029 (runtime af5bd8e22fce47edd), copied from the
task notification. The harness delivered `&&` as HTML entities; they are decoded here. No other change. -->

The F001 regressions are written, but I haven't done the final four-file run because you haven't yet told me both implementers have joined. Implementer A's `command-render.mjs` change and most of B's `ci-readiness.mjs` change were already in the tree before my first run. So I couldn't show the tests failing against pre-fix code, and no fail-first record exists. B's CI skill edit was not in the tree yet; `plugin/skills/ci/SKILL.md` is untouched.

**What I wrote**
- **R-1 provider identity** (`tests/ci-readiness.test.mjs`, test "F001/R-1 ..."):
  - **Provider-bound requirements:** a correct ruleset `integration_id` is ready and `required_set.requirements` records it as `{context, provider_id, source}`. `github_required` still lists names, `integration_ids` is gone, and each check carries a `providers` entry. The slurped array of pages is accepted.
  - **Same-name results from the wrong source:** a `StatusContext` success only, or a same-name check run from another app only, gives `check-provider-mismatch`. A mixed case reports only the mismatched name.
  - **Evidence states:** `check_runs` not observed gives `provider-evidence-missing`. A gh error, or a JSON body without a `check_runs` array, gives `provider-evidence-unreadable`.
  - **Failing and pending runs:** a matching provider run that fails blocks, and one that is pending is pending, even when the rollup says success. A failing Actions check in a consistent rollup also blocks.
  - **Unrestricted requirements:** a missing or null `integration_id`, legacy `contexts`, and `app_id` of -1 or null keep today's behaviour, with `provider_id: null`.
  - **Legacy and admin shapes:** a positive `app_id` binds. Both the branch shape and the admin shape are covered, each for ready, mismatch and unrestricted.
  - **Two requirements for one name:** one bound plus one unrestricted, and two different providers.
- **R-2 workflow results** (same file, test "F001/R-2 ..."):
  - **Skipped, neutral and unrecognised runs:** skipped and neutral give `workflow-run-skipped-without-exclusion`. An unrecognised conclusion or status gives `workflow-run-unrecognized`. Each is tested with and without emitted checks, with an empty `expected_checks`, and with a required or expected check missing or pending on the workflow.
  - **Valid `{workflow, reason}` exclusions:** they cover only skipped and neutral runs, give ready, and cannot satisfy a required check. They do not cover an unrecognised run next to a skipped one, and a failing run still blocks.
  - **Invalid exclusions (exit 2):** a workflow not in the inventory, not applicable, with no skipped run, with only an unrecognised run, with both `check` and `workflow` set, or with neither. I assert exit 2 and the `/exclusions/0` pointer, not specific diagnostic codes, since the plan doesn't name them.
  - **Mixed and legitimate cases:** a success run next to a skipped run stays unverified until excluded. An empty `expected_checks` with only successful runs stays ready. The existing `{check, reason}` exclusion form still works.
- **`tests/ci-fixtures.mjs`:**
  - Added `providerRun`, `checkRunsPage`, `checkRunsPages`, `checkRunsFromRollup`, `ACTIONS_APP_ID` and `OTHER_APP_ID`.
  - `rulesWith` takes `integrationId` (`false` omits it, `null` sends null), and `legacyBranch` and `adminProtection` take `appId`.
  - `writeGhCase` takes `checkRuns` and by default emits a `check_runs` source consistent with the rollup (`null` means not observed).
  - These `check_runs` fixtures are constructed from the REST shape. No live sample is stored.
- **R-3 golden strings** (`tests/command-render.test.mjs`):
  - The existing Git Bash goldens now carry `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` after `&&`.
  - Two new tests check the prefix appears exactly once, with no `export`, and that Linux POSIX and PowerShell lines are unchanged.
- **R-3 probes** (`tests/shell-probe.test.mjs`):
  - The old test that accepted an MSYS-converted result is replaced by exact-literal tests.
  - One covers `/probe-leading-slash` alone. Another covers all of `/probe-leading-slash`, `--opt=/x/y`, `/a:/b`, `//double`, `-I/inc`, `key=/v`, `x;/y`, `/` and `C:/kept` in one call, compared element by element.
  - A third checks exit status 7 and a missing program with path-like arguments.
  - The existing literal, cwd, exit-status and missing-target probes are kept, with harmless fixtures only.

**Scoped results so far (not the final run)**

| Run | Counts |
|---|---|
| `command-render.test.mjs` | 20 of 20 pass |
| `shell-probe.test.mjs` | 24 pass, 14 skipped, 0 fail; Git Bash and powershell.exe ran, pwsh and Linux bash were skipped as "not run" |
| `ci-readiness.test.mjs`, F001 tests only | 19 of 21 pass; the 2 failures are one failed subtest and its parent |

The one failing subtest was my own error. I asserted a required check's state as `pending`, but it is `in_progress`. I corrected the assertion and have not re-run it. I changed no other assertion.

Whether the existing ci-readiness tests still pass now that every case emits `check_runs` is unknown. I only ran the F001 subset. That is the main risk for the final run, along with anything B is still changing.

Tell me when both implementers have joined and I'll run `node --test` on the four files once and report counts per file. Files are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `ci-readiness.test.mjs`
- `ci-fixtures.mjs`
- `command-render.test.mjs`
- `shell-probe.test.mjs`
