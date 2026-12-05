I'm closing my review gate for the content I checked (manifest fingerprint `62763aad…`). Two things stay outside the gate: Linux and Windows CI on the final pushed head, and the PR body correction for R-3. I found two new nits; neither blocks.

## Dispositions (reviews/005)
- **R-1, accepted, done.**
  - `evidence/014-fu-green.md` now records the hashes from the green run: loader `d6812b0c…`, tests `eae7ed59…`, fixtures `0494d102…`. They match both the reviewed snapshot (015) and the check manifest (016).
  - It also explains why the swapped FU-AC-8 input `origin/feat.` would have failed before the fix, and labels this as reasoning, not a separate run. That is accurate.
- **R-2, accepted, done.** Draft edits 1–5 are in `docs/CONFIG_LOADER.md` word for word, at L79, L83, L87, L89 and L119–121. My check against the code is below.
- **R-3, accepted, not yet verifiable.** The PR body isn't in the repository, so I can't confirm the limitation was left out. That stays with the coordinator.
- **R-4, deferred.** The reason given is acceptable: the existing FU locks catch the likely mistakes, and the gap is recorded as a test-coverage limitation.
- **check-ignore note.** It is recorded as a PR limitation, and the Linux question is stated as unverified. The Windows junction probe (exit 0) is the coordinator's own statement; I can't verify it from here.

## Applied docs against the code
- **L79:** `ancestor` for `path.not-directory` and `resolved` for `cross.scratch-in-root` match `config-loader.mjs` L647 and L1293.
- **L83:**
  - A non-directory ancestor gives `detail: ancestor` and names the prefix (L646–649).
  - A link leaving the repository, or one that can't be resolved, takes precedence, because the containment check runs before classification (L355–360).
  - File and cwd paths below a file stay `path.missing` (L653, L722).
- **L87:**
  - `base_ref` is checked with `check-ref-format refs/heads/<name>` in every branch mode (L945–950).
  - A rejected name is `task.record` and an unexpected status is `git.unverifiable`, both at `/base_ref`.
  - `config.task.base` is unchanged (L1361).
- **L89:**
  - The text match runs first with `detail: null`.
  - The resolved comparison applies only when a link is crossed (L1290).
  - A missing descendant is resolved through its deepest existing ancestor (L379).
  - Messages show only the configured values, through `echo`.
  - A path error on either field still suppresses the rule (L1282).
- **L119–121:** these match the plan and disposition limits.
- **L61:** the git allowlist text is still accurate.

## New findings
- **R-5 (nit, optional).**
  - **Problem:** `docs/CONFIG_LOADER.md` L117 says host case-insensitivity applies "for the root comparison". The same comparison now also decides the resolved `scratch-in-root` rule (`inside()`, L1291), and that rule ignores case on Windows. The text isn't wrong, just incomplete.
  - **Fix:** write "for path comparisons (repository containment and the resolved scratch-in-root rule)".
- **R-6 (nit, optional).**
  - **Problem:** L83 says an escaping or unresolvable link "is still reported first as `path.outside-repository`". "First" could suggest both diagnostics appear, but only the outside one is emitted (L637–645 return before L646).
  - **Fix:** write "takes precedence and is the only path diagnostic".

## Full check (evidence/017)
- **Command and output:** the raw log shows `npm run check`, which runs `validate` then `npm test`. Validate prints "Workflow definitions and required files are valid."
- **Totals:** 653 tests, 649 pass, 0 fail, 0 cancelled, 4 skipped, `EXIT=0`.
- **Skips:** all four are host-capability skips: P-10 and F-4 (EPERM), and the two `[efficiency]` tests (no Unix modes, no file symlink).
- **Follow-up tests:** all 21 FU tests and the extended S-08/S-10 real-git test pass in the log.
- **Snapshot:** the code and test hashes in 016 match 015, so only `docs/CONFIG_LOADER.md` changed. The "unchanged during the run" claim is the coordinator's attestation; no after-run manifest is saved separately.

## Conditions on closing
The gate covers loader `d6812b0c…`, tests `eae7ed59…` and fixtures `0494d102…`. If the committed head has different content, it reopens.

It also reopens if CI fails. The follow-up link tests have only run with Windows junctions; Linux directory symlinks are covered only by hosted CI on the pushed head.

R-5 and R-6 can be fixed or declined without another review. Editing only the documentation doesn't affect the code or test results.

Files:
- c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\reviews\005-followup-code-review-dispositions.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\014-fu-green.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\017-full-check.md
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\017-full-check.log
- c:\Users\mmiha\Programming\kordrun\docs\tasks\2026-12-05-config-loader\evidence\016-check-content.json
- c:\Users\mmiha\Programming\kordrun\tools\workflow\config-loader.mjs
