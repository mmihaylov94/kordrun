I found no blockers, but the gate shouldn't close yet: the check runner's `npm run check` results haven't reached me. There are 2 major and 8 minor findings below. I had no shell, so I reviewed the current working-tree files directly rather than the output of `git diff origin/main`. I ran no checks.

## Blocker
None found.

## Major

**M1. An interrupted `verify run` leaves its running command alive, so a retry can run alongside it.**
- **Evidence:** `tools/workflow/process-runner.mjs:140` starts each command with `detached: platform !== 'win32'`, which puts it in its own process group on Linux. Nothing in `process-runner.mjs` or `verify-run.mjs` reacts when the runtime itself receives SIGINT, SIGTERM or SIGHUP. On Windows, killing the node parent doesn't kill the shell tree either; `taskkill` runs only on timeout (`process-runner.mjs:106-117`, `:158-160`).
- **Effect:** if the background Bash task or the runtime is killed, the check and anything it started keep running. The interrupt test depends on this: it kills the runtime and then releases the orphaned check (`tests/verify-run.test.mjs:275-279`). A retry then reruns the interrupted command while the orphan may still be writing build outputs. That undermines criterion 18 ("safe retry") and the rule that writers don't run shared checks concurrently. The result is non-deterministic.
- **Fix:** while a child is running, register signal handlers in the runner (SIGINT, SIGTERM, SIGHUP, and `process.on('exit')`) that call `killTree(child)`, then re-raise or exit. Document that a hard kill (SIGKILL, or closing the console) can still leave an orphan. Optionally record the child PID in `state.json` so a retry can refuse to run while that PID is alive.

**M2. `ghRead` parameter errors crash `ci wait` instead of returning a defined outcome.**
- **Evidence:** `ghArgs` throws `ERR_KORDRUN_GH_PARAMETER` (`process-runner.mjs:188-199`) when the slug or base branch fails its pattern, for example a default branch containing `+`, `@` or a non-ASCII character. `ci-wait.mjs:250-251` re-throws anything that isn't gh-unavailable, and `plugin-runtime.mjs:646` re-throws anything that isn't a precondition.
- **Effect:** the command exits with a stack trace (exit 1). An `evidence/ci/NNN/` directory may already be allocated, holding partial poll files and no `wait.json`. None of the documented outcomes or exit codes applies.
- **Fix:** before the loop, validate `slug` and `base` with the same checks as `ghArgs` and return a precondition (for example `gh-parameter-invalid`, exit 3). Also catch `ERR_KORDRUN_GH_PARAMETER` in the `catch` at `ci-wait.mjs:250`, write `wait.json` and return exit 3. Add a test with an invalid base branch.

## Minor

1. **WORKFLOW.md is out of date with the J7/J8 fixes.** `plugin/docs/WORKFLOW.md:297-298` says intermediate polls' "recorded decision can read unverified". Since the D013 fix (agents/013-impl-b-fix-result.md, J8), that decision is `pending` with reason `verification-not-checked`. The JSON field list at `WORKFLOW.md:302-305` also omits `verification_checked` and the precondition `code`, `message` and `details`. `plugin/skills/ci/SKILL.md:35-39` is correct. J4 requires the docs to use the implemented names, so this belongs in D016.
2. **The slug check accepts `..`.** `process-runner.mjs:184` matches `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`, so `../x` produces `api repos/../x/...`. The call is still GET-only, so no write path is reachable, but the closed list is weaker than intended. Fix: reject any `.` or `..` path segment in slug and branch, and add `../x` to the refused cases in the `ghRead` test.
3. **`ci wait --once` reports a failed observation as `pending`.** With `--once`, a non-zero `pr_view` or `run_list` gives `stopOutcome` null because failures stay below 3 (`ci-wait.mjs:80`). The outcome then becomes `pending`, and `next_action` says to start a background wait (`ci-wait.mjs:224`). This is safe (`ready` stays false) but misleading. Fix: in `--once` mode, treat a failed poll as `observation-failed`.
4. **A latent sequence mismatch in `planV2`.** It iterates `selection.commands` (`verification.mjs:1157`) but assigns `sequence: runIds.indexOf(...) + 1`, which is route order (`:1165`). `executionDiagnostics` requires `sequence === index + 1` in execution order (`:466`). If the route order ever differed from the selection order, `verify run` would write evidence its own check refuses. Fix: build `run` by iterating `runIds`, or assert the two orders match.
5. **Old abandoned runs are listed again on every later run.** `scanRuns` (`verify-run.mjs:210-230`) puts every unfinished run directory into `abandoned_runs` each time, forever. Consider listing only runs abandoned by this call, or documenting the behaviour.
6. **Test typo.** In `tests/verify-run.test.mjs:489`, `'C:\Program Files'` evaluates to `C:Program Files` because `\P` is not an escape. It only matters when `ProgramFiles` is unset. Use `'C:\\Program Files'`.
7. **A default route accepts any prompt file.** `task-record.mjs:146` accepts any `prompts/NNN.md` as the evidence for a task-level lightweight/default route, not specifically the task's saved prompt. That's acceptable, but it should be a deliberate choice; consider requiring a prompt that the task records.
8. **Scrubbing side effects on hosted runners.** The username on GitHub runners is `runner`, so every whole word "runner" in captured output becomes `<user>`. Any environment value of 6 or more characters whose name contains KEY, TOKEN, SECRET or PASSWORD is redacted wherever it appears. Both are fail-safe, but they hurt readability; mention them in the docs. Separately, `ci wait` writes raw `gh` output without scrubbing (`ci-wait.mjs:166-176`). That matches the old manual protocol, so it's not a regression, but check-run text can contain runner paths.

