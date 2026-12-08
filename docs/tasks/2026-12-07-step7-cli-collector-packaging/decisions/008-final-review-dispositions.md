# Decision 008: dispositions of the final affected review (D031, S3)

The final affected review of S3 (commit 0d6df93, agents/031-reviewer-s3-result.md) closed every item in decision 007 and
found no blocker or major defect. Repair round 2 was the last round the protocol allows, so no product or test code
changes after S3. The review gate stays open until the S3 `npm run check` results on Windows and WSL are known.

| Finding | Disposition | Owner | Action |
| --- | --- | --- | --- |
| Minor 1: m3 redaction stops at the first space in a path | Open, reported | Coordinator | No code change. Listed as a known limitation in the outcome report. The output is local. |
| Minor 2: docs omit the first-install exit 6 (`restore-failed`, `install-failed`) | Accepted, docs only | Docs | Folded into the post-acceptance documentation update, which changes only documentation and is reviewed with it. |
| Minor 3: `marker-not-file` refusal undocumented | Accepted, docs only | Docs | As for minor 2: document the exit 1 refusal, the `status` warning and the `doctor` problem. |
| Nit 1: docs say "equals or contains" for `releases/` | Accepted, docs only | Docs | As for minor 2: add "or lies inside `releases/`". |
| Nit 2: direct `collector.mjs install` creates the data folder before the marker refusal | Open, reported | Coordinator | Not reachable through the CLI, which refuses in its preflights. Listed in the outcome report. |
| Nit 3: unwrapped `ensureCollectorRunning` in init's unchanged path | Open, reported | Coordinator | A scheduler query failure there throws, as the unhealthy branch already could. Listed in the outcome report. |
| Nit 4: test-only cache and guard limits | Open, reported | Coordinator | No change. |
| MA5 hosted Windows duration | Open | Coordinator | Measured on the pull request. |

The documentation update after acceptance was planned before this review, to record acceptance evidence in the roadmap
checklist. Adding the three documentation corrections to it is not a third repair round: no product or test code
changes, and the accepted tarball is compared with the final one by a manifest diff that must show only documentation
files changed.
