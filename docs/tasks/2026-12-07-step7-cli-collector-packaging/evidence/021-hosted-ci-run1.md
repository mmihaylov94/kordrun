# Evidence 021: first hosted CI run on pull request #12 (head 9aa6e78)

Run https://github.com/mmihaylov94/kordrun/actions/runs/48004283468, workflow "Kordrun tooling CI", Node 22.

| Job | Result | Duration |
| --- | --- | --- |
| Workflow tooling checks (Linux) | success | 3 min 13 s |
| Workflow tooling checks (Windows) | failure | 12 min 32 s (timeout 15 min) |

The Windows job ran 1529 tests: 1499 passed and 2 failed. Both failures are test teardown hooks, not assertions:

- `kordrun CLI lifecycle` > "AC-07: a repeated init reports unchanged, changes no hash and keeps the same collector
  process"
- `repair round 1` > "MA1/n1: an exception after collector-started (the collector is already stopped) is restored with
  exit 5, the previous collector runs and nothing is left to recover"

Both have `failureType: 'hookFailed'` with `EBUSY: resource busy or locked, rmdir '<runner temp>\kordrun-s7-world-<id>\fixture-state'`,
from `guardedRemove` (tests/kordrun-fixtures.mjs:108) in `world.cleanup` (:760). The removal retries for about 3 s, then
`killAll` (which kills only processes that answer on the world's port) and one more attempt. A fixture process that does
not answer on the port, for example a supervisor that is still starting or exiting, can keep a handle in `fixture-state`
longer than that on the hosted runner. The local Windows runs (evidence 017, 020) did not hit this.

The Windows duration of 12 min 32 s is within the timeout (MA5), with about 2.5 minutes to spare.
