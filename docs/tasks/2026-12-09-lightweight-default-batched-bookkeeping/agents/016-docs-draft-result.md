I found three corrections, one in `plugin/docs/WORKFLOW.md` and two in `docs/USER_WORKFLOWS.md`. I edited nothing. Everything else matched the code.

## Proposed patch

### 1. `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md` (ci wait, around lines 297-305)

Reason: decision J8 changed this behavior after the docs pass. `ci-readiness.mjs` line 552 adds the pending reason `verification-not-checked` on intermediate polls. It no longer reads as unverified. `ci-wait.mjs` also prints `verification_checked`, and prints `code`, `message` and `details` for a `precondition` outcome. The doc still describes the pre-J8 behavior, and it contradicts `plugin/skills/ci/SKILL.md` lines 37-39, which are correct.

old:
```
Intermediate polls skip the verification check, so their recorded decision can read unverified; when CI is
terminal a fresh head recheck and a full evaluation decide.
```
new:
```
Intermediate polls skip the verification check, so their recorded decision carries the pending reason
`verification-not-checked` (never ready, never an invalid verification claim; `ci_state` is unchanged) and the
output has `verification_checked: false`; when CI is terminal, or with `--once`, a fresh head recheck and a
full evaluation check it and decide.
```

old:
```
`bundle_path`, `readiness_path`, `wait_path`, `polls`, `written_polls`, `elapsed_ms`, `reasons`, `run_links` and
`next_action`. Exit 0 means ready
```
new:
```
`bundle_path`, `readiness_path`, `wait_path`, `polls`, `written_polls`, `elapsed_ms`, `reasons`, `run_links`,
`next_action` and `verification_checked` (plus `code`, `message` and `details` for a `precondition` outcome).
Exit 0 means ready
```
The second block's old text spans a line break. Match it as it appears in the file.

### 2. `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md` (`ci wait` bullet, lines 563-566)

Reason: the user guide never mentions `verification_checked` or `verification-not-checked`. A reader who sees `decision: pending` on a background wait would not know why.

old:
```
  `base-branch-unknown` and `gh-unavailable`. It never writes records, marks the PR ready or merges, and also
  works for unconfigured tasks.
```
new:
```
  `base-branch-unknown` and `gh-unavailable`. Intermediate polls do not check the verification evidence: their
  decision is `pending` with reason `verification-not-checked` and `verification_checked` is `false`; only the
  final evaluation (`ci-terminal`, or `--once`) checks it. It never writes records, marks the PR ready or merges,
  and also works for unconfigured tasks.
```

### 3. `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md` line 555

Reason: this is a typo. The path lost its backslash, so the example reads `C:Program Files`.

old: `` `C:Program Files` ``
new: `` `C:\Program Files` ``

## Checks with no change needed

- **Default flow and opt-in command:** `docs/USER_WORKFLOWS.md` lines 504-529 state the lightweight default and give `/kordrun:task --full` as the exact opt-in. Every skill's `argument-hint`, `plugin/docs/WORKFLOW.md` and `plugin/docs/FOLLOW_UP.md` agree. The escalation triggers and the recorder's refusal of full-route roles are described consistently.
- **Accuracy against code:** the `verify run` statuses, exit-3 codes, `usage.v2-only`, the default 60-minute timeout and the 64 KiB tail limit match `verify-run.mjs` and `verification.mjs`. The `ci wait` flags, bounds, outcomes and exit codes match `ci-wait.mjs`. The batch and route rules match `task-record.mjs`.
- **AGENTS.md and CLAUDE.md:** both consistently say the new pieces are fixture-tested only, with the live Dayflow pilot pending. Neither claims live acceptance, and both keep the existing step 9 to 13 and npm "not delivered" statements.
- **Roadmap:** the delivery note in `docs/WORKFLOW_PLATFORM_ROADMAP.md` (lines 236-238) says "not measured" for token and time savings. It also lists the known limits and links to the correct anchor.
- **Minimum runtime:** `docs/USER_WORKFLOWS.md` lines 693-696 and `plugin/docs/AUDIT.md` lines 81-85 state it. An older runtime cannot read a task that holds route, batch or schema 3 records.
- **Approval boundary:** `docs/USER_WORKFLOWS.md` lines 568-571 and `plugin/docs/WORKFLOW.md` lines 288-289 state it. A broad `node` or `plugin-runtime.mjs` allow rule covers `verify run`, and Kordrun adds no such rule.

## Uncertainty

- I did not read every `SKILL.md`, agent definition, `plugin/docs/FOLLOW_UP.md` or the measured replay numbers. I searched them for `--full` and the J8 terms, and spot-read `plugin/docs/WORKFLOW.md`, `AUDIT.md` and `docs/USER_WORKFLOWS.md`.
- I did not check `docs/CONFIG_LOADER.md` or `docs/WORKFLOW_CONFIG_CONTRACT.md` beyond one line each. Both appear to say only that `verify run` executes committed version 2 argv.
- Bash was unavailable, so I could not run `git diff` to view the changes directly. I read the current file contents instead.
