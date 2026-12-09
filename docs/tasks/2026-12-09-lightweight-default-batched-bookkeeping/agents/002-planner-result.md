I've written the plan below. Nothing was implemented and no files were written.

# Plan: lightweight default route, batched bookkeeping (D001/D002, W-planner)

## Code findings that shape the design

These come from reading the code, and several change parts of the tentative design.

1. **Process spawning cannot go into the existing modules.** A static test (tests/verification.test.mjs:1004-1039, "AT-12 static guard") forbids `child_process` and spawn calls in verification.mjs, ci-readiness.mjs, ci-inventory.mjs, delivery.mjs and a few others. So execution goes into new modules, and one small module is the only one allowed to start processes.
2. **Version 2 evidence has a fixed field list** (verification.mjs:321 `TOP_V2`, plus fixed fields per result). Timing and output links therefore need evidence schema version 3: version 2 plus one `execution` section.
3. **Verify select can't be run as-is by the runtime.** It renders shell lines (command-render.mjs), and on Windows `npm` and `gradlew.bat` are `.cmd`/`.bat` files that can't be started without a shell. `verify run` therefore executes the same rendered lines through the declared shell, started with a fixed argument list. Evidence `shell` values and route reuse then stay comparable with today's evidence.
4. **The CI decision can't be the stop condition for waiting.** ci-readiness's overall `decision` also includes manual acceptance and carried gates, so it can stay `pending` indefinitely. `ci wait` stops on `ci_state` (CI and required-set reasons only) instead. Separately, `head-recheck-missing` keeps the result `pending` until a head recheck is observed (ci-readiness.mjs:384), so `ci wait` re-fetches the head itself just before its final evaluation.
5. **Records today are written one at a time without the task lock.** `recordTask` (task-record.mjs:919) writes each record exclusively but outside `withTaskLock`. The record envelope fields are checked exactly (task-record.mjs:538). A batch therefore needs the lock and a new optional envelope field, and older runtimes won't be able to read such records (the same situation as progress records).
6. **Packaging has hard-coded module lists.** The plugin module list is in scripts/plugin-package.mjs:14; tests/plugin.test.mjs:65 and tests/plugin-install.test.mjs (artifact count "41 + 4") check it. The test that keeps the hook path from loading certain modules (verification.test.mjs:702) needs the new modules added to its forbidden list.
7. **This repository has no kordrun.config.json, and a test requires that.** So `verify run` can't be used for Kordrun's own tasks. Its final check route stays `npm run check`. The Dayflow-shaped proof uses a temporary configured fixture, like tests/verification-dayflow-shape.test.mjs does.

## Goal

1. Make the lightweight route the default for `/kordrun:task`, `/kordrun:bug` and `/kordrun:follow-up`, with the full route available on request or by escalation. Record the route and any escalation reason as audit events.
2. Replace repeated coordinator calls with:
   - one batched `record` call (each event still its own numbered, hashed record, safe to retry);
   - one `verify run` (select, execute, time, capture, write evidence, check — configured version 2 projects only);
   - one `ci wait` (exact-head observations, saved evidence, readiness, looping until a final state or timeout).
3. Prove the reduction with deterministic tests and a replay that counts calls.

## Exclusions

- No live Dayflow pilot and no live Claude acceptance. Results are fixture-tested only, and the docs will say so.
- `verify run` supports version 2 configurations only. Version 1 keeps `verify select` and `verify check` unchanged. Unconfigured projects keep project guidance (`configured: false`, nothing runs).
- No automatic marking ready, merging or auto-merge. `ci wait` never runs `gh pr ready` and never writes records.
- No changes to dispatch-profile, overrides, collector, permission profiles, packaging (apart from the module list), report exports or progress classification.
- Single-event `record --input` behaves and stores exactly as before.
- No route is added retroactively to historical tasks or rounds. Without a route record, status and views render byte-identically.
- No token or elapsed-time saving claims. The replay counts calls and invocations only.
- No package version bump, no npm publication, and the old Dayflow templates stay inactive.

## Acceptance criteria (each needs a deterministic test)

**Routing**

1. A `route` input record is accepted with the schema below. Its `scope` must be `null` before any follow-up starts, and otherwise the active follow-up ID.
2. Valid first route records in a scope:
   - `lightweight` / `default`, with no triggers;
   - `full` / `user-opt-in`, where `quote` must occur verbatim in `evidence_path` (compared after converting CRLF to LF);
   - `full` / `escalation`, with at least one trigger and a reason.
