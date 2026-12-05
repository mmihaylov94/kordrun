# D014 code reviewer (targeted re-review) result (verbatim report)

---

D014 targeted re-review (repair round 1), snapshot 9d9cd4f1…. Read-only; I edited nothing.

## Verdict
The review gate can close. All 16 accepted findings are fixed in code. No blocker or major finding remains open. I found two new minor test or verification gaps and two nits; none of them blocks the gate. Hosted CI (Linux and Node 22) still has to pass on the PR.

## Check results (confirmed from the raw log, not assumed)
- `evidence/005-full-check.log` shows `npm run check`, which is `validate && test`:
  - "Workflow definitions and required files are valid."
  - tests 631, pass 627, fail 0, cancelled 0, skipped 4.
- The four skips are P-10 (line 238), F-4 (line 400) and two pre-existing manifest skips (lines 634-635). They match the evidence file `006-local-verification-2.md`.
- Every new F-1…F-11 regression and the G-01b test ran and passed on Windows (log lines 387-407 and 167). The only exception is F-4, which skips without symlink privileges.
- Exit status 0 and the unchanged plugin digest are taken from the coordinator's evidence 006. The log stops at the test summary, so it does not show them itself.

## Per finding (`config-loader.mjs` unless another file is named)
- **F-1: closed.**
  - The whole resolution now goes through `redactValue` (:1320-1334). The record label is `task:${echo(recordPath)}` (:842), evidence labels go through `echo` (:936), and applied values are redacted (:1079).
  - Tests at `tests/config-loader.test.mjs:2266-2308` cover the model, the slug and `tasks.root`. N-1 below is a weakness in one of them.
  - Behaviour change checked: `validEvidencePath` (:822) now accepts credential-shaped evidence paths. I found no leak path:
    - diagnostics use the echoed labels;
    - `config` carries no evidence;
    - `sources` labels are redacted through the resolution.
  - Side effect: several credential-shaped evidence files all get the same label, `task:<redacted>`. That ambiguity is inherent to redaction and is documented (`docs/CONFIG_LOADER.md:93`).
- **F-2: closed.**
  - One `echo` helper (:48) is used at every listed site: :560, :585-586, :602-621, :632, :663, :683, :858, :901, :977, :983, :998, :1147-1148, :1173-1174, :1189, :1192, :1217, :1226 and :1238.
  - `known ids` now lists only keys that match the ID pattern (:1206).
  - Tests: 2310-2361.
- **F-3: closed.** The allowlist regex is now `^[^/\0][^\0]*\/kordrun-probe$` (:127), and the probe stays behind `--` (:630). Both the fake-git and the real-git regressions ran (2363-2386).
- **F-4: closed in code.**
  - `walkPath` (:324-350) catches every `readdirSync`, `realpathSync.native` and `statSync` error and returns the kind `unresolvable`. `checkPath` reports it at :611-614.
  - An unreadable `task.json` or evidence file becomes a diagnostic (:352-363, :876-877). An unreadable project file still throws, which is documented as an environment error (`docs/CONFIG_LOADER.md:28`).
  - The symlink-loop regression (2388) skips here with EPERM, so ELOOP is verified only once Linux CI runs. EACCES is untested, which is documented.
- **F-5: closed.** An entry visible in a directory listing whose real path cannot be resolved is refused (:339-345). The dangling-junction test (2415) ran on Windows, with the link as the last and as a middle segment.
- **F-6: closed.** Trailing dots and spaces are stripped from the basename of `argv[0]` (:710), and the same function serves `resolveCommandArgv` (:1352). Tests: 2429-2446.
- **F-7: closed.** `projectOr` computes validity in both branches (:1112-1118), and `lowerLayerValue` has the ancestor check (:1099-1100). Test: 2448.
- **F-8: closed.** Inherited git variables are filtered case-insensitively (:137-142, :171). The real-git test (2461) ran.
- **F-9: closed in code.**
  - On Windows hosts git is looked up only in absolute PATH entries (`.com`/`.exe`), cached per adapter, and a miss throws `ERR_KORDRUN_GIT_UNAVAILABLE` (:149-166, :177-178).
  - The residual limit is documented (`docs/CONFIG_LOADER.md:61` and `:114`).
  - There is no dedicated regression test; see N-2.
