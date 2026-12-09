# D029 result: implementer B, Linux shell label

Status: completed. Verbatim final report returned by runtime a68c3a960cf1fc832. Telemetry from the final task
notification: 124128 subagent tokens, 9 tool uses, 275101 ms. An interim notification first said "The verify-run suite
is running in the background; I'll report once it completes."

---

The Linux posix shell is now labelled `sh` in evidence; the executable is still `/bin/sh`. On Windows, `node --test tests/verify-run.test.mjs` ran 25 tests: 22 passed, 0 failed, 3 skipped. That run doesn't cover Linux, so the change is unconfirmed until you rerun the WSL suites. Nothing was committed or pushed.

**Diff** (`tools/workflow/process-runner.mjs` only):
```diff
- * launchers), then the Git for Windows default location. `label` is a short, path-free name written into evidence.
+ * launchers), then the Git for Windows default location. `label` is a short, path-free name written into evidence:
+ * pwsh, powershell.exe, bash.exe or sh (Linux /bin/sh).
-    if (!windows) return isFile('/bin/sh') ? { ok: true, shell, executable: '/bin/sh', label: '/bin/sh' } : unavailable('/bin/sh was not found');
+    if (!windows) return isFile('/bin/sh') ? { ok: true, shell, executable: '/bin/sh', label: 'sh' } : unavailable('/bin/sh was not found');
```

**Other uses of the label:** no code compares against the `/bin/sh` label, so I edited nothing outside the owned file.
- **`verify-run.mjs`:** the label goes into the run's state identity, the evidence `shell_detail` and `execution.shell_executable`, but nothing compares it to a fixed value. One side effect: a Linux run interrupted under the old label won't resume after this change. It gets abandoned and a new run starts. Only runs made by the unreleased code on this branch are affected.
- **`verification.mjs`:** the validator only requires `shell_executable` to be optional text of at most 200 characters, without leaks. It has no list of allowed labels.
- **Replay fixtures** (`tests/bookkeeping-replay-fixtures.mjs`): they use `/bin/sh` only to check the shell exists and to run it, never as a label.
- **Tests:** `tests/verify-run.test.mjs:136` and `:573` expect a bare name, which `sh` now satisfies.
- **Docs:**
  - `plugin/docs/AUDIT.md:372` and `plugin/docs/WORKFLOW.md:264` list `/bin/sh` as a label; those are the two lines you said you'd update.
  - `WORKFLOW.md:278` and `plugin/skills/test/SKILL.md:60` mention `/bin/sh` only as the shell that is looked for, not as a label, so they're still correct.

The 3 skips are the D028 symlink test (this account can't create symlinks), the R3 SIGTERM test (POSIX only) and criterion 24 (Git Bash is always found on this machine).
