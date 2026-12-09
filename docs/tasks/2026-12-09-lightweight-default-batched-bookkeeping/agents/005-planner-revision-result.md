# Plan revision 2: lightweight default route and batched bookkeeping (D005, W-planner)

This revision applies every disposition in decisions/001-critique-dispositions.md and the user's answers in questions/001.md (execute in one call, commit scrubbed output tails, enforce the route). It also documents the coordinator's permission-boundary fact. Where an interface did not change, I refer to revision 1 (agents/002-planner-result.md). Nothing was implemented and no files were written.

## 1. Acceptance criteria (renumbered, complete)

**Routing (recorder)**

1. A `route` input record (schema as in revision 1) is accepted when its `scope` is `null` before any follow-up starts, and otherwise equals the active follow-up ID.
2. Valid first routes in a scope:
   - `lightweight` with source `default` and no triggers. Its `evidence_path` is the task prompt, or the follow-up's own `follow-ups/Fnnn/prompt.md`.
   - `full` with source `user-opt-in`. `quote` must occur verbatim in `evidence_path` (CRLF converted to LF); `--full` is kept verbatim in the saved prompt.
   - `full` with source `escalation`, at least one trigger code and a non-empty reason.
3. The only valid second route in a scope is an escalation from lightweight to full. Going back to lightweight, or a third route, is refused.
4. Dispatches are enforced as in the table in section 2.1. This covers new, resume and replacement dispatches.
5. Enforcement happens only when a record is written (next to `enforceRuntimeIdentity`). Replaying history (`stateFor`) never enforces. A fixture with records that would now be refused still reads, renders and reports.
6. The recorder learns the workflow from the `record` command in plugin-runtime.mjs, which reads `workflow` from task.json and passes it in. Tests cover feature, bug and a legacy task without `workflow`, which stays unrestricted.
7. Once a task has any route record, the first dispatch of each new follow-up scope is refused until that scope has its own route ("record the follow-up route first").
8. Status shows a `Route:` line per scope and the ledger shows `route` rows. Tasks without route records render byte-identically to today (golden comparison).

**Batched recording and locking**

9. A batch input (`type: "batch"`, sequential `batch_id` matching `^B[0-9]{3,6}$`, 1 to 50 events) appends one record per event, in input order. Each record has its own sequence, `recorded_at`, evidence hash and envelope field `batch: {id, index, count, sha256}`.
10. All events are validated in order against the accumulated state (state rules, runtime identity, profile evidence, configured rules, route rules) before anything is written. One invalid event means nothing is written.
11. A batch may not contain the result of a dispatch recorded in the same batch (`batch-dispatch-result`). Runtime-only event types and nested batches are refused.
12. `sha256` covers the canonical JSON of the raw input `events` array (sorted keys, task-record.mjs `canonical`). Retry behaviour:
    - all events already present with the same hash: `already-recorded`, exit 0, nothing appended;
    - only a prefix present: `completed-retry`, the remaining events are appended;
    - a different hash: `batch-conflict`;
    - an unknown, non-next ID: refused.
13. Single records and batches both write under `withTaskLock`. If the lock is held, the command exits 3 with `{"kind":"kordrun-precondition","code":"task-locked"}` and changes nothing. Because single records now take the lock too, one can no longer land in the middle of a batch; a test simulates the race.
14. `runtime report`, its token export and the follow-up window export give the same metrics for a task written with batch and route records as for the same events written as single records (route rows excepted).

**verify run**

15. On a configured version 2 task, `verify run` computes the same selection, route, template and run lines as `verify select`. It executes only the `run` entries, one after another, with stdin closed, and never executes reused or covered commands.
16. It writes the evidence layout from revision 1 (schema 3). `verify check` accepts that evidence as current/passed when every command exits 0. The check refuses tampered output files, results that don't match the execution entries, unordered timings, absolute paths and leaks in `execution`.
17. Two-step device flow (section 2.4), on the Dayflow-shaped fixture with a shared-path change:
    - step 1 gives device_status not passed (`incomplete` under the current device-scope rules);
    - step 2, with `--prior` the step-1 evidence and `--annotations` holding the device section, gives `passed` with zero executions.
