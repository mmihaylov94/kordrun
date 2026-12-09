# Decision 001: dispositions of the plan critique (agents/004-critic-result.md)

Coordinator decisions (agent choices, not user answers). User answers are in questions/001.md.

| Finding | Disposition | Correction to the plan (agents/002-planner-result.md) |
|---|---|---|
| B1 workflow type unknown to recorder | Accept | plugin-runtime `record` reads task.json `workflow` and passes `{workflow}` to recordTask; task-record reads no new files. Legacy tasks without `workflow` are unrestricted. |
| B2 device scope not integrated | Accept | Two-step flow: `verify run` (commands) then `verify run --prior <evidence> --annotations <file>` that reuses every command (zero executions) and writes new evidence with the device section. Dayflow-shaped test: shared-path change gives device_status incomplete, then passed after the annotation step with zero executions. Included in the replay. |
| M1 schema 3 everywhere v2 is | Accept | One "v2 family" helper at every `schema_version === 2` site; tests for 2→3, 3→2 chains, device reuse from a schema 3 source, leak scan over `execution`. |
| M2 gh writes only asserted on a fake | Accept | `ghRead(kind, params)` over a closed template list (six ci-skill calls + head recheck); strict parameter validation; static test forbids -X, --method, -f, -F, --input, ready, merge, edit, close in templates and generic spawn reachable from ci-wait.mjs. |
| M3 head recheck weakened | Accept | `ci wait` ready is point-in-time; the ci skill keeps one fresh recheck + re-evaluation immediately before `gh pr ready`; no commits/pushes while a wait runs; the CI-wait progress start is recorded before launching (where the runtime supports progress records). |
| M4 process guard inaccurate | Accept | Criterion reworded to new modules; verify-run.mjs and ci-wait.mjs in the guard with allowed-import lists; regex widened to execFile(/exec(/execSync(/spawnSync(. |
| M5 back-compat and token metrics | Accept | Docs say an older runtime cannot read the whole task once batch/route records exist; new criterion: report and token export of a batched+routed task equal the equivalent single-record task's metrics. |
| M6 single record can break a batch | Accept | recordTask under withTaskLock too (exit 3 task-locked, shared error code pinned: `kordrun-precondition` with code `task-locked`, matching override/progress); batch sha256 over canonical raw input events. |
| M7 enforcement vs follow-ups/bugs/repairs | Accept | Enforced at record time only (like enforceRuntimeIdentity), never on replay. Restriction covers new, resume and replacement dispatches of full-only roles in a lightweight scope. Once a task has any route record, each new follow-up scope must record its route before its first dispatch. Bug lightweight roles: bug-investigator, one test-writer identity (regression), one implementer identity, code-reviewer. Feature lightweight roles: one implementer identity, code-reviewer (bug-investigator allowed? no). `repair-exhausted` is coordinator-asserted; documented. |
| M8 PowerShell fragility / timeouts | Accept | `-NoProfile -NonInteractive -EncodedCommand <base64 UTF-16LE>`; metacharacter extra_args corpus executed for real on both CI OSes; per-command timeout = configured expected_minutes ×3 when present, else `--timeout-minutes` (default 60); process-tree kill on timeout (taskkill /T /F on Windows), result timed_out and not passed; content change during the run reported as status `changed-during-run` (non-zero), evidence still written for audit but never passed. |
| M9 scrubbing vague | Accept | Testable scrub set: repo root (native, realpath.native, forward-slash, JSON-escaped, MSYS /c/ forms, reuse escapedForms), home, username, hostname, temp dir; token patterns (ghp_/gho_/ghs_/ghu_/ghr_/github_pat_, npm_, Bearer) and values of env vars named like TOKEN/SECRET/PASSWORD/KEY; decode with decodeText; fail-closed leak check before the final evidence is written. |
| Minor: polling cost | Accept | Intermediate polls evaluate without the verification check (internal option); rulesets/branch fetched once per wait; final evaluation is full. |
| Minor: unconfigured ci wait | Accept | `ci wait` supports unconfigured tasks (verification null); this repository can use it. |
| Minor: --full hints | Accept | `--full` in task, bug and follow-up argument hints; prompt saved verbatim; a follow-up default route cites the follow-up prompt. |
| Minor: approval boundary | Accept | Document that a broad allow rule for node/plugin-runtime would let verify run execute without a fresh prompt; Kordrun's permission profiles must not add such a rule (check tools/cli permission profile). |
| Minor: replay credibility | Accept | Old path scripted from the actual skill steps with a citation per modeled step, fixed clock, fixed poll count; measured anchor: counts from the real PR #15 audit (records and dispatches) cited as observed history, not as savings. |
| Minor: ownership error code | Accept | Pinned above (M6). |
| Minor: scope | Accept partly | Keep retry without reruns; `abandoned_runs` is just a list of directories; settle rule kept simple (fixed default 5 min). |
| Minor: background fallback | Accept | Documented: if no completion notice arrives, check once or read wait.json on resume; never loop in turns. |

Additional coordinator decision D-A: the installed plugin running this task (0.2.0-dev) is not updated by
this task; the new commands are fixture-tested and become available only after an explicit user install.
