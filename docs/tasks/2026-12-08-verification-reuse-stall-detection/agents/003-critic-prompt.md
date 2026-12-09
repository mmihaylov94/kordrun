# D003 — kordrun:plan-critic (W-critic), phase critique, mode new

Task: `docs/tasks/2026-12-08-verification-reuse-stall-detection` in the worktree
`c:\Users\mmiha\Programming\kordrun-verification` (branch `feat/2026-12-08-verification-reuse-stall-detection`, base
`origin/main` 1b76cfc). Read-only.

Critique the finalized plan once, independently, against the request and the actual code:

- Request: `prompts/001.md`.
- Plan: `agents/002-planner-result.md` (the draft), finalized by reference in `plan/002-final.md`; user answers in
  `questions/001-design.md`; coordinator decisions in `plan/003-decisions.md`.

Check the plan against the code it relies on (`tools/workflow/verification.mjs`, `fingerprint.mjs`,
`config-loader.mjs`, `config-schema.mjs`, `task-record.mjs`, `audit-report.mjs`, `plugin-runtime.mjs`,
`collector.mjs`/`audit-store.mjs` for the collector events Q3 now includes, `docs/workflow-config/`,
`docs/WORKFLOW_CONFIG_CONTRACT.md`) and the Dayflow evidence it cites (read-only, under
`c:\Users\mmiha\Programming\Dayflow\docs\tasks\`). Do not repeat the whole investigation.

Focus on:
1. Requirements the plan misses or contradicts (each numbered request item, the audit records "why checks ran, were
   covered or were reused", "elapsed, observed activity and wait time", "keep required GitHub checks on the final PR
   head", "never assume coverage from a command name").
2. Correctness and safety of the reuse rules: what could let stale evidence pass (neutral-path classification,
   additions/removals, generated files, manifests that exclude the task folder, tool versions unrecorded, the
   platform/shell, extra args, chained covers across exclusive groups).
3. Compatibility: v1 configuration and evidence unchanged, historical records valid, the installed-runtime split
   (new record types unreadable by older recorders), config resolution hash changes for configured repos (Dayflow),
   package file list and plugin artifact tests.
4. Stall classifier soundness: states and precedence, thresholds, the collector-event input (what is actually
   available, privacy, Windows/Linux), deterministic clocks, never terminating a process, resumability.
5. Scope and ownership: is the implementer slice too large for one agent? Propose a split into at most two
   implementers with disjoint files if needed; are the interfaces settled enough for the test writer to start in
   parallel?
6. Whether the Dayflow comparison table's numbers are supported by the cited files.

Return prioritized findings (blocker / major / minor), each with evidence (file:line) and a concrete correction.
Keep it bounded; budget your turns and return findings before you run out.
