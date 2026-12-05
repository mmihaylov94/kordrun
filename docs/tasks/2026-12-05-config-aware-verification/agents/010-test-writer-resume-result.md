<!-- Coordinator note: actual final report of D010 (runtime af5bd8e22fce47edd). The harness delivered it
with HTML entities and a note that it matched a "settings-json" pattern (it mentions
.claude/settings.json byte-identity, G-03; benign). Entities decoded; no other change. -->

All five new test files are written and pass here. I ran only my own files, and the pwsh probes did not run on this machine.

## Files created
All under `c:\Users\mmiha\Programming\kordrun\tests\`:
- `command-render.test.mjs`
- `shell-probe.test.mjs`
- `verification.test.mjs`
- `delivery-context.test.mjs`
- `ci-readiness.test.mjs`
- `ci-fixtures.mjs`
- `verification-fixtures.mjs`

I edited no existing test. `ci-fixtures.mjs` carries the eight gh samples verbatim, with the provenance comment. It builds the other states from them, and the StatusContext, legacy-enabled and admin-200 shapes are marked "constructed" because the samples don't contain them.

## Case ID to test mapping
- **AT-07 / C-05, C-06, C-07, C-07b, C-13, C-17**: `command-render.test.mjs` has the golden strings (including the R3.3 PowerShell form, Git Bash `C:/…`, a UNC root, special-character roots) and every render error.
- **AT-08 / C-06, C-07, C-07b, C-13, C-15 analog, C-17, R3.8**: `shell-probe.test.mjs` runs harmless `probe.mjs`, `probe.cmd` and a shebang script through each shell. It covers:
  - literal arguments and a special-character cwd;
  - exit statuses 0 and 7;
  - a nonexistent cwd with a marker file;
  - a missing a0;
  - a leading-`/` argument recorded;
  - `.ps1` exit 5, normal end and failing cmdlet;
  - a stale `LASTEXITCODE`;
  - extensionless targets;
  - the Git Bash `C:/` cwd.
  Git Bash is found from `git --exec-path`, never from PATH. A missing shell skips locally and fails under `GITHUB_ACTIONS`.
- **AC1–AC8, V-06, T-09, C-11, C-12, G-03, L-06**: `verification.test.mjs`:
  - **context, select and decisions**:
    - context, the select output and its audit safety;
    - extra_args;
    - decisions validation;
    - the F7 exit-3 codes: wrong branch, uncommitted, invalid and changed configuration.
  - **evidence checks**:
    - the `verify check` exit codes 0, 1 and 2;
    - manifest tamper and files changed during the run;
    - content delta;
    - platform difference;
    - manual and review-only gates;
    - leak scan: root, home, temp, a forward-slash copy, doubled backslash, MSYS `/c/…`, lowercase drive letter, `D:\`, UNC;
    - a newer config-resolution.
  - **reuse and history**:
    - reuse cases: forged delta, different selection, missing `from`, empty rationale, a cycle;
    - bootstrap, not-adopted and adopted historical tasks, with `report` and `fingerprint` still working.
- **Hook isolation and AT-12**: `verification.test.mjs` also holds these.
  - The hook path loads none of verification, delivery, ci-readiness, command-render, config-loader or project-context. A positive control shows `verify` does load them.
  - A static check forbids `child_process` in the four new modules.
  - Rendering leaves `.claude/settings.json` byte-identical.
- **AC14**: `verification.test.mjs` builds the artifact into a temp home and checks the four modules are in it and no tests or audits are. The installed copy then runs `verify`, `delivery-context` and `ci-readiness` in a consuming repository outside the checkout.
- **AC9 / U-2, M9, M10**: `delivery-context.test.mjs` covers:
  - configured `upstream` remote, `trunk` default, `release` protected and `feature/` plus `fix/` prefixes, with the push and PR argv;
  - URL forms and slug case;
  - credentials never printed;
  - push-URL mismatch, non-GitHub host, missing remote and wrong branch;
  - changed, uncommitted and invalid configuration (exit 3);
  - the bootstrap path with a derived slug and a push-URL warning only;
  - earlier tasks on a reused branch.
- **AT-10 / Q-01 to Q-11, R3.6, R3.8**: `ci-readiness.test.mjs` covers Q-01 to Q-11 and the R3.8 items. These are:
  - every check state, external statuses and duplicates;
  - exact names and earlier-SHA runs;
  - head and recheck handling;
  - rulesets and legacy protection (including the admin 404 and 403 cases) and `workflows` rule types;
  - exclusions (M8) and the inventory against the tree;
  - no-ci-configured versus unreadable evidence;
  - manual acceptance and carried gates, including an unreadable earlier audit;
  - the configured-task drift warnings, verification evidence states and invalid bundles (exit 2).

## What ran
| File | Result |
|---|---|
| `command-render.test.mjs` | 18/18 pass |
| `shell-probe.test.mjs` | 20 pass, 12 skipped, 0 fail |
| `delivery-context.test.mjs` | 20/20 pass (the earlier-tasks test was fixed and re-run alone) |
| `ci-readiness.test.mjs` | all pass, from two runs: the bootstrap and no-CI parts 37/37 (after the carried-gate fix), the configured parts 13/13 |
| `verification.test.mjs` | 38/38 pass |

- **Probes that ran:** Windows PowerShell 5.1 and Git Bash, locally on Windows. They confirm the R3.3 PowerShell form: native exit 7 is preserved, `.ps1` exit 5 works, and a failing cmdlet gives 1.
- **Not run:** `pwsh` and Linux bash (all 12 skips are `not run: PowerShell 7 (pwsh) unavailable`, plus the summary test). These need the hosted Linux and Windows runs.
- **Leading-`/` argument:** under Git Bash it arrived MSYS-converted as `C:/Program Files/Git/probe-leading-slash`. PowerShell passed it literally.
- I did not run `npm run check` or any existing suite.

## Suspected implementation defects
None in the new modules; no test assertion was weakened. The two failures I hit were bugs in my own tests, fixed. Both new runtime-test failures were in the fixtures, not the runtime.

One outside my ownership, from implementer A's report: `tests/plugin.test.mjs:56-61` fails with ENOENT because its hardcoded runtime-file list lacks the four new modules. `tests/package.test.mjs` also asserts that it runs under `npm test`; implementer A reported that it passes under `npm run test:package`. I did not touch either.

## Remaining gaps
- **Deferred or untestable offline:**
  - the real `./gradlew.bat` (forbidden);
  - the PowerShell tool session itself (the coordinator's AC19);
  - workflow-YAML discovery;
  - the `integration_id` binding of required checks;
  - the `task.extra_verification` input, which has no project-level setter.
- **Not covered:**
  - an old delivery record without `open_items`; only the checkpoint-sourced open item is exercised;
  - a reuse chain longer than 10;
  - the Windows batch-rule `%x` diagnostic on Linux (the test branches by host, so only the Windows branch runs here);
  - a populated `workflows` rule type only through the `workflows` and `code_scanning` stubs.
- **`package.json`:** I did not edit its `test` script (implementer A owns it). Please confirm it lists all five new files.
- **Run time:** `verification.test.mjs` takes about 6 minutes on this machine, mostly the leak-scan loop and `verify check` variants. That may matter for the 15-minute Windows job limit.
