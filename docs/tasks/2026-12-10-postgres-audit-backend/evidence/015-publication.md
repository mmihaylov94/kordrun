# Publication: PR #19 and hosted CI on the delivery head

- PR: https://github.com/mmihaylov94/kordrun/pull/19 (draft, base main, head branch feat/2026-12-10-postgres-audit-backend).
- First head `60ab4b225b8e721685f14744eaf6882a0d6f9391`, run 48553458801
  (https://github.com/mmihaylov94/kordrun/actions/runs/48553458801), [evidence/ci/001](ci/001/wait.json) `ci-failed`:
  - Linux success; Windows shard 1 success.
  - Shards 2-4 cancelled at the 15-minute limit; the Windows aggregate check failed (decisions/009).
- Delivery head `41692610d3dcfb89a5f3a842ed2bc389b1864b9f`, run 48558509153
  (https://github.com/mmihaylov94/kordrun/actions/runs/48558509153), [evidence/ci/002](ci/002/wait.json) `ci-terminal`,
  decision ready at 2026-12-10T13:45:58Z, `ci_state` success, no reasons:
  - Workflow tooling checks (Linux): success, 13:38:24-13:43:12Z (4 min 48 s).
  - Windows tests shard 1: success, 6 min 55 s. Shard 2: 4 min 7 s. Shard 3: 4 min 34 s. Shard 4: 7 min 17 s.
  - Workflow tooling checks (Windows), the required aggregate: success.
- Shard times are well under the 15-minute limit, so the estimated weights need no rebalance now (decisions/010, m3).
- The PR stays draft until the audit closure commit's own checks pass and a `ci wait --once` gives decision ready.
