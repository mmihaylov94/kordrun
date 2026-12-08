<!-- Coordinator note: W-reviewer (runtime ac345056d4cfbc572) result for D025, extracted from the subagent transcript (final assistant text), as returned. -->

**D025 / S2 re-review (commit 52559bf vs 096eac8, plus the uncommitted docs patch)**

**Verdict:** S2 closes most of round 1. One blocker remains, and I caused it: the overlap rule I proposed in S1 was too broad, and as implemented it refuses the default Windows layout. The gate is **pending S2 check results**. I have not seen the Windows or WSL `npm run check` output, so this verdict covers code and docs only.

## Findings, ranked

### Blocker

**B1. The overlap guard refuses the default Windows layout.**
- **Evidence:**
  - The default home is `win32.join(local, 'Kordrun')` (`c:\Users\mmiha\Programming\kordrun\tools\cli\state.mjs:27-31`).
  - The default install directory is `join(base, 'Kordrun', 'collector')` (`c:\Users\mmiha\Programming\kordrun\tools\workflow\machine-local.mjs:182-189`).
  - `overlapRefusals` also refuses when the install directory lies inside the home: `pathWithin(installDir, path) || pathWithin(path, installDir)` (`c:\Users\mmiha\Programming\kordrun\tools\cli\lifecycle.mjs:552-561`).
  - It runs in the `init` preflight, in `check` without state and in the `remove` preflight. The test at `c:\Users\mmiha\Programming\kordrun\tests\kordrun-repair.test.mjs:238` expects this refusal.
- **What fails:** on a Windows account with no overrides, `kordrun init --tarball ...` and `kordrun check <tgz>` exit 1 with `collector-location-overlap`. The refusal is safe (nothing changes), but the default product path cannot be used. The read-only real-account check (roadmap row 15) would also show this extra refusal next to `collector-legacy-task`.
- **Why the tests miss it:** under the trial guard every location is explicit, so no test uses the default shape.
- **Fix:**
  - For the home, refuse only an install directory that equals or contains the home. An install directory inside the home can stay allowed, except the home's own entries (`installation.json`, the lock, the release store).
  - For the data and Claude directories, keep checking both directions.
  - Change test :238 to expect acceptance, and add a default-shape case: home H, install `H\collector`, data `H\agent-audit`.
  - Update `docs/USER_WORKFLOWS.md:194-195`, `docs/AGENT_AUDIT.md:150-152` and the MA2 row in decision 005.
