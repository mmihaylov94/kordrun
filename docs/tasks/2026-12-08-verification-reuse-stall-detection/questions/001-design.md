# Questions 001 — design (asked 2026-12-08 after plan/001-draft.md)

Asked by the coordinator with the AskUserQuestion tool, one batch. Exact questions, options and the user's actual
selections.

## Q1 Coverage

Question: "Kordrun's project config schema is closed (unknown keys rejected, the loader accepts only schema_version 1),
so explicit coverage rules (e.g. android-build covers android-host-tests and android-shared-check) need a home. Where
should they live?"

Options:
- Config schema v2 (Recommended) — New project-config.v2 schema adds optional commands.<id>.covers, expected_minutes,
  verification.neutral_paths, device_acceptance and progress.thresholds. v1 files still load and resolve
  byte-identically; Dayflow stays on v1 until it opts in.
- Per-task decisions file — Keep schema v1; the coordinator declares coverage per task in the verify decisions file.
  Weaker: coverage depends on coordinator judgment each time.
- Separate project file — A new standalone coverage file next to kordrun.config.json, with its own schema.

Answer: "Config schema v2 (Recommended)"

## Q2 Device

Question: "How should scoped follow-up device checks (selected cases, reused cases, expansion reason, device vs
environment failures, emulator retries) be recorded?"

Options:
- Validated evidence section (Recommended) — A structured `device` section in verification evidence; verify check
  enforces expansion when shared paths changed, requires reason+reviewer for reuse across code changes, requires an
  environment-issue code, and blocks past the retry limit (default 2, configurable 0-3).
- Skill guidance only — Document the rules in the test/follow-up skills and keep device results as free-text
  evidence; nothing is machine-checked.

Answer: "Validated evidence section (Recommended)"

## Q3 Progress

Question: "For stall detection, what counts as observed progress? (Missing API telemetry is never treated as a stall
either way.)"

Options:
- Records + collector events (Recommended) — Task records and new progress/wait records, plus task-bound tool events
  from the local collector store when it is available. Fewer false 'quiet' results during long tool work.
- Task records only — Only task records and explicit progress/wait records. Simpler and fully deterministic, but long
  tool work between records looks quiet unless the coordinator records progress.

Answer: "Records + collector events (Recommended)"
