# D025 result: test-writer (W-tests, resume of ad18b8663b6918fe0), hosted Linux CI repair

Outcome: completed. Edited only `tests/kordrun-permissions.test.mjs`; no product code.

- Helpers added after `withoutEnvKey`: `outputWithoutTarget(run)` (JSON of `run.result` with
  `details.permissions.target` deleted, or the raw output when no result was parsed, plus `run.err` and `run.stderr`),
  `assertNoValues(run, values, label)` (each value raw and JSON-escaped), `assertTargetIsSettings(run, world)` (pins
  the intended exposure: the target equals the settings file when details are present).
- The four `run.text.includes(...)` checks (repair 4 apply and remove loops; repair round 2 apply and remove) now use
  `assertNoValues` with `[world.settings, world.home, world.dir, SECRET, 'exploded']` and `assertTargetIsSettings`.
  The repair 4 remove loop previously checked only `world.settings`; it now checks all five.
- Unchanged: error code, pending wording, status/preview next lines, unchanged-bytes and restored-record assertions.
- The stricter check (now effective on Windows paths) found no path outside `details.permissions.target`.

Runs (agent as sole runner):

| Run | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| Windows, `node --test tests/kordrun-permissions.test.mjs` | 58 | 58 | 0 | 0 |
| WSL2, `mise exec node@22.23.5 -- node --test tests/kordrun-permissions.test.mjs` | 58 | 58 | 0 | 0 |

Coordinator self-review of the diff: matches the prompt; nothing weakened.
