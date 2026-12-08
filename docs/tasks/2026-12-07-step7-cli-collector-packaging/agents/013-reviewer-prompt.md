# D013 independent code review (W-reviewer, kordrun:code-reviewer)

Task `docs/tasks/2026-12-07-step7-cli-collector-packaging`, repository c:\Users\mmiha\Programming\kordrun.
Review the complete diff `git diff 6df3e9a 096eac8 -- . ':(exclude)docs/tasks'` and the new files in it (frozen
snapshot S1, content manifest `evidence/003-content-s1.json`). Read the request (`prompts/001.md`), the plan
(R1 `agents/001-planner-result.md` amended by R2 `agents/004-planner-revision-result.md`), and the coordinator
decisions (`decisions/002-critique-dispositions.md`, `decisions/004-implementer-open-questions.md`).

Review independently for: bugs and regressions; safety of the collector switch/restore and two-component recovery
(order, partial failures, Windows rename/lock behavior, process stop only of the managed instance); compatibility
checked before any change; the `check` command and tar reader (path traversal, size limits, trust model — note
I1's own limitation that a candidate's `compat`/`plugin`/`collector.version` fields are not bound to
`release_hash`: judge whether that defeats "check compatibility before changing the installation" and propose the
smallest fix if so); preservation of the audit store, registrations, unrelated Claude settings and foreign
installs (live legacy `DayflowTokenCollector`, an owner's schema 1 personal plugin); the test guard; home lock and
takeover; `remove` never deleting data or recursively deleting the home; path redaction in output; package
contents and `private: true`/no lifecycle scripts; CI step; existing behavior of `collector.mjs install|status|
uninstall` CLI and of `plugin:install`; test quality (meaningful assertions, no vacuous checks, no timing
flakiness, CI duration within the 15-minute job timeout); AGENTS.md conventions.

Actual check results are not available yet; the coordinator will send the `npm run check` results before your
gate closes. Report findings ranked blocker / major / minor with file:line evidence and a concrete fix. Read-only.
