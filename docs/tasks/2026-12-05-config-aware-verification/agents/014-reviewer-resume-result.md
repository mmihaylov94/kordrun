<!-- Coordinator note: actual final report of D014 (runtime aef8e03c2e36eda2b). The harness delivered it
with HTML entities; they are decoded here; no other change. -->

I found no blocker in the code I reviewed. But I can't close the gate yet, for two reasons:

- **Full check result not seen.** When I looked, `evidence/004-full-check.log` held only the `npm test` header. I'm waiting for the actual `npm run check` result.
- **Coverage was partial.** I have no shell tool here, so I couldn't run `git diff cba0710`. I read the new and changed working-tree files directly. For the three skills, I compared against the installed artifact in `C:\Users\mmiha\.claude\skills\kordrun` instead of cba0710. That is the version `task.json` records as starting this task (`runtime_artifact` 51f8c9fb…).
  - Read in full: all four new modules, the new parts of `plugin-runtime.mjs`, the three skills, `scripts/plugin-package.mjs`, `package.json`, `shell-probe.test.mjs` and the start of `command-render.test.mjs`.
  - Read in part: `verification.test.mjs` (lines 1–200, 540–620 and 700–735).
  - **Not reviewed:** `ci-readiness.test.mjs`, `delivery-context.test.mjs`, `ci-fixtures.mjs`, `verification-fixtures.mjs`, the `plugin.test.mjs` change, and the rest of the `task-record.mjs` diff (I only saw `openItems`).

## Blocker
None found in what I reviewed.

## Major

**M-1. A task resolved on one platform and verified on another can never get current evidence.**
- **What happens:**
  - `verify select` checks decisions and computes `argv_sha256` from the latest recorded resolution's argv, which belongs to the recorded platform (`verification.mjs:518-523`, `:156`).
  - It renders the lines from the live config for the current platform (`:530-537`).
  - `verify check` then always reports `platform-differs`: implementer A's deviation 7 compares the evidence platform with the recorded resolution's platform (`:443-446`).
  - `runtime resume` never appends a new record for a platform change. `changedSources` only compares the project and shared sources (`project-context.mjs:290-296`, `plugin-runtime.mjs:389-391`), and `taskConfiguration` reports `state: 'current'` (`plugin-runtime.mjs:311-313`).
- **Effect:** evidence stays stale, and the test skill says only current, passed evidence clears the local gate (`plugin/skills/test/SKILL.md:39-40`). The only output is a warning with no way out. Also, `argv_sha256` describes argv that was not the argv rendered.
- **Fix:** treat a platform change as a configuration change.
  - `taskConfiguration` returns `changed-unresolved` with `changed_sources: ['platform']`.
  - `resumePortable` appends a record when the platform differs.
  - Add a test with a resolution recorded for the other platform.

**M-2. On Windows PowerShell 5.1, which this machine runs (evidence/002), the CI-readiness inputs fail.**
- **How:** in PowerShell 5.1, `>` writes UTF-16LE, `Set-Content`/`Out-File -Encoding utf8` add a BOM, and `2>` wraps native stderr as `gh : gh: Branch not protected (HTTP 404)` plus CategoryInfo lines.
- **Code involved:**
  - `ci-readiness.mjs:554` decodes plain UTF-8 and strips no BOM, unlike `verification.mjs:306`.
  - `JSON.parse` at `:144` and `:558` then fails, giving exit 2 (`source-not-json` or `bundle-unreadable`).
  - The stderr regexes at `:17-18` are anchored on `^gh:`, so admin "Branch not protected" and "Branch not found" are not recognised. The result is `unverified`.
- **Skill gap:** `plugin/skills/ci/SKILL.md:16-18` only says "redirect stdout and stderr to separate files", with no shell or encoding guidance. The test skill's "Save the before manifest" (`test/SKILL.md:29`) has the same issue for UTF-16 manifests (`verification.mjs:306-311`).
- **Severity:** it fails closed and never gives a false ready, but the evaluator is unusable from the primary shell. AC20 will probably hit it.
- **Fix:**
  - Add one decoding helper used by both modules: detect the FF FE / FE FF byte-order marks and decode UTF-16, and strip EF BB BF.
  - Accept an optional `gh : ` prefix in the two regexes.
  - Have the skills tell the runner to capture gh output and manifests through the Bash tool (or PowerShell 7). Add a fixture test with a UTF-16LE, BOM-prefixed file.

## Minor

- **m-1. "Passed" when nothing ran.** With zero selected commands and no `additional_checks`, the verdict is `passed` and the exit code is 0 (`verification.mjs:453-454`). The request says a review-only rule is "not 'all verification passed'". Pending review-only items are listed, and the exit-0 behaviour follows the plan (R3.2), but the label conflicts with the request. Fix: use a distinct verdict such as `review-only` (or `nothing-run`) when no results exist, and update `test/SKILL.md:39-40` to match.
- **m-2. Leak scan rejects normal relative paths on POSIX.**
  - Home and temp directories become plain case-sensitive substrings with no boundary (`verification.mjs:176-180`). On Linux, `/tmp` matches `src/tmp/x` or `tests/tmpl` in any reason, summary or note; a home of `/root` matches `rootfs`.
  - This applies to the decisions file too (`:520`), giving exit 2.
  - Fix: match only at a path boundary: start of text or a non-path character before, and `/`, end of text or a non-path character after.
