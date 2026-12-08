# F001 evidence 004: release built from the F001 working tree

`npm run release:pack` on Windows (Node v26.13.1). It was built from the working tree after D049, D050 and D052, which
is the content the F001 commit carries. Task audit files under `docs/tasks/` are not packaged.

| Field | Value |
| --- | --- |
| Tarball | `kordrun-0.3.0-dev.0.r5015edd5bc94.tgz` |
| release_hash | `5015edd5bc94a7d30f631b5d3e4f16082ffb4ffa7a6666316ae0e30dd6b78bb1` |
| plugin | `0.2.0-dev.0.359e2679501c` (source hash `359e2679501c415dd379162faf50714a7f81f388721d24a765e8bd1d43e51add`) |
| collector | `1.1.0+b6e83bada1da` (was `1.1.0+9de50c64cfcd`) |
| sha256 | `b822485816f2fcf66fccdfa4d52a9980c5649ad814990af500ddaa82f0d2542f` |

This tarball was compared with the previous PR head release (`0.3.0-dev.0.r8023eb1ecce4`, evidence/023 of the parent
audit) using the coordinator's scratch script `manifest-diff.mjs`.

- **Added:** `tests/kordrun-collector-ownership.test.mjs` (181 → 182 manifest files).
- **Changed program files:** `tools/cli/lifecycle.mjs` and `tools/workflow/collector.mjs`. `collector.mjs` is a
  collector app file, so the collector version changes, and an update from an earlier release switches the collector.
- **Changed documentation:** `docs/USER_WORKFLOWS.md` and `docs/AGENT_AUDIT.md`.
- **Changed version stamps:** `package.json` (also its test script line), `claude-plugin/package.json`,
  `claude-plugin/.claude-plugin/plugin.json` and `claude-plugin/kordrun-install.json`.
- `compat` is unchanged.

The CI release line on the pushed commit is the authoritative identity of the final head. It should report the
release_hash above. This file cannot contain that CI result.