## Checked and found consistent
- **Route enforcement:** checked only at record time (`task-record.mjs:1086-1087`), never on replay (`:436-439`). Feature and bug tables, identity counting per scope, and refusing a follow-up dispatch until its route exists all match plan 2.1. Status and ledger output change only when routes or batches exist (`:971-972`, `:992-993`).
- **Batches:** every event is validated against the accumulated state before any write. Same-batch dispatch/result, nested batches and runtime-only types are refused. Retries give `already-recorded` or `completed-retry`; mismatches give `batch-conflict`, `batch-superseded`, or a refusal for a non-next ID. Both write paths take the lock, with the J1 fallback outside git. `plugin-runtime.mjs:912-915` maps a held lock to `task-locked`, exit 3.
- **Execution boundary:** fixed argument lists with `shell: false`, PowerShell through `-EncodedCommand`, stdin ignored, the WSL launcher skipped. A changed, uncommitted or unresolved configuration is refused (`changed-unresolved`, plus `requireCommitted` at resume). Evidence records the shell by label only. `verify-run.mjs` and `ci-wait.mjs` contain no `child_process` import or process call, and the hook-path modules never refer to the new modules (`tests/verification.test.mjs:1007-1060`).
- **Schema 3:** handled at the version 2 sites (`verification.mjs:695`, `708`, `710`, `761`, `766`), with execution shape, alignment, timing, output hash and leak checks (`:430-497`).
- **Project rules:** `private: true` is kept, there are no lifecycle scripts, the three modules are added to the plugin inclusion list, and AGENTS.md and CLAUDE.md agree and say "fixture-tested only; live pilot pending".

## Criteria I could not confirm
- **All criteria:** `npm run check` results aren't available yet.
- **Criteria 20 and 22 on real CI:** the Linux process-group kill, `pwsh` with the new preamble (untested per D013), and the real-shell argument corpus on hosted Linux and Windows runners all need the PR's CI.
- **Criterion 8:** I couldn't verify where the golden output came from (said to be commit 9028ca8).
- **Criterion 14:** a test exists (`tests/batch-record.test.mjs:340`), but I didn't read its assertions.
- **Criterion 25:** I only skimmed the chain test (`tests/verify-run.test.mjs:603`).
- **Criterion 30:** I didn't read the artifact count in `tests/plugin-install.test.mjs` or the module list in `tests/plugin.test.mjs`.
- **Criterion 31:** I didn't read `tests/bookkeeping-replay.test.mjs`, so the replay table and its assertions are unchecked.
- **Criterion 32:** the minimum-runtime wording and approval boundary are present in WORKFLOW.md (lines 286-289 and 323-325). I didn't check `docs/USER_WORKFLOWS.md`, `plugin/docs/AUDIT.md`, `plugin/docs/FOLLOW_UP.md`, `plugin/agents/*.md`, README or the roadmap, including whether the J2 note about passing the same `--context` file appears in USER_WORKFLOWS.md and AUDIT.md.
- **Criteria 6, 7, 9-13, 15-19 and 21:** tests exist and I read the implementation. I didn't confirm that every assertion passes.

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\ci-wait.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\batch-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\route-record.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\verification.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\bookkeeping-replay-fixtures.mjs`
