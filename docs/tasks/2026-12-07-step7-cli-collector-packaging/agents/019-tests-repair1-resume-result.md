<!-- Coordinator note: W-tests (runtime a52b689e5a54f7158) result for D019, saved from the task notification text as returned (the background output file is empty). The agent stopped at its 60-turn limit; this result is partial. -->

NOTE: this agent stopped at its 60-turn limit before finishing. The text below is PARTIAL output; treat it as incomplete.

Now the m2, m4 and holder fixes.

## Coordinator inspection at the stop

- tests/kordrun-repair.test.mjs now also has the MA1 switch-window tests: scheduler throw, a failing restore, the marker write fault, and EBUSY on app.old.
- The agent's timing runs in the coordinator scratchpad, serial per file, with suite concurrency 2:
  - final2-cold: repair 31/0 in 185 s; cli 29/1 in 168 s (AC-09 leftover staging); recovery 16/1 in 85 s (AC-13 plugin-published); collector-upgrade 9/0 in 83 s; release 22/0 in 67 s.
  - final2-warm: repair 31/0 in 210 s; cli 30/0 in 183 s; recovery 17/0 in 213 s; collector-upgrade 8/1 in 102 s (AC-10, null health); release 22/0 in 117 s.
- Each failure is a collector found stopped right after a successful operation. Diagnosis and fix dispatch: agents/020-tests-repair1-pidreuse-prompt.md.
