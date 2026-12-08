# Evidence 023: the accepted S4 release compared with the release of the closure commit

The release was built with `npm run release:pack` on Windows (Node v26.13.1). It came from the working tree of the audit
closure commit after 3f58339: the roadmap sentence fixed after D044 (decision 012), plus task audit files under
`docs/tasks/`, which are not packaged.

| Field | Value |
| --- | --- |
| Tarball | `kordrun-0.3.0-dev.0.r8023eb1ecce4.tgz` |
| release_hash | `8023eb1ecce4f99e0630bc8147a4930e65c0ae78cd3b21b8a9be8cd04d8eb93c` |
| plugin_source_hash | `803cb43d95578b50e1a4b4183566e38586d208a451d716922b2ba4f48213315a` (plugin `0.2.0-dev.0.803cb43d9557`) |
| collector | `1.1.0+9de50c64cfcd` |
| sha256 | `bf4476ba138e29e90be67721c4fa103a4c7ac573bbb833a336fdbb5fe014cd3f` |

This tarball was compared with the accepted tarball (`kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz`, evidence 013 and 017). The
comparison used the coordinator's scratch script `manifest-diff.mjs`, the same one used for evidence 019.

- Both have 181 manifest files. None was added or removed. `compat` and `collector` are equal.
- **Changed documentation:** `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/AGENT_AUDIT.md`, `docs/USER_WORKFLOWS.md` and
  `docs/WORKFLOW_PLATFORM_ROADMAP.md`.
- **Changed generated version stamps:** `package.json`, `claude-plugin/package.json`,
  `claude-plugin/.claude-plugin/plugin.json` and `claude-plugin/kordrun-install.json`. These follow the release hash, as
  explained in evidence 019.
- **Changed test file:** `tests/kordrun-fixtures.mjs`. It contains the teardown fix from D043, which D044 reviewed.
  Only test fixture cleanup changed.
- No program, compatibility or collector file differs from the accepted release. `source_files_changed` is empty.

The script reports `only_documentation_changed: false` because of the test file. That is expected, and the roadmap now
says so.

The CI release line on the pushed closure commit is the authoritative identity of the final head. It should report the
release_hash above. Earlier releases were identical on Windows and WSL2 (evidence 018, 020, 022). This report cannot
contain the CI result of the commit that contains it.
