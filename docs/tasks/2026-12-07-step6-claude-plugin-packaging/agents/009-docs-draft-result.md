<!-- Coordinator note: the docs-updater's DRAFT report as returned, unchanged except that the harness had escaped "<" and ">" as "&lt;"/"&gt;" in transit; those escapes are restored. -->

Draft only. I edited nothing and ran no commands. I read the brief, `agents/001-planner-result.md`, `agents/003-planner-resume-result.md`, `agents/004-implementer-result.md`, and the current USER_WORKFLOWS.md, roadmap, README.md and AGENTS.md.

I did not open `scripts/plugin-package.mjs` or `decisions.md`. The command forms, output fields and refusal reasons come from the 003 and 004 reports. Two things to check before applying: the 004 report says `file_count` counts the record, so 42 files today, and I did not repeat that figure in the docs. Also, `plugin/README.md` changes the digest, so the version string in any recorded example will change.

## 1. docs/USER_WORKFLOWS.md

Replace lines 7-31 (everything from `## Install locally` up to, but not including, `## Run and resume`) with the text below. The new text has a `### Supported versions` subsection and a new `## Upgrade and recovery` section.

````markdown
## Install locally

Requires Node 22+, Git and a native Claude Code version supporting skills-directory plugins and
exec-form hooks. No npm account or publication is needed. See "Supported versions" below for what has
and has not been observed.

Build, verify and install the plugin artifact from a Kordrun checkout or from the private archive
(`npm run pack:local`); no Kordrun checkout is needed to verify or install an artifact:

```sh
npm run check
npm run plugin:build
npm run plugin:verify -- <artifact-dir>
npm run plugin:install -- --artifact <artifact-dir>
```

`plugin:build` writes `dist/claude-plugin/<digest>` and prints one JSON line with `destination`,
`version`, `digest`, `source_hash` and `file_count`. The version is the base version plus the first 12
characters of the content digest, so equal sources give the same artifact on Windows and Linux.
`plugin:verify` prints `version`, `source_hash`, `file_count` and `install_record_sha256`. It recomputes
the digest from the stored files and refuses an artifact that was edited, even when its hash records
were patched. `plugin:install -- --artifact` installs only a verified artifact. Without `--artifact`,
`plugin:install` builds from the checkout first.

The Claude directory is chosen in this order: `--config-home <absolute-directory>`, then
`CLAUDE_CONFIG_DIR`, then `~/.claude`. A relative or empty value is refused (`config-home-relative`).
Installation creates `skills/kordrun/` in that directory and preserves unrelated files and settings; no
global permissions, telemetry or memory setting changes. The install prints one JSON line with `target`,
`version`, `source_hash`, `unchanged`, `config_home_source` (`flag`, `CLAUDE_CONFIG_DIR` or `default`)
and `leftover_staging` (see "Upgrade and recovery").

An identical installed copy is a no-op (`unchanged: true`). Anything else that already exists is refused
without any change; see "Upgrade and recovery". Automatic upgrade and rollback are not provided.

Start a fresh Claude Code conversation in the terminal or VS Code, or use `/reload-plugins` to refresh
plugin discovery. New tasks use a fresh conversation; follow-ups retain/resume the original one. Check `claude plugin list --json` and
`claude plugin details kordrun@skills-dir`. All three entrypoints should be listed. Local installations
are per computer/user; the Linux VM needs its own installation. Cloud sessions do not use this folder.

To stop loading it, use `claude plugin disable kordrun@skills-dir`. Keep its source and task records.

### Supported versions

Recorded from live evidence in task 2026-12-07-step6-claude-plugin-packaging; nothing outside this list is
claimed.

- Terminal Claude Code CLI: <PLACEHOLDER: version from `claude --version`>
- VS Code extension `anthropic.claude-code`: <PLACEHOLDER: version>, bundled CLI <PLACEHOLDER: version>
- Node: 22 or newer (CI uses Node 22). <PLACEHOLDER: Node versions of the live runs>
- Windows 11: live acceptance (terminal and VS Code) <PLACEHOLDER: result and evidence link>
- Linux (WSL2 Ubuntu and hosted ubuntu-24.04): identity, fixture and hosted CI evidence only; no live
  Claude session was run there. <PLACEHOLDER: WSL distribution and hosted CI result>

Earlier discovery was verified with Claude Code 2.1.334.

## Upgrade and recovery

The installer never overwrites, merges or deletes an existing `skills/kordrun` folder. Each refusal is one
line on stderr, `kordrun-plugin: <reason>: <sentence>`, with exit status 1, and leaves everything unchanged.

| Existing `skills/kordrun` | Result |
| --- | --- |
| Identical to the candidate | No-op, `unchanged: true` |
| Edited, with an extra or missing file, or with a forged record (`content-changed`, `unowned-files`, `missing-files`, `identity-mismatch`, `metadata-invalid`) | Refused |
| Not installed by Kordrun, or links in place of files (`not-managed`, `link-target`) | Refused |
| A different version (`different-version`) | Refused |
| A legacy schema 1 install, for example `0.2.0-dev.0.2c26b796b737` | Refused as `different-version` |

