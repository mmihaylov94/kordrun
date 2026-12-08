# D001 — kordrun:planner (W-planner), phase plan, mode new

Task: `docs/tasks/2026-12-08-verification-reuse-stall-detection` (feature workflow, unconfigured Kordrun repository).
Checkout: the linked worktree `c:\Users\mmiha\Programming\kordrun-verification` on branch
`feat/2026-12-08-verification-reuse-stall-detection`, based on `origin/main` 1b76cfc. Work only in this worktree
(not `c:\Users\mmiha\Programming\kordrun`, which holds another branch). Read-only role: do not edit files.

## Request

Read the exact user request in `docs/tasks/2026-12-08-verification-reuse-stall-detection/prompts/001.md`. Three
changes in one PR: (1) one verification route per code snapshot, with explicit coverage rules and evidence reuse and
invalidation; (2) follow-up device checks scoped to the fix, with recorded scope and reason, distinct device and
environment failures, and bounded emulator retries; (3) stall detection and reporting from observed progress, expected
wait states and configurable thresholds (long-running check, probable stall, usage-limit pause, wait for user or CI;
API silence alone is never a stall; termination left to the user; resumable). Plus audit records for why checks
ran, were covered or were reused, stall transitions and recovery, elapsed versus observed-activity versus wait time,
regression tests with deterministic clocks, a Dayflow-shaped fixture compared with the recorded slower runs, and a
user guide update with diagnostics and recovery commands.

## Read first

- `AGENTS.md`, `README.md`, `docs/WORKFLOW_PLATFORM_ROADMAP.md` (status and where this fits; this is not a numbered
  roadmap step unless you find otherwise), `docs/WORKFLOW_CONFIG_CONTRACT.md` and `docs/CONFIG_LOADER.md` (sections on
  verification rules, commands, manual acceptance, project-config schema), `docs/USER_WORKFLOWS.md` (user guide).
- Existing code: `tools/workflow/verification.mjs` (verify context/select/check, evidence format and reuse entry),
  `tools/workflow/fingerprint.mjs` (manifest and compare), `tools/workflow/config-schema.mjs`,
  `tools/workflow/config-defaults.v1.json`, `docs/workflow-config/` (schemas), `tools/workflow/plugin-runtime.mjs`
  (command dispatch), `tools/workflow/task-record.mjs` (records, status rendering), `tools/workflow/audit-report.mjs`
  (elapsed/active timing in exports), `plugin/docs/*.md` and `plugin/skills/{test,follow-up,task,ci}/` (protocol and
  skills shipped to users), and the related tests (`tests/verification.test.mjs`, `tests/config-runtime.test.mjs`,
  `tests/outcome-record.test.mjs`, `tests/profile-report.test.mjs`). `tests/kordrun-stall.test.mjs` is about a CLI
  collector-wait stall from step 7, not this feature; note it only to avoid naming collisions.
- Regression examples (read-only, another repository, Kordrun-configured): Dayflow at
  `c:\Users\mmiha\Programming\Dayflow` — its `kordrun.config.json` and the audits
  `docs/tasks/2026-12-07-task-flows` (follow-ups F001, F002; evidence 004–012 verification manifests and json),
  `docs/tasks/2026-12-08-planner-shortcuts` (F001, F002; evidence/device, 005/006 verification) and
  `docs/tasks/2026-12-06-navigation-task-checklists` (F001; build compares, prose deltas, device acceptance). Extract
  concrete measured facts where the evidence supports them: repeated overlapping commands per snapshot (for example
  `android-build` plus `android-host-tests`/`android-shared-check`/`android-assemble-debug`, which the Dayflow command
  description says build covers or does not cover), reruns after prose-only or audit-only changes, full device suites
  repeated in follow-ups, emulator/environment failures, and stalls or long silent waits. Cite the files. Do not
  invent timings; where records/metrics give elapsed or active times, quote them with their source.

## Expected output

Return a draft plan (I will save it as `plan/001-draft.md`):

1. Goal and explicit exclusions (for example: no process termination, no live Dayflow device run unless the user
   authorizes it, no change to Dayflow itself, no npm publication).
2. Design, kept project-agnostic: where explicit coverage rules live (config schema `commands.<id>.covers`, or a
   verification-rule field, or both), how a route is resolved once per snapshot, the reuse key (which inputs: source,
   tests, build configuration, execution context such as platform/tool versions/config resolution), how prose and
   audit-only deltas are classified without treating instruction/config files as harmless, device-case selection
   inputs and expansion triggers, environment-vs-device failure classification and retry bound, and the stall
   classifier's inputs, states, thresholds, clock injection and where status is surfaced (runtime command, generated
   status, record type). State the record/evidence schema additions and keep historical records valid.
3. Acceptance criteria, numbered and testable.
4. Code map with file ownership split so one implementer and one test writer can work in parallel with disjoint
   files and settled interfaces (name exported functions and CLI command shapes).
5. Verification: tests to add (overlapping checks, reuse and invalidation, scoped vs expanded device checks, stall
   detection with deterministic clocks), the Dayflow-shaped fixture and how the comparison with the recorded slower
   runs is measured, then `npm run check`, and the two required GitHub checks.
6. Documentation to update (user guide diagnostics and recovery commands, protocol docs, README/AGENTS/CLAUDE status
   lines if behavior status changes).
7. Material questions for the user, at most a compact batch, each with options and your recommendation. Only ask
   what changes the plan.

Keep it bounded: report facts with file references, not a re-listing of the docs.
