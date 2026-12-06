## F002 review (W-reviewer, snapshot a2c97228…, read-only)

**Verdict:** G1 is fixed correctly and matches the request, the plan and D-42 to D-46. I found no blocker or major issue and two minor ones. The gate stays open until you send the actual full `npm run check` result for a2c97228. I did not run any checks.

### Minor findings

**f1. Test (b), second case, is looser than D-45.**
- `tests/profile-report.test.mjs:967` accepts `[0, null].includes(item.lifecycle_activations)`.
- The code always returns null when there is no evidence (`tools/workflow/audit-report.mjs:657-660`), and D-45 and the plan say null.
- Fix: `assert.equal(item.lifecycle_activations, null)`.

**f2. The case (d) limitation, and preserved sessions in follow-up windows.**
- **Case (d)** is shared because of the recorded resume, whatever the activation count. Its `activations` 2 assertions (:1025, :1029) still prove that activations are counted task-wide, because the windowed row shows 1 (:1022).
- **Why the untested path is low-risk:** the path not covered is "a window hides an earlier activation of an otherwise attributable new dispatch". With record-before-call, a `new` or `replacement` dispatch recorded in the round starts a runtime that cannot have activations before the round. So that path is practically unreachable, and I accept the limitation.
- **Preserved sessions:** I agree with W-impl-b's stated limitation.
  - In task exports, the snapshot rows keep preserved sessions together with their `activations`, so `max(raw, rows)` covers them.
  - In follow-up exports the rows are windowed. An activation that is outside the window and has no local raw events (another clone or machine, or a continuation after the round finished) cannot be seen. That case falls in the wrong direction: the dispatch would stay attributable. It is narrow.
  - `plugin/docs/AUDIT.md:317-319` does not state this. Name it in AUDIT.md or in the F002 outcome.
- **Optional:** a direct `dispatchProfiles` unit test for a single `new` dispatch, with two starts in `lifecycleEvents` and windowed rows showing one, would pin the `max(raw, rows)` behaviour.

### Checks against the request
1. **The rule.**
   - `activations > 1` makes the runtime `shared_runtime` even with a single dispatch (`audit-report.mjs:674`).
   - Observed values, request count, `hook_configured` and the observed comparisons are null or unknown (:683, :695-699, :706-707).
   - The shared entry is emitted for this case too (:741, :744).
   - No dispatch is manufactured; test (a) checks this at :920.
   - Nothing is split by timing.
2. **D-44.** `sentKnown` depends only on the dispatch records (:687-688), so the original Agent call's sent values stay with the new dispatch. Test (a) checks this at :916-917.
3. **Follow-up windows.** Activations come from `sources.events` and `sources.bindings` (:824-826). Requests and observed values come from the windowed rows, counted once in the shared entry (:745-748). Test (d) checks the window counts.
4. **Activation counting.**
   - Starts are de-duplicated by `event_id`, and a start without one is counted separately (:652-656). Rows' `activations` are summed per agent ID, and the larger of the two counts wins (:659). No evidence gives null and the D-45 note (:719).
   - **Your duplicate-delivery concern:** I agree it is conservative. A SubagentStart delivered twice and given a new random `event_id` makes the runtime shared, so its values become unknown rather than wrongly attributed. The row-level count already counts every start, duplicates included (:104-106), so the two sources agree.
   - The cost: duplicated hook delivery (for example legacy plus plugin hooks) hides telemetry that a single activation would have kept. That is acceptable.
5. **No regression.**
   - The only change to attribution is the added `|| activations > 1`. Resumes, several dispatches, `not_joined` and D-31 are unchanged, and the F001 tests still pass in the scoped run.
   - `task-record.mjs` is untouched (D-46).
   - CSV only uses the existing row `activations` column (:147 header unchanged). `--all` is still excluded, `--saved` is unchanged, and the section still appears only when profile evidence exists.
6. **Tests (a)–(e)** go through the normal report path, JSON and Markdown.
   - The reproduction showed the 9 F002 tests failing before the fix.
   - (a) shows the count of 2 and the requests once in the table (:925-936).
   - (b) keeps the single-activation coverage.
   - (c) keeps resumes, with and without a continuation.
   - (e) shows per-dispatch plus shared counts equal the row total (:1053-1058).
7. **Docs** match the code and make no live claim: `plugin/docs/AUDIT.md:315-320`, contract §15 (:355), `docs/USER_WORKFLOWS.md:172` and the roadmap (:58). One nuance: AUDIT.md:314 says a runtime ID with no observed row is `not_joined`. The code ranks shared first, but the "also `shared_runtime`" wording at :316 covers that.

### Not verified
- The 037 and 038 result files and the evidence logs; I worked from the code and tests.
- The full check on a2c97228.

The remaining delivery steps are outside this gate: the outcome, the telemetry report refresh, the PR body, the push without force, the Linux and Windows CI checks on the final head, and the head recheck before ready.
