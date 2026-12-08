# Decision 009: acceptance harness fixes after the first run

The first acceptance run (evidence/010-acceptance-attempt1.md) found no product defect. All five failures are in the
opt-in acceptance script, `scripts/acceptance/step7-tarball.mjs`. That script is not packaged (`files` lists only
`scripts/*.mjs`), so changing it does not change any release_hash, and it is not part of `npm test`.

Fixing it is not a product repair round. No product or unit test code changes. The owner of the script, W-tests (D011),
makes these changes; the coordinator runs the acceptance again on the same tarballs.

1. `check` before `init`: pass `--install-dir <dirs.install>` in windows-service mode and `--no-collector` in portable mode
   (Linux `check` without it is exit 7 by design).
2. HTTP to the test collector: the acceptance script uses its own helpers with a fresh connection per request
   (`node:http` with `agent: false`, `Connection: close`) for `/health` and `/v1/logs`, instead of the shared fixtures'
   `fetch`, so no pooled socket is reused across checks. A collector that is down still fails at once with
   `ECONNREFUSED`; nothing is retried.
3. Record the collector log of the run in the results (tail, redacted), so every real-service result can be compared
   with the collector's own start and stop lines.

Reported as open: the exact trigger of the first reset was not isolated. An OTLP client that keeps connections open
could see the same reset; Claude Code's exporter behaviour on a reset was not tested.

Addendum (second Windows run, after D033): 30 checks passed and only `check-t4` failed. With the guard fixed, `check` of T4
before `init` exits 0 because no audit store exists yet: `storeInfo` returns layout null when `layout.json` is absent, and
`checkCompatibility` refuses an audit layout only when the store has one (tools/cli/compat.mjs:62). That is the intended
behaviour: there is no store to be incompatible with. The check is in the wrong place in the script. W-tests moves it after
the store exists (after project registration in both modes), asserts that `layout.json` exists first, and keeps the
"before npm install of T4" and "kordrun version unchanged" assertions.
