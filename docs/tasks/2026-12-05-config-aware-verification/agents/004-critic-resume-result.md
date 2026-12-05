<!-- Coordinator note: actual final report of D004 (runtime a0b3f9d00972c3e5b). The harness delivered it
with HTML entities (&lt; &gt; &amp;); they are decoded here; no other change. -->

# Plan critique (D003/D004): configuration-aware verification and delivery

**Verdict.** The plan covers the request bullet by bullet, and the two-implementer plus test-writer split can work in parallel. There are no blockers. There are 11 major findings, mostly concerning:
- **Leaks:** absolute paths reaching the public audit.
- **Undecided gates:** gates that no output actually decides.
- **The PowerShell form:** cases the amended form gets wrong.
- **Silent failures:** places where a failure can pass silently.

Each needs a plan change before implementation starts. I edited no files.

## Major

**M1. Absolute paths will leak through saved prompts and results, not only through evidence.**
- Evidence: plan F2 and AC5 (`002-planner-resume-result.md:25,72-75`) keep rendered lines out of the evidence JSON only. The protocol saves every agent prompt and result verbatim, and the source repository is public (CLAUDE.md). A coordinator that pastes the rendered lines into the check-runner prompt commits `C:\Users\<name>\...`. The coordinator's own probe record already omits `<node>` for this reason (`evidence/001-powershell-exit-probe.md:14`).
- Correction:
  - The check runner runs `verify select` itself. Its prompt names only the decisions file, the shell and the command IDs.
  - The test skill forbids echoing rendered lines or absolute paths in results.
  - `verify check` also rejects these forms:
    - the home directory and the temp directory;
    - lowercase drive letters;
    - the MSYS `/c/...` form;
    - doubled-backslash forms.

**M2. The hook process would start loading the loader.**
- Evidence: `plugin-runtime.mjs:16-18` imports `project-context.mjs` lazily so that hook processes never load it or the loader. `verification.mjs` must import `config-loader.mjs` for `resolveCommandArgv` (and the WeakSet at `config-loader.mjs:1401`). If A wires `verify`, `delivery-context` and `ci-readiness` with static imports, every hook event loads the loader. Plan §5 and §6.2 are silent on this.
- Correction: import the new modules dynamically inside `main()`, only for their commands, and add a test that the hook path imports none of them. RT-20 (`config-runtime.test.mjs:982-997`) already follows dynamic imports.

**M3. The exit codes mix up "invalid" and "not ready" (or "stale").**
- Evidence: AC7 and AC11 define 0 = pass, 1 = stale or not ready, 2 = invalid. But `plugin-runtime.mjs:426` turns every thrown error into exit 1. Invalid configuration, the wrong branch (`taskAt`, `:66`) and changed configuration (`:261`, which also omits the changed sources AC7 promises) would all read as "stale" or "not ready".
- Correction:
  - Precondition failures in `verify *` and `ci-readiness` return a distinct code (2, or a new 3).
  - `taskConfiguration` returns a structured stale state, so `verify check` can print the changed sources.
  - The skills read the decision from the JSON `decision` field, never from the exit code alone.

**M4. The amended PowerShell form reports false failures when a0 is not a native program.**
- Evidence: in `if ($null -eq $LASTEXITCODE) { exit 1 }` (plan.md:7), `$LASTEXITCODE` stays null for anything that is not a native executable:
  - a `.ps1` a0 that ends without `exit`;
  - an alias, function or cmdlet (`curl`, `diff`, `sort` are aliases in 5.1).

  A successful run then exits 1. The loader accepts `.ps1` targets (`config-loader.mjs:754`). Separately, `exit` ends the rest of a tool call, so several lines joined into one call would run only the first.
- Correction:
  - Capture `$?` right after the call, as below. This still gives 1 when a0 is missing or `Set-Location` fails.
    ```
    & '<a0>' …; $ok = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($ok) { exit 0 } else { exit 1 }
    ```
  - If the form is kept as is, document the limitation in §7.
  - Add AT-08 probes for a `.ps1` target, an extensionless target and a missing a0.
  - The skill states one rendered line per tool call.

