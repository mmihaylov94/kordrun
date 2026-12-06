<!-- Coordinator note: actual final report of D033 (runtime ae844ca2aa2ba39d5), copied from the
task notification; HTML entities in the notification (&lt; &gt;) restored to < and >; no other change. -->

Repair round 1 for m-1 and m-2 is done in `tools/workflow/ci-readiness.mjs` and `plugin/skills/ci/SKILL.md`. `node --check` passes and every inline case gives the expected result; tests are untouched and not run.

**m-1: non-applicable workflows**
- **Note now required:** an inventory workflow with `applicable: false` must have a non-empty `note`. Otherwise the bundle is invalid: code `bundle-inventory` at `/workflow_inventory/workflows/<i>/note`, exit 2.
- **New output list:** I chose a separate field, `inventory.other_runs`. `matched_runs` is unchanged and still lists applicable workflows only. Each `other_runs` entry is `{workflow, file, disposition, note, id, status, conclusion, url}`:
  - `disposition: 'not-applicable'` with `file` and `note` taken from the inventory entry, or
  - `disposition: 'uninventoried'` with `file: null` and `note: null`, when the run's workflow name matches no inventory entry.
- **No gating:** these runs add no reasons. Their checks still appear in `checks[]` by name through the rollup, and declared and required checks stay enforced by name as before.

**m-2: provider mismatch**
- **Message:** the `check-provider-mismatch` message now starts `no run from provider <P> on the head` and adds `; same-name results from other or unattributed providers do not satisfy it`. The code and the `unverified` effect are unchanged.
- **New count:** `checks[].providers` is now `{required_ids, matched, other, unattributed}`. `unattributed` counts same-name rollup CheckRuns beyond the number of same-name runs that `check_runs` attributes to an app. When `check_runs` is unreadable or not observed, every same-name rollup CheckRun counts. `other` still counts other-app check runs plus same-name non-CheckRun rollup entries.

**Skill:** step 2 now says an `applicable: false` workflow needs a note explaining why it does not apply. It also says runs of such or uninventoried workflows are only listed, under `inventory.other_runs`.

**Inline results** (`.kordrun/f001/cases.mjs`):
- A non-applicable workflow without a note is exit 2, `bundle-inventory`.
- A non-applicable skipped `Docs` run and an uninventoried failing `CodeQL` run are both listed, and the decision is still `ready`. `CodeQL` has no checks in the rollup in this case.
- Empty `check_runs` with same-name rollup CheckRuns gives `providers {matched:0, other:0, unattributed:1}` and the reworded message.
- One other-app run attributed by `check_runs` gives `{matched:0, other:1, unattributed:0}`.
- The 20 earlier cases still pass, and F1a, F1b and all three F2 repro cases are still non-ready.
