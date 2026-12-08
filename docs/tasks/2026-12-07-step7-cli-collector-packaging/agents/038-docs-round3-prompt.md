# D038: W-docs (resume, APPLY), documentation for decisions 008 and 010

Apply these documentation changes now, before snapshot S4 is frozen, so that after acceptance only the roadmap
checklist statuses change. Read decisions/008-final-review-dispositions.md, decisions/010-repair-round3-plugin-only-store.md,
agents/031-reviewer-s3-result.md (findings minor 2, minor 3, nit 1) and agents/035-impl-plugin-only-store-result.md.

1. Minor 2: document that a first `init` whose collector install throws exits 6 (outcome `restore-failed`, collector
   component state `install-failed`, `next: kordrun recover`), next to the existing exit 4 wording (AGENT_AUDIT.md about
   :146-150, and the USER_WORKFLOWS exit-code list if it needs it).
2. Minor 3: document the `marker-not-file` refusal: when the collector's `install.previous.json` is not a regular file,
   every changing command refuses with exit 1 and nothing changes, `status` warns, `doctor` counts it as a problem, and
   the manual step is printed in `next`.
3. Nit 1: the install folder overlap rule also refuses a folder inside `releases/` (USER_WORKFLOWS.md about :194-197,
   AGENT_AUDIT.md about :152-155).
4. Decision 010: for a plugin-only installation (`--no-collector`), `check`, `init`, `update`, `rollback` and `doctor`
   check the audit store the plugin runtime uses (`--data-dir` for check and init, otherwise `KORDRUN_AUDIT_HOME`, the
   machine-local file or the default) and refuse an incompatible layout (`incompatible-audit-layout`) or an unresolvable
   store (`audit-store-unresolved`) with exit 1. Add `tests/kordrun-plugin-only.test.mjs` to the fixture-tested list
   wherever the step 7 test files are listed (roadmap checklist row for compatibility, if one names test files).

Edit only docs/USER_WORKFLOWS.md, docs/AGENT_AUDIT.md and docs/WORKFLOW_PLATFORM_ROADMAP.md. Do not change any roadmap
status from pending to delivered: acceptance has not run on this snapshot. Report the exact changes. Keep your turns few.