18. Interruption and retry:
    - after k of n commands, a retry on the same fingerprint, configuration record, decisions hash, shell, platform and prior executes only the remaining n−k commands (the test counts executions);
    - if any of those values differ, the partial directory stays untouched, is listed in `abandoned_runs`, and a new NNN is started.
19. Existing current and passed evidence for the same snapshot and inputs gives `already-verified` with zero executions. Existing failed evidence refuses a rerun unless `--rerun` is given.
20. Timeouts:
    - each command's limit is configured `expected_minutes` × 3 when present, otherwise `--timeout-minutes` (default 60);
    - on timeout the whole process tree is killed;
    - the result is `timed_out: true`, `exit_status: null`, outcome failed.
21. If the content manifest after the run differs from the one before it, the result is status `changed-during-run`, exit 1. The evidence and after-manifest are still written for the audit, but the evidence is never passed.
22. Execution boundary:
    - PowerShell lines run through `-EncodedCommand`;
    - a corpus of shell metacharacters in `extra_args` (`' " $ ; &amp; | \` ( ) &lt; &gt; % ! ^ *`, spaces, non-ASCII) is executed for real on both CI operating systems, and the child receives the literal arguments;
    - only argv from the committed, unmodified kordrun.config.json (version 2) is ever executed.
23. Captured output is scrubbed with the set in section 2.6 and kept as the last 64 KiB per stream, plus a SHA-256 of the raw bytes. A planted repository root (all its forms), home directory, user name, host name, temp directory, token or secret environment variable value never appears in committed files. A residual leak withholds that stream (fail closed).
24. Version 1 configuration → exit 2 `usage.v2-only`. Unconfigured → `configured: false`, nothing runs, exit 0. No usable shell → exit 3 `shell-unavailable` before anything runs.
25. Schema 3 is handled at every place version 2 is (section 2.5). Tests cover chains 2→3 and 3→2, device reuse from a schema 3 source, and ci-readiness verification over schema 3. All existing version 1 and 2 tests pass unchanged.

**ci wait**

26. `gh` is called only through `ghRead(kind, params)` over the closed templates in section 2.7, with strict parameter checks. A static test asserts:
    - no template contains `-X`, `--method`, `-f`, `-F`, `--input`, `ready`, `merge`, `edit` or `close`;
    - ci-wait.mjs imports neither child_process nor the generic runner.
27. With an injected fake `gh` and clock, `ci wait`:
    - writes a poll directory only when outputs changed;
    - fetches rulesets, branch and branch protection once per wait;
    - skips the verification check on intermediate polls;
    - runs a full final evaluation including the head recheck;
    - stops on the outcomes defined in revision 1;
    - writes `wait.json` last;
    - writes no records and never calls `gh pr ready`.
28. `ready` is reported with `ready_observed_at` and is valid only at that time. `ci wait --once` does exactly one full evaluation including the head recheck. The ci skill requires `--once` immediately before `gh pr ready`.
29. Further cases: a different PR head gives `head-drift` and nothing is overwritten; a local-commit task gives `local-commit` with no `gh` calls; an unconfigured task is supported (`verification: null`).

**Guards, packaging, proof**

30. The three new modules ship in the plugin artifact and the artifact count updates. The process guard:
    - widens its regex to `exec(`, `execFile(`, `execSync(`, `execFileSync(`, `spawn(`, `spawnSync(` and `fork(`;
    - lists verify-run.mjs and ci-wait.mjs with explicit allowed imports (no child_process);
    - allows process-runner.mjs as the only new module that starts processes.

    The hook path loads none of the new modules.