**M5. "Probes must confirm on 5.1 and 7" can pass without any PowerShell 7 probe running.**
- Evidence: U-1 (`decisions.md:5-8`) makes the amendment conditional on these probes. pwsh is not installed locally (`evidence/001:10`), and AT-08 turns a missing shell into `t.skip` (plan §9). The Windows CI job can therefore pass with PowerShell 7 never probed. The plan also has no early point at which to take the fallback.
- Correction:
  - Under `GITHUB_ACTIONS`, fail instead of skip when the expected shells are missing: `powershell.exe`, `pwsh` and Git Bash on Windows; `bash` and `pwsh` on Linux.
  - Push the probe tests early to the draft PR, and record the CI log lines as the U-1 confirmation before the docs-updater amends §7 and C-05.

**M6. The probe inside Claude's own shell tools is deferred, but the coordinator can run it now.**
- Evidence: plan §10 (`:327`) defers it. C-15 and the request ("reaches the agent through each shell tool") require it, and the probe evidence is limited to separate `-Command` processes (`evidence/001:13`). Unknowns remain about the tool: whether its session persists, whether it adds its own wrapper or cwd tracking after the command, and whether it sets `ErrorActionPreference`.
- Correction: as a coordinator manual check, run the rendered form through the actual PowerShell tool and Bash tool with a harmless program (`node -e process.exit(7)`), a missing cwd and a missing a0. Record the results as evidence and drop the deferral.

**M7. Several gates are listed but no output decides them.**
- Evidence: AC7 says pending review-only rules and manual acceptance are "reported as readiness gates". AC11 and AC12 evaluate only the bundle, which carries its own `manual_acceptance[]` separate from the verification evidence `manual[]` (plan §6.3). Nothing makes CI readiness depend on:
  - a current, passing `verify check`;
  - finished review-only rules;
  - the two manual-acceptance lists agreeing.

  A review-only rule could stay pending through `gh pr ready`.
- Correction:
  - The bundle references the latest verification evidence.
  - `ci-readiness` runs the `verify check` logic on it, and returns pending or unverified unless the evidence is current and passed and every review-only rule is reviewed.
  - Manual status comes from one source, or the two must match.
  - `satisfied` needs an `evidence_path` that exists inside the task directory.

**M8. An exclusion entry could waive a failed or missing check.**
- Evidence: the bundle's `exclusions[{check, reason}]` (plan §6.3) has no limit on which states it applies to. AC12 limits it only for declared or required gates. The request allows an explanation only for skipped or neutral results.
- Correction: an exclusion applies only to a check whose observed state is skipped or neutral. An exclusion for a missing, pending, failed or other state is invalid input (exit 2), or is ignored with a warning. Add tests for both.

**M9. The remote/slug check (U-2) can be bypassed through a push URL.**
- Evidence: AC9 compares "the remote URL". `git push` uses `remote.<name>.pushurl` when it is set, and can have several push URLs. GitHub slugs compare case-insensitively.
- Correction:
  - Check the fetch URL and every URL from `git remote get-url --all --push <remote>`.
  - Require host `github.com`, compare owner and name case-insensitively, and accept an optional `.git` suffix.
  - Accept the https, ssh-scp and `ssh://` forms.
  - Add a pushurl-mismatch test.

**M10. Carrying gates forward is prose only, so an omitted gate goes unnoticed.**
- Evidence: `carried_gates` is typed by the coordinator (plan §6.3). Existing records already hold the source data: `delivery.open_items` and `checkpoint.open_items` (`task-record.mjs:147-162`). The CI skill asks for this carry-forward (`skills/ci/SKILL.md:35-40`), but nothing checks it.
- Correction:
  - `ci-readiness` (or `delivery-context`) lists the earlier task directories under the tasks root whose `task.json` branch matches, with their latest open items. It must handle old delivery records that lack `open_items`.
  - The bundle must settle each item: carried, or resolved with evidence. An item it does not mention means pending.

**M11. GitHub response shapes are guessed from documentation (R2), so the evaluator could return "unverified" for every real PR.**
- Evidence: F6 and R2 rely on documented field shapes. This task's own PR can supply real `pr view`, `run list`, `rules/branches/main` and `branches/main` outputs.
- Correction: early, capture these real outputs through the normal shell tool, minus anything identifying the machine. Commit them as offline fixtures, and also run the source `ci-readiness` against them as a manual check that does not decide anything. The installed CI skill keeps deciding readiness. Note that the installed plugin lacks the new commands, so this task's own delivery uses the old workflow.

## Minor

