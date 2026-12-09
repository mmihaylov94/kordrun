# F001 evidence 007: hosted CI timings before and after the Windows shards

Source: `gh api repos/mmihaylov94/kordrun/actions/runs/<id>/jobs` (job started_at/completed_at) and the run's
created_at/updated_at. Both runs are pull_request runs of PR #16 on ubuntu-24.04 and windows-2025 hosted runners.

| | Before: run 48299003164, head 16fdc9a | After: run 48335843732, head 674ea91 |
| --- | --- | --- |
| Linux required check | 12:11:25 to 12:16:11 = 4 min 46 s | 15:24:18 to 15:28:24 = 4 min 06 s |
| Windows test jobs | one job, 12:11:26 to 12:29:32 = 18 min 06 s | shard 1 4 min 24 s, shard 2 6 min 19 s, shard 3 4 min 08 s, shard 4 (validator + packaging) 6 min 34 s, all started 15:24:17 |
| Windows required check | same job: 18 min 06 s | aggregate 15:30:54 to 15:31:15 = 21 s, after the last shard |
| Windows critical path (run start to required Windows check done) | 18 min 09 s (12:11:23 to 12:29:32) | 7 min 01 s (15:24:14 to 15:31:15) |
| Whole run | 18 min 09 s | 7 min 01 s |
| Runner minutes, Windows | 18.1 | 21.4 (4 shards) + 0.35 Linux aggregate |

Reduction of the Windows critical path: 18 min 09 s to 7 min 01 s (about 61 percent), measured on one run each; the
runners are shared hosted machines, so single-run timings vary. Total Windows runner minutes rose by about 3.3 (setup
repeated per shard), which is the cost of the parallelism.

`ci wait --timeout-minutes 45` on 674ea91 (evidence/ci/003, wait.json): 6 polls, 5 written, elapsed 272421 ms, outcome
ci-terminal, decision ready at 2026-12-09T15:31:51.088Z, ci_state success, one run link. The job:windows decision in
follow-ups/F001/ci/gates.json was accepted.
