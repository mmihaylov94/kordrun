# Independent code review (D015, W-reviewer, new)

Task: docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping. Request: prompts/001.md. Finalized plan:
agents/005-planner-revision-result.md (+ agents/002-planner-result.md for unchanged interfaces). User answers:
questions/001.md. Decisions: decisions/001-critique-dispositions.md, decisions/002-implementation-join.md.
Snapshot under review: fingerprint 68dff762 (evidence/001-content-manifest.json); the diff is
`git diff origin/main` plus the untracked new files (tools/workflow/{verify-run,ci-wait,process-runner}.mjs,
tests/{route-record,batch-record,verify-run,ci-wait,bookkeeping-replay,bookkeeping-replay-fixtures}*.mjs).
A separate check runner is running npm run check now; you will be given its actual results before your
gate closes — do not run checks yourself.

Review the complete diff against the request and the 32 acceptance criteria. Focus on: correctness of
batch validation/retry/locking and route enforcement (record-time only, byte-identical legacy rendering);
the execution boundary (only committed v2 argv, fixed argv, -EncodedCommand, no request-text interpolation,
timeouts and tree kill, stdin closed), scrubbing and fail-closed leaks in a public repo; ghRead closed
templates (no write path reachable); ci wait stop rules, head drift, point-in-time ready, no records written;
schema 3 handled at every v2 site; backward compatibility for existing tasks and evidence; audit
preservation (prompts, answers, dispatches, results, verification, delivery, token metrics); docs/protocol
accuracy versus the implemented behavior (no claim of live acceptance); test meaningfulness (not mirroring
implementation; deterministic; Windows/Linux portability); project conventions (AGENTS.md: private package,
inclusion list, no implicit setup).
Return prioritized findings (blocker / major / minor) with file:line evidence and concrete fixes, and an
explicit list of criteria you could not confirm. Read-only.
