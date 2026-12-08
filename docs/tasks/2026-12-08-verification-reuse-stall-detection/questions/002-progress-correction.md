# Questions 002 — Q3 correction (asked 2026-12-08 after critic finding B1)

The coordinator confirmed critic finding B1 in `tools/workflow/agent-audit.mjs:21,97-98,159` (the collector keeps
only session/subagent lifecycle hooks, PostToolUse for `Agent`/`Task`, and `api_request` telemetry) and re-asked Q3
because the benefit stated in questions/001-design.md was overstated. Asked with the AskUserQuestion tool.

Question: "Correction to Q3: the critic found, and I confirmed in agent-audit.mjs, that the Kordrun collector records
only session/subagent start-stop, Agent/Task tool results and api_request events. It records nothing while a Bash
command such as a Gradle build is blocking, and on Linux the collector service is not delivered. So the benefit I
described ('fewer false quiet results during long tool work') was overstated. Blocking commands would instead be
covered by declared command/device wait records. Which input set should stall detection use?"

Options:
- Records + api/subagent events (Recommended) — Task records, progress/wait records, plus collector api_request and
  subagent lifecycle events as positive activity only when the store is available (reported 'unavailable'
  otherwise). Their absence is never evidence of a stall. Helps during agent work, not during blocking commands.
- Task records only — Only task records and progress/wait records. Fully deterministic and identical on every
  platform; agent work between records may show 'quiet' (never 'probable-stall' inside a declared wait).
- Extend collector to all tools — Also change the packaged collector to save a timestamp (no payload) for every
  PostToolUse. Gives the original benefit for tool calls but widens scope into the step 7 collector and its upgrade
  path; still nothing during one long blocking command.

Answer: "Records + api/subagent events (Recommended)"

This answer supersedes the Q3 answer in questions/001-design.md; that file is unchanged.