31. The replay test (section 4) prints and asserts the counts table. Records per logical event equal 1 on every path. The control row has the same records but fewer record calls than the old path. No time or token figures appear.
32. Documentation:
    - the minimum-runtime section says that an older runtime cannot read the whole task (resume, render, report, token export) once batch or route records, or schema 3 evidence, exist;
    - the approval boundary is documented: one coordinator call plus committed version 2 argv. Commands executed inside `verify run` are not checked individually against Claude permission rules, so a broad allow rule for `node`/`plugin-runtime.mjs` lets `verify run` run without a fresh prompt. No permission rule is added.

    `npm run check` passes.

## 2. Changed interfaces

Interfaces not listed here are unchanged from revision 1: route record schema and trigger codes, batch input shape, `verify run` output and evidence file layout, `ci wait` output, stop rules and evidence layout, and exit codes.

### 2.1 Route enforcement

Applies to new, resume and replacement dispatch records, checked only when a record is written. "Identity" means the distinct `worker_id` values per role among dispatches recorded in the current scope, including the one being recorded.

| Latest route in scope | feature task | bug task |
|---|---|---|
| lightweight | Allowed: `kordrun:implementer` (one identity), `kordrun:code-reviewer`. Refused: planner, plan-critic, docs-updater, test-writer, bug-investigator, a second implementer identity | Allowed: `kordrun:bug-investigator`, `kordrun:test-writer` (one identity, for the regression), `kordrun:implementer` (one identity), `kordrun:code-reviewer`. Refused: planner, plan-critic, docs-updater, a second test-writer or implementer identity |
| full | Unrestricted (existing caps apply) | Unrestricted |
| none, and the task has no route records | Unrestricted (legacy) | Unrestricted |
| none, in a follow-up scope of a task that has route records | Every dispatch refused: "record the follow-up route first" | Same |
| task.json has no `workflow` | Unrestricted | Unrestricted |

- Refusal message: `route lightweight: record an escalation to full before dispatching &lt;role&gt;`.
- A follow-up uses its task's workflow.
- `repair-exhausted` is asserted by the coordinator; the recorder does not count repair rounds. Documented.
- Known limit, documented: the task-level route is required by the protocol only. A task with no route at all stays unrestricted, because it can't be told apart from a legacy task.

### 2.2 Recorder call, lock and pinned error

- `recordTask(root, taskPath, input, { adoptLegacy, tasksRoot, installedProfiles, now, workflow })` and `main(argv, cwd, { tasksRoot, installedProfiles, workflow })`.
- Both single and batch writes run inside `withTaskLock`. A held lock throws an error whose `code` is the existing exported `TASK_LOCKED` constant.
- plugin-runtime.mjs's `record` handler maps that error to `lockedPrecondition`: `{"kind":"kordrun-precondition","code":"task-locked","message":...,"details":{}}`, exit 3.
- A batch prints `{kind:"kordrun-record-batch", batch_id, status:"recorded"|"completed-retry"|"already-recorded", appended:[paths], existing:[paths]}`. A single record keeps today's output.

### 2.3 Annotations file

Optional. An exact subset of `{review_only_results, manual, additional_checks, device}`, each validated with the existing shape and device rules and scanned for leaks. Parts not supplied default to the template values.

### 2.4 Two-step device flow

1. `verify run &lt;task&gt; --decisions d --shell s [--prior p] [--context c]` → evidence E1 (device section null unless annotations are given).
2. Device runs happen on E1's content fingerprint.
3. `verify run &lt;task&gt; --decisions d --shell s --prior E1 --annotations a.json` → the route reuses every command automatically (same snapshot, zero executions) → evidence E2 with the device section. If the content changed in between, the normal route rules apply.

### 2.5 Schema 3

- One helper, `isV2Family(e)` (schema version 2 or 3), is used at every `schema_version === 2` site in verification.mjs (lines 326, 607, 621, 672, 677, 722, 753).
- `TOP_V3` = `TOP_V2` + `execution`.
- ci-readiness reads schema 3 through `checkVerification`, unchanged.

### 2.6 Execution and scrubbing

