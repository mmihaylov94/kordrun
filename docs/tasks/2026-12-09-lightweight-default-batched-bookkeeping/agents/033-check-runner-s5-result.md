# D033 result: check runner, scoped check on snapshot 5

Status: completed. Verbatim final report returned by runtime a39ceb39605385e8d. Telemetry from the task notification:
52204 subagent tokens, 7 tool uses, 99950 ms.

---

The scoped check on snapshot 5 is not clean. `npm run validate` passed, but the four-file `node --test` command failed one test, and it is a test setup issue rather than a code defect. I changed no files and ran each command once, as instructed.

**Fingerprint.** It was `20e82f5358290460d599dcff55f497db4e0da73675b8f0ad96bac2e2c94b323d` before the run and the same after it, so no content changed.

**Environment.** Windows 11, Node v26.13.1, Git Bash, run from `c:\Users\mmiha\Programming\kordrun`.

**1. `npm run validate`.** Exit 0, with the message "Workflow definitions and required files are valid." The log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\s5-validate.log`.

**2. `node --test tests/ci-inventory.test.mjs tests/package.test.mjs tests/plugin.test.mjs tests/plugin-install.test.mjs`.** Exit 1. The log is `C:\Users\mmiha\AppData\Local\Temp\claude\s\130036855141\scratchpad\s5-tests.log`.
- Counts: tests 115, pass 107, fail 1, cancelled 0, skipped 7, todo 0, duration about 77 s.
- The one failure is `private archive installs offline without activating hooks or including audit data` at `tests\package.test.mjs:11`. It stops at its first line, `assert.ok(process.env.npm_execpath, 'Run package tests through npm test')`, with `ERR_ASSERTION`.
- That test refuses to run unless it is launched through npm, which sets `npm_execpath`. Invoking it with bare `node --test`, as the prompt specified, can never satisfy it. The failure says nothing about the 30-minute timeout change, and the test's own packaging checks never ran.
- Because the workflow file is in the release package list, that test is the one that would check the package hash change. It is unexercised.
- Skips are all environmental. Four are POSIX claim logic only (Windows has the single rename). Two are POSIX rename semantics (the Windows case is R1-c). One is permission bits not blocking reads on Windows.

The other 107 tests in those four files passed, including all of `ci-inventory.test.mjs`, `plugin.test.mjs` and `plugin-install.test.mjs`.

I did not rerun anything. To cover the package test, run it through npm, for example `npm test -- tests/package.test.mjs`, or accept that the next full `npm run check` covers it. Say if you want me to do that.

---

Coordinator disposition: the failure is a defect in the coordinator's D033 prompt (bare `node --test` for a test that
requires npm), not in the snapshot. D035 runs `npm run test:package` once on the same snapshot.
