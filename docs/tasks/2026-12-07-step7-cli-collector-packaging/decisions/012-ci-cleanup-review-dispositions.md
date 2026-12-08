# Decision 012: dispositions of the D044 review of the hosted-CI cleanup fix (3f58339)

The reviewer (agents/044-reviewer-ci-cleanup-result.md) found no blocker or major finding. The kills are limited to this
world's confirmed processes, and nothing outside the world folder is removed.

| Finding | Disposition |
| --- | --- |
| Minor 1: the roadmap says later commits change only documentation, but `tests/kordrun-fixtures.mjs` is packaged | **Fixed** in the closure commit. The roadmap sentence now names the test file. The manifest diff (evidence 023) shows only documentation, version stamps and that test file. Decisions 008 and 011 are left as written; this decision corrects them. |
| Minor 2: a confirmed holder that survives the kill only produces a stderr warning | **Deferred.** It is test-only behavior. The warning did not appear in hosted run 2 (evidence 022). A follow-up can change it to `t.diagnostic` or a failure. |
| Minor 3: the older port-based `killAll` could kill another world's collector that later took the same port | **Deferred.** It existed before this change, affects test isolation only, and did not show up in any run. Recorded as a known limit. |
| Minor 4: the worst-case cleanup time is long compared with the CI margin | **Accepted.** Hosted run 2 took 12 min 25 s on Windows (evidence 022). MA5 stays an open item. |
| Nits (PID reuse with `taskkill /T`, ENOTEMPTY, exit listeners, comment wording, unproven fallback) | **Deferred**, test-only. Evidence 022 records that the fallback did not run in hosted run 2. |
