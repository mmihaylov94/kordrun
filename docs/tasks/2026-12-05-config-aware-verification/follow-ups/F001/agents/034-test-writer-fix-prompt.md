# D034: test writer (resume): F001 repair round 1 tests (review D032 m-1, m-2, m-4)

Read follow-ups/F001/agents/032-reviewer-result.md and follow-ups/F001/decisions.md. Implementer B
(D033) is changing `ci-readiness.mjs` in parallel:
- `applicable: false` requires a non-empty `note`: `bundle-inventory` at
  `/workflow_inventory/workflows/<i>/note`, exit 2;
- on-head runs of non-applicable workflows are listed as `not-applicable` (with the note) and runs of
  uninventoried workflows as `uninventoried`, without gating;
- the mismatch message is reworded and unattributed same-name rollup CheckRuns are counted
  separately in `providers`.

B will report the exact output field names; the coordinator will send them to you.

Tests:
1. **m-1:** a missing or empty note on a non-applicable workflow is exit 2 with that pointer; a
   non-applicable workflow with a note and a skipped run is listed `not-applicable` and does not
   gate; a run of an uninventoried workflow is listed `uninventoried`. Any existing fixture with
   `applicable: false` and no note must gain a real note. Do not weaken anything.
2. **m-2:** the unattributed count, and the message names the provider ID.
3. **m-4 in `tests/shell-probe.test.mjs`:**
   - A Git Bash `.cmd` target (the existing harmless `probe.cmd`) receives the path-like values
     literally, or, if `cmd.exe` itself alters them, assert and explain exactly what arrives. Report
     the observation and do not hide it.
   - After a prefixed line in one bash session, `MSYS_NO_PATHCONV` and `MSYS2_ARG_CONV_EXCL` are
     unset in that same session; run both in one `bash -c`.

Wait for the coordinator's message with B's field names before finishing m-1 and m-2. Then run
`node --test` once each on `tests/ci-readiness.test.mjs` and `tests/shell-probe.test.mjs` and report
the counts. Budget: about 25 tool calls.
