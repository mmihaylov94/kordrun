# Evidence 022: second hosted CI run on pull request #12 (head 3f58339)

Run https://github.com/mmihaylov94/kordrun/actions/runs/48007474699, workflow "Kordrun tooling CI", Node 22. The head
3f58339 contains the teardown fix from D043 (tests/kordrun-fixtures.mjs).

| Job | Result | Tests | Passed | Failed | Duration |
| --- | --- | --- | --- | --- | --- |
| Workflow tooling checks (Linux) | success | 1510 | 1482 | 0 | 3 min 13 s |
| Workflow tooling checks (Windows) | success | 1529 | 1501 | 0 | 12 min 25 s (timeout 15 min) |

The tests not counted as passed were skipped (platform-specific tests such as MA1's Windows-only folder lock on Linux).

Both jobs printed the same release line:

```
Kordrun release: version=0.3.0-dev.0.rf487f1bda759 release_hash=f487f1bda759873a3164f7bc253b93a57f1f30c9484111d5ed9f6b744bce4435 plugin_source_hash=d119f8039a12acc77209e3318d88f5069cf0436d9dbf056fdccbe401f312a956 tarball_sha256=ee52390b49f1206475cfbe692185eef8d7ad3e30f0ac224d2fa146d17058c217
```

- **Did the new cleanup fallback run?** The fallback's warning ("kordrun fixtures: could not remove …",
  tests/kordrun-fixtures.mjs:798) does not appear in either job log. So either the busy folder did not happen in this run,
  or the bounded wait and retries cleared it without needing the fallback. This run does not show which of the two
  happened.
- The only log lines that mention EBUSY are the names of two existing tests that simulate it (F001 and MA1).
- **MA5:** the Windows duration of 12 min 25 s is within the 15-minute timeout, with about 2.5 minutes to spare.
  That is about the same as run 1 (evidence 021).

3f58339 is not the final head. The audit closure commit that follows changes the roadmap sentence corrected after D044,
so its release differs again (evidence 023).
