# Test writer resume (D016, W-tests) — harness URL after restart, remove debug output

agents/014-impl-service-fix-result.md: the service defect is fixed (service 21/21, e2e bug 6/8, feature 7/11). The
remaining six e2e failures are `TypeError: fetch failed` from tests/pg-harness.mjs:393: `centralProject().api()` keeps the
service URL captured at creation, while `setUrl()` after the outage restart updates only the runtime's
audit-central.json. Fix the harness so `api()` uses the current URL. Remove the leftover debug output (`sync output:` in the
feature file, `RECORD` lines in the bug file). Then rerun both e2e files with the WSL command from
agents/013-tests-realpg-prompt.md and report exact counts. The runtime implementer is currently editing
tools/workflow/task-record.mjs and task-files.mjs (fsync only); if a failure looks related to that edit, report it rather
than work around it. Report any remaining implementation defect as before.
