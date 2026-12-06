<!-- Coordinator note: actual final report of D020 (runtime aef8e03c2e36eda2b). The harness delivered it
with HTML entities and a note that it matched a "settings-json" pattern (it mentions
.claude/settings.json byte-identity, G-03; benign). Entities decoded; no other change. -->

The repairs from my D014 findings hold up in the code. One new major remains, and it is a documentation fix: `AGENTS.md` contradicts itself. I have not seen the full check on the repaired snapshot. The gate can close once the `AGENTS.md` sentence is fixed and that check passes.

This round I read the repaired code in `verification.mjs`, `ci-readiness.mjs` and `listBranchTasks`, the three skills, `UNMIGRATED`, the docs listed below, and the repair reports. I did not run anything. I did not open `ROADMAP.md`, `plugin/docs/WORKFLOW.md` or `plugin/docs/AUDIT.md`.

## Accepted findings: fixed in the code
- **M-1 (as modified):**
  - `verify select` now builds the selection and `argv_sha256` from the live resolution, the same one it renders from (`verification.mjs:601-605`, `:612`).
  - `verify check` recomputes the selection through `selectionBasis` (`:375-382`). It reports `platform-differs` only when the evidence platform differs from the current one (`:520-522`).
  - When the check cannot recompute argv (`argv_verified: false`), the evidence is always stale anyway. A current configuration means the latest record matches the live sources, so this case only happens for an older record (`config-newer-record`) or another platform (`platform-differs`).
- **M-2:**
  - Both modules now decode UTF-16LE/BE by their byte-order mark and strip a UTF-8 BOM (`verification.mjs:28-34`; `ci-readiness.mjs:36-46`, `:579`).
  - The PowerShell 5.1 `gh : ` stderr prefix is accepted (`ci-readiness.mjs:19-20`).
  - Both skills now say to capture through the Bash tool or PowerShell 7.
- **m-1 and K-6:**
  - With nothing run, the verdict is `review-only`; it exits 0 only when current with no review-only rule pending (`verification.mjs:531`, `:543`).
  - `ci-readiness` accepts current `review-only` evidence with no pending rule, makes it `pending` while a rule is pending, and keeps stale evidence `unverified` (`ci-readiness.mjs:464-470`).
- **m-2:** home, temp and repository paths now match only at path boundaries (`verification.mjs:226-236`).
- **m-3:** an unparseable or linked earlier `task.json` now becomes an unreadable gate that must be settled (`plugin-runtime.mjs:330-339`).
- **m-4 and K-5:** a PR that is not `OPEN` is `blocked` (`pr-not-open`); a missing state is `unverified` (`pr-state-unknown`) (`ci-readiness.mjs:347-348`).
- **m-6:** diagnostics now carry error codes instead of messages (`verification.mjs:47-57`, used at `:360`, `:455`, `:596`).
- **m-7:** each result's sequence must equal its position in the selection (`verification.mjs:413-418`).
- **m-9:** the design statement is gone from `UNMIGRATED` (`project-context.mjs:311-317`).
- **m-10:** the carry-forward sentence for unresolved review blockers is back in the CI skill (`ci/SKILL.md:65-67`).
- **m-5:** I did not check this edit; the test writer says it was not tested separately.
- **m-8:** rejected under contract §15.

The repair reports say each of these has a test. I did not read those tests this round.

## Major
**R-1. `AGENTS.md` contradicts itself and the other status docs.**
- Lines 14-16 now say verify, delivery-context and ci-readiness consume the configuration.
- Lines 50-51 still say: "Commands, verification and CI settings, configured model profiles, user-instruction overrides, machine-local inputs, validator profiles and the legacy start-task CLI are not migrated."
- `CLAUDE.md:12-15`, `README.md:6-14`, contract line 5, `CONFIG_LOADER.md:138-144` and `USER_WORKFLOWS.md:125-129` all say these are now consumed.
- Fix: drop "Commands, verification and CI settings," from line 50 so the list matches `UNMIGRATED` and the README. If a test pins the wording of `AGENTS.md`, rerun it.

## Minor
1. **The test skill contradicts itself on review-only.**
   - `test/SKILL.md:40-41` says "Only status current with verdict passed clears the local gate".
   - Lines 42-43 of the same file, `ci/SKILL.md:45-47` and contract §15 (line 321) say review-only with every rule reviewed also clears it.
   - Fix: "Only status current with verdict passed, or review-only with every applicable review-only rule reviewed, clears the local gate."
2. **Reuse never checks the platform.** This predates the repair; I missed it in D014.
   - The reuse step compares decisions, selection, results and content delta (`verification.mjs:486-493`), but not `from.evidence.configuration.platform` against the reusing evidence's platform.
   - When argv is the same on both platforms, results from a Linux run can be reused as current evidence on Windows.
   - Fix: require the same platform for reuse (diagnostic `evidence.reuse-mismatch` with pointer `/reuse/platform`).
3. **The leak scan misses `file://` paths on POSIX.**
   - `boundaryMatch` skips a match when the character before it is `/` (`verification.mjs:231`), so text like `file:///home/u/...` or `file:///tmp/...` passes. Windows `file:///C:/` is still caught by the drive-letter pattern.
   - Fix: remove `before === '/'` from the skip condition. A preceding path character already covers `src/tmp`.
4. **Coverage map in `VALIDATION_CASES.md` §18:**
   - Line 374 lists G-03 as deferred, but `tests/verification.test.mjs:571-578` asserts that `.claude/settings.json` stays byte-identical.
   - The table at lines 357-363 leaves out V-06, T-09, C-11 (selection part) and C-12 (selection part), which have tests with those IDs in their titles (`verification.test.mjs:150-153`, `:184`, `:194`).
   - Fix: move G-03 to covered and add the missing IDs (AC17).
5. **Stale comment.** The doc comment at `plugin-runtime.mjs:317-319` still says an unparseable `task.json` "is skipped", which m-3 changed.
6. **Exit-status wording.** `ci/SKILL.md:17` says "record the exit status ($?)". That is right for Bash, but in PowerShell 7 `$?` is a boolean; the exit status is `$LASTEXITCODE`.

## Risk, not a defect
The Windows CI job is limited to 15 minutes (`workflow-tools.yml:23`).
- The repair reports give `ci-readiness.test.mjs` about 420 s on its own and `verification.test.mjs` about 146 s under load.
- The test writer says the full local suite took over 11 minutes before this round, and that this round's additions probably add 1 to 2 minutes to the hosted Windows job.

Watch the hosted Windows duration on the PR head before marking it ready.

## The four test files
- In `tests/ci-readiness.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-fixtures.mjs` and `tests/verification-fixtures.mjs`, a grep found no skip, todo, empty catch or always-true assertion.
- The two test files have 150 and 140 assertions.
- The only early return is in `verification-fixtures.mjs:58`: if task start fails, it returns `taskPath: null`. I did not confirm that every caller asserts on that.
- I did not read these files in depth, so I can't rule out tables whose expected values copy the implementation's logic.

## Docs: other claims checked
- Contract §7 (lines 153-154) matches the rendered PowerShell line exactly.
- Contract §15 matches the code on exit codes, verdicts, platform, rule allowlist, PR state, encoding and remote URLs (lines 319-331).
- The status docs say only that hosted results "belong to the pull request"; none claims a hosted result.
- The `UNMIGRATED` list matches `CONFIG_LOADER`'s "Not delivered" list, `USER_WORKFLOWS`, `README` and `CLAUDE.md`. `AGENTS.md:50-51` is the exception (R-1).
