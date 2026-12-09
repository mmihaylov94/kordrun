I added both D025 tests to `tests/verify-run.test.mjs`. The R1 test passes on this host, but the R3 test is skipped on Windows, so it has never run.

`node --test tests/verify-run.test.mjs` gives 24 tests, 22 pass, 0 fail, 2 skipped. `node --check` is clean. Both skips are environmental. One is the R3 test. The other is the existing shell-unavailable test (criterion 24), skipped because Git Bash is at its default location on this host.

- **R1: passes.** Run 1 is interrupted with `interrupt()` and left resumable. A call with other decisions abandons it and records run 2. I then spawn an unrelated sleeper process and rewrite run 1's `state.json` so `active.runner_pid` and `child_pid` point at the sleeper, simulating PID reuse. Two further calls with different inputs each exit 0 with status `recorded`, not `run-in-progress`. Both return `abandoned_runs: []`, and all commands execute each time. After both calls, the abandoned directory's `state.json` is byte-identical and the sleeper is still alive. Implementer B's code is in place and passes this.
- **R3: untested here.** It spawns the runtime with a `hang` control on the first command and sends SIGTERM once that command is running. It asserts exit code 143 with no signal, so the runtime's own handler ended it. After a 7 s wait it asserts the `grandchild-<id>` marker never appears, no second command started, and no `*verification.json` evidence was written. It carries a skip reason on win32: "POSIX signals: Windows ends a process on SIGTERM without running its handlers". Hosted Linux CI is its only runner.
- **R3 risk:** because the body has never executed, a runtime error in it would only show up on Linux CI. I checked by grep that `listTree`, `scratch`, `selectV2` and `control` are defined or imported.

I found no implementation defects and edited no implementation files, docs or audit indexes.

The tests are in `c:\Users\mmiha\Programming\kordrun\tests\verify-run.test.mjs`, just before the criterion 19 section.