**Manual upgrade.** The installer will not replace an installed copy, so make the move yourself:

1. Run `claude plugin disable kordrun@skills-dir`.
2. Move the old `skills/kordrun` folder out of `skills/` (for example to a backup folder outside the Claude
   directory). This keeps it; do not delete it.
3. Run `npm run plugin:install -- --artifact <artifact-dir>`.
4. Run `npm run plugin:verify -- <artifact-dir>`, then check `claude plugin list --json`.
5. Restart Claude Code or use `/reload-plugins`.

**Rollback.** Disable the plugin, move the new folder out of `skills/`, move the old one back and reload.

**Interrupted install.** A `.kordrun-install-<uuid>` folder in the Claude directory is left by an install
that stopped. It does not block a new install. The installer reports it (`leftover_staging` and a stderr
warning, exit 0) and never deletes it. Remove it manually once no install is running.

**Edited build output.** A folder under `dist/claude-plugin/<digest>` that was edited fails `verify`.
Delete it and run `npm run plugin:build` again.

Automatic upgrade and rollback and packaging of the command-line tools and collector are later roadmap
work (step 7 and after).
````

Changes from the current text:
- I dropped the "Verified discovery uses Claude Code 2.1.334" sentence from the first paragraph and kept it in the Supported versions subsection.
- The coordinator's brief said to list the legacy install among the refused cases. I included it in the table above.

## 2. docs/WORKFLOW_PLATFORM_ROADMAP.md

**a) Header line 3.** Replace `Updated: 2026-12-06.` with `Updated: 2026-12-07.`

**b) Line 4.** Replace the sentence `Next: close the pending step 5 gates, then step 6 acceptance.` with:

`Step 6 (task 2026-12-07-step6-claude-plugin-packaging): verified plugin artifact build, verify and install by path are implemented and fixture-tested; live Claude acceptance, cross-platform identity and hosted CI are tracked in the step 6 checklist and are not claimed until recorded there. Next: close the pending step 5 and step 6 gates, then step 7.`

**c) Step 6 text.** Replace the last sentence of the step 6 paragraph (at line 102) beginning `Verify invocation from both` with:

`Verify invocation from both the VS Code extension and terminal, including new-session entry and interrupted-task recovery. Claude supports distributing these components together; see the [plugin documentation](https://code.claude.com/docs/en/plugins/overview).`

That sentence is unchanged. Insert the following after the paragraph, before `7.`:

