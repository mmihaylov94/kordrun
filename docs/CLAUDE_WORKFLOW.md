> Extraction note: this imported guide describes the existing Dayflow implementation. Agent definitions are inactive under `templates/dayflow/`. Generalized Kordrun setup is not implemented; see [README](../README.md) and [extraction notes](EXTRACTION.md).

# Claude development workflows

Use one bounded task per conversation. These repository tools replace Worca for new Dayflow work;
they add nothing to the Android app.

## Start in the VS Code extension

Start a **new Claude conversation** in the project. For a feature on a new branch:

~~~text
/dayflow-task Add the agreed category picker
~~~

To continue an existing branch with a new task:

~~~text
/dayflow-task --branch feat/weekly-planner-ui Finish the agreed category picker and collapsible categories
~~~

For a bug:

~~~text
/dayflow-bug A task saved for next week appears in the current week
~~~

Optionally choose its branch with `/dayflow-bug --branch bug/task-week <bug report>`.
The coordinator saves the exact request and invokes the launcher with `--no-launch`, so extension
and terminal entry use the same branch checks. It does not open a nested Claude session.
A skill cannot clear its own context: use a new conversation, or preserve the request before `/clear`.

## Start from a terminal

Prerequisites: Git, Node.js 22+, native Claude Code, and authenticated GitHub CLI for publishing.
Keep the Android prerequisites in the [README](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/README.md) for tasks that build the app.
The configuration was checked against Claude Code 2.1.334 documentation and its local version.

Run from a clean checkout in a terminal **outside Claude**:

~~~text
node tools/workflow/start-task.mjs category-picker --prompt "Add the agreed category picker"
node tools/workflow/start-task.mjs ui-polish --branch feat/weekly-planner-ui --prompt-file .dayflow/task.md
node tools/workflow/start-task.mjs task-week --workflow bug --prompt "A task saved for next week appears in the current week"
~~~

Use `--prompt-file` for longer UTF-8 prompts saved outside the repository or under ignored `.dayflow/`.
Each successful start saves the exact prompt and opens a fresh interactive Claude session with a new
session ID. Task IDs use UTC dates. `--no-launch` prepares the branch and record without starting
Claude; session_id is null because no session was started or observed. It does not claim the extension session ID.

### Branch selection

| Option | Result |
| --- | --- |
| No `--branch` | New `feat/YYYY-MM-DD-slug`, or `bug/YYYY-MM-DD-slug` for bugs |
| `--branch <name>`, found locally | Reuse that branch; fast-forward from origin if behind, retain local commits if ahead |
| `--branch <name>`, found only on origin | Create a local branch tracking that origin branch |
| `--branch <name>`, not found | Create the named branch |
| `--base <ref>` | Starting point for a **new** branch; default `origin/main` |

Use local names such as `feat/weekly-planner-ui`, not `origin/feat/weekly-planner-ui`, for `--branch`.
An existing branch cannot also take `--base`. Bug workflows require `bug/` even when a branch is
explicitly named. To fix a bug on top of unmerged feature work, use `--workflow bug --base origin/<feature>`
to create a separate bug branch. Its PR includes the unmerged base; record that dependency.

The launcher fetches origin and permits fast-forwards only. It refuses dirty work, duplicate task
records, divergent local/origin history, main/master, the known origin default branch, occupied branches
in other worktrees, and a starting commit without the required workflow files. It never stashes,
resets, force-switches or rewrites existing commits. New branches do not track origin/main.
Use a separate worktree for concurrent work.

The chosen branch must contain the updated workflow definitions before starting. Merge the workflow
update into that branch when the current task is finished; updates do not alter an already-running
conversation. Do not switch or merge beneath an active agent.

## Context and recovery

The terminal launcher does not use `--continue`, `--resume` or `--fork-session` for a new task.
Project auto-memory and agent persistent memory are disabled. Repository guidance, relevant task
records and user/managed instructions still apply; fresh context does not reset permissions.

For the **same interrupted task**, stay on its recorded branch and invoke its record:

~~~text
claude "/dayflow-task docs/tasks/YYYY-MM-DD-category-picker"
claude "/dayflow-bug docs/tasks/YYYY-MM-DD-task-week"
~~~