**m1. `verify check` runs its checks in an order that labels stale evidence "invalid".**
- AC7 re-validates decisions and recomputes the selection against the current configuration before checking staleness. After a configuration change, legitimately stale evidence therefore exits 2 instead of 1.
- Correction: check staleness first. Validate decision IDs against the referenced resolution's `effective` settings.

**m2. A platform change is not reported explicitly.**
- `changedSources` ignores the platform (`project-context.mjs:290-296`); it only adds a note (`:329-331`). Evidence recorded on Windows and checked on Linux would fail with an `argv_sha256` mismatch.
- Correction: compare `configuration.platform` and report "platform differs" (exit 1).

**m3. Reuse is under-specified.**
- `verify check` should require that `reuse.from` exists and was valid, that the selection matches, and that `content_delta` equals the computed difference between the two manifests, not typed text.

**m4. Verification gaps.**
- A failed or not-run entry in `additional_checks` should exit 1 (AC7 counts only commands).
- Specify the command order: rules, then `extra_verification`, then additional commands.
- Optionally record decisions for conditional `docs[]` entries ("relevant documentation").

**m5. Verification evidence is not tamper-evident.**
- Only the result file is hashed (`task-record.mjs:118-122,183-196`).
- Correction: `verify check` prints the evidence sha256 and the runner's result quotes it. A `ready` delivery record should carry `head_sha` equal to the rechecked head, the saved readiness output as evidence, and the open items.

**m6. Workflow inventory.**
- `gh run list` exposes `workflowName`, not the file path. Add `name` to the inventory so that missing (unverified) can be told apart from in-progress (pending).
- Check that the inventory is complete against `git ls-tree <intended_head> .github/workflows/` instead of trusting the `complete` flag.

**m7. Classifying check states.**
- Map the status-context `EXPECTED` state to pending, not to unknown.
- Use an allowlist of ruleset rule types: parse `required_status_checks`, ignore known non-check types, and treat anything else (`workflows`, `code_scanning`, ...) as unverified.
- If `branch.protected` is true but `required_status_checks` is absent and the admin endpoint cannot be read, the legacy set is unreadable.
- Duplicate names: instead of "unverified" with no way to clear it, require every duplicate to succeed; any failure blocks.

**m8. Delivery-context cannot report a wrong branch.**
- `taskAt` throws before the "current branch differs" problem can appear (`plugin-runtime.mjs:66`).
- Correction: drop that problem from AC9, or catch the error and report it.

**m9. Tasks that edit `kordrun.config.json` deadlock.**
- `verify` requires a committed, unmodified file, while the commit skill requires verification before committing.
- Correction: document the intended path. Note that this is stricter than the request's "make the discrepancy explicit".

**m10. Fingerprint and untracked output.**
- The fingerprint includes untracked files that are not ignored (`fingerprint.mjs:45`). Test output in the repository will make every "before versus after" comparison invalid (exit 2).
- Correction: document this, or report it as a content delta.

**m11. Skill and shell details.**
- The CI skill rewrite must keep the `ready_for_review` trigger rule and the 15-minute polling bound (`skills/ci/SKILL.md:24-34`).
- State whether unconfigured tasks also use `ci-readiness`.
- `cd` in the main agent's Bash tool changes the working directory for later calls; mention it.
- Add a Git Bash probe argument with a leading `/` (MSYS path conversion; the deferral is otherwise fine).

## Confirmed sound

- **Loader:** F1 matches `config-loader.mjs:1400-1420` (relative `cwd`, `extra_args` and Windows rules, and the WeakSet, whose same-module-instance condition holds in source and in the artifact).
- **Packaging:** the `runtimeFiles` allowlist (`plugin-package.mjs:11-12`) plus RT-20 will catch any module left out of the artifact.
- **CI precedence:** the precedence order, `no-ci-configured`, an unreadable required set as unverified, and drift that never waives a check all match contract §9 and Q-01 to Q-11.
- **Scope:** I found no scope creep.

The relevant files are all under `c:\Users\mmiha\Programming\kordrun\`:
- `docs\tasks\2026-12-05-config-aware-verification\agents\002-planner-resume-result.md`
- `docs\tasks\2026-12-05-config-aware-verification\plan.md`
- `tools\workflow\plugin-runtime.mjs`
- `tools\workflow\config-loader.mjs`
- `tools\workflow\project-context.mjs`
- `tools\workflow\task-record.mjs`
- `tools\workflow\fingerprint.mjs`
- `plugin\skills\ci\SKILL.md`
- `plugin\skills\commit\SKILL.md`