- **Severity note:** if a Windows real-account `init` is out of scope for step 7 (it is already refused by `collector-legacy-task` on the owner's machine), this could be treated as major. It is still a merge defect because the test suite asserts the wrong behaviour.

### Minor

**n1. A cleanup failure after a healthy restore is reported as a failed restore.**
- **Evidence:** in `restoreFromMarker`, step 9 (`removeTree(failed); rmSync(marker, { force: true })`) runs inside the outer try (`c:\Users\mmiha\Programming\kordrun\tools\workflow\collector.mjs:758-809`). `readSmallJson` returns `{invalid:true}` when the marker path is a directory (collector.mjs:144-152).
- **What fails:**
  - An antivirus or indexer lock on `app.failed` gives `restore-error` and exit 6, even though the previous collector is healthy.
  - A directory at the marker path gives `marker-invalid` on every `recover`, so recovery never finishes.
- This is why the MA1 tests accept exit 5 or 6.
- **Fix:** make step 9 warn-only, as on the success path (collector.mjs:1035-1038). Refuse a marker path that is not a file, with a manual next step.

**n2. A recovery can leave the collector running with its task disabled.**
- **Evidence:** `ensureCollectorRunning` returns healthy without enabling the task when the collector already answers (collector.mjs:849-863).
- **What fails:** the switch disables the task, the stop check fails while the instance is still alive, and the error is thrown. `verifyPreviousCollector` then sees "healthy" and reports exit 5, but the task stays disabled, so the collector does not start after a reboot.
- I did not confirm whether the stop-failure path re-enables the task earlier.
- **Fix:** always enable the task in `ensureCollectorRunning`, or check that it is enabled.

**n3. The m2 label is only partly fixed.** A thrown error on a first install (no previous collector) is still labelled restore-failed in `initForward` (lifecycle.mjs:626-715, around 640-686). Decision 005 asks for `collector-install-failed`. The exit 4 path itself is present.

**n4. `check` does not catch a swapped plugin.** `release_hash` covers the plugin sources, not the prebuilt plugin in the tarball. A swapped plugin passes the read-only `check` (tar.mjs:150-177). `update` refuses it later at the `stageRelease` rebuild, before any managed change, so nothing is damaged. Either document this or run the rebuild comparison in `check`.

**n5. Orphaned doc comment.** In `c:\Users\mmiha\Programming\kordrun\tools\workflow\machine-local.mjs:265-277`, the new `pathWithin` sits between `insideRealDefault`'s JSDoc and that function, so the comment now documents the wrong function.

**n6. `service start` checks health with a single probe.** It has no final probe or retry, unlike `waitHealthy` and `status`. Cosmetic.

### Specific questions from the brief

- **waitHealthy final probe (collector.mjs:676-695):**
  - The final probe uses the same `matches` test (data_dir_id, `collector_version === config.version`, service), so a failed candidate cannot pass.
  - A restore is skipped only when the candidate really is healthy at that probe.
  - `ms <= 0` returns null without probing. No defect.
- **Status retry (collector.mjs:1156):** a 1 s probe, then a 3 s probe. It is read-only and at worst adds about 4 s on a port that hangs. No defect.
- **Release identity:** the CI `release_hash` plus `check --release-hash` binds the files, compat and `collector_version`. A re-hashed manifest checked without an expected hash only shows that the tarball is consistent with itself, as the docs say. Remaining limits: n4, no signature, and the CI line comes from a PR head.

## Closure table

| Item | Status | Evidence |
|---|---|---|
| MA1 restore covers every step after the stop | Closed, with residuals n1 and n2 | Post-stop try at collector.mjs:1012-1030 and restore at 1048; lifecycle.mjs:421-430 and 838-846. The `collector-stopped` checkpoint at collector.mjs:1011 is outside the try, but it does nothing in production. |
| MA2 `remove` can delete home, data or Claude directory | Partly closed | The gap is closed (lifecycle.mjs:552-561; collector.mjs:1407-1464; lifecycle.mjs:996-1044), but the default layout is falsely refused (B1). |
| MA3 `check` ignores plugin and collector | Closed | lifecycle.mjs:1251-1311 (both paths, `check-partial`, exit 7). |
| MA4 false pre-F-05 version mismatch | Closed | collector.mjs:1108-1121; documented in AGENT_AUDIT.md:175-178. |
| MA5 CI duration | Open | Prebuild and build cache are present; `kordrun-stall` and `kordrun-repair` are in `npm test` (package.json:33). The step 7 files take about 465 s serially on a warm local run; the hosted Windows baseline was already 8:18 of 15 min. Needs hosted durations from the PR. |
| m1 unbound manifest fields | Closed (residual n4) | release.mjs:111-175 and 306-308; tar.mjs:150-177. |
| m2 init exit contract and labels | Partly closed | Exit 4 path at lifecycle.mjs:670-686; label residual n3. |
| m3 absolute paths in messages | Not re-verified | `main.mjs` `redactResult` not re-read. |
| m4 update/rollback preflight gaps | Closed | lifecycle.mjs:752-791 (hook check at 787). |
| m5 `init --tarball` verified late | Closed | lifecycle.mjs:563-574. |
| m6 `report --data-dir` ignored | Closed | main.mjs:36 (`report: ['home']`). |
| m7 `verify --tarball` ignores `--release-hash` | Closed | lifecycle.mjs:1229-1243. |
| m8 test quality and restore wait | Product side closed | collector.mjs:47-49; lifecycle.mjs:413, 427, 1131; main.mjs:175. The `collector-upgrade.test.mjs:211` tightening was not re-checked. |
| m9 rollback uses the current algorithm | Closed (docs) | AGENT_AUDIT.md:175-178. |
| m10 recovery restore leaves the candidate | Closed | lifecycle.mjs:1124-1161. |
| Decision 006 | Closed (code and docs) | project-context.mjs:352-359 (shared hash only); verification.mjs:378-381. |

## Test quality

- `kordrun-repair.test.mjs:67-102` (MA1 checkpoints) and `:147-165` (marker folder) accept exit 5 or 6. The end-state checks are strong, but accepting 6 hides n1. After fixing n1, expect exactly 5 and assert that recovery finishes.
- The fault test at `:195-227` accepts 4 or 6. Pin the expected exit for each fault.
- `:238` encodes B1.
- The EBUSY test only runs on Windows (`:167-193`). Acceptable.
- I did not re-verify how the build cache is keyed and invalidated, or the live-supervisor guard.

## Docs findings (uncommitted patch)

- **D1 (tied to B1):** USER_WORKFLOWS.md:194-195 and AGENT_AUDIT.md:150-152 document the too-broad "lies inside the Kordrun home" rule. Change them together with the fix.
- **D2 (minor):** USER_WORKFLOWS.md:290-292 lists the Linux exit 7 commands but leaves out `check` without `--no-collector`, which also exits 7.
- **D3 (minor):** the first-install command at USER_WORKFLOWS.md:184 (and the one at :214) runs `npm install -g --offline` before any verification, without `--ignore-scripts`. A tampered tarball's install scripts would run before `kordrun verify`. Add `--ignore-scripts`; README:32 already uses it.
- **D4 (minor, older but in a touched file):** README.md:28 and :32 name `kordrun-0.1.0-dev.0.tgz`, but package.json:3 is `0.3.0-dev.0` and `pack:local` names the file after it. The copyable command fails as written.
- **D5 (minor):** AGENT_AUDIT.md:146-148 says a failure gives "the CLI exits 5". It should mention that a first install gives exit 4 (m2) and that a failed cleanup currently gives 6 (n1).
- **D6 (nit):** USER_WORKFLOWS.md:236-237 says a restore "is capped at 120 seconds", but users cannot change the restore wait. Shorten it to "restores wait up to 30 seconds".
- **These are correct:**
  - Commands, flags and refusal reasons match the code: `verify`, `check`, `init` and `use-rollback`, `no-retained-tarball`, `data-kept`, `check-partial`, `release-mismatch`.
  - The exit codes 0-7 at USER_WORKFLOWS.md:242-245 match.
  - The 30 s restore wait and the 3600 cap on `--wait-seconds` match (main.mjs:96-98).
  - No live result is claimed: roadmap rows 3, 5 (live), 13, 14 and 15 say "pending: acceptance run", row 16 is pending docs review and row 17 is pending hosted checks (WORKFLOW_PLATFORM_ROADMAP.md:137-153).
  - The decision 006 wording agrees in CONFIG_LOADER.md:120, VALIDATION_CASES.md:357 and tests/fixtures/README.md:36-39.
  - Steps 8-13 and npm publication are listed as not delivered in README.md:17, AGENTS.md:20, CLAUDE.md:18 and roadmap :131.

## Not reviewed

- m3 redaction in `main.mjs`.
- The `collector-upgrade.test.mjs:211` tightening.
- Build-cache keying and the live-supervisor guard.
- The VALIDATION_CASES.md:422 deviations note and CONFIG_LOADER.md:40; I did not read every hunk of the docs diff.
- Hosted CI durations.
- The S2 `npm run check` results.

**Gate:** pending S2 check results. Even after they arrive, B1 has to be fixed before the gate can close.
