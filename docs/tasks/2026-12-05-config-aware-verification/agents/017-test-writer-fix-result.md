<!-- Coordinator note: actual final report of D017 (runtime af5bd8e22fce47edd), saved verbatim. -->

D017 tests are written and run. Everything passes except one ci-readiness test (AC11), which I believe fails because of a real inconsistency between the `verify check` and `ci-readiness` modules. I left that test red.

**The failing test**
- **Test:** AC11 in `tests/ci-readiness.test.mjs` ("an applicable review-only rule that has not been reviewed is pending").
- **Symptom:** after the m-1 change, `verify check` returns verdict `review-only` and exit 0 when nothing ran and every review-only rule is reviewed. `ci-readiness` (`tools/workflow/ci-readiness.mjs:464`) still treats any verdict other than `passed` as `unverified`, with reason `verification-review-only`.
- **Effect:** a docs-only or review-only task that passes `verify check` can never reach `ready` in CI readiness. A pending review-only rule gives `unverified` rather than `pending`.
- **Decision needed:** this contradicts the m-1 wording ("exit 0 only if current and every applicable review-only rule is reviewed"). The fix probably belongs in implementer B's code: accept `review-only` when `pending.review_only` is empty. Say which way it should go, because I did not want to guess.
- **My own fixture change:** the shared configured CI fixture used decisions with no commands, so five other tests hit the same problem. I switched that default to the `code` rule, so a command actually ran. Those five tests now pass.

**Tests added**

| Item | Where | Status |
|---|---|---|
| M-1 | End of the configured flow in `tests/verification.test.mjs`. A helper in `tests/verification-fixtures.mjs` forges a resolution recorded on the other platform. The test asserts the selection's `argv_sha256` and rendered line are for the current platform. Evidence for this platform is current and passed with no `platform-differs`. Evidence naming the other platform is stale with `platform-differs`. | passes |
| M-2, verification side | `tests/verification.test.mjs`. Evidence, manifest and decisions files in UTF-16LE, UTF-16BE and UTF-8 BOM are accepted. It also checks the evidence hash for UTF-16 and BOM files and the `decodeText` function, including refusal of invalid UTF-8. | passes |
| M-2, ci-readiness side | `tests/ci-readiness.test.mjs` with new helpers in `tests/ci-fixtures.mjs`. Every gh input and the bundle itself in UTF-16LE, UTF-16BE or UTF-8 BOM give `ready`. A wrapped PowerShell 5.1 stderr (`gh : gh: Branch not protected (HTTP 404)` with CRLF CategoryInfo lines, also in UTF-16LE) is recognised. Wrapped branch-not-found is blocked. Wrapped plain Not Found and 403 stay unverified. | passes |
| m-1 | `tests/verification.test.mjs`. Reviewed gives `review-only` and exit 0. Pending gives `review-only` and exit 1. An additional check that ran gives `passed`. A failed one gives `failed`. | passes |
| m-2 | `tests/verification.test.mjs`. Pure `leakPointers` checks with a fake `/tmp` and `/root`: `src/tmp/x`, `tests/tmpl` and `rootfs` are not leaks, and boundary-delimited uses are. The real home, temp and repository paths still leak. An end-to-end `verify select` accepts a reason containing those relative paths. | passes |
| m-3 | `tests/delivery-context.test.mjs` and `tests/ci-readiness.test.mjs`. A corrupt earlier `task.json` appears as unreadable with an "audit unreadable" gate that must be settled. The delivery output never echoes the repository root. | passes |
| m-4 | `tests/ci-readiness.test.mjs`. MERGED, CLOSED and lowercase `merged` are blocked `pr-not-open`. A missing state is unverified `pr-state-unknown`. The verbatim real sample (which is MERGED) is blocked. | passes |
| m-5 | `tests/verification.test.mjs`. The hook-isolation test now fails under `GITHUB_ACTIONS` when `module.registerHooks` is missing, and skips locally with a "not run" label. I added no test that simulates the missing function. | edited, not separately tested |
| m-6 | `tests/verification.test.mjs`. A missing file, a directory and a non-JSON file outside the repository all give exit 2 with `decisions.read`. The output contains no absolute form of those paths or of the repository root. | passes |
| m-7 | `tests/verification.test.mjs`, in the invalid-evidence matrix. Sequences `[2,1]` and a reversed result list are rejected as `evidence.results-sequence`. | passes |

**Results and timings**
- `tests/verification.test.mjs`: 38 of 38 pass in 146 s, with my own work running against other agents on the same machine. It measured 88 s on a quieter machine before these additions. The new steps cost roughly 15 to 20 s of that (M-2 about 8 s, M-1 about 7 s).
- `tests/ci-readiness.test.mjs` and `tests/delivery-context.test.mjs` together: 81 tests, 74 passed, 7 failed, in 203 s. That run predates my fixture fix. After it, I re-ran only the configured-task and Q-05 groups: 17 of 19 pass, with AC11 and the group that contains it still failing. The bootstrap group passed 41 of 41, including the m-3 and m-4 steps. `tests/delivery-context.test.mjs` passed in the first run.
- I did not run `npm run check`, `tests/plugin.test.mjs` or `tests/command-render.test.mjs`.
- The full local suite was already over 11 minutes before this round. Under load the new work plausibly adds 1 to 2 minutes to the hosted Windows job, so keep an eye on the 15-minute limit.

Files are in `c:\Users\mmiha\Programming\kordrun\tests\`:
- `verification.test.mjs`
- `verification-fixtures.mjs`
- `ci-readiness.test.mjs`
- `ci-fixtures.mjs`
- `delivery-context.test.mjs`
