The three defects (J6, J7, J8) are fixed. The requested suites pass: verify-run, ci-wait and verification ran 85 tests, 84 passed, 0 failed, 1 skipped. The skip is the `shell-unavailable` test, which skips on this Windows machine because Git Bash sits at its default location. `tests/verify-run.test.mjs:547` passes unmodified. I also re-ran `tests/ci-readiness.test.mjs` because I changed that module (102/102 pass) and my ci wait smoke test, which passes. Nothing committed.

**J6: PowerShell output and summary**
- **Change (`process-runner.mjs`):** PowerShell now gets `-OutputFormat Text`. Every line is also prefixed with a new exported constant, `POWERSHELL_PREAMBLE`. It turns progress off, and if the command hits a terminating error it writes the error as plain text and exits 1. The rendered line itself is unchanged, so `verify select` and `verify run` still produce identical lines.
- **Checked here with `powershell.exe`:**
  - The `#< CLIXML` progress records are gone.
  - A missing command and a failed `Set-Location` now give plain-text errors and exit 1, as the rendered line's own exit suffix reported before.
  - Native output and exit codes are unchanged (an `exit 5` still records 5).
- **Summary (`verify-run.mjs`):** `results[].summary` is now null whenever either stream is withheld, as plan 2.6 requires.
- **One CLIXML case remains:** a non-terminating error from a PowerShell command such as `Get-Item` is still written as CLIXML by `powershell.exe` under `-EncodedCommand`. Rendered lines never contain such a command; they only use `Set-Location -ErrorAction Stop`, the `&` call and the exit suffix.
- **Not tested:** pwsh is not installed on this machine, so the new preamble is untested under pwsh.

**J7: precondition code in `ci wait` output**
- When ci wait stops on a ci-readiness precondition, the printed object now carries `code` (for example `head-unavailable`), `message` and `details`.
- `reasons` then holds a single entry with that code, instead of being empty.

**J8: misleading decision on intermediate polls**
- With the skipped check, `ci-readiness.mjs` no longer adds `verification-invalid`. It adds a `pending` reason, `verification-not-checked`, so an intermediate poll can never read as ready and never claims the evidence is invalid. `ci_state` is unchanged.
- In the smoke run, intermediate polls now record `decision: "pending"` where they said `"unverified"` before. The final evaluation is still full and gave ready.
- `ci wait` output gains `verification_checked`. It is true only when a final, full evaluation checked the evidence of a configured task, so it is false on a timeout stop.
- `plugin/skills/ci/SKILL.md` now explains `code`, the difference between `ci_state` and `decision`, the `verification-not-checked` reason and `verification_checked`.

Files changed in this round:
- c:\Users\mmiha\Programming\kordrun\tools\workflow\process-runner.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\verify-run.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-wait.mjs
- c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs
- c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md
