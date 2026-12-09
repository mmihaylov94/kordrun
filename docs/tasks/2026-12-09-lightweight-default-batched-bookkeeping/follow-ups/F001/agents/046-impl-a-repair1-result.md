# D046 result: CI.md wording and upload overwrite (W-impl-a, repair 1)

Status: completed. Verbatim final report returned by runtime a47246cf4f36dc9d4. Telemetry from the task notification:
92415 subagent tokens, 4 tool uses, 26479 ms.

---

Both review fixes are in, with no commits.

1. **m3:** `docs/CI.md` no longer names a `release:check` script. The Linux job description now names the two packaging steps: building and verifying the Claude plugin artifact (`scripts/plugin-package.mjs build` and `verify`), then packing and checking the release tarball (`npm run release:pack`). There are no other `release:check` mentions in `docs/CI.md`, AGENTS.md, the workflow or the shard script.
2. **m4:** the shard result upload step in `.github/workflows/workflow-tools.yml` now has `overwrite: true`, with a comment explaining it is for "Re-run all jobs". The rest of the step is unchanged.

The workflow YAML parses, and the upload step shows the new setting. `npm run test:shards` passes: all 58 test files are assigned exactly once.

From the earlier round, these points are still open:
- **Health-check failures:** some tests time out on `/health` under `--test-concurrency=8`, and HEAD shows the same failures.
- **Shard 1 length:** the longest shard is expected to take about 7 minutes, above the 5-6 minute target.
- **CI decision file:** Kordrun's own CI decision for `job:windows` still has to be recorded under `docs/tasks/`, which I may not edit.
- **CLAUDE.md:** it is not yet updated to match the new AGENTS.md delivery note.
- **Hosted run:** nothing in GitHub Actions has run yet.

Changed in this round:
- `c:\Users\mmiha\Programming\kordrun\docs\CI.md`
- `c:\Users\mmiha\Programming\kordrun\.github\workflows\workflow-tools.yml`
