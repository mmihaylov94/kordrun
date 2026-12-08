# Evidence 019: the accepted S4 release compared with the release built at 9cc9bf8

Commit 9cc9bf8 adds only the post-acceptance documentation update (D040, D042) and the task audit to S4 (a20d5ff). The
release built from a fresh WSL2 clone of 9cc9bf8 (Node 22.23.5, `npm run release:pack`):

| Field | Value |
| --- | --- |
| Tarball | `kordrun-0.3.0-dev.0.rd010a52c5dc2.tgz` |
| release_hash | `d010a52c5dc22089e0e3f19d14ed4f9cda7b6716a8e4ab53e05f7b2dc0ac249a` |
| sha256 | `7527ff8964b162ce5065da2aaee5628f24535975b1f654f61b7e8687e51cacc6` |

The per-file manifests (`package/kordrun-release.json`) of the accepted tarball (`kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz`,
evidence 017) and this one were compared with the coordinator's scratch script `manifest-diff.mjs`.

- Both have 181 files. None was added or removed.
- `compat` is equal, so is `collector` (`1.1.0+9de50c64cfcd`).
- Changed documentation: `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/AGENT_AUDIT.md`, `docs/USER_WORKFLOWS.md`,
  `docs/WORKFLOW_PLATFORM_ROADMAP.md`.
- Changed generated version stamps, which follow the release hash and nothing else:
  - `package.json` and `claude-plugin/package.json`: `version` `0.3.0-dev.0.r1a01452ef3fa` became `0.3.0-dev.0.rd010a52c5dc2`
    (the only line that differs).
  - `claude-plugin/.claude-plugin/plugin.json`: `version` `0.2.0-dev.0.43f5913d36f0` became `0.2.0-dev.0.849d0827c9ce`
    (the only line that differs).
  - `claude-plugin/kordrun-install.json`: `source_hash` and `version` change with those two files. Every other plugin
    file hash in it is equal.

So the plugin's own content is unchanged; its source hash differs only because the built plugin carries the release version.
No program, test, compatibility or collector file differs from the accepted release.

Comparison output:
```json
{
 "accepted": {
  "version": "0.3.0-dev.0.r1a01452ef3fa",
  "release_hash": "1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7"
 },
 "final": {
  "version": "0.3.0-dev.0.rd010a52c5dc2",
  "release_hash": "d010a52c5dc22089e0e3f19d14ed4f9cda7b6716a8e4ab53e05f7b2dc0ac249a"
 },
 "files": {
  "accepted": 181,
  "final": 181
 },
 "changed": [
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "claude-plugin/.claude-plugin/plugin.json",
  "claude-plugin/kordrun-install.json",
  "claude-plugin/package.json",
  "docs/AGENT_AUDIT.md",
  "docs/USER_WORKFLOWS.md",
  "docs/WORKFLOW_PLATFORM_ROADMAP.md",
  "package.json"
 ],
 "added": [],
 "removed": [],
 "source_files_changed": [],
 "only_documentation_changed": false,
 "compat_equal": true,
 "plugin_equal": false,
 "collector_equal": true
}
```
