Follow-up F001 of the lightweight workflow task (PR #16, branch unchanged, head 16fdc9a). Plan:
docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/follow-ups/F001/plan.md (findings F2 and F7 are yours).
User request: follow-ups/F001/prompt.md. Baseline timings: follow-ups/F001/evidence/001-ci-baseline-timings.md.
Do not commit or push.

Ownership: tests/kordrun-fixtures.mjs, the freePort helpers in tools/workflow/collector.test.mjs and
tools/workflow/collector-lifecycle.test.mjs, .github/workflows/workflow-tools.yml, a new script under scripts/ (for
example scripts/test-shards.mjs plus a data file if you want one), package.json (scripts and the test list), AGENTS.md
(delivery note only) and documentation that describes the CI job layout. Others own verify-run/process-runner and
tests/verify-run*.mjs.

F2, port race. Replace "bind port 0, close, hand out" in all three helpers with allocation that cannot collide across
concurrently running test processes: pick from a fixed range outside the OS ephemeral ranges (Windows 49152-65535,
Linux 32768-60999), claim each port cross-process by exclusive file creation in a shared directory under os.tmpdir()
(claim file holds the PID; a claim whose PID is dead is reclaimed), confirm the port binds, keep 4319/4320 excluded, and
release claims at process exit. Keep the helpers' call signatures. Then verify under parallel execution: run the suites
that use freePort (collector, collector-lifecycle, collector-marker, collector-version, kordrun-collector-ownership, and
any other importer) together with `node --test --test-concurrency=8` at least 3 times on Windows and report the results.

F7, CI runtime. Keep the Linux job as is (name "Workflow tooling checks (Linux)", npm run check, both packaging steps).
Split Windows into parallel shard jobs (non-required names such as "Windows tests (shard 1 of N)") with a balanced,
static assignment of the test files from the measured Windows per-file sums (each file in exactly one shard; the
validator, `npm run validate`, in one shard; both packaging steps, the plugin build/verify identity line and the release
pack line, still run on Windows, in a shard of their own or the lightest one). Pick N so the longest shard is about 5 to
6 minutes of wall time. Add a final job named exactly "Workflow tooling checks (Windows)" with `needs` on the shards and
`if: always()` that fails unless every shard's result is success AND every shard uploaded a small result artifact
(shard ID, file list, pass/fail counts, packaging done) whose union covers package.json's full test list exactly once;
a failed, cancelled, skipped or missing shard fails it. The shard script needs a `--check` mode that fails when
package.json's list and the shard assignment differ (run it in the Linux job too, so a new test file cannot be left out),
and must include tests/verify-run-race.test.mjs (being written now; add it to package.json's list after
tests/verify-run.test.mjs). Keep `npm test` and `npm run check` running everything locally. Keep the triggers
(opened, synchronize, reopened), the concurrency group and pinned actions (pin any new action by full SHA, like the
existing ones). Keep timeout-minutes 30 on Linux; set shard timeouts to what the measurements justify. Add to AGENTS.md
that Kordrun's own delivery waits with `ci wait --timeout-minutes 45`. Validate the workflow YAML locally (parse it; run
the shard script --check). Report the shard assignment with expected sums, and anything you could not validate locally.
