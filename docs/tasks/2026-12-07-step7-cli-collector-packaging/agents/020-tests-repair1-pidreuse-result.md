<!-- Coordinator note: W-tests (runtime a52b689e5a54f7158) result for D020, saved from the task notification text as returned (the background output file is empty). The agent stopped at its 60-turn limit; this result is partial. -->

NOTE: this agent stopped at its 60-turn limit before finishing. The text below is PARTIAL output; treat it as incomplete.

Now the clean diagnostic run.

## Coordinator inspection at the stop

- tests/kordrun-fixtures.mjs now tracks live supervisors per world in `live.json`, updated on child exit. The exec stub vouches for and kills only those. A diagnostic hook writes `kordrun-s7-diag.log` in the OS temp directory when a collector is found gone (lock, live PIDs, sockets, collector log tail).
- Runs after the fix (coordinator scratchpad `d20-diag`, `d20-diag2`):
  - `d20-diag`: cli 28/2 in 254 s (AC-09, AC-15); recovery 16/1 in 204 s (AC-13 plugin-published); collector-upgrade 9/0 in 215 s.
  - `d20-diag2`: cli 27/2 in 589 s (AC-06, AC-09, AC-14 listed); recovery 17/0 in 207 s.
- **The PID-reuse diagnosis of D020 is refuted** as the main cause. Each `health-null` entry in the diag log shows the collector log `worker listening`, then `stop requested` (an authenticated /control/stop) 0.3-3 s later, then `supervisor exiting with 0`. Only a caller holding that world's control token, that is `stopInstance` on its data directory, can send it. Follow-up: agents/021-impl-collector-stop-race-prompt.md.
