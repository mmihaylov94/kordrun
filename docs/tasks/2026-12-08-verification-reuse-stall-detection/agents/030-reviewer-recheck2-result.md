# D030 result (W-reviewer, re-review of repair round 2, completed; gate pending S3 result)

Exact final report copied from the completion notification. Reported usage: 16 tool uses, 105495 ms, 343122 subagent
tokens.

---

N1 and N2 are both closed. The repair-round-2 fixture changes don't weaken coverage, and I found no regression in the code they touched. The gate still waits on the S3 full `npm run check` result. I ran nothing; this is from reading the S3 code, tests and docs.

## N1: `device: null` skipping the shared-path rules — closed

- **Code:** `tools/workflow/device-scope.mjs:183-195`. When shared paths are declared, a null section is now checked like scope `none`, with pointer `/device` and status `null`:
  - a change since the prior that touches a shared path is refused with `device.expansion-required`;
  - with no prior at all, it is refused with `device.expansion-unverifiable`;
  - with no shared paths declared, null stays `not-applicable` as before.
- **Review never overrides an observed change:** `device-scope.mjs:229-235`. The review only suppresses `device.expansion-unverifiable` on `none`/`targeted`; `device.expansion-required` is checked first and still fires.
- **Shape:** `device-scope.mjs:40-48` accepts `baseline_review` when absent, null, or exactly `{reviewer, rationale}` with non-blank text up to 200 and 2000 characters.
- **No other caller:** `verification.mjs` already runs `checkDevice` for every v2 evidence, null sections included, and it is the only caller.
- **End-to-end tests:** `tests/verification-dayflow-shape.test.mjs`:
  - `:98-109`: a first round recorded as a reviewed `none` passes, and the same evidence with `device: null` is refused with `expansion-unverifiable`.
  - `:216-219`: the N1 scenario (shared-path edit, `--prior`, template default `device: null`) is refused at `/device` with `expansion-required`.

## N2: device-rule docs — closed

`docs/USER_WORKFLOWS.md:706-732` now:
- names `device.targeted-needs-case` and `device.scope-needs-case` separately;
- says the baseline must be a reused case from inspectable version 2 evidence;
- is headed "include the following (the full list is in `tools/workflow/device-scope.mjs`)" and lists the codes it was missing;
- describes the null-section rule and `baseline_review`.

The same rule appears in `plugin/docs/AUDIT.md:294-298` and `plugin/skills/test/SKILL.md:50`, and all three match the code.

## Fixture changes

- **`routeConfig` no longer declares shared paths** (`tests/verification-v2-fixtures.mjs:90-97`). `tests/verification-route.test.mjs` has no `expansion-required`, `shared_paths` or `shared/` assertion, so nothing there depended on them. The device rules stay covered:
  - pure tests in `tests/device-scope.test.mjs`, whose default helper passes shared paths (`:27`);
  - the CLI test on `sharedPathsConfig()` (`:532`);
  - the Dayflow-shaped flow, which still declares shared paths.
- **The ci-readiness C9 block** never declared shared paths and is unchanged.
- **The loose empty-text assertion** (`tests/device-scope.test.mjs:258-262`, accepting either `device.shape` or `device.expansion-unverifiable`) is a nit, not a weakening.
  - The code is deterministic here. Blank text fails the text check at `device-scope.mjs:46`, and shape errors return before any other rule (`:182`), so the result is always `device.shape`.
  - The assertion still fails if blank text were ever accepted as a review, because then neither code appears.
  - Suggest pinning it to `device.shape`.

## Regressions

None found in the touched paths. The non-null rules and status logic are unchanged apart from the null branch and the review condition. The extra `baseline_review` key is optional, so existing device sections still pass the shape check.

One intended consequence should be clear to users. In a project that declares shared paths, an earlier evidence file with `device: null` and no prior now fails inspection, so it can't be used as `--prior` or as a reused-case source. The user guide covers this with "write a device section" (`docs/USER_WORKFLOWS.md:708`).

## AC-13 (decision C13)

I can't verify the intermittent classification by reading. The S1 failure (collector stopped, `cli-differs-from-active`) and the S2 failure (collector-started) are different failure modes. That fits a timing-dependent test better than a deterministic regression from this diff. The gate decision should rest on the S3 run and the cited FU-2 evidence.

## New findings

None beyond the nit above.
