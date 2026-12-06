Actual result of D027 (W-tests repair round 2), as returned in the completion notification (harness entity
`&gt;` restored to `>`). Usage reported: 32 tool uses, 450432 ms (this run).

---

Round 2 is done on my side. The four test files pass in the scoped run (29 pass, 0 fail), plus the 16 opt-in tests, which skip without `KORDRUN_DAYFLOW_CHECKOUT`. I did not commit, push, or touch product code or the files W-impl-a owns.

## Changes
- **E-05** (`tests/dayflow-live.test.mjs`): each argv element of each command must equal a documented token exactly, or name an existing path.
  - The helpers `tokenSet` and `untracedTokens` are in `tests/step5-fixtures.mjs`.
  - A new offline self-test, DE-05 in `tests/dayflow-equality.test.mjs`, shows that truncated tokens such as `./gradle`, `buil` or `./gradlew.ba` do not trace.
- **DE-L1/DE-L2** (`tests/dayflow-equality.test.mjs`): with the opt-in set, a missing `validate.mjs`, `PROFILES` export, `start-task.mjs` or `docs/CI.md` now fails the test. DE-L1's `max_turns` comes from the checkout's agent definitions. The legacy `PROFILES` table has only model and effort.
- **LC-01b** (`tests/legacy-cli.test.mjs`): compares the candidate against a committed golden captured from the `1a044c8` launcher, so it runs on CI's shallow checkout.
  - The scenario is a feature start, a bug start, and three refusals (bad slug, bad workflow, dirty tree).
  - The date, project path and commit hashes are replaced by placeholders.
  - LC-01c asserts the golden holds no absolute path or hash.
  - LC-01d re-runs the old launcher against the same golden when the commit exists, and only logs a diagnostic when it doesn't.
- **R2-11** (`tests/historical-resume.test.mjs`, HR-01 to HR-04): the fixture task was created by the `1a044c8` runtime and rebuilt in a deterministic project.
  - The candidate's `resume` reports it `unchanged`, twice, and writes no new record.
  - `dispatch-profile`, `delivery-context` and `verify context` read the old record.
  - A task override recorded on top is accepted, and the following resume is `unchanged`.
- **`package.json`:** appended `tests/historical-resume.test.mjs` to the `test` line only.

## Fixture provenance (also in `tests/fixtures/README.md`)
- **Golden** (`tests/fixtures/legacy-cli/golden-1a044c8.json`):
  ```
  SCRATCH=$(mktemp -d)
  git show 1a044c8:tools/workflow/start-task.mjs > "$SCRATCH/start-task-1a044c8.mjs"
  node tests/fixtures/capture-legacy-cli-golden.mjs "$SCRATCH/start-task-1a044c8.mjs" tests/fixtures/legacy-cli/golden-1a044c8.json
  ```
  The sha256 of that `git show` output is `9576bd2b660c375a268a2b2793c8601589c9e9e43edd8c2ec9aaaccd5686a5a2`.
- **Historical task** (`tests/fixtures/historical-resume/2026-12-06-historical/`, six files):
  ```
  node tests/fixtures/capture-historical-resume.mjs tests/fixtures/historical-resume
  ```
  The script extracts `git archive --format=tar 1a044c8`, then runs that runtime's `plugin-runtime.mjs start historical --prompt-file …` in `deterministicConfiguredProject`.
  - That project is the `createProject` defaults with one commit re-created at fixed author and dates, so the base commit `a2dd4d30dbab257664b96d8043ebf8b5705c61de` is the same on every machine.

## Results
- `node --test tests/legacy-cli.test.mjs tests/historical-resume.test.mjs tests/dayflow-equality.test.mjs tests/dayflow-live.test.mjs`: 45 tests, 29 pass, 0 fail, 16 skipped.
- With `KORDRUN_DAYFLOW_CHECKOUT` pointing at the Dayflow worktree (`dayflow-kordrun-config`), `dayflow-live.test.mjs` and `dayflow-equality.test.mjs` run 21 tests, 21 pass, 0 fail. E-11 confirms the checkout's HEAD, status and refs are unchanged. That run was after the E-05 and DE-L1/L2 edits.
- On Linux (WSL Ubuntu, node 22.23.5), `historical-resume.test.mjs` passes 4 of 4, so the fixture, recorded as `platform: windows`, resumes unchanged there too.

## Notes
- **Shared-defaults brittleness:** HR-02 will fail if the shared defaults file or the package version changes, because the recorded resolution names both. That is the correct signal that resume would append, and the README says so. I did not weaken it.
- **WSL git setting:** my first WSL attempt added `safe.directory *` to the WSL user's global git config. I removed it, and `git config --global --get-all safe.directory` now returns nothing. I could not confirm that value didn't exist before I added it.
- **Step5-fixtures helpers:** `tests/step5-fixtures.mjs` gained `tokenSet`, `untracedTokens`, `LEGACY_ENTRYPOINTS`, `unconfiguredLegacyProject`, `legacyCliScenario` and `deterministicConfiguredProject`.

Files are in `c:\Users\mmiha\Programming\kordrun\`:
- `tests/legacy-cli.test.mjs`
- `tests/dayflow-live.test.mjs`
- `tests/dayflow-equality.test.mjs`
- `tests/step5-fixtures.mjs`
- `tests/historical-resume.test.mjs`
- `tests/fixtures/README.md`
- `tests/fixtures/capture-legacy-cli-golden.mjs`
- `tests/fixtures/capture-historical-resume.mjs`
- `tests/fixtures/legacy-cli/golden-1a044c8.json`
- `tests/fixtures/historical-resume/2026-12-06-historical/`
- `package.json`
