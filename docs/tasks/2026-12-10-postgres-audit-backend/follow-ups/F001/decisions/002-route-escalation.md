# F001 decision 002: route escalation

The round starts lightweight by default (follow-ups/F001/prompt.md). It escalates to full before the first dispatch
because:
- risk-audit: the fixes change how audit evidence is identified, journaled and verified.
- risk-public-interface: there is a new service route and changed verify output.
- scope-breadth: the work spans the service, the runtime and the real-PostgreSQL tests, in parallel implementer slices.
The plan and critique already settled the design, so this round does not repeat planner and critic (FOLLOW_UP.md, step 3).
The coordinator's plan.md carries the settled interfaces, and the independent reviewer checks them.
