# F001 context

- Parent task: [docs/tasks/2026-12-05-config-aware-verification](../../). Feature, bootstrap (unconfigured).
  Branch `feat/2026-12-05-config-aware-verification`, base `main` at `cba0710`.
- PR: https://github.com/mmihaylov94/kordrun/pull/7, OPEN, ready for review. Observed head
  `42caa7080acd73f6eab8e23be102f490e88794f1`, equal to local HEAD. Its required Linux and Windows
  checks passed on that head (parent outcome 002 and the PR comment).
- Working tree at start: clean; no dirty files to dispose of.
- Session: the same parent conversation, `372808f5-afb4-4ce9-8ff1-d1416d6bdf1d` (`context_mode:
  continued`). It was already bound to this task.
- Installed artifact used for recording: `0.2.0-dev.0.51f8c9fb3912`, the same as the task start. It is
  not modified.
- Previous checkpoint: delivery `published` on `f674253` with open items: closure-head CI (since
  observed passing), mark ready (done, observed), owner review.
- Original workers, all spawned in this conversation and resumable by runtime ID:
  - W-impl-a, `kordrun:implementer`, `a0f860c0249e6208a`: command-render, verification, runtime, test skill.
  - W-impl-b, `kordrun:implementer`, `ae844ca2aa2ba39d5`: delivery, ci-readiness, commit and CI skills.
  - W-tests, `kordrun:test-writer`, `af5bd8e22fce47edd`: every new test file and fixture.
  - W-reviewer, `kordrun:code-reviewer`, `aef8e03c2e36eda2b`.
  - W-docs, `kordrun:docs-updater`, `a33480d2e62277284`.
  - The planner (`a1e94221a0365e4ff`) and critic (`a0b3f9d00972c3e5b`) are not needed (see plan).
- Repair rounds already spent on these three findings: none. They are new findings, not ones
  raised in D014, D020, D023 or D026. The parent's two review repair rounds and the K-8 CI fix
  concerned other findings. The parent had recorded `integration_id` non-enforcement as a known
  limitation (outcomes 001 and 002), and AT-08 accepted MSYS conversion. This round corrects both.
- Missing evidence: none known. Reproductions: [evidence/001-reproductions.md](evidence/001-reproductions.md).