3. A second route in the same scope must be an escalation from lightweight to full. Going from full back to lightweight, or a third route, is refused.
4. While a scope's latest route is lightweight, these new dispatches are refused with "route lightweight: record an escalation to full before dispatching &lt;role&gt;":
   - `kordrun:planner`, `kordrun:plan-critic` and `kordrun:docs-updater`;
   - `kordrun:test-writer` in feature workflows (bug workflows may use it once, for the failing regression);
   - a second implementer worker identity (resuming or replacing the same implementer is allowed).

   After an escalation the same dispatch is accepted. Tasks or scopes with no route record are not restricted.
5. The status view shows `Route:` per scope (route, source, triggers, reason), and the ledger shows `route` rows. Tasks without route records render byte-identically to today (golden comparison).

**Batched recording**

6. `record &lt;task-dir&gt; --input &lt;batch.json&gt;` with `type: "batch"` appends N records in input order. Each record has its own sequence, `recorded_at`, evidence hash and the envelope field `batch: {id, index, count, sha256}`.
7. All events are validated in order against the accumulated state (state rules, runtime identity, profile evidence, configured rules) before anything is written. One invalid event means nothing is written.
8. A batch may not contain the result of a dispatch recorded in the same batch (`batch-dispatch-result`). Runtime-only types and nested batches are refused.
9. Retry behaviour:
   - same `batch_id` and same `sha256`, with all events present: `already-recorded`, nothing appended, exit 0;
   - same, with only the first k events present (interrupted) and no other record after them: the remaining events are appended (`completed-retry`);
   - different `sha256`, or another record after the partial prefix: refused (`batch-conflict` / `batch-superseded`).

   A batch ID that is neither already present nor the next sequential ID is refused.
10. Batch writes happen under the task lock. A held lock exits 3 with `task-locked` and changes nothing.

**Verification run**

11. `verify run` on a configured version 2 task:
    - computes the same selection, route, template and run lines as `verify select` would for the same inputs;
    - executes only the lines for `run` actions, sequentially, through the declared shell, with stdin closed;
    - never executes reused or covered commands.
12. It writes `evidence/NNN-content.json`, a per-command result file and output files, and a schema 3 evidence file. `verify check` accepts that evidence (current/passed when every command exits 0) and refuses tampered output files, misaligned results and timing, absolute paths, or the repository root anywhere in the evidence or captured output.
13. Interrupting after k of n commands keeps the k result files. A retry on the same fingerprint, configuration record, decisions hash, shell, platform and prior runs only the remaining n−k commands (proved by counting executions). If any of those differ, the partial directory is left untouched and listed in `abandoned_runs`, and a new NNN is started.
14. If completed evidence for the same snapshot and inputs is already current and passed, the result is `already-verified` with zero executions. If it failed, the command refuses unless `--rerun` is given.
15. Version 1 configuration → exit 2 `usage.v2-only`. Unconfigured → `configured: false`, nothing executed. Missing shell executable → exit 3 `shell-unavailable`, before anything runs.
16. `verify select --prior` and ci-readiness's verification check accept schema 3 evidence. Version 1 and 2 behaviour is unchanged (the existing tests pass unmodified).

**CI wait**

17. With an injected fake `gh` and clock, `ci wait`:
    - polls only the read-only commands with fixed arguments;
    - writes a poll directory only when its outputs changed;
    - on a final success, performs the head recheck and a final evaluation;
    - stops on the outcomes listed under Interfaces;
    - writes `wait.json` last.
18. A PR head different from the intended head is reported as `head-drift` and nothing is overwritten. A local-commit task returns blocked with the local-commit note and makes no `gh` calls. It never calls `gh pr ready` or any write command (asserted on the fake `gh` call log). It writes no records.

**Proof and packaging**

19. The replay test runs both paths for real against a temporary Dayflow-shaped configured repository: runtime commands, records, fake project commands and the fake `gh`. It prints and asserts a counts table:
    - coordinator runtime calls, other shell calls, file writes, worker dispatches;
    - verification invocations and command executions;
    - records per logical event (must be 1 on both paths);
    - a control run (full route with batching) that separates the batching effect from the route effect.

    It reports no time or token figures.
20. The new modules ship in the plugin artifact. Only process-runner.mjs may start processes, and the hook path loads none of the new modules. `npm run check` passes.

## Code map

