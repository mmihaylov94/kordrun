<!-- Coordinator note: Final report from W-tests for D033, as returned. -->

The three fixes are in `scripts/acceptance/step7-tarball.mjs`, and `node --check` passes. I did not run the script, so none of this is verified against a real service. Only that file changed.

1. **`check` before `init`:** I added a `checkLocation` constant that is `['--install-dir', dirs.install]` in windows-service mode and `['--no-collector']` in portable mode. It is now appended to four calls: `check-sha256` (both the good and wrong-sha256 calls), `check-t4`, and the legacy-plugin `check`. The `check-t2` call runs after `init` against the installed home, so I left it alone.
2. **HTTP helpers:** the script no longer uses the fixtures' `getHealth` or `postLogs`. It has local helpers built on `node:http`, with `agent: false`, `Connection: close`, a 5 s timeout and no retries.
   - `getHealth(port)` returns the parsed health object for a 200 response and null for anything else.
   - `postLogs(port, payload)` returns the HTTP status. On failure it throws `POST /v1/logs failed: <code> <message>`, with the error code in the message.
   - Every `fixtures.getHealth(` and `fixtures.postLogs(` call in the script now uses the local versions. The fixtures import stays for the other helpers.
3. **Collector log tail:** in the `finally` block, before the cleanup check and before the temp folder is deleted, windows-service mode reads `<dirs.data>/collector/collector.log`. It takes the last 60 non-empty lines, redacts them, and stores them as `evidence.meta.collector_log_tail`. If the file can't be read, the value is `['unavailable: <code>']`.

The results `.md` file will show the tail as one JSON line, because meta values that aren't strings are written with `JSON.stringify`.

I made no commits.