The same slash commands work in a fresh extension conversation. Alternatively, resume an actually
started session with `claude --resume <session-id>`. Within one task, resume existing role agents by
their actual returned IDs by default. Repeating a role name creates a new instance. Follow the
[execution protocol](WORKFLOW_EXECUTION.md) for handles, recovery and compact delta handoffs.

The coordinator checks the record's workflow, branch and diff, then resumes the unfinished stage.
Do not pass new branch/base options when resuming, or rerun the new-task launcher on the dirty tree.
The recorded branch stays fixed. A different task gets a fresh conversation and audit, even when it
explicitly reuses the same branch. Legacy feature records without a workflow field remain valid.

## Feature workflow

The coordinator follows the [execution protocol](WORKFLOW_EXECUTION.md): retain role instances,
dispatch independent work before waiting, and pass compact assignments linked to complete records.
The sequence has explicit dependencies; it is not one new agent for every row.

| Stage | Owner/execution | Saved result |
| --- | --- | --- |
| Draft and clarify | Planner, then coordinator/user | Draft and exact questions/answers |
| Finalize | Resume the planner | New numbered plan revision |
| Critique and resolve | Independent critic; resume planner for corrections | Findings and every disposition; revised plan |
| Implement and prepare tests | Implementer(s) and test writer in parallel when interfaces/ownership allow | Code/test changes, ownership and join result |
| Verify and review | Test runner, independent reviewer and read-only docs updater in parallel on stable files | Current checks, review findings and proposed docs |
| Repair | Resume original owners, then reviewer on affected changes | Dispositions, fixes and fresh checks/review |
| Apply docs | Coordinator applies exact reviewed prose patch after join; resume docs updater for substantive corrections | Final doc diff and evidence reconciliation |
| Deliver | Coordinator using dayflow-commit and dayflow-ci | Verified commit, push and PR to main |

Ask only material questions; record routine choices as agent decisions. One critique pass is the
default, followed only by targeted review of a disputed blocker. Allow at most two repair rounds after
test/review findings; if blockers remain, save a checkpoint with the exact problem and needed decision.
Resuming or replacing an agent does not reset those limits. No stage is skipped to achieve parallelism.
These bounds prevent open-ended loops, not guarantee a completion time.

## Bug workflow

Use `/dayflow-bug` for a reported defect. It follows a shorter sequence:

1. Clarify only what is needed to reproduce the symptom and establish expected behavior.
2. The bug investigator reproduces the problem and traces its root cause with concrete evidence.
3. The test writer preferably adds and runs a failing regression on unfixed production code.
   Resume the same investigator to confirm that the failure matches the diagnosis, not a setup error.
4. Only after confirmation, the coordinator writes a short fix plan: cause, affected files, smallest
   change, checks and risks.
5. The implementer fixes it. The same test writer can prepare additional tests alongside the fix
   with settled interfaces and disjoint ownership, after the diagnosis/RED/plan barriers.
6. Once files are stable, run scoped checks (including the original regression GREEN), independent
   code review and read-only doc drafting in parallel. Join results before repairs/doc edits, resume
   original workers for follow-ups, and refresh affected evidence.
7. Verified delivery uses the recorded `bug/` branch and the normal PR/check gates.

No confirmed reproduction and root cause means no fix plan or speculative implementation. After at
most two targeted investigation rounds, save a blocked checkpoint if evidence is still missing.
A finding that expected behavior already matches the specification is not silently turned into a feature.

If an automated regression is infeasible, record the concrete obstacle, repeatable alternative
reproduction and root-cause evidence. Automation difficulty does not waive diagnosis. Keep the
pre-fix failure as **RED reproduction evidence** and final success as **GREEN verification**.
A red test is not a passing delivery check.

Routine bugs do not repeat the feature planner/finalizer/critic cycle. A migration, destructive action,
architecture change or materially uncertain design gets one targeted plan critique. Review and
documentation remain independent; a reasoned no-documentation-change result is valid.

## Models and ownership

The coordinator keeps your selected model and effort—normally Opus 5.5 High. Each named agent has
its own explicit profile:

| Agent | Model alias | Effort |
| --- | --- | --- |
| Planner | `opus` | High |
| Plan critic | `opus` | XHigh |
| Implementer | `opus` | High |
| Bug investigator | `opus` | XHigh |
| Test writer | `sonnet` | High |
| Code reviewer | `opus` | XHigh |
| Documentation updater | `sonnet` | Medium |

