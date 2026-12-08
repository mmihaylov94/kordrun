# D025 prompt: test-writer (W-tests, resume), hosted Linux CI failure in the "no path" assertions

Hosted CI on PR #13 head c771e4b: Windows passed, Linux failed 3 tests in `tests/kordrun-permissions.test.mjs`:
"repair 4: a non-Kordrun error before the settings rename …" and both "repair round 2: <seam> failure plus a failing
record restore …" tests. Each failed at a "no <settings path>" assertion (`run.text.includes(world.settings)`).
Reproduced in WSL (Node 22.23.5).

Coordinator diagnosis (debug copy, since deleted): the only output line holding the path is the JSON detail
`"target": "<settings path>"` (`result.details.permissions.target`), which every permissions command shows by design.
The refusal message and the `next` lines hold no path. On Windows the check passed only because JSON output escapes
backslashes (`C:\\…`), so `run.text.includes('C:\…')` is always false there: the assertion was not checking anything
on Windows. This is a test defect, not a product leak. Do not change product code.

Fix, in `tests/kordrun-permissions.test.mjs` only (assertions at about lines 957, 971, 1139 and 1155; locate by text):

1. Add one helper that returns the run's output with the intended target field left out, for example the
   `JSON.stringify` of `run.result` with `details.permissions.target` deleted, joined with any non-JSON output and
   stderr the runner captured (`run.err`, `run.stderr` when present). Keep it small.
2. Add a helper that tests a forbidden value in both forms: the raw string and its JSON-escaped form
   (`JSON.stringify(value).slice(1, -1)`), so the check works on Windows paths too.
3. Use both in the four places, for every forbidden value already listed (`world.settings`, `world.home`, `world.dir`,
   `SECRET`, `'exploded'`). Also assert, once per test, that `details.permissions.target` equals `world.settings`
   when details are present, so the intended exposure is pinned rather than hidden.
4. Do not weaken anything else: the error code, pending wording, status/preview next lines and unchanged-bytes
   assertions stay as they are.

You are the designated sole runner for these checks on this content. Run:
- Windows: `node --test tests/kordrun-permissions.test.mjs` (all tests; report counts).
- WSL: `wsl.exe -e bash -lc 'cd /mnt/c/Users/mmiha/Programming/kordrun && mise exec node@22.23.5 -- node --test tests/kordrun-permissions.test.mjs'`
  (the default WSL node is broken; use that exact `mise exec`). Report counts.
If the stricter Windows check now finds a path anywhere other than `details.permissions.target`, stop and report the
exact field; do not loosen the check to pass.

Report: the diff summary, both run results (tests, pass, fail, skipped) and any finding.
