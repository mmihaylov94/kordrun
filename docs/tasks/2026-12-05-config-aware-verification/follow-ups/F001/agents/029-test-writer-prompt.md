# D029: test writer (resume): follow-up F001, regression tests for R-1, R-2 and R-3

Follow-up F001 on PR #7. Read follow-ups/F001/plan.md (the interfaces are settled, plus the Tests
section) and follow-ups/F001/evidence/001-reproductions.md. Paths are relative to the task directory.
Implementer A (D027, `command-render.mjs`) and implementer B (D028, `ci-readiness.mjs` and the CI
skill) are working in parallel. Do not edit `tools/` or the skills.

Write meaningful regressions and avoid hollow assertions:
1. **`tests/ci-readiness.test.mjs` and `tests/ci-fixtures.mjs` (R-1):**
   - Add a fixture for the `check_runs` source (an object and a slurped array of pages).
   - Cases:
     - correct provider (ruleset `integration_id` and legacy `app_id`, branch and admin shapes);
     - a same-name `StatusContext` success only, giving `check-provider-mismatch`;
     - a same-name check run from another app only, giving the same;
     - `check_runs` not observed, giving `provider-evidence-missing`;
     - `check_runs` unreadable (gh error), giving `provider-evidence-unreadable`;
     - a matching provider run that fails or is pending;
     - an unrestricted requirement (`integration_id` absent, legacy `contexts`, `app_id` -1 or null)
       keeping today's behaviour;
     - two requirements for one name, one bound and one unrestricted.
   - Check `required_set.requirements`.
2. **`ci-readiness` (R-2):**
   - Skipped, neutral and unrecognised workflow results, each with and without emitted checks, with
     an empty `expected_checks`, and with a declared or required check pending on that workflow.
   - Valid workflow exclusions, which still cannot satisfy a required check.
   - Invalid workflow exclusions (exit 2): a workflow not in the inventory, not applicable, or with no
     skipped run.
   - A mixed success-plus-skipped run case.
   - The legitimate empty-`expected_checks` all-success case staying ready.
3. **`tests/command-render.test.mjs` (R-3):** golden Git Bash strings with the
   `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` prefix. PowerShell and Linux POSIX strings unchanged.
4. **`tests/shell-probe.test.mjs` (R-3):**
   - Assert the exact received arguments for `/probe-leading-slash`, `--opt=/x/y`, `/a:/b`,
     `//double`, `-I/inc`, `key=/v`, `x;/y`, `/` and `C:/kept` under every available shell (Git Bash,
     powershell.exe, pwsh, Linux bash).
   - Remove the acceptance of an MSYS-converted result.
   - Keep the existing literal, cwd, exit-status and missing-target probes. Harmless fixtures only.

First write the regressions against the current code. Run only the new or changed tests once, to
show they fail where expected, and record that. When both implementers have joined (the coordinator
will message you), run `node --test` for the four files once and report the counts per file. Never
weaken an assertion to pass. Do not run `npm run check`; the coordinator is the single runner.
Budget: about 45 tool calls.
