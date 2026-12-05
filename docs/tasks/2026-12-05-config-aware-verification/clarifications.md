# Clarifications

One batch asked by the coordinator on 2026-12-05 through the question tool, after plan revision 1
([agents/002-planner-resume-result.md](agents/002-planner-resume-result.md)) and the coordinator probe
[evidence/001-powershell-exit-probe.md](evidence/001-powershell-exit-probe.md).

## C1 — PowerShell exit status

Question (exact): "PowerShell exit status: the contract §7 PowerShell rendering (`Set-Location … -ErrorAction Stop; & 'a0' …`) loses a native command's specific exit code. My probe on this machine showed Windows PowerShell 5.1 `-Command` reports exit 7 as 1, and appending `exit $LASTEXITCODE` restores 7. Your request says to preserve the command's actual exit status. How should the PowerShell rendering handle this?"

Options:
- "Amend contract (Recommended)" — Reviewed §7 amendment: reset $LASTEXITCODE, run the command, then `exit $LASTEXITCODE` (exit 1 if unset). Golden strings in VALIDATION_CASES §6/C-05 change too. Real-shell probes on 5.1/7 must confirm it; if they fail, fall back to the option below and document it.
- "Keep §7 form as is" — No contract change. Gate on zero vs non-zero only, record the specific code where the shell reports it (always for POSIX), and document the PowerShell limitation.

Answer (user): **Amend contract (Recommended)**

## C2 — Remote URL not matching repository.slug

Question (exact): "Delivery identity: for a configured task, what should commit/CI delivery do when the configured remote's URL does not resolve to `repository.slug` from kordrun.config.json? (Unconfigured tasks just show the slug derived from the remote.)"

Options:
- "Stop delivery (Recommended)" — Treat it as a delivery-identity error: refuse to push or open a PR and explain the mismatch.
- "Warn and continue" — Print a warning in delivery-context and let delivery proceed to the configured remote.

Answer (user): **Stop delivery (Recommended)**
