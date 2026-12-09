# Critique dispositions (coordinator), critic D003/D004 on plan D001/D002

User answers (questions/001-qa.md): Q1 kordrun.config.json v2 `agents.specialists`; Q2 logical role's
profile, specialist maxTurns required within the cap. Q3 settled by the request (Sonnet/medium shared
default, project overrides kept).

| Finding | Disposition | Correction to the plan |
| --- | --- | --- |
| B1 | Accept | Loader: document-only rules (shape, duplicate-agent, independence, kordrun prefix); `effective.agents.specialists` = declared values, no hash. Definition existence, tracked-in-HEAD and unmodified, frontmatter name, maxTurns and hash are checked by the runtime at routing, dispatch-profile and record time (detectConfig/requireCommitted git pattern). Hash recorded only in dispatch `agent` and profile evidence `installed`. Loader git allowlist unchanged. |
| M1 | Accept | Anchor and workerState carry `agent` and `skills`; resume/replacement evaluation uses the anchor's agent definition; `--agent` on resume must equal the anchor (exit 2 otherwise). |
| M2 | Accept | One rule: new/replacement absent = built-in / no skills; resume absent = inherited from anchor, present must equal anchor. Views show "inherited from Dxxx" for both. |
| M3 | Accept | Routing rows take observed agent type from the existing runtime-ID join (attribution rules; shared = unknown) and compare recorded vs observed (match / differs / unknown). captureHook maps a declared specialist to the logical role's profile only when the specialist declares exactly one role in the latest resolution; otherwise configured_* stay null with the existing note, documented and tested. plugin-runtime.mjs capture belongs to A. |
| M4 | Accept | Committed fixture `tests/fixtures/routing-replay/` with derived work items and source record hashes, generated once from the PR #16 records by a documented script or test helper; the test reads only the fixture. |
| M5 | Accept | "After" outcomes come from runtime decisions (routing, dispatch-profile resume/replacement, recorder refusals of a lightweight test writer and of a second implementer identity, verify run already-verified) and the test asserts refusals for the "before" patterns the new rules forbid. Output labelled a structural what-if, not a benchmark; Sonnet/medium and tokens are out of its scope and reported as such. |
| M6 | Accept | Eligibility/hash checks on new and replacement dispatches only; resume inherits; drift flagged in `routing.recorded`, not refused; recorder fails closed without repository deps (like task-record.mjs:793). |
| M7 | Accept | Skills and specialists both require tracked-in-HEAD and unmodified files. |
| M8 | Accept | Document old-runtime failure next to minimum runtime; test that records without new fields keep their exact stored shape. |
| M9 | Accept | A runs as two sequential dispatches of the same worker with a checkpoint (A1 routing module, shared parser, dispatch-profile `--agent`, `runtime routing`; A2 recorder fields/checks, views, report, captureHook). Each owner fixes the existing tests its own change breaks and lists them. W-tests owns `scripts/test-shards.mjs` and the new test files. B writes the docs; the docs updater in the verify wave is a read-only drafter of corrections. |
| m1 | Accept | One shared frontmatter parser with no local imports, used by project-context installedProfiles parsing and the routing module, with identical max_turns/max_turns_raw semantics; add it to the runtime inclusion list. agent-audit.mjs keeps its own parser unless the planner shows a safe reuse. |
| m2 | Accept | A profile-driven replacement that changes agent still records the generated reason verbatim; tested. |
| m3 | Accept | Batch with `agent`/`skills` plus retry test. |
| m4 | Accept | Recorder checks that each selected skill's path appears in the new/replacement dispatch prompt file; "only path and purpose" is otherwise protocol, stated as not enforced. |
| m5 | Accept | USER_WORKFLOWS states root `.claude/skills` and `.claude/agents` only. |
| Unverified: shared-defaults hash | Accept as B task | B searches for pinned shared-defaults hashes/labels and historical-resume re-resolution before changing config-defaults.v1.json and reports what changed. |

Next: resume the same planner (W-planner) for a compact revision of the affected sections; no
critic follow-up because no blocker is disputed.