As of 2026-12-03, the direct Anthropic aliases resolve to Opus 5.5 and Sonnet 5.5. Aliases can advance,
and other providers or model overrides can resolve differently. The profiles are configured defaults,
not proof of the model actually used. Record the requested profile and any observed runtime override;
leave an unknown effective model explicitly unknown.

Agent `effort` overrides session effort, but `CLAUDE_CODE_EFFORT_LEVEL` takes precedence. A forced
subagent model override such as `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` can also supersede these choices.
Do not silently edit user settings or print environment secrets to enforce a profile. Do not pass the
coordinator's model/effort to every agent and thereby erase the role choices.

Planning, critique and code review have only Read/Glob/Grep tools. The investigator can run diagnostic
commands, so its no-product-edit rule is an instruction, not read-only execution isolation. Normal
Claude permissions remain in effect; no broad allow list or permission bypass is installed.

Default to one implementer; at most two with disjoint ownership and independent dependencies. Limit
active subagents to three, including test/review/docs workers. Follow the [execution protocol](WORKFLOW_EXECUTION.md):
settle interfaces before overlapping writes; freeze non-audit writes for checks/review; use one check
runner and serialize Gradle within a checkout. Documentation is read-only during that wave and applied
after it joins. No nested agent trees. A turn-limited partial result is never a completed gate.

## Execution and token measurements

