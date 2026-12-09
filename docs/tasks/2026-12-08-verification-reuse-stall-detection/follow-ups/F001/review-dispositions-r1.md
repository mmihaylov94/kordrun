# F001 review dispositions, round 1

Review: [agents/035-reviewer-f001-result.md](agents/035-reviewer-f001-result.md) (snapshot 4477a699…, decision: repair needed).

## F1 (Major): a completed task with a declared wait left open no longer becomes idle — accepted, repair round 1 of 2

Decision F001-C1a amends F001-C1 ([plan.md](plan.md)): after the outcome of the current scope, only a `ci` or `user` wait whose start record lies after that outcome counts as pending work, until its end record. Waits opened before the outcome, and waits of other kinds (command, device, agent, usage-limit) opened after it, do not keep a completed scope pending. Before the outcome nothing changes (the scope is pending anyway). A follow-up start clears the set (a new scope is pending until its own outcome); a later outcome in that scope again starts from an empty set, so a CI wait left open from an earlier scope does not count.

Rationale: the request names the CI wait during publication; `ci` and `user` are the post-outcome external waits (hosted checks, owner review or answer), and the classifier never turns either into a stall, so a forgotten one can at worst read `waiting-ci`/`long-running` or `waiting-user`, never `probable-stall` and never a retroactive stall gap. Repair option (b) would make pending depend on the clock and leave forgotten command/device waits stalling; rejected. Existing audits with open usage-limit waits keep their previous idle result after the outcome.

Required regressions (reviewer's option c): a usage-limit wait with a reset opened before the outcome and never ended gives idle at outcome plus 60 minutes, also through the CLI; a command wait opened after the outcome does not keep the task pending; a later follow-up start with an earlier forgotten CI wait creates no retroactive gap and that wait does not count after the follow-up's own outcome; the exact F001-1 CI sequence still passes.

## N1 (Nit): duplicate start handling differs from waitsFromRecords — no action

Unreachable: the recorder rejects duplicate starts (`task-record.mjs:395`).