````markdown
   *Progress (task 2026-12-07-step6-claude-plugin-packaging).* Implemented with fixture tests: a deterministic artifact (closed file list, canonical digest over normalized text, version suffix from the digest), `verify` that recomputes the digest, `install --artifact` from a checkout or the private archive, config home precedence, an idempotent no-op, refusal of edited, foreign, different-version and legacy installs, reporting of leftover staging folders, and a hosted CI step that builds and verifies the artifact. Manual upgrade and recovery are in [USER_WORKFLOWS.md](USER_WORKFLOWS.md). *Not delivered:* automatic upgrade and rollback, and command-line and collector packaging (step 7); npm publication (not planned). Live results are in the checklist below once recorded; the committed snapshot cannot contain its own hosted CI results.

   **Step 6 checklist.** Status values: `delivered (fixture-tested)`, `delivered (live-checked)`, `pending: <exact gate>`. Live means a real Claude session against the frozen candidate, as stated in the row; evidence files are in the [task directory](tasks/2026-12-07-step6-claude-plugin-packaging/).

   | # | Open item | Implementation | Acceptance check | Fixture / live | Status |
   | --- | --- | --- | --- | --- | --- |
   | 1 | Artifact contents and exclusions | Closed file list, allowlist, refusal of dot-prefixed, settings, credential, secret and key names | AC-01, AC-02 | Fixture | delivered (fixture-tested) |
   | 2 | Self-contained installed runtime | Import scan of the shipped runtime resolves to `node:*` or shipped files | AC-03 | Fixture | delivered (fixture-tested) |
   | 3 | Determinism and Windows/Linux identity | Canonical digest, CRLF/BOM normalization, candidate built from a fresh clone of the freeze commit (AC-25) | AC-04, AC-12, AC-25 | Fixture. Local identity (CRLF Windows clone, WSL2 clone, cross-verify): pending: <identity evidence link> | delivered (fixture-tested); pending: <AC-12 and AC-25 evidence> |
   | 4 | Verify and install by path | `plugin:verify`, `install --artifact`, forgery refused; independent review of the packaging code and tests (AC-24) | AC-05, AC-06, AC-24 | Fixture, including a lone copy of the script in an empty folder | delivered (fixture-tested); pending: <AC-24 review closure> |
   | 5 | Config home choice, idempotence, refusals and recovery | Flag, `CLAUDE_CONFIG_DIR`, `~/.claude`; no-op; refusals; leftover staging reported | AC-07 to AC-10 | Fixture | delivered (fixture-tested) |
   | 6 | npm stays private | `private: true`, no lifecycle scripts | AC-11 | Fixture (`tests/package.test.mjs`) | delivered (fixture-tested) |
   | 7 | User-scope discovery, one plugin per client | Install into an isolated Claude directory; terminal run with `CLAUDE_CONFIG_DIR` and no `--plugin-dir` (AC-26) | AC-14, AC-21, AC-26 | Live: pending: <CLI discovery evidence>; pending: <VS Code and AC-26 evidence> | pending: <AC-14, AC-21, AC-26 gates> |
   | 8 | Terminal entry, bind and real dispatch with hook capture | CLI print mode (prompt argument) with the installed bytes | AC-15, AC-17 | Live: pending: <evidence link> | pending: <AC-15, AC-17 gates> |
   | 9 | Project config and guidance from the consuming repo | Sentinel instructions and configuration followed; preflight of the installed runtime in a throwaway clone (AC-28) | AC-16, AC-28 | Live: pending: <evidence link> | pending: <AC-16, AC-28 gates> |
   | 10 | Interruption recovery and same-session follow-up | Fresh-session reconcile of an interrupted dispatch; `/kordrun:follow-up` in the resumed session | AC-18, AC-19 | Live: pending: <evidence link> | pending: <AC-18, AC-19 gates> |
   | 11 | VS Code entry | Isolated VS Code window with its own user data directory and sign-in | AC-21 | Live: pending: <evidence link or blocker> | pending: <AC-21 gate> |
   | 12 | Isolation of personal state and cleanup | Before/after hashes of personal installs and settings; cleanup guard and logout (AC-29) | AC-20, AC-29 | Live: pending: <before/after table link> | pending: <AC-20, AC-29 gates> |
   | 13 | Docs, upgrade boundary and supported versions | USER_WORKFLOWS "Install locally", "Supported versions", "Upgrade and recovery"; packaged README | AC-22 | Docs review | delivered (docs); pending: <supported-version values filled from live evidence> |
   | 14 | Hosted CI on the final head | Build and verify step in `workflow-tools.yml`; required Linux and Windows checks; the PR stays draft while any gate is pending (AC-27) | AC-13, AC-27 | Hosted: reported in the pull request | pending: <required Linux and Windows checks and matching `source_hash` on the final PR head> |
````

## 3. README.md

The README status is still accurate. Its last sentence says installer and collector installation/update packaging stays unimplemented, and step 6 does not change that for the collector. Proposed small addition, to apply only if the coordinator accepts it. Insert after `...live service upgrade, the permissions rollout, the second-project pilot and PostgreSQL remain unimplemented in their later roadmap stages.`:

` Plugin artifact build, verification and install by path are implemented and fixture-tested; their live acceptance is tracked in the step 6 checklist of the roadmap.`

Also change `installer and collector installation/update packaging` to `automatic plugin upgrade and rollback, collector installation/update packaging`.

## 4. AGENTS.md and CLAUDE.md

In AGENTS.md, replace `The remaining plugin/service acceptance, installer packaging and live service upgrade belong to later work.` with:

`Plugin artifact build, verify and install by path are fixture-tested, with live acceptance in the roadmap step 6 checklist; automatic plugin upgrade and rollback, collector packaging and live service upgrade belong to later work.`

In CLAUDE.md, replace `installer packaging and live service upgrade are not delivered` with `automatic plugin upgrade and rollback, collector packaging and live service upgrade are not delivered`.

These two edits and the README edit must be applied together so the three files stay consistent.

## Placeholders for the coordinator

Every placeholder is in one of the sections above:
1. USER_WORKFLOWS "Supported versions":
   - terminal CLI version
   - VS Code extension version and its bundled CLI
   - Node versions of the live runs
   - Windows 11 live result and evidence link
   - WSL distribution and hosted ubuntu-24.04 result
2. Roadmap row 3: AC-12 and AC-25 evidence.
3. Roadmap row 4: AC-24 review closure.
4. Roadmap rows 7 to 12: live evidence links and gate statuses for AC-14, 15, 16, 17, 18, 19, 20, 21, 26, 28 and 29.
5. Roadmap row 13: supported-version values.
6. Roadmap row 14: hosted check results and matching `source_hash` on the final head, reported in the PR.

I used two kinds of placeholder: `<...>` markers, and `pending: <gate>` text in the status column. The coordinator should replace both when filling the rows.

Separately from the patch, the pass 1 text of `C:\Users\mmiha\Programming\kordrun\plugin\README.md` I returned earlier is unchanged by this draft. USER_WORKFLOWS.md's "Upgrade and recovery" heading matches the installer's refusal messages exactly.
