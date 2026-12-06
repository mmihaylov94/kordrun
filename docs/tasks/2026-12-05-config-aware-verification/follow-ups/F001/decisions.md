# F001 decisions

## Review D032 dispositions ([agents/032-reviewer-result.md](agents/032-reviewer-result.md))

Coordinator, 2026-12-06. No blocker or major. Repair round 1 of 2 for this finding set.

| ID | Disposition | Owner | Note |
| --- | --- | --- | --- |
| m-1 | Accept and fix | B, tests | The request requires "recorded, justified non-applicability" for skipped and neutral results. `applicable: false` with no note currently drops a workflow's runs silently. Require a non-empty `note` for non-applicable inventory entries (exit-2 diagnostic). Report on-head runs of non-applicable workflows (`not-applicable`, with the note) and of uninventoried workflows (`uninventoried`) in the output, without gating. Required and declared checks stay enforced by name. |
| m-2 | Accept and fix | B (message), coordinator (contract) | Reword the mismatch as "no run from provider P on the head" and count unattributed same-name rollup CheckRuns visibly. |
| m-3 | Accept | coordinator | Cite Q-03a, Q-03b and Q-10 (R-1) and Q-08, Q-09 and Q-11 (R-2) in VALIDATION_CASES §18. |
| m-4 | Accept | tests | A Git Bash `.cmd` target with path-like arguments; an assertion that the calling shell's environment is unchanged after the prefixed line. |
| m-5 | Limitation | — | Child processes inherit the conversion settings. This is documented in contract §7 and listed in the outcome. |
| m-6 | Noted | — | The audit already separates the interface-only fail-first evidence (002) from the defect reproductions (001). |

## Coordinator decisions

- **FK-1:** no planner or critic cycle. The findings were concrete and reproduced, and the interfaces
  were settled in plan.md; there was no scope change.
- **FK-2:** B's deviations 1 to 3 (028) are accepted. All fail closed or are documented, and the
  reviewer agreed.
- **FK-3:** the stopped full checks on snapshot 003 are not reused
  ([evidence/006-stopped-checks.md](evidence/006-stopped-checks.md)). Their early failures were not
  diagnosed. The next full check runs on its own.

## Repair round 1 notes

- **FK-4:** the full check on snapshot 007 ran on its own and passed
  ([evidence/008-full-check.log](evidence/008-full-check.log)). The early FK-3 failures did not
  recur. Their cause is still undiagnosed; overlapping runs in one checkout are the likely cause,
  but that is an inference, not observed.
- **FK-5:** the D035 dispatch was recorded shortly before the coordinator actually sent the review
  request to the reviewer runtime. The prompt file is unchanged and its hash is the one recorded.
- **FK-6:** the first WSL launch on snapshot 007 failed before any test ran: the scratch path was
  converted to an empty value, and the output was "No such file or directory". It was relaunched
  with the direct `/mnt/c` path. The log at [evidence/009-wsl-linux-check.log](evidence/009-wsl-linux-check.log)
  is the relaunch.
- **FK-7:** the D034 m-2 test asserts the exact mismatch reason, including its check-name prefix
  (`<check>: no run from provider <P> on the head; ...`). The contract quotes only the provider part.
- **D035 dispositions:** the review found no blocker or major. Minor 1 (a failing run of a
  non-applicable or uninventoried workflow is listed in `inventory.other_runs` with no warning) is
  accepted as a limitation. Every check such a run emits still blocks by name, and the user's
  requirement covers applicable workflows. A warning is a possible later addition. It is not done
  here, so the repair limit is not spent (1 of 2 rounds used). Minor 2 (`unattributed` is a count
  difference, not run-level matching, and is informational only) is accepted as a limitation.
- **FK-8:** the stopped snapshot-003 log ([evidence/004-full-check.log](evidence/004-full-check.log))
  does contain failure details. Q-05 shows `git rev-parse --show-toplevel` failing in a fixture. F7 and
  others show `git init` exiting with 3221225794 (0xC0000142, a Windows "DLL initialization failed"
  process-creation error). These are process-spawn failures in the fixtures, not assertion failures
  in the code under test, which supports the FK-4 inference of resource exhaustion from overlapping
  runs. The checkout path in that log was redacted to `<home>` before commit. The log is not
  hashed in any record, and no other content was changed.
