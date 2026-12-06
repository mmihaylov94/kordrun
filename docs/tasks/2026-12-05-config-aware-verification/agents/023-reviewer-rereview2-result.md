<!-- Coordinator note: actual final report of D023 (runtime aef8e03c2e36eda2b), copied from the
task notification; no change. -->

No blocker or major remains. The gate can close once the round-2 full check passes, and the hosted Windows job should be watched against its 15-minute limit before the PR is marked ready. I reviewed by reading files only; I have no shell, so I ran nothing and could not diff against the D020 snapshot.

## R-1 and r-1 to r-6: all fixed
- **R-1:** `AGENTS.md:50-51` now lists only model profiles, user-instruction overrides, machine-local inputs, validator profiles and the legacy start-task CLI as not migrated. That matches `CLAUDE.md`, the README and `UNMIGRATED`.
- **r-1:** `plugin/skills/test/SKILL.md:40-43` now says the local gate clears with verdict passed, or review-only with every applicable review-only rule reviewed. This agrees with the CI skill and contract §15.
- **r-2:** reuse now requires the same platform, as `evidence.reuse-mismatch` at `/reuse/platform` (`verification.mjs:487`). The test writer reports a test for it.
- **r-3:** a preceding `/` no longer suppresses a leak match (`verification.mjs:231`), so `file:///home/…` and `file:///tmp/…` are caught. The test writer reports `file:///src/tmp/x`, `file:///tmpl/x` and `file:///rootfs/x` stay clean.
- **r-4:** `VALIDATION_CASES.md:361` now maps G-03, V-06, T-09, C-11 (selection part) and C-12 (selection part). G-03 is no longer in the deferral table (`:374-375`).
- **r-5:** the comment at `plugin-runtime.mjs:316-320` now describes the unreadable-entry behaviour correctly.
- **r-6:** `plugin/skills/ci/SKILL.md:18` now says `$?` in Bash and `$LASTEXITCODE` in PowerShell 7.

The surrounding code (`selectionBasis`, the verdict and exit code, the K-6 handling in `ci-readiness`) is unchanged from what I accepted in D020.

## K-7 test rework
**Cache safety (`tests/verification-fixtures.mjs:318-399`).**
- The cache is cleared by `p.run` resume/record/start/bind/report, `commitConfig`, `commitAll`, writing `kordrun.config.json` through `p.write`, and any git call that can change the repository. `forgeOtherPlatformResolution` also clears it (`:308`).
- A configuration that throws a precondition is never stored, because the Map is only filled on success.
- Staleness from content, the head, remotes and earlier tasks' open items is read live on every call.
- The cache can only produce a false pass if a test expects the pre-change result and the change bypasses the wrappers. I found no such test:
  - **Unresolved configuration change, then resume:** the changed state is returned, not thrown, so it is cached. If the cache were not cleared after resume, these tests would fail rather than pass. They pass, so `p.ok(['resume', …])` clears it (`delivery-context.test.mjs:259-270`, `ci-readiness.test.mjs:721-733`).
  - **Uncommitted configuration:** these edit the file with `writeFileSync`, which the cache does not see. They are still correct: the cache is empty at that point, and a stale cache would make them fail (`verification.test.mjs:277-281`, `delivery-context.test.mjs:273-287`).
  - **Drift:** the GitHub-required set varies through the bundle (not cached), and the declared set varies through a new project per `configuredEnv` (`ci-readiness.test.mjs:622-658`, `:736-748`).
  - **Wrong branch and local head:** they change the checkout through `p.git` and `commitAll`, which clear the cache.
- I could not diff the tests, so I can't independently confirm that no assertion was weakened. In the staleness, F7, drift, Q-05 and m-4 steps I read, the expected decisions and codes are the same as before.

**CLI coverage per command:**

| Command | Exit 0 | Exit 1 | Exit 2 | Exit 3 |
| --- | --- | --- | --- | --- |
| `verify` (`verification.test.mjs`) | `:552-558` | `:563` | `:570`, `:254-258`, `:375` | `:571` (task-invalid), `:766` (installed config-invalid) |
| `ci-readiness` (`ci-readiness.test.mjs`) | `:416-431` | `:416-431` | `:416-431`, `:396-401` | `:416-431` (head-unavailable), `:758-763` (config-not-adopted) |
| `delivery-context` | installed artifact (`verification.test.mjs:739-748`) | installed artifact (same lines) | `delivery-context.test.mjs:410-411` | only asserted as non-zero (`delivery-context.test.mjs:412-413`) |

- **AC14:** the installed, relocated artifact still runs only as a CLI (`verification.test.mjs:725-760`).

## Minors for the outcome report's limitations
1. The in-process cache does not see direct file edits (`writeFileSync` to the configuration, `task.json` or records). Today's tests are safe, but any future test that edits those files directly must call `invalidate(p)`.
2. The decision tables now run in process, so they skip the runtime's own wiring in `plugin-runtime.mjs` `consumer()`: the dependency object, the manifest exclude fallback and the root scrubbing. Only the retained CLI cases exercise that wiring.
3. `delivery-context`'s exit 3 through the CLI is asserted only as non-zero. The shared exit-3 mapping is asserted exactly through `verify` and `ci-readiness`.
4. Carried forward:
   - Hosted PowerShell 7 and Linux bash probes still have to confirm U-1.
   - The round-1 full check took 16m25s locally, so the hosted Windows time is still unknown.
   - Command results are runner-reported.
   - Workflows are not discovered from YAML, and `integration_id` is recorded but not enforced.
   - m-8 was rejected: protected branches compare exactly.
