My whole slice (D007, W-impl-b) is implemented. The focused suites pass except one test, which fails as expected because the test writer still has to update its hard-coded module list. Nothing was committed or published, and I made no edits under `docs/tasks/` or `tests/`.

## Focused checks
- **Existing suites:** `node --test` on verification, verification-route, device-scope, ci-readiness, verification-dayflow-shape, ci-inventory and plugin ran 296 tests: 295 pass, 1 fails. The failure is "artifact identity ignores checkout CRLF differences…" in `tests/plugin.test.mjs`, which lists the runtime modules by hand. The test writer needs to add the three new modules there; the artifact count in `tests/plugin-install.test.mjs` will need the same update.
- **Real-shell smoke** (scratch test on a temporary version 2 fixture, Windows with `powershell.exe`):
  - `verify run` gave `recorded`, exit 0, `verify check` current/passed.
  - In the captured output the repository root showed as `<repo>` and a `ghp_` token as `<redacted>`.
  - A second run gave `already-verified` with nothing executed.
  - Editing an output file made `verify check` exit 2 with `evidence.output-tampered`.
  - The route matched what `verify select` printed.
- **Fake-runner smoke** (in-process, injected clock):
  - Interrupting after 1 of 2 commands, then retrying, gave `resumed` and ran only the remaining command.
  - `ci wait`: pending, then an unchanged poll recorded as `same_as`, then success, then a head recheck and a full evaluation. Result: `ci-terminal`, ready, exit 0.
  - Rulesets and branch were fetched once per wait; there was no `ready` call.
  - `--once` also gave ready.

## Files changed
- New: `tools/workflow/process-runner.mjs`, `tools/workflow/verify-run.mjs`, `tools/workflow/ci-wait.mjs`
- Changed: `tools/workflow/verification.mjs`, `tools/workflow/ci-readiness.mjs`, `tools/workflow/plugin-runtime.mjs`, `scripts/plugin-package.mjs`, `plugin/skills/test/SKILL.md`, `plugin/skills/ci/SKILL.md`

## Exports for the tests
- **process-runner.mjs:**
  - `resolveShell(shell, {platform, env})` returns `{ok, shell, executable, label}` or `{ok:false, code:'shell-unavailable'}`.
  - `shellArguments(resolved, line)`
  - `runLine({shell, line, cwd, timeoutMs, env, tailBytes, platform, now})` resolves to `{exit_status, timed_out, error, started_ms, finished_ms, stdout, stderr}`; each stream is `{raw_sha256, bytes, tail, truncated}`.
  - `GH_TEMPLATES` (frozen), `ghArgs(kind, params)`, `ghRead(kind, params, {cwd, env, timeoutMs})`, `GH_TIMEOUT_EXIT = 124`.
- **verify-run.mjs:** `verifyRunMain(args, deps)`, `makeScrubber(root, machine)`, `scrubStream`, `canonicalJson`, `OUTPUT_TAIL_BYTES`, `WITHHELD_TEXT`.
- **ci-wait.mjs:** `ciWaitMain(args, deps)`.
- **verification.mjs:** `planVerification(configuration, deps, {decisions, shell, prior, context})` returns `{ok, plan|result}`. `verify select` now goes through the same planner. Also `isV2Family`, `EXECUTION_RUNNER`, `readJsonInput`, `inputErrorCode`.
- **plugin-runtime.mjs:**
  - `consumerDeps(root, cwd)`: tests can spread it and add `runLine`/`resolveShell`, or `ghRead`, plus `now`, `sleep` and `machine`.
  - `writeTaskFile`, `makeTaskDir`, `listTaskDir`.
- **ci-readiness.mjs:** `ciReadinessMain(args, deps, {skipVerification})`.
- **Imports for the guard lists:**
  - verify-run imports `./verification.mjs` plus `node:crypto`, `node:fs`, `node:os`, `node:util`.
  - ci-wait imports `./ci-readiness.mjs` and `./delivery.mjs` plus `node:crypto`, `node:util`.
  - Neither imports child_process or process-runner; `plugin-runtime.mjs` loads process-runner dynamically.

## Decisions for you
- **Two-step device flow (finding):** reuse without a reviewer needs recorded tool versions on both runs. Without them the route returns `tools-unrecorded` and the second call reruns every command. Zero executions in step 2 only happens if both calls pass the same `--context` file (or the decisions add reuse reviews). I wrote this into the test skill, but plan section 2.4 and the replay design don't say it.
- **Static guard regex:** a widened `exec(` pattern also matches `.exec(` on regular expressions, which the already-guarded modules use (ci-inventory, ci-readiness, delivery, verification). The test writer should exclude `.exec(`, for example with a lookbehind. My new modules don't use it.

## Additions beyond the plan
I filled gaps in the plan rather than changing it; say if any of these should go.
- **Stream entries** always carry `withheld: true|false`. `bytes` is the raw byte count, matching `raw_sha256`. The output-file `sha256` uses the existing CRLF-normalised `evidenceSha256`, so a line-ending conversion on checkout doesn't look like tampering.
- **Schema 3 detection:** evidence counts as schema 3 only when it has an `execution` section. Otherwise it is checked under the version 1 rules, which keeps the existing AC7 test passing unchanged.
- **New exit 3 codes:**
  - `failed-evidence-exists`: failed evidence for the same snapshot and inputs, without `--rerun`.
  - `base-branch-unknown` (ci wait).
- **`--rerun` and passing evidence:** with current, passing evidence, `--rerun` still returns `already-verified`.
- **ci wait outcomes:** `--once` reports `pending` when CI isn't finished. A head recheck that differs gives `head-drift`. A refused bundle or a ci-readiness precondition gives `invalid-bundle` (exit 2) or `precondition` (exit 3).
- **Intermediate polls:** they skip the verification check, so their recorded `decision` can say "unverified" (verification-invalid); `ci_state` is unaffected.
- **`shell_detail` and `execution.shell_executable`** hold a short label with no path: `pwsh`, `powershell.exe`, `bash.exe` or `/bin/sh`. If nothing needs to run and no shell is found, both are null.
- **`escapedForms`** is private to `task-record.mjs`, so the scrubber builds the same root spellings itself (native, real path, forward slash, JSON-escaped, `/c/`).
- **Help text, P1/P2:**
  - The help text now names `verify run` and `ci wait`, and says only `verify run` executes configured commands.
  - `record` passes `workflow: task.workflow` and turns `TASK_LOCKED` into `task-locked` with exit 3.

## Limitations
- I did not run either command on Linux or under pwsh, Git Bash, a real `gh`, or a real timeout. The timeout kill (taskkill on Windows; process group on Linux) is untested. Windows command-line quoting of `bash -c` lines depends on how Node passes arguments to Git Bash; the planned metacharacter test on both CI systems will show whether it holds.
- On Windows, any drive path left after scrubbing (for example `C:\Program Files\...`) makes the whole stream withheld. That is fail-closed by design, but it may withhold more output than expected.
- `npm run check` and the full suite were not run, as the brief asked.