| File | Change |
|---|---|
| tools/workflow/task-record.mjs | `batch` input under `withTaskLock`; optional `batch` envelope field; `route` event; lightweight dispatch rules; status and ledger rendering; help text |
| tools/workflow/verify-run.mjs (new) | Orchestrates select, execute, write evidence and check; numbering and retry; output scrubbing and size cap. No child_process import (spawner injected) |
| tools/workflow/ci-wait.mjs (new) | Polling loop, bundle building, evidence writing, stop rules. Calls `ciReadinessMain` over the saved bundle; `gh`, clock and sleep injected |
| tools/workflow/process-runner.mjs (new) | The only spawner: `runLine` (shell selection, fixed argument list, no shell interpolation, timeout, streamed capture) and `gh` (execFile with a fixed argument list; `GH_PROMPT_DISABLED=1`, `GH_NO_UPDATE_NOTIFIER=1`, `NO_COLOR=1`) |
| tools/workflow/verification.mjs | Export the shared selection/route planner used by select and run; schema 3 shape and check (`TOP_V3` = `TOP_V2` + `execution`); accept schema 3 as a prior. Stays free of process calls |
| tools/workflow/plugin-runtime.mjs | Dispatch `verify run` and `ci wait` (dynamic import); help lines; map the record command's lock error to exit 3 `task-locked`; update "never executes" help text |
| tools/workflow/ci-readiness.mjs | Change only if a helper export is needed; must stay free of process calls |
| scripts/plugin-package.mjs | Add the three new modules to the list |
| Docs (slice A) | plugin/docs/WORKFLOW.md (lightweight default, full opt-in, trigger table, batched recording, `verify run` / `ci wait` usage), AUDIT.md (route and batch schemas, retry, minimum runtime), FOLLOW_UP.md, task/bug/follow-up/commit skills, agents (implementer also writes focused tests and docs on the lightweight route; code reviewer checks them; planner and critic marked full-route only), docs/USER_WORKFLOWS.md (default flow, `--full`, new commands, minimum runtime), README.md, AGENTS.md, CLAUDE.md (kept consistent), docs/CONFIG_LOADER.md and docs/WORKFLOW_CONFIG_CONTRACT.md (only the "never executed" statements), roadmap delivery note, plugin/README.md |
| Docs (slice B) | plugin/skills/test/SKILL.md (`verify run` preferred; select/check remain the manual and version 1 path), plugin/skills/ci/SKILL.md (`ci wait` in the background, then yield; manual steps stay the fallback) |

## Interfaces

### Route record (input type)

```json
{ "type": "route", "scope": null, "route": "lightweight|full", "source": "default|user-opt-in|escalation",
  "triggers": [], "reason": null, "evidence_path": "prompts/001.md", "quote": null }
```

- `evidence_path` is required and hashed like other evidence. Use the prompt for `default` and `user-opt-in`; for an escalation use a plan, review or Q/A file.
- `quote` is required only for `user-opt-in`, at most 200 characters.
- Trigger codes are a fixed set. The coordinator decides; the recorder validates the code, a non-empty reason and the transition rule:
  - `scope-breadth`: the plan needs more than one implementer slice or a parallel test-writer slice;
  - `ambiguity`: an unresolved material question changes interfaces or acceptance, or there are two or more viable designs;
  - `risk-audit`, `risk-gate`, `risk-security`, `risk-config-contract`, `risk-public-interface`: the change touches the corresponding category;
  - `repair-exhausted`: two repair rounds have been used;
  - `reviewer-escalation`: the reviewer reports a design-level blocker.
- Full opt-in: the request contains `--full` (e.g. `/kordrun:task --full ...`) or explicitly asks for the full workflow. The coordinator records it as `user-opt-in` with that quote.

### Batch input

```json
{ "type": "batch", "batch_id": "B001", "events": [ { "...": "1..50 input events" } ] }
```

- `batch_id` matches `^B[0-9]{3,6}$` and is sequential per task.
- Stored envelope gains `batch: { id, index, count, sha256 }`. `sha256` is the SHA-256 of the canonical JSON of the normalized events array.
- Output is JSON: `{kind: "kordrun-record-batch", batch_id, status: "recorded|completed-retry|already-recorded", appended: [paths], existing: [paths]}`.
- Exits: 0 success; 1 validation or conflict (stderr message, as `record` does today); 3 `task-locked`.

### verify run

```
verify run &lt;task-dir&gt; --decisions &lt;file&gt; --shell powershell|posix [--prior &lt;evidence&gt;] [--context &lt;file&gt;] [--annotations &lt;file&gt;] [--timeout-minutes &lt;n&gt;] [--rerun]
```

**Annotations file.** Optional. Exactly `{review_only_results, manual, additional_checks, device}`, each validated with the existing shape rules. Missing parts default to the template values.