**Shells** (process-runner `runLine`):
- PowerShell: `pwsh -NoLogo -NoProfile -NonInteractive -EncodedCommand &lt;base64 of the line as UTF-16LE&gt;`. On Windows only, if pwsh is missing, `powershell.exe` with the same flags.
- posix on Linux: `/bin/sh -c &lt;line&gt;`.
- posix on Windows: `bash.exe` from PATH, skipping anything under `%SystemRoot%\System32` (WSL). Not found → `shell-unavailable`.
- All started with `shell: false`, a fixed argument list and stdin set to ignore.

**Timeout kill:**
- Windows: `taskkill /PID &lt;pid&gt; /T /F`, run with a fixed argument list.
- Linux: the child is started detached in its own process group; SIGTERM to the group, then SIGKILL after 10 s.

**Scrub order:**
1. Decode with `decodeText`.
2. Tokens → `&lt;redacted&gt;`: `ghp_`, `gho_`, `ghs_`, `ghu_`, `ghr_`, `github_pat_`, `npm_`, `Bearer &lt;x&gt;`.
3. Values of environment variables whose names match `/TOKEN|SECRET|PASSWORD|KEY/i` (values of 6 characters or more) → `&lt;redacted:NAME&gt;`.
4. Repository root in native, `realpath.native`, forward-slash, JSON-escaped and MSYS `/c/...` forms (reuse `escapedForms`) → `&lt;repo&gt;`.
5. Temp directory → `&lt;tmp&gt;`.
6. Home directory → `&lt;home&gt;`.
7. User name (word boundary, 3 characters or more) → `&lt;user&gt;`.
8. Host name → `&lt;host&gt;`.

Then cut to the last 64 KiB and run `leakPointers`. If anything still matches, the stream file holds only `&lt;withheld: leak check&gt;`, the evidence entry gets `"withheld": true`, and `summary` is set to null. The exit status is still recorded.

### 2.7 ghRead templates (closed list)

Parameter checks:
- `PR`: `^[1-9]\d{0,9}$`
- `SLUG`: `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`, no leading `-`
- `BRANCH`: `^[A-Za-z0-9._/-]+$`, no leading `-`, no `..`, URL-encoded in paths
- `SHA`: `^[0-9a-f]{40}$`

| Kind | Arguments |
|---|---|
| `pr_view` | `pr view PR [--repo SLUG] --json headRefOid,baseRefName,isDraft,url,state,statusCheckRollup` |
| `head_recheck` | `pr view PR [--repo SLUG] --json headRefOid` |
| `run_list` | `run list [--repo SLUG] --commit SHA --json databaseId,headSha,status,conclusion,workflowName,event,url` |
| `rulesets` | `api repos/SLUG/rules/branches/BRANCH` |
| `branch` | `api repos/SLUG/branches/BRANCH` |
| `branch_protection` | `api repos/SLUG/branches/BRANCH/protection` |
| `check_runs` | `api repos/SLUG/commits/SHA/check-runs --paginate --slurp` |

- With a null slug, `--repo` is omitted and the `api` kinds are not observed (null in the bundle).
- `gh` is started with `execFile`, a 60 s timeout and environment `GH_PROMPT_DISABLED=1`, `GH_NO_UPDATE_NOTIFIER=1`, `NO_COLOR=1`, `GH_PAGER=`, `PAGER=`.

### 2.8 ci wait additions

- **One poll:** `ci wait ... --once` does a single full evaluation including the head recheck, with a new NNN.
- **Intermediate polls:** `ciReadinessMain(args, deps, { skipVerification: true })` is an internal option only, not a CLI flag, used for intermediate polls. The final evaluation is always full.
- **Point-in-time ready:** output adds `ready_observed_at`.
- **Protocol** (ci skill and WORKFLOW.md):
  - record the CI-wait `progress` start with its own record call before launching;
  - no commits or pushes while a wait runs;
  - start the wait in the background and yield;
  - if no completion notice arrives, check once or read `wait.json` on resume, and never loop in turns;
  - record the end in the post-wait batch.
