# Route escalation at scoping (coordinator decision)

The task started on the default lightweight route (prompts/001.md contains no `--full` and no explicit
request for the full workflow). Before any dispatch the coordinator escalates to full because the request
itself already meets these triggers (WORKFLOW.md, Routes):

- `risk-audit`: "Store complete prompts, clarifications and answers, plan revisions, decisions, agent
  prompts and results ..." and "For opted-in projects, write the full audit to a durable local store
  outside the checkout before uploading" change where and how task audit records are written and read.
- `risk-security`: "Windows and WSL clients connect to the service with project-scoped API credentials.
  Only the service and migration command use database credentials ... enforce project boundaries on reads
  and writes" adds authentication, credentials handling and access control.
- `risk-public-interface`: a new service API, new CLI/runtime commands and a database schema.
- `risk-config-contract`: "For opted-in projects" needs a project or machine-local opt-in and machine-local
  connection settings ("Read connection settings from machine-local configuration").
- `scope-breadth`: audit store design, ingestion/retrieval service, offline sync in the runtime and real
  PostgreSQL verification need more than one implementer slice and a parallel test-writer slice.

Consequence: planner, critic, up to two implementers, a test writer, independent reviewer and docs drafter
are allowed under the usual caps (three active agents, two implementers).
