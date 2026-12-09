# Decision 004: dispositions for repair round 2 (last allowed)

Inputs: agents/023-reviewer-recheck-result.md (R1 major, R2-R4 minor; M2, m1-m6 fixed; m7 rejection accepted),
agents/022-check-runner-s2-result.md (npm run check on dd64f5a6: exit 1, 1934/1984 pass, 1 fail, 49 skipped).

Check failure on snapshot 2: `AC-09 (decision 004): a leftover .kordrun-install-<uuid> staging folder ...` with
`port_conflict: true` on a dynamic port. Snapshot 1 failed a different test (AC-13 app-renamed) with the same
signature, and that test passed on snapshot 2. Both are in the untouched collector lifecycle suite. Evidence of the
mechanism: tests/kordrun-fixtures.mjs:63-66 `freePort()` binds port 0, releases it, and the collector binds it later,
so a concurrent process can take it in between (node --test runs files concurrently; this task adds process-heavy
suites, which plausibly raises the collision rate). Disposition: a pre-existing port-allocation race, not caused by
changed code; NOT treated as passed. It stays an explicit open item; the hosted Linux and Windows CI runs of the full
suite on the final head are the required gate. Fixing the fixture race is out of scope (collector suite).

| Finding | Disposition | Owner |
|---|---|---|
| R1 abandoned runs re-checked forever (PID reuse can block every run) | Accept | B: skip run directories listed in any run's `abandoned` list; clear `active` when a signal exit kills the tree is not possible after exit, so also: when a later call abandons a run it has confirmed dead, that run is never checked again; optionally compare process creation time on Windows. Test writer: abandoned run whose recorded runner PID is a live unrelated process does not block a new run. |
| R2 Linux killTreeNow early return | Accept | B: on non-Windows always signal the process group, ignore ESRCH. |
| R3 signal path untested | Accept | Test writer: POSIX-only test (runs on hosted Linux CI): SIGTERM to the runtime → exit 143, grandchild marker never appears. |
| R4 text gaps | Accept | B: `--once` observation-failed next_action wording; misplaced writeTaskFile comment; signal exit codes in plugin/skills/test/SKILL.md. Coordinator: signal exit codes in plugin/docs/WORKFLOW.md and USER_WORKFLOWS.md. |

Repair round count: 2 of 2. Unresolved blockers after this round produce a checkpoint, not another round.