The [agent audit guide](AGENT_AUDIT.md) explains automatic lifecycle hooks, local token capture,
JSON/CSV exports and cross-task comparisons. It separates requested profiles from observed models
and effort, and marks missing capture explicitly. No dollars or credits are collected. Use
`/dayflow-audit <task-dir>` to export or inspect a task, `/dayflow-audit --all` for locally captured
sessions, or `/dayflow-audit --saved` for saved task snapshots, including those pulled from the VM.
Enable token capture (the [background collector](AGENT_AUDIT.md#background-collector-windows) or the manual receiver) before launching Claude; missing measurements remain unavailable, and a stopped
agent is not proof of completed work or lossless capture. Per-task re-exports preserve absent earlier
sessions and their cutoffs; incompatible overlapping capture is refused without replacing the snapshot.

## The audit record

Each task lives in `docs/tasks/YYYY-MM-DD-slug/`. Read only relevant records.

| File | Contents |
| --- | --- |
| task.json | Immutable identity, workflow, branch/mode, starting ref/SHA, started session ID (null with --no-launch) and delivery mode |
| prompts/001.md, 002.md, ... | Original prompt and later task instructions, verbatim |
| clarifications.md | Timestamped questions/options, actual answers and pending status |
| diagnosis.md | Bug reproduction, root-cause evidence, red regression or automation obstacle |
| plans/001-draft.md, 002-final.md, ... | Immutable numbered plans, authors and revision reasons |
| agents/NNN-role-prompt.md and -result.md | Exact compact handoffs and actual reports for every initial call and resume |
| records/NNNNNN.json | Immutable machine-timestamped dispatch/result/checkpoint/delivery records, with hashed evidence references |
| agents/execution.md | Generated readable index of records and preserved legacy history |
| reviews/NNN-plan.md or -code.md | Original critique/review findings |
| decisions.md | Material choices and finding dispositions, with reasons and evidence |
| verification.md | Commands, scope, environment, outcomes, freshness hashes and limitations |
| metrics/agents.json, agents.csv, summary.md | Exported execution/token snapshot with sources, coverage and cutoff |
| delivery.md | Publication attempts, commit/check observations and PR link |
| status.md | Generated current checkpoint, worker states and delivery observations |

For a reused branch, the recorded starting SHA is its selected tip after any fast-forward, not
necessarily the PR's merge base. Distinguish this task's changes from the complete PR diff.

Use the [task recorder](WORKFLOW_AUDIT_RECORDS.md) rather than estimating times or manually rewriting status. The coordinator alone writes shared task records. Compact handoffs reduce repeated context, not the
retained history: every resume gets a new exact prompt/result pair and dispatch entry. Save planned
parallel groups before starting them and observed outcomes afterward. See the [handoff format](WORKFLOW_EXECUTION.md#compact-assignment-complete-history).

Create records as stages happen; no fake approvals or empty passed templates. Preserve old prompts,
plans and reports; append corrections instead of rewriting history. Distinguish user answers from
agent choices. Record concise reasons and evidence, not private chain-of-thought.

Redact secrets/private data before committing and mark what was redacted and why. Do not copy raw
credential logs or unrelated transcripts. Reference attachments by accessible path/link; say when
unavailable. Keep bulky logs/screenshots under ignored `.dayflow/` or build output and commit only
selected non-sensitive evidence. Executable code/fixtures must not live under the audit folder.

## Verification and publication

`dayflow-test` selects checks for current behavior and records content hashes before/after them.
The fingerprint covers tracked and nonignored new files except task audit records. It detects changed
evidence; it is not a security boundary or proof that a test is meaningful. Record the environment,
which is outside that hash, and ensure staged content matches tested files. Review audit changes too.

Required automated local checks and resolved implementation findings precede commit. Pending
manual/device checks may accompany a draft PR; confirmed failures block delivery. Full workflow
invocation authorizes its commit/push/PR unless the task sets a narrower boundary. Ordinary coding,
review-only or local-commit requests retain their narrower scope. Do not ask again at every internal
stage; wait where a material answer or explicitly requested approval is missing.

Publish only the recorded task branch. Reuse an open PR for that branch and main base. Before pushing
new work to an existing ready PR, convert it to draft; if that fails, stop publication. Reopen a closed,
unmerged PR when continuing/reopening it was requested; otherwise ask whether to reopen or replace it.
A merged PR is not reopened. Inspect the complete PR diff and identify inherited work. Readiness also requires resolving all still-applicable review blockers and manual acceptance checks from earlier tasks represented by a reused PR, not only the newest task.

Check CI for the exact current PR head. Missing, pending, inaccessible and failed results are distinct;
an empty list does not prove no CI exists. When no CI is configured and access establishes that, record
it and rely on local checks. Mark ready only after applicable checks and required local/manual acceptance.
CI triggered only by readiness needs an explicit recorded decision about that dependency. An unavailable
required device check leaves a draft with a precise remaining check. Never merge automatically.

For UI work, follow the conditional DESIGN.md routing in [the execution protocol](WORKFLOW_EXECUTION.md#design-requirements-for-ui-work). That protocol also bounds critique, skips unchanged plan finalization, and selects one verification route per stable snapshot. Full audit evidence and independent acceptance gates remain required.

### Closing the audit

The implementation commit contains plans, answers, decisions, reviews and local verification.
After pushing, reconcile remaining gates with an explicit open_items list in each delivery record (use [] only when none remain). After the last worker result, export provisional metrics as late as practical before commit and identify work after their cutoff. Record its SHA/PR/observed CI evidence once and link it from delivery.md and the generated publication status. Make at most one audit-only closure commit if needed. That snapshot must point to the PR for later final-head CI/readiness, not retain an obsolete next step such as "push closure". Recheck that closure commit's remote CI too. Its own final SHA/check observation
belongs in the PR body and final report, linked to the committed audit; it cannot be inside itself.
A real subsequent fix gets new evidence and a new commit. Do not claim an older head's CI passed for a new one.

## Maintaining the workflow

Run from the repository root:

~~~text
node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/collector.test.mjs
node tools/workflow/validate.mjs
~~~

The same command runs in the [Workflow tooling CI](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/CI.md#workflow-tooling-ci) on Linux and Windows.
Real scheduled-task and real-Claude collector checks are opt-in; see the [audit guide](AGENT_AUDIT.md#maintenance).

Tests use temporary Git repositories and a fake Claude launcher. They do not consume model calls or
publish. The validator checks this project's frontmatter, files and role profiles, not every Claude
feature. These checks do not prove a real Claude multi-agent session obeys the instructions; that
still needs acceptance testing. GitHub branch rules can enforce merge gates separately.

See [WORKFLOW_SOURCES.md](WORKFLOW_SOURCES.md) for the original source review.
Official references: [Claude skills](https://code.claude.com/docs/en/skills),
[subagents](https://code.claude.com/docs/en/sub-agents),
[model and effort configuration](https://code.claude.com/docs/en/model-config),
[context clearing](https://code.claude.com/docs/en/commands),
[memory](https://code.claude.com/docs/en/memory) and
[GitHub checks](https://cli.github.com/manual/gh_pr_checks).
