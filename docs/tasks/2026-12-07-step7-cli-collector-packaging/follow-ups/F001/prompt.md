/kordrun:follow-up docs/tasks/2026-12-07-step7-cli-collector-packaging

Fix the collector data-loss issue on PR #12. Stay on the existing step 7 branch and append to the existing task audit.

I reproduced this with the exact PR tarball on head `4796461`, using temporary directories and a simulated Windows scheduler. `kordrun init --install-dir` succeeded with an unrelated file already in the directory. `kordrun remove` also succeeded, deleting both that file and another unrelated file added after setup. The entry points are `collectorPreflight` in `tools/cli/lifecycle.mjs` and `uninstallCollector` in `tools/workflow/collector.mjs`.

- Make `kordrun check` and first-time `init` refuse a non-empty collector directory that Kordrun does not own. Refuse before changing files, settings, or scheduled tasks. Keep interrupted setup recoverable.
- On `remove`, delete only verified Kordrun-owned collector files and remove the install directory only if it is empty afterward. Preserve unrelated files even if they were added after setup. Keep audit data, registrations, and unrelated settings intact.
- Add regression tests through the packaged CLI for both cases. Verify that `check` and `init` refuse a pre-existing directory with unrelated files and leave it untouched. Verify that removal after a successful managed install preserves an unrelated file and subdirectory added afterward while removing the managed collector. Use temporary directories and a simulated scheduler.
- Run the focused packaging and lifecycle tests. Append the reproduction, fix, and verification to the step 7 audit. Refresh the PR description and report the new tarball identity.

Commit and push to the existing PR #12 branch. Wait for both required Linux and Windows CI checks to pass on the final head. Report the head SHA and CI links, then leave the PR open for review.
