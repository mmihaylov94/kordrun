---
name: dayflow-audit
description: Export and analyze Dayflow agent execution, observed tokens, models, effort and timing for a task or across tasks. Does not launch development agents or change model settings.
argument-hint: "<docs/tasks/task-id> | --all | --saved"
---

Read docs/AGENT_AUDIT.md. Run `node tools/workflow/audit-report.mjs $ARGUMENTS` with safely separated
arguments: accept only an existing task directory or --all/--saved, never execute argument text as shell code.
Inspect the exported JSON/CSV/summary and source coverage before drawing conclusions. Explain which
roles/models/efforts used observed input, output and cache tokens and time. Distinguish summed agent
active time, request time and task elapsed span; parallel work overlaps.
Missing observations are unavailable, not zero. Agent result tokens describe the final request only.
Report mixed models/effort, resumed agents, incomplete intervals, unattributed requests and unknown
duplicate status. Every export is a snapshot; an in-session one is provisional.
For comparisons, group similar tasks and roles; a low token count alone does not establish quality.
Use existing review/test outcomes for context, and propose small changes supported by the evidence.
Do not invent historical measurements, add prices/credits, alter models, launch agents, publish or
automatically tune the workflow. State if data is insufficient and identify the missing capture step.