**Shells.** The process is started with a fixed argument list, never through a shell string built from request text:
- PowerShell: `pwsh -NoLogo -NoProfile -NonInteractive -Command &lt;line&gt;`, falling back to `powershell.exe` with the same flags on Windows;
- posix on Linux: `/bin/sh -c &lt;line&gt;`;
- posix on Windows: `bash -c &lt;line&gt;` (Git Bash).

The executable used is written to `shell_detail` and `execution.shell_executable`.

**Evidence layout**

| Path | Contents |
|---|---|
| `evidence/NNN-content.json` | Content manifest, written first |
| `evidence/NNN-run/state.json` | Run identity: fingerprint, configuration record, decisions sha256, shell, platform, prior, run order |
| `evidence/NNN-run/SS-&lt;id&gt;.json` | Per-command result, written atomically when the command finishes |
| `evidence/NNN-run/SS-&lt;id&gt;.stdout.txt`, `.stderr.txt` | Captured output, scrubbed and capped (see question 2) |
| `evidence/NNN-after-content.json` | Only when content changed during the run |
| `evidence/NNN-verification.json` | Schema 3 evidence, written last |

The schema 3 `execution` section:

```json
"execution": { "runner": "kordrun-verify-run", "shell_executable": "pwsh", "started_at": "...", "finished_at": "...", "resumed": false,
  "run_dir": "evidence/NNN-run",
  "commands": [ { "command_id": "...", "sequence": 1, "started_at": "...", "finished_at": "...", "duration_ms": 0,
    "exit_status": 0, "timed_out": false,
    "stdout": { "path": "...", "sha256": "...", "raw_sha256": "...", "bytes": 0, "truncated": false },
    "stderr": { "path": "...", "sha256": "...", "raw_sha256": "...", "bytes": 0, "truncated": false } } ] }
```

Results: `passed` only for exit 0; `summary` is the scrubbed last output line (at most 200 characters); `counts` is null.

**Output:** `{kind: "kordrun-verification-run", configured, status: "recorded|resumed|already-verified", evidence_path, evidence_sha256, check: {status, verdict, device_status, route_summary, pending}, commands: [{command_id, action, outcome, duration_ms, stdout_path, stderr_path}], abandoned_runs, warnings}`.

**Exits:** 0 current and passed, or reviewed review-only (as `verify check`); 1 not passed; 2 invalid input; 3 precondition (`config-changed-unresolved`, `shell-unavailable`).

### ci wait

```
ci wait &lt;task-dir&gt; --pr &lt;n&gt; --gates &lt;file&gt; [--head &lt;sha&gt;] [--timeout-minutes 30 (max 120)] [--interval-seconds 60 (min 15)] [--settle-minutes 5]
```

- **Gates file:** `{schema_version: 1, decisions, exclusions, manual_acceptance, carried_gates, verification, note?}`, i.e. the bundle without its observation sources.
- **Head and repository:** the intended head is `--head`, otherwise local HEAD. Repository slug and base branch come from the internal delivery-context.
- **Read-only calls:** the same set the ci skill lists today (pr view, run list, rulesets, branch, branch_protection only when needed, check-runs). A head recheck is taken before the final evaluation.

**Evidence layout**

| Path | Contents |
|---|---|
| `evidence/ci/NNN/` | Allocated once, with an exclusive mkdir |
| `evidence/ci/NNN/poll-KKK/` | gh outputs, stderr files, `bundle.json`, `readiness.json`; written only when outputs changed |
| `evidence/ci/NNN/wait.json` | Written last: `{polls: [{at, poll_dir \| same_as, ci_state, decision}], outcome, final_bundle, final_readiness}` |

**Stop rules**

| Condition | Outcome |
|---|---|
| Head reasons (`pr-head-differs`, `local-head-differs`, `pr-base-differs`, `base-branch-differs`) | `head-drift` |
| `pr-not-open` | `pr-state` |
| `ci_state` blocked | `ci-failed` |
| `ci_state` success or no-ci-configured | head recheck, then `ci-terminal` |
| `ci_state` unverified with only `check-missing` / `workflow-run-missing` | keep polling until the settle time passes, then `unverified` |
| Any other unverified | `unverified` |
| Still pending at the time limit | `timeout` |
| 3 consecutive failures of pr view or run list | `observation-failed` |
| Local-commit task | `local-commit` (no gh calls) |

