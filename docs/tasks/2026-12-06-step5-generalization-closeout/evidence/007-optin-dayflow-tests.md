# Opt-in Dayflow tests on snapshot S2 (review round 1, finding V1)

Runner: the coordinator (sole check runner), Windows 11, Node v26.13.1, 2026-12-06T18:47:24Z.
Snapshot S2: content fingerprint 1ce62731433ac5d1844230f4594614fb5104f248bf972a4e444ad5b4fbbf41d7 (evidence/006-content.json).
Checkout read: the Dayflow PR worktree at 87b0818c7eb35b8c8c410df057fe509fe2ae13c4 (feat/2026-12-06-kordrun-config), read-only.

Command: `KORDRUN_DAYFLOW_CHECKOUT=<dayflow PR worktree> node --test tests/legacy-capture.test.mjs tests/dayflow-equality.test.mjs tests/dayflow-live.test.mjs`

Result: exit 0; tests 33;pass 33;fail 0;skipped 0;. No test was skipped, so the opt-in
cases ran: LCAP-11..13 (parity with Dayflow's own hook, report and bind), DE-L1..L4 (V-07 against the checkout) and
E-00..E-11 (E-01..E-10 plus the read-only proof). The worktree's branch ref and `git status --porcelain` were the
same before and after.

Test names and results:
- ✔ DE-01 / E-01..E-04 the resolved Dayflow example equals the legacy bootstrap constants: tasks root, scratch, prefixes, remote, default branch, base
- ✔ DE-02 / E-06 the seven example profiles equal the shared defaults, the plugin definitions, the template definitions and the legacy validator table (model, effort, max_turns)
- ✔ DE-03 / E-07 the example caps are the shared caps 3 and 2 (the legacy limits)
- ✔ DE-04 / E-05, E-10 the example commands and required checks: one exclusive Gradle group, the platform wrappers, the three CI check names in order
- ✔ DE-L1 / V-07 the Dayflow checkout's kordrun.config.json loads, and its values equal the legacy constants one by one
- ✔ DE-L2 / E-03, E-04 the legacy start-task.mjs and docs of the checkout still name the values the configuration declares
- ✔ DE-L3 / E-10 the check names derived from the checkout's own workflows at HEAD equal ci.required_checks (as a set)
- ✔ DE-L4 / E-05..E-09 every command of the example exists in the checkout's configuration with the same arguments, the docs and manual acceptance paths exist
- ✔ E-00 the checkout is a Dayflow checkout whose configuration the loader accepts
- ✔ E-01 tasks.root is docs/tasks
- ✔ E-02 scratch_dir is .dayflow and .gitignore ignores it
- ✔ E-03 host, default branch, remote and slug agree with docs/CI.md and start-task.mjs
- ✔ E-04 branch prefixes feat/ and bug/ equal the legacy launcher constants
- ✔ E-05 every command token traces to the README, the test skill, the CI docs or the workflows; apps/mobile, both wrappers, one exclusive Gradle group
- ✔ E-06 the seven role profiles equal the .claude/agents frontmatter
- ✔ E-07 the caps 3 and 2 agree with docs/WORKFLOW_EXECUTION.md
- ✔ E-08 docs[] keeps the twelve example entries (D-02 adds more) whose paths exist, DESIGN.md is conditional, and the two guides AGENTS.md requires are listed
- ✔ E-09 manual acceptance covers UI review and its procedure exists
- ✔ E-10 ci.required_checks equals the names in docs/CI.md, in order
- ✔ E-11 the checkout was only read: HEAD, status and refs are unchanged after the run
- ✔ LCAP-01 / 19b the plugin hook captures a legacy-bound task: one event per hook, configured_* from .claude/agents/<type>.md, written to the legacy store
- ✔ LCAP-02 every captured event equals what the legacy normalizer produces for that payload (ignoring identity and clock fields)
- ✔ LCAP-03 payloads the legacy hook ignores stay ignored: a non-agent tool, an unknown event, an invalid session
- ✔ LCAP-04 no binding is no capture (the documented gap before bind), silently and with exit 0
- ✔ LCAP-05 a binding of another session does not capture this session
- ✔ LCAP-06 the legacy-hooks suppression still holds: a project whose settings enable the legacy hook is not captured twice
- ✔ LCAP-07 a binding in the Kordrun store is captured into the Kordrun store
- ✔ LCAP-08 only genuine legacy tasks are captured: another runtime marker, a binding to a missing task, an invalid binding path capture nothing
- ✔ LCAP-09 the capture does not change the project: no tracked file changes, no task files are written, and no absolute path reaches the output
- ✔ LCAP-10 the plugin hook still captures a runtime task through the runtime path, and the legacy path does not take over its bindings
- ✔ LCAP-11 / parity the same payloads through Dayflow's own legacy hook and through the plugin hook give equal events, ignoring identity and clock fields
- ✔ LCAP-12 / parity Dayflow's audit-report aggregate over the captured events equals this repository's
- ✔ LCAP-13 / parity the legacy binding format written by Dayflow's own bind equals the fixture format the tests use

## Repeat on snapshot S4 against the rebased Dayflow PR head

Runner: the coordinator, Windows 11, Node v26.13.1, 2026-12-06T19:56:54Z. Snapshot S4: fingerprint
7a6c4659eea875bb1fa91fe3456d8250b4646089e5a72df92a6613cf81e43111 (evidence/011-content.json). Checkout read: the
Dayflow PR worktree at 5d4c7a2d19c76b68ddfad341024f989d3f160500 (rebased onto Dayflow main 5292be1), read-only.
Same command. Result: exit 0; tests 34;pass 34;fail 0;skipped 0; (34 tests now: W-tests added DE-05 in
repair round 2). HEAD and `git status --porcelain` of the worktree were the same before and after.
