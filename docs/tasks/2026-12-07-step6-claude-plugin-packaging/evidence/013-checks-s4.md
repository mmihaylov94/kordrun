# Full checks on snapshot S4, the final content (runner: coordinator)

Snapshot S4: evidence/012-content-s4.json, fingerprint f48971b2b77d7f3923206aba627ccc397de8cefcce0c3835f19c3a317c91a543.
Compared with the freeze commit d623011, the only changes outside this task audit are `docs/USER_WORKFLOWS.md` and
`docs/WORKFLOW_PLATFORM_ROADMAP.md`.

| Host | Environment | Command | Result |
| --- | --- | --- | --- |
| Windows 11, working tree, run 1 | Node v26.13.1, Git Bash, CLAUDE_CONFIG_DIR unset; overlapped two WSL check runs | `npm run check` | exit 1; validate passed; 1335 tests, 1295 passed, **1 failed**, 0 cancelled, 39 skipped; 1281 s. The failure: `tests/package.test.mjs:11` "private archive installs offline…", where `spawnSync … ETIMEDOUT` hit the test's 60 s limit on `npm pack`. |
| Windows 11, package test alone | same | `npm exec --offline -- node --test tests/package.test.mjs` | exit 0; 1 test, 1 passed; 10.7 s |
| Windows 11, working tree, run 2 (nothing running alongside) | same | `npm run check` | exit 0; 1335 tests, 1296 passed, 0 failed, 0 cancelled, 39 skipped; 1072 s; fingerprint f48971b2… before and after |
| WSL2 Ubuntu, non-root; fresh clone of d623011 with the 2 changed docs copied in (same content; fingerprint f48971b2…) | Node v22.23.5 (mise), CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; 1316 tests, 1279 passed, 0 failed, 0 cancelled, 37 skipped; 301 s (a first run, also exit 0 in 311 s, lost its counts to a filter mistake and was repeated) |

Run 1's failure is treated as load-related. The same test passes on its own in 10.7 s, and run 2 of the full suite
passed on unchanged content. It is not hidden: hosted Windows runs this test too, under its own timing (row 14).
Local Windows durations are longer than the earlier hosted Windows job (10.5 min against a 15 min timeout); the hosted
duration is checked in the pull request.

Logs stayed in the ignored scratch directory; these lines are copied from them.
