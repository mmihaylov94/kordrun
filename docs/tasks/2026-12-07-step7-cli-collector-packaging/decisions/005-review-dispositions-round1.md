# Decision 005: review dispositions, repair round 1 (coordinator)

Review: agents/015-reviewer-resume-result.md (W-reviewer, D013 partial, D015 resumed) on S1 (096eac8). These are
coordinator decisions. Repair round 1 of at most 2. The S1 `npm run check` results are joined before the repair
dispatch; any failure there is added to this round.

| Finding | Disposition | Owner | Required change |
| --- | --- | --- | --- |
| MA1 collector left stopped/disabled with "nothing changed" | Accepted | I2 | No step after the stop may escape without either a restore or a kept marker + pending record: write the marker before cleanup, wrap all post-stop steps in the restore path; in `lifecycle`, a thrown `installCollector` keeps the pending record and returns `restore-failed` (exit 6, `next: kordrun recover`) unless a restore verified the previous collector healthy. Same for `initForward`. Fault test for the window (test writer). |
| MA2 `remove` can recursively delete home/data/Claude directory | Accepted | I2 | Init preflight refuses `collector-location-overlap` when the install directory equals, contains or lies inside the home, the data directory or the Claude directory (and the data directory inside the home stays allowed). `uninstallCollector` refuses the recursive delete when a `layout.json`/data directory, the home's `installation.json` or the Claude directory lies inside the install directory. Fixture tests. |
| MA3 `check` ignores plugin and collector | Accepted | I2 (lifecycle), I1 (compat input if needed) | `check` runs the read-only part of `switchPreflight` (state present) or the `initPreflight` plugin/collector inspection (no state) against the candidate manifest, including the hook check; refusals as in update/init. Fixture + acceptance case: schema 1 plugin refused by `check` before `npm install`. |
| MA4 `status` false version-mismatch note for pre-F-05 installs | Accepted | I2 | Compare only versions with the `1.1.0+` base; `1.0.0+` gives `app_changed: null` and a "predates F-05; not checked" note. `collector.test` case. |
| MA5 CI duration risk | Accepted | Test writer | Measure per-file durations from the S1 Windows run; share release builds across test files with a cache keyed by the source fingerprint (in the OS temp directory, never the checkout) and keep the hosted job within its 15-minute timeout with margin. Hosted durations are recorded from the PR. |
| m1 unbound manifest fields | Accepted | I1 | Bind `{compat, collector_version}` into `release_hash` with a synthetic source-map entry (release-pack, verifyPackage, checkTarball); `checkTarball` recomputes the collector version from the tarball entries; add `check --release-hash H`. |
| m2 init exit contract, reason labels | Accepted | I2 | `init` exits 1 only when nothing changed; a collector failure after the plugin was installed records the state, exits 4 with `next: kordrun init`; thrown errors use `collector-install-failed`/`collector-switch-failed`, not `collector-stop-failed`. |
| m3 absolute paths in messages | Accepted | I2 | Redact every refusal and warning message in the output step (not `next`); `project` output uses labels. |
| m4 update/rollback preflight gaps | Accepted | I2 | Add the hook mismatch, legacy task and git-checkout checks to `switchPreflight`. |
| m5 `init --tarball` verified late | Accepted | I2 | Verify the tarball and the release_hash match in the read-only preflight. |
| m6 `report --data-dir` ignored | Accepted | I2 | Reject the flag for `report` (usage). |
| m7 `verify --tarball` ignores `--release-hash` | Accepted | I2 | Compare the hash. |
| m8 test quality | Accepted | Test writer | Tighten the `collector-upgrade.test.mjs:211` disjunction; separate, longer restore wait (product: I2 adds a restore wait independent of `--wait-seconds`, default 30 s, capped). |
| m9 rollback recomputes with the current algorithm | Accepted (docs) | Docs | Document with F-05 in AGENT_AUDIT. |
| m10 recovery restore leaves candidate release | Accepted | I2 | Prune the candidate in the recovery restore path, as the direct failure path does. |
| S1 check: HR-02..04 fail (evidence/004-check-win-s1.md) | Accepted | I1 (code), test writer (tests), docs | Decision 006: a package version change alone is not a configuration change; compare the shared defaults hash, not the label. |

Not-reviewed areas listed by the reviewer (tests in depth, acceptance script, collector.test changes) are covered
by the S1 check run, the acceptance runs and the targeted re-review after repairs.
