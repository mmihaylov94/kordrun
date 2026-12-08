# Critique dispositions 004 (critic report: agents/004-critic-result.md)

Coordinator dispositions. "Accept" means the planner revision (plan/005) must incorporate the correction.

| Finding | Disposition | Reason / evidence |
| --- | --- | --- |
| B1 collector inputs | Accept | Confirmed in `agent-audit.mjs:21,97-98,159`. Q3 re-asked; user chose records + `api_request` and subagent lifecycle events as positive activity only, source `unavailable` when no store (questions/002-progress-correction.md). |
| B2 Task Flows 008 row | Accept | 008's delta includes `CLAUDE.md` (never neutral). Row becomes 2 runs with reason code; Navigation and Checklists F001 (`docs/DATA_MODEL.md` only) is the mechanical-reuse example. |
| B3 existing assertions | Accept | Name the existing assertions that may change, with owner and reason: AT-12 import map in `tests/verification.test.mjs`, `RUNTIME_FILES`/`ASSET_FILES` in `tests/plugin-install.test.mjs`, any other exact-list test found. `progress.mjs` pure; `status.md` shows only the last recorded `progress-state`. |
| M1 commands that read neutral paths | Accept | Add `commands.<id>.reads_neutral_paths: true` (v2); such commands are never reused across any delta; rule 3 rewritten; test with a validator rerun after a docs deletion. |
| M2 classifyDelta on manifest entries | Accept | Mode/type/link changes are only visible in entries. |
| M3 automatic reuse safety | Accept | Automatic reuse only when the execution context including tool versions is recorded and equal on both sides; otherwise reuse needs a reviewer and reason, or the command runs. Document that recorded argv does not prove what ran. |
| M4 coverage gaps | Accept | Covering command must have no extra args; K may be `run` or `reused`, entry records `covered_by` and K's action; drop the cross-exclusive-group ban (group is only a concurrency lock). |
| M5 device section | Accept | `reused_cases[].from` must name v2 evidence with a manifest, otherwise reviewer path; per-case/class results within a run; add `invalid` and `precondition-unmet`; targeted scope needs ≥1 reproduction or changed-behavior case. |
| M6 retroactive stall detection | Accept | Gap detection on `runtime resume` and on the next `progress --record`; detection time separate from the gap interval; usage-limit pause declared by the coordinator, flagged as recorded after the fact, with `resets_at`; user-run `runtime progress <task>` from another shell is the live view and must not take the task lock for a read. |
| M7 precedence and defaults | Accept | Explicit precedence order and default thresholds in the plan; `long-running` = inside a declared wait past expected time but below the stall multiple, regardless of observations; declared command time reported as its own measure. |
| M8 runtime split | Accept | Document minimum runtime and upgrade order (update every machine's plugin before a project adopts v2 config, v2 evidence or progress records); v1 resolution byte-identical (test); `effective.schema_version` records the file's version for v2. |
| m1 reason codes; own evidence v1 | Accept | List the reason codes; decision C4 extended: this task's own verification evidence stays v1 (installed runtime). |
| m2 1m 45s saving | Accept | Report run counts; time saving "not established" where the covering run may have absorbed the work. |
| m3 chained reuse | Accept | Compare against the manifest of the evidence where the command actually ran; keep the depth cap. |
| m4 results sequence | Accept | Redefine for v2 (sequence over run entries only). |
| m5 privacy | Accept | No session IDs, agent IDs or models in `progress-state`; label receipt-time timestamps. |
| m6 record frequency | Accept | `progress` records at phase changes and wait start/end only. |
| m7 Gradle caching | Accept | Document that Kordrun-level covered/reused does not require a tool-level forced rerun. |
| Scope split | Accept | Two implementers (A verification/config, B progress) with the critic's file split and the contract `effective.progress.thresholds` and `resolved_commands[id].expected_minutes` (v2 only). Test writer starts after plan/005 settles interfaces. |

No finding is disputed, so no targeted critic follow-up is needed.
