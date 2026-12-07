# Test-writer resume: repair round 2 (last round)

Re-review: agents/014-reviewer-rereview-result.md. Dispositions: decisions.md, "Re-review dispositions, repair round 2".
The implementer is fixing N-1, N-2 and the m5 hint in scripts/plugin-package.mjs in parallel. In
tests/plugin-install.test.mjs write: N-1 tests (a link to a missing folder at the Claude directory and at `skills`
refused as not-managed with no absolute path and nothing written; a linked build output folder whose target is missing
refused as artifact-invalid), the m5 hint (a denylisted build source names the file and does not suggest extending the
allowlist), and an N-2 test only if the implementer exposes a deterministic seam. Do not run yet; you will be resumed
to run after the implementer joins.