- **F-10: closed.** On Windows hosts the root must have a drive letter or UNC prefix (:275-280). This is the same rule as the git lookup. `\\?\` long paths still pass as the UNC form. The test (2480) ran. The newly refused `/repo` case is documented (`docs/CONFIG_LOADER.md:51`).
- **F-11: closed.** An existing `tasks.root` or `scratch_dir` that is not a directory gives `path.not-directory` (:620-623, :627-628). Test: 2494.
- **F-12: closed.**
  - The C-16 test uses an absolute marker in a temp directory (2111-2131).
  - Line 1784 now asserts `Array.isArray`.
  - `tests/config-json.test.mjs:136` asserts the whitespace-only cases.
- **F-13: closed.** A search for a literal U+FEFF in `tests/config-*.mjs` and `tools/workflow/config-*.mjs` finds 0 matches.
- **F-14: closed (partly, as the disposition allows).** `uniqueItems` uses a map for primitives (`config-schema.mjs:327-344`). The first-occurrence index and the `-0`/`0` behaviour match the previous code. The per-branch git spawn stays.
- **F-15: closed as documentation.**
  - `docs/CONFIG_LOADER.md` now exists, so the schema `$comment` link resolves.
  - K-03 and T-10 are listed as deviations at `docs/workflow-config/VALIDATION_CASES.md:321-322` and `docs/WORKFLOW_CONFIG_CONTRACT.md:302`.
  - The historical "None exist now" sentence is kept and marked as historical (`docs/workflow-config/VALIDATION_CASES.md:293`). The existing rows are not rewritten.
- **F-16: closed.** Permission-like keys directly under a command get the "configuration grants no permission" fix (`config-schema.mjs:208-217`), and the G-01b row asserts it (test :618).

## New findings
- **N-1 (minor, tests): the launch-argument part of the F-1 `tasks.root` test proves nothing.**
  - `tests/config-loader.test.mjs:2302-2304` uses `launch(task, '/task/branch_mode', 'new')`. `/task/branch_mode` is not a task-overridable field (the classifier at :914-922 returns `unknown`), so the load fails and `resolution` is null.
  - The "launch-argument evidence is redacted" assertion therefore always passes, and the launch-argument evidence path in `applied_overrides`/`sources` is never exercised. The code is still safe, because the whole resolution is redacted.
  - Fix: use `launch(task, '/task/branch', task.record.branch)` and assert `withLaunch.ok === true` before the leak check.
  - Optional tightening: the F-2 remote part (2336-2338) should assert that the `git.remote-head-unknown` warning is present, so its leak check is not vacuous.
- **N-2 (minor, missing regression): F-9 has no committed test.** The disposition did not assign one, but the code path is Windows-only and is covered only by the implementer's scratch smoke. The existing test at :190 covers only an absolute PATH that contains no git.
  - Fix: add a Windows-only test with junk `git.exe` and `git.com` files in the root and `env { PATH: '.;relative', SystemRoot }`, expecting `ERR_KORDRUN_GIT_UNAVAILABLE`.
- **N-3 (nit): the PATH lookup can disagree with Node on duplicate keys.**
  - `gitExecutable` (:152) takes the first case-insensitive `PATH` key in `Object.keys` order. Node's Windows spawn uses the lexicographically first match.
  - With an env built as `{ ...process.env, PATH: x }` (keys `Path` and `PATH`), git is looked up in `Path` while the child receives `PATH`.
  - The impact is limited to which caller-supplied absolute directory provides git.
  - Fix: pick the key the way Node does, or normalise duplicates when building `childEnv`.
- **N-4 (nit, wording): "never from the repository root" is too strong.** `docs/CONFIG_LOADER.md:61` and the comment at :145-147 say this, but an absolute PATH entry that names the root would still be searched. Suggested wording: "never from the child's cwd or relative PATH entries".

## Docs consistency
- `CLAUDE.md:8-9`, `AGENTS.md:12` and `:37-38`, and `README.md:6-7`, `:39`, `:45` and `:48` agree: the loader exists, nothing consumes it, and the bootstrap still refuses `kordrun.config.json`.
- `docs/CONFIG_LOADER.md` matches the code on these points:
  - the thrown errors, the root rule, the git allowlist, the removed variables and the Windows lookup;
  - unresolvable paths reported as `path.outside-repository`, and `path.not-directory`;
  - the batch-target stripping, the `known ids` filter and whole-resolution redaction.
- It describes only delivered behaviour and keeps `private: true` and the "no consumer" limits. I did not review every row of section 18 against the test titles.

## Acceptance criteria
- Now met: AC-1 (F-3 and F-10 fixed), AC-12 (F-2), AC-13 and AC-14 (F-1), and AC-19 (docs present and consistent).
- Met as before: AC-2 to AC-11, AC-15 to AC-17, AC-20 and AC-21.
- Not verifiable here:
  - AC-18 (hosted Linux and Windows CI, Node 22);
  - byte identity across hosts;
  - ELOOP and file-symlink escape execution (skipped locally).

Not reviewed in this pass: the base-to-head byte diff (no git access), `tests/package.test.mjs` (unchanged since snapshot 1), and the audit-store parity code.

Files: `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs`, `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-schema.mjs`, `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-json.mjs`, `C:/Users/mmiha/Programming/kordrun/tests/config-loader.test.mjs`, `C:/Users/mmiha/Programming/kordrun/tests/config-json.test.mjs`, `C:/Users/mmiha/Programming/kordrun/docs/CONFIG_LOADER.md`, `C:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-05-config-loader/evidence/005-full-check.log`, `C:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-05-config-loader/evidence/006-local-verification-2.md`