- **Output:** `{kind: "kordrun-ci-wait", outcome, decision, ci_state, ready, intended_head, pr_url, evidence_dir, bundle_path, readiness_path, wait_path, polls, written_polls, elapsed_ms, reasons, run_links, next_action}`.
- **Exits:** 0 decision ready; 1 not ready (including timeout and pending manual acceptance); 2 invalid gates or bundle; 3 precondition (`config-changed-unresolved`, `head-unavailable`, `gh-unavailable`).

**Coordinator use:** start it once with the Bash tool in the background, then yield. Record the `progress` CI wait start and end in batches with the delivery records. Run `gh pr ready` only on `ready`, as today.

## Ownership (at most 3 active agents: 2 implementers and 1 test writer, no shared files)

- **Implementer A (audit, routing, protocol docs):** tools/workflow/task-record.mjs and every document in the Code map's slice A row.
- **Implementer B (execution):**
  - new: verify-run.mjs, ci-wait.mjs, process-runner.mjs;
  - changes: verification.mjs, plugin-runtime.mjs, ci-readiness.mjs (only if needed), scripts/plugin-package.mjs, plugin/skills/test/SKILL.md, plugin/skills/ci/SKILL.md.
- **Test writer:**
  - new: tests/route-record.test.mjs, tests/batch-record.test.mjs, tests/verify-run.test.mjs, tests/ci-wait.test.mjs, tests/bookkeeping-replay.test.mjs, tests/bookkeeping-replay-fixtures.mjs;
  - edits: tests/verification.test.mjs (static guard list, hook-path forbidden list, artifact list), tests/plugin.test.mjs, tests/plugin-install.test.mjs (artifact count), package.json (test script).
- **Join condition:** both implementers finish against the interfaces above, then the test writer completes integrated coverage. Writers don't run shared checks at the same time.

## Verification plan

1. **During implementation:** focused runs only, e.g. `node --test tests/route-record.test.mjs`, `tests/batch-record.test.mjs`, `tests/verify-run.test.mjs`, `tests/ci-wait.test.mjs`, `tests/verification.test.mjs`, `tests/verification-route.test.mjs`, `tests/ci-readiness.test.mjs`, `tests/verification-dayflow-shape.test.mjs`, `tests/plugin.test.mjs`.
2. **Final:** stop non-audit writes, capture `fingerprint --manifest`, then one `npm run check` on that snapshot (this repository is unconfigured, so project guidance applies). Save the replay test's printed counts table as evidence.
3. **Review and CI:** an independent code reviewer gets the actual test results. Then push one PR to main, wait for both the Linux and Windows checks on the final head, and leave the PR open.

## Risks

- **Approval boundary:** see question 1.
- **Output leakage into a public repository:** test output can contain absolute paths, user names or secrets. It is scrubbed and capped, but scrubbing is best-effort (question 2).
- **Windows shell detection:** pwsh vs powershell.exe vs Git Bash. Mitigated by failing with `shell-unavailable` before anything runs; needs Windows coverage in CI.
- **Older runtimes:** schema 3 evidence, batch envelopes and route records can't be read by older runtimes. The minimum-runtime docs must say this, as for progress records.
- **Locking:** the task lock now applies to batches but not to single records. Interleaving is still prevented by exclusive sequence files plus the "superseded prefix" rule.
- **Background lifetime:** a background `ci wait` may outlive or be cut off by the session. `wait.json` missing marks an interrupted wait; rerunning starts a new NNN.
- **Rate limits:** about 6 gh calls per poll at a default interval of 60 s.
- **Replay credibility:** the replay is a scripted model of the protocol, not a live run. It counts calls, not tokens, and a live Dayflow pilot is still needed.
- **PR size:** this PR itself would qualify as full-route under the new rules (`risk-audit`, `risk-gate`).

## Material questions for the user

1. **Execution inside one approved call.** `verify run` executes the committed configured commands inside one runtime call that the user approves (or that an existing allow rule for `node` already covers), instead of one shell call per command. Is that acceptable?
   - Alternative: the runtime batches select, evidence writing and check only, and the coordinator still runs each command line.
   - Recommended: accept, limited to committed configuration and version 2, with the boundary documented.
2. **Captured command output in the committed audit.** Options:
   - (a) scrubbed tails, at most 64 KiB per stream, committed under the task's evidence folder, with hashes of the raw output (recommended);
   - (b) only hashes and a one-line summary committed, with full logs kept in the ignored scratch folder.
3. **Enforcement of the lightweight route.** Should the recorder enforce it (refuse planner, critic, docs-updater and a feature test-writer until an escalation is recorded), or should the route be advisory and only recorded? Recommended: enforce.
