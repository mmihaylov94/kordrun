## F001 review (W-reviewer, snapshot 5989fca3…, read-only)

**Verdict:** F1 and F2 are correct against the request, plan and D-29 to D-34. I found no blocker or major issue, and four minor ones. The gate stays open until I receive the actual full `npm run check` result for 5989fca3. I did not run any checks.

### Minor findings

**m1. F1 can still be bypassed through a resume dispatch (unconfigured tasks, or non-`kordrun:` roles).**
- In `enforceRuntimeIdentity`, the dispatch branch checks only `mode === 'replacement'` (`tools/workflow/task-record.mjs:464`).
- The path: a replacement's result is recorded without a runtime ID, so `worker.runtime_id` stays null. The replay then lets a resume name any runtime ID, because `:292` only applies when the worker's ID is known. A resume naming the retired ID is therefore accepted.
- The resume's `{...event}` makes the retired ID current (`:314`). Its result then passes the "repeat the current ID" exemption (`:473`). That rebuilds the identity mix-up F1 is meant to prevent.
- Configured `kordrun:` dispatches are protected: `dispatch-profile` returns `NO_TARGET`, so `replacement-required`, and `enforceProfile` rejects mode `resume`.
- Fix: apply the retired-ID check to any dispatch whose mode is not `new` (`event.mode !== 'new'`), and add one fixture.

**m2. F2 can attribute a resume when the original call has no recorded runtime ID.**
- `users` only counts dispatches with a runtime ID (`tools/workflow/audit-report.mjs:636-639`). If the original dispatch and its result both lack the ID but the resume's result carries it, the resume is the only user and gets `dispatch` attribution (`:649`). It then receives the whole row, including the original call's telemetry.
- Configured `kordrun:` resumes cannot reach this path (`NO_TARGET`). Non-`kordrun:` rows in configured tasks can. Their comparisons read "not applicable (no profile evidence)", but their observed values are still filled in.
- Fix: never mark a resume attributable, because a resume always continues an earlier run on the same row. Treat it as unknown even when it is the only dispatch with that ID.

**m3. Hook-sent values claim "not observed" where they are actually unknown.**
- With no runtime ID, `agent_call_observed` is `Boolean(runtimeId) && …`, which gives false (`:665`). `sent.models` and `sent.efforts` are `[]`, and the sent comparison reads "not observed".
- Under the stated rule (null is unknown, an empty list is joined-but-nothing-seen; `:288`, `plugin/docs/AUDIT.md:305`), those values should be null and "unknown".
- A resume's `sent` is likewise filled in as `[]`/`false` (`:662`), which follows from the protocol rather than from any observation.
- The tests pin the current wording (`tests/profile-report.test.mjs:314-315`), so this is a design choice. Either make these null/unknown or document the exception.

**m4. The F1 rule is not in the coordinator protocol.**
- It appears only in the contract §15 "Replacement identity" bullet (`docs/WORKFLOW_CONFIG_CONTRACT.md:356`) and in the roadmap (:58).
- `plugin/docs/AUDIT.md:52-53` (replacement rules) does not mention it.
- Nothing says the rule also applies to unconfigured tasks (`task-record.mjs:455` says so in a code comment).
- Fix: add one sentence to AUDIT.md.

### F1 checks
- **Rejected before anything is written:** `enforceRuntimeIdentity` runs before the record and the views are written (`task-record.mjs:662-664`), on the new event only. Replay never rejects on retired IDs (`:310-311`).
- **Retired IDs accumulate:** each replacement adds the previous ID (`:312-313`). Resumes and results keep the list. The new-event dispatch check covers older retired IDs (`:464`); the immediately previous one is still caught by the existing replay check at `:293`.
- **Corrected result and later resumes:** a result with the replacement's own ID is accepted. A resume must name that ID (`:292`), and a resume result naming a retired ID is rejected.
- **Historical records:** the stored pre-fix shape still reads, renders and reports. `dispatch-profile` still evaluates it.
- **No regression found:** `workerState` only gains a field (`:444`), and `evaluationInput` ignores it. The `enforceProfile` order is unchanged, and the follow-up reuse rules are untouched.

**On W-impl-a's stated limitations:**
- **Covers any dispatch's result:** agreed, and this is correct. A result for a `new` dispatch has no retired IDs to collide with. A resume result naming a retired ID is the same bug.
- **A result may repeat the current ID:** acceptable. For new events, `worker.runtime_id` can never become a retired ID, except through the m1 path. This exemption only lets pre-fix contaminated histories continue.
- **`dispatch-profile` ignores the list:** acceptable for new events. On a historically contaminated worker it would propose a resume to the old ID. Optionally, return `replacement-required` when `worker.runtime_id` is in the retired list.

### F2 checks
- **Sharing counts the whole task:** `users` is built from all dispatches (`audit-report.mjs:625,635-639`). Shared entries are listed when any sharer is in the export scope (`:706-707`).
- **Null and "unknown":** shared or unjoined dispatches get null observed values and `hook_configured` (`:658,668-672`). Markdown prints "unknown" (`:289,315,321`).
- **Requests counted once:** the shared table carries each row's count once (`:704-718`). Per-dispatch requests are null for shared rows. Test (d) checks the totals.
- **D-31:** sent values stay with the single non-resume caller, and become unknown when there are several callers (`:660-667`).
- **Distinct values:** configured, to-send, installed and hook-sent values are separate fields.
- **Gating:** `dispatch_shared_runtime` is written only alongside `dispatches` (`:791-794`). `--all` is excluded and CSV is untouched. `dispatchProfiles` has no other caller, so its new return shape is safe.
- **No timing:** nothing in the attribution uses timing, record order or lifecycle counts.

### Tests
- **F1 regressions** (`tests/profile-record.test.mjs:494-611`): they go through the runtime `record` after a real committed config change and `resume`. They check that records, `status.md` and the ledger are byte-identical after a rejection, that a corrected result works, that retired IDs accumulate, and that a rewritten historical record still reads.
- **F2 regressions** (`tests/profile-report.test.mjs:590-785`): cases (a) to (g) check the JSON fields and the Markdown rows and table.
- **Updated assertions were not weakened:** at `:284-296`, `:311-331`, `:333-353` and `:364-388`, each original rule is still exercised on an attributable single-dispatch case.

### Docs
`plugin/docs/AUDIT.md:296-311`, contract §15 (:355-356), `docs/USER_WORKFLOWS.md:172` and the roadmap (:58) match the code. None claims live observation, and the roadmap keeps "fixture tests only".

### Still open for the coordinator (request items not in this diff)
- the refreshed telemetry report with its coverage and limits;
- the numbered F001 outcome and audit records;
- the PR description update;
- the push, and Linux and Windows CI on the final head before the PR is marked ready.

### Not verified
- `toCsv` and `aggregateSaved` were not reread this round; I relied on the existing tests.
- The worker result files 026 to 029 and the evidence logs were not read; I worked from the code and tests.
- The full-check result for 5989fca3.
