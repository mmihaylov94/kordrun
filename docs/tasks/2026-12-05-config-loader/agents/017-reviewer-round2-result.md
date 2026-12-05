# D017 code reviewer (repair round 2 confirmation) result (verbatim report)

---

D017 final confirmation (repair round 2, snapshot ff3a1ca3…). Read-only; I edited nothing.

**Verdict: the review gate is closed.** N-1 to N-4 are fixed, and I found no new defect in the delta.

**Check results**, confirmed in `evidence/008-full-check.log`:
- Validation passed ("Workflow definitions and required files are valid.").
- 632 tests: 628 pass, 0 fail, 4 skipped (log lines 647-652).
- The skips are the same four as before: P-10 and F-4 (both EPERM), and the two pre-existing manifest skips.
- The new N-2 test ran and passed (line 408).
- Exit status 0 and the unchanged plugin digest `91de30a5…` come from the coordinator's `evidence/009-local-verification-3.md`; the log does not show them itself.

**Per finding:**
- **N-1: closed.** `tests/config-loader.test.mjs:2302-2306` now uses the valid entry `launch(task, '/task/branch', task.record.branch)`. It asserts `ok === true` and that `applied_overrides` is non-empty before the leak check. The F-2 remote part now asserts the `git.remote-head-unknown` warning before its leak check (:2340).
- **N-2: closed.** The new Windows-only test (`tests/config-loader.test.mjs:2508-2524`) puts a copy of node named `git.exe` and a junk `git.com` in the root and sets `PATH: '.;relative'`. It expects `ERR_KORDRUN_GIT_UNAVAILABLE` and no marker file. If the root's `git.exe` were run, the result would be `ERR_KORDRUN_NOT_REPOSITORY` instead (the copied node exits non-zero), so the test fails even if the marker hook did not fire. It ran and passed here.
- **N-3: closed.** `windowsEnvKeys` (`config-loader.mjs:149-153`) sorts the keys and keeps the first key of each case-insensitive group, which is how Node's Windows spawn chooses. The git lookup (:162-166) and the child environment (:183) use the same keys, so both see the same single PATH. Non-Windows hosts are unchanged.
  - The implementer also drops case variants of `GIT_OPTIONAL_LOCKS` and `GIT_TERMINAL_PROMPT` before setting them to `'0'` (:184-187). That is harmless on Linux and correct on Windows.
  - The `GIT_*` variable filter still runs after the case variants are collapsed, so no variant of a removed variable survives.
- **N-4: closed.** The code comment (:155-159) and `docs/CONFIG_LOADER.md:61` now both say git is "never from the child's cwd or relative `PATH` entries".

**Still open:** hosted CI (Linux, Node 22) for AC-18, which belongs to the PR. Until then the ELOOP and file-symlink escape paths have not run anywhere.

Files:
- C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs
- C:/Users/mmiha/Programming/kordrun/tests/config-loader.test.mjs
- C:/Users/mmiha/Programming/kordrun/docs/CONFIG_LOADER.md
- C:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-05-config-loader/evidence/008-full-check.log
- C:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-05-config-loader/evidence/009-local-verification-3.md
