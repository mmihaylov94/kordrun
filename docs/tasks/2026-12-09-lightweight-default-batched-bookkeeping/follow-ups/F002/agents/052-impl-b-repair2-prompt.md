# D052, W-impl-b (resume): F002 repair round 2 (last)

Closure D051 (`follow-ups/F002/agents/051-reviewer-closure-result.md`): the publication poll on EPERM/EACCES/EBUSY
(`tools/workflow/verify-run.mjs:~396`) has no bound. Fix:
- Poll these codes only on win32 (inject the platform through deps or a parameter so tests can exercise it) and only
  while the busy errors have lasted less than `LOCK_WAIT_MS` (track the time of the first busy error; reset it once
  creation gets past that error). After that, rethrow the original error: the claim stays with the owner's PID, so after
  the owner exits a retry resumes and publishes with nothing re-executed.
- Test in `tests/verify-run.test.mjs`: persistent injected EPERM with a small wait limit (inject it the same way the
  existing tests shorten waits, if any; otherwise add a deps override) asserts the call fails, the evidence is not
  written, and a following call with a working `createTaskFile` resumes, executes nothing and publishes. Also add the
  admission nit: an injected EPERM at admission still fails before any command runs.
- Correct `plugin/docs/WORKFLOW.md:~291-292` (and the matching sentence in `docs/USER_WORKFLOWS.md` if any) so the wording
  matches: polling only on Windows, bounded, then an error with recovery by retry.

Ownership: `tools/workflow/verify-run.mjs`, `tests/verify-run.test.mjs`, `plugin/docs/WORKFLOW.md`,
`docs/USER_WORKFLOWS.md`, `plugin/docs/AUDIT.md` (only if it describes this polling). Run only the F002 tests
(`--test-name-pattern="F002"` on both test files). No commit, no audit edits. Return: changes and test results.