- **Settle rule:** the default stays a fixed 5 minutes.

### 2.9 Unconfigured tasks

`verify run` does nothing (project guidance applies). `ci wait` is fully supported, so this repository can use it once the plugin is installed. Per decision D-A, the installed 0.2.0-dev plugin is not updated by this task.

## 3. Ownership and verification

**Implementer A (audit, routing, protocol docs)**
- tools/workflow/task-record.mjs: route event, enforcement, batch, lock on both write paths, rendering, help text.
- tools/workflow/audit-report.mjs, only if criterion 14 needs it.
- plugin/docs/WORKFLOW.md, AUDIT.md, FOLLOW_UP.md.
- plugin/skills/task, bug, follow-up and commit SKILL.md (`--full` in the argument hints).
- plugin/agents/*.md, plugin/README.md.
- docs/USER_WORKFLOWS.md, README.md, AGENTS.md, CLAUDE.md.
- docs/CONFIG_LOADER.md and docs/WORKFLOW_CONFIG_CONTRACT.md: only the "never executed" statements.
- docs/WORKFLOW_PLATFORM_ROADMAP.md.

**Implementer B (execution)**
- New: tools/workflow/verify-run.mjs, ci-wait.mjs, process-runner.mjs.
- tools/workflow/verification.mjs: shared planner export, `isV2Family`, schema 3.
- tools/workflow/ci-readiness.mjs: the `skipVerification` option.
- tools/workflow/plugin-runtime.mjs: `verify run`, `ci wait`, help text, passing `workflow` to the recorder, the lock mapping.
- scripts/plugin-package.mjs.
- plugin/skills/test/SKILL.md, plugin/skills/ci/SKILL.md.

**Test writer**
- New: tests/route-record.test.mjs, batch-record.test.mjs, verify-run.test.mjs (including the real-shell corpus), ci-wait.test.mjs, bookkeeping-replay.test.mjs, bookkeeping-replay-fixtures.mjs.
- Edits: tests/verification.test.mjs (guard regex and allowed-import lists, hook-path forbidden list, artifact list), tests/plugin.test.mjs, tests/plugin-install.test.mjs (count), package.json (test script).

**Contracts pinned between slices**
- P1: the `TASK_LOCKED` error code and its mapping to `kordrun-precondition` / `task-locked`, exit 3 (section 2.2).
- P2: the `workflow` option on `recordTask` and `main`.
- P3: the batch output JSON.
- P4: schema 3 `execution` shape and the `verify run` output (revision 1 plus section 2).
- P5: ghRead kinds and the `ci wait` JSON and files.
- P6: A documents B's commands in USER_WORKFLOWS.md from this plan; B owns the test and ci skill text.

**Verification**
1. While implementing, run focused tests only: `node --test` on each new test file, plus tests/verification.test.mjs, verification-route.test.mjs, device-scope.test.mjs, ci-readiness.test.mjs, verification-dayflow-shape.test.mjs and plugin.test.mjs.
2. Stop non-audit writes and capture `fingerprint --manifest`.
3. Run `npm run check` once on that snapshot. This repository is unconfigured, so project guidance applies.
4. Save the replay test's printed table as evidence.
5. The independent reviewer gets the actual results.
6. Push one PR. The Linux and Windows checks on the final head cover the real-shell corpus; the Windows runners need pwsh and Git Bash.

## 4. Replay design (tests/bookkeeping-replay-fixtures.mjs)

**Fixture.** A temporary Dayflow-shaped configured repository: version 2, `shared_paths`, Dayflow's command IDs pointed at `node fake-check.mjs &lt;id&gt;` (exit 0), and a change touching one shared path plus code. Fixed clock: records use the `now` option; `ci wait` gets an injected clock and sleep with a 60 s interval. The fake `gh` reports runs in progress on polls 1 and 2 and success on poll 3, with the same head on the recheck.

Agent calls are simulated: each is counted, and fixed result files are written. Everything else runs for real: runtime commands, records, project commands and the fake `gh`.

**Old path** (current protocol, full feature workflow), each modeled step with its source:
- `prepare`, `start` (WORKFLOW.md:50-57) and `bind` (WORKFLOW.md:94-95).
- For each of the seven roles (WORKFLOW.md:273-289), in order planner, critic, implementer, test writer, check runner, reviewer, docs drafter:
  - `dispatch-profile` (WORKFLOW.md:159-174);
  - a Write for the prompt;
  - Write plus `record` for the dispatch, and Write plus `record` for the result (AUDIT.md:8-18).
- 4 checkpoints, one per stage transition.
- `progress` records at phase changes and at the start and end of each wait (WORKFLOW.md:249-253).
- Verification:
  - `verify context` (test/SKILL.md:15);
  - Write decisions (test/SKILL.md:19-24);
  - `verify select` (test/SKILL.md:25-28);
  - `fingerprint --manifest` (test/SKILL.md:29-31);
  - one shell call per run line (test/SKILL.md:31-34);
  - Write evidence including the device section (test/SKILL.md:35-39, 46-52);
  - `verify check` (test/SKILL.md:40-44).
- `delivery-context` (ci/SKILL.md:11-12).
- Per poll, 3 polls: 5 `gh` calls (ci/SKILL.md:28-35; branch protection not needed in the fixture), Write bundle (ci/SKILL.md:37-65) and `ci-readiness` (ci/SKILL.md:66), with a new NNN each poll (ci/SKILL.md:88-90).
- Head recheck `gh` call, Write bundle, `ci-readiness`, then `gh pr ready` (ci/SKILL.md:97-99).
- CI-wait progress start and end (ci/SKILL.md:76-78).
- Records for published, ready and outcome.

**New path** (lightweight):
- `prepare`, `start`, `bind`.
- Batch 1: route default, checkpoint, phase, implementer dispatch. Then `dispatch-profile` and the Agent call.
- Batch 2: result, phase, command-wait start.
- `verify run`; Write annotations; `verify run --prior --annotations` (zero executions).
- Batch 3: command-wait end and reviewer dispatch (preceded by `dispatch-profile`), then the Agent call.
- Batch 4: result and checkpoint.
- `delivery-context`, Write gates, one record for the CI-wait progress start, `ci wait` in the background (3 polls), `ci wait --once`, `gh pr ready`.
- Batch 5: CI-wait end, published, ready, outcome.

Commit and push calls are identical on both paths, so they are counted separately.

**Extra rows**
- Control: full route with batching (old roles, new commands).
- Interrupted: `verify run` stops after 1 of n commands, then a retry.
- Already verified: a second `verify run` on the same snapshot.

**Columns:** path, route, runtime_calls, other_shell_calls, gh_calls, file_writes, agent_calls, coordinator_tool_calls (the sum), worker_dispatches, records, record_calls, records_per_event, verification_invocations, command_executions, polls.

**Assertions are relations, not fixed numbers:**
- new coordinator_tool_calls &lt; old;
- worker dispatches 2 vs 7;
- the control row has the same records as old and fewer record_calls;
- command_executions equal on the first run, n−1 more on the retry, and 0 for the annotation step and already-verified;
- records_per_event = 1 everywhere.

**Measured anchor** (observed history, cited, not presented as savings). The PR #15 task, docs/tasks/2026-12-08-verification-reuse-stall-detection/records/, holds 95 records: 70 in the original task and 25 in F001. They are 42 dispatches (31 + 11), 42 results, 5 checkpoints, 2 outcomes, 2 deliveries, 2 follow-up events and 0 progress records. Under that protocol each record needed its own `record` call, so there were at least 95 record calls. This task's own final counts are added by the coordinator at outcome time.

**Not measured:** token and elapsed-time savings. These, and real command, device and `gh` behaviour, still need a live Dayflow pilot.
