# D018: W-tests (resume), repair round 1

You are continuing as W-tests. The candidate is frozen at commit 096eac8 (snapshot S1). Read these files under
docs/tasks/2026-12-07-step7-cli-collector-packaging/:
- decisions/005-review-dispositions-round1.md
- decisions/006-shared-label-compatibility.md
- evidence/004-check-win-s1.md
- agents/015-reviewer-resume-result.md

W-impl-release (I1) and W-impl-collector (I2) are changing product code in parallel.

## Your changes

1. **Decision 006.** Update RT-25 in tests/config-runtime.test.mjs: a label-only change gives `[]`, a shared sha256
   change gives `['shared']`, and both changes together give the expected pair. Add a test showing that a configured
   task resumes `unchanged` and records nothing new when only the package version differs. Do not edit the
   historical-resume fixture or its test.
2. **MA5, duration.** The hosted Windows job has a 15-minute timeout. The step 6 PR took 8 min 18 s there, and the step 7
   suites (collector-upgrade, kordrun-cli, kordrun-recovery) took about 520 s locally.
   Cut the step 7 test time substantially:
   - Share release builds across test files with a cache keyed by the source fingerprint. Keep the cache in the OS temp
     directory, never in the checkout. Make it safe under concurrent test files with an atomic rename, so a partial
     build is never used.
   - Avoid repeated `npm install` and repeated tarball builds where one built fixture can serve several assertions.
   - Keep every acceptance-relevant assertion.
   Measure before and after, per file, with `node --test <file>` timings, and report both.
3. **Tests for the repair findings.** Write tests for the behavior decision 005 specifies:
   - MA1: fault in the post-stop window.
   - MA2: overlap refusals and a refused recursive delete.
   - MA3: `check` refuses a schema 1 plugin or an incompatible collector before `npm install`, and changes nothing.
   - MA4: `1.0.0+` status gives `app_changed: null` and the "predates F-05" note.
   - m1: a tampered manifest compat or collector_version is refused by `checkTarball`; `check --release-hash` gives a
     mismatch.
   - m2: init exit 4 after a collector failure, with the plugin kept and state recorded.
   - m3: no absolute path in refusal messages.
   - m4: the switchPreflight refusals.
   - m5: init `--tarball` mismatch refused before any change.
   - m6: `report --data-dir` gives a usage error.
   - m7: verify `--tarball` with the wrong hash.
   - m8: tighten the disjunction at tests/collector-upgrade.test.mjs:211; use the separate restore wait.
   - m10: recovery restore prunes the candidate.
   Write them now against the specified behavior. They may fail until I1 and I2 finish. When they finish, the
   coordinator resumes you to run them on the integrated tree. Then, and only then, adjust tests whose expectation was
   wrong because of an exact reason code or message, never by weakening a behavioral assertion.

## Ownership

You may edit only tests/** and scripts/acceptance/step7-tarball.mjs (if the acceptance script must follow a changed
interface). You must not edit product code, docs or the task audit.

## Rules

- Do not commit, stage, push or publish.
- Use only isolated temporary homes, `DayflowTest-*` task names and non-default ports. Never touch `~/.claude`,
  `%LOCALAPPDATA%\Dayflow`, `%LOCALAPPDATA%\Kordrun`, the live DayflowTokenCollector task or ports 4319/4320.
- Never kill processes by image name (`taskkill /IM`, `Stop-Process -Name`, `pkill node`); kill only PIDs you started.
  Every test must clean up only what it started.
- Run targeted files only. Do not run `npm run check`.

Return:
- Files changed.
- Per-file timings before and after.
- Tests added, mapped to findings.
- Exact commands, with pass/fail counts.
- The failures expected until I1 and I2 finish, each with the reason.