- **m-3. Corrupt earlier task.json drops its gates silently.** `listBranchTasks` skips a `task.json` it cannot parse (`plugin-runtime.mjs:333-335`, deviation 9), so a corrupt earlier task on a reused branch loses its carried gates with no notice. Fix: return it as `{task, unreadable: true}` so it must be settled, or at least emit a warning.
- **m-4. No PR state check.** `evaluateReadiness` never checks `pr.state`, so a closed or merged PR can evaluate as `ready` (`ci-readiness.mjs:325-331`). Fix: add `blocked` with code `pr-not-open` when the state is not `OPEN`.
- **m-5. Hosted runs can skip the hook-isolation test.** It skips when `module.registerHooks` is missing, even under `GITHUB_ACTIONS` (`tests/verification.test.mjs:560`). Node 22.15+ has it, so the risk is low. Fix: fail when hosted, as the shell probes already do.
- **m-6. Absolute path can leak in a select diagnostic.** The error text only scrubs the repository root (`verification.mjs:516`). A decisions file in a scratch or temp directory that fails `lstat` puts its absolute path into the diagnostic, and the runner may quote it. Fix: report the error code, not `error.message`.
- **m-7. Sequence order not checked against selection order.** Result sequences only need to form 1..n (`verification.mjs:341-342`). Recorded sequence order is never compared with selection order, so evidence can claim a different run order than the one printed. Fix: require `results[i].sequence` to equal the selection index plus 1 for each command ID.
- **m-8. Case sensitivity is inconsistent in branch refusal.** Protected-branch matching is case-sensitive while main, master, HEAD and the default branch are not (`delivery.mjs:78`). Fix: compare in lower case.
- **m-9. One "unmigrated" entry is a design statement.** The new last `UNMIGRATED` entry (`project-context.mjs:317`) is not an unmigrated item. Fix: drop it or reword it as a note.
- **m-10. CI skill lost one sentence.** The old step 6, "read … PR review: carry forward … unresolved blockers", is only partly covered by `earlier_tasks` open items. Fix: restore a sentence about unresolved review blockers.

## Verified as sound

- **Rendering:**
  - `command-render.mjs` is pure and matches R3.3 exactly: `-LiteralPath`, `-ErrorAction Stop`, the `$LASTEXITCODE` reset, then exiting with `$LASTEXITCODE` or `$?`.
  - Quoting is correct for both shells, the Git Bash `C:/` cwd and UNC roots work, and control characters are rejected.
  - The golden tests hard-code the expected strings rather than mirroring the implementation.
- **Command source:** lines are rendered only from `resolveCommandArgv(configuration.config, …)` (`verification.mjs:530`), never from evidence.
- **Audit safety:**
  - The selection and template hold only IDs, the relative cwd and hashes.
  - The leak scan covers the root, home and temp directories in their native, `/`, doubled-backslash and MSYS `/c/…` forms, any drive-absolute path and UNC.
- **No execution, hook isolation:**
  - None of the four modules imports `child_process`; there is a static guard test.
  - The consumer modules load through dynamic `import()` (`plugin-runtime.mjs:504-517`).
  - The hook path loads neither `project-context` nor the loader; the test includes a positive control.
  - Preconditions return exit 3 with the root scrubbed from the message.
- **`verify check` order** follows R3.2: precondition, then shape and leak scan, then referenced resolution, fingerprint and after-manifest, then consistency, then reuse, then staleness. Reuse uses a manifest-derived delta, with depth and cycle limits.
- **Delivery (U-2, M9):**
  - Fetch and every push URL are checked; the host must be `github.com`; the slug comparison ignores case.
  - Raw URLs are never printed, and credentials in the user part are skipped.
  - A configured mismatch stops delivery; a bootstrap mismatch is only a warning.
  - The push argv uses an explicit refspec with no force.
- **CI readiness:**
  - Normalisation and evaluation are pure, and observations are kept apart from the decision.
  - Covered: the R3.6 state mapping, the ruleset rule-type allowlist, legacy protection keyed on `protection.enabled` (matches the real sample), exclusions (M8), the inventory compared with `ls-tree` (m6), the local head, the head recheck, manual acceptance (M7), carried gates (M10), the blocked > unverified > pending > ready precedence, and the strict `no-ci-configured` condition.
- **Skills:**
  - Kept: explicit staging, no force push, existing-PR reuse (`--state all`), draft before update (`pr_convert_to_draft`), no merge, the `ready_for_review` rule, the 15-minute bound, and the head recheck before ready.
  - The unconfigured test-skill text is unchanged word for word.
- **Packaging:**
  - The four modules are on the `runtimeFiles` allowlist, and `package.json` keeps `private: true` and lists the five test files.
  - The AC14 test runs a relocated installed copy and checks that the artifact contains no tests or audits.
- **Shell probes:**
  - Only harmless fixtures run, and Git Bash is found through `git --exec-path`.
  - A missing shell fails under `GITHUB_ACTIONS` and is a skip labelled "not run" locally.
  - The stale `LASTEXITCODE` and missing-cwd marker tests can genuinely fail.

## Pending gates (not findings)

- The `npm run check` result.
- Hosted pwsh, Linux bash and Windows probes to confirm U-1.
- Windows job time against the 15-minute limit: the test writer reported `verification.test.mjs` at about 88 s alone and 127 s when run alongside other test files.
- The documentation amendments to §7 and C-05.
- AC20.
