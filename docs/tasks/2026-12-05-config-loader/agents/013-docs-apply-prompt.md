# D013 — docs updater (resume of W-docs) — APPLY mode

Apply your D009 draft patch (agents/009-docs-result.md + agents/009-docs-result-patch.md; the CONFIG_LOADER.md
body is your own draft section 9) to the files you listed. Edit only: README.md, AGENTS.md, CLAUDE.md,
docs/CONFIG_LOADER.md (new), docs/WORKFLOW_CONFIG_CONTRACT.md, docs/workflow-config/VALIDATION_CASES.md,
docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/USER_WORKFLOWS.md, docs/EXTRACTION.md.
Coordinator decisions on your draft findings: leave contract example (i) text unchanged (record it in §15 as
drafted); keep everything else as drafted, with these corrections from repair round 1
(reviews/002-code-review-dispositions.md, agents/011-implementer-fix-result.md):

- Thrown errors: on Windows hosts the root must have a drive letter or UNC prefix (`\repo`, `/repo`,
  `C:relative` throw ERR_KORDRUN_ROOT_NOT_ABSOLUTE). On Windows hosts git is resolved only from absolute PATH
  entries (.com/.exe), never the repository root or relative entries; not found → ERR_KORDRUN_GIT_UNAVAILABLE.
  The default adapter drops GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY,
  GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_NAMESPACE, GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT/KEY_n/VALUE_n.
  Known limitation: git itself may resolve its own helpers.
- Paths: unresolvable entries (dangling/looping links, unreadable directories) are `path.outside-repository`
  with "cannot be resolved to a real path inside the repository (<CODE>)"; replace the old "dangling symlink
  counts as missing" limitation. Existing `tasks.root`/`scratch_dir` must be directories (`path.not-directory`).
  An unreadable project file still throws (environment problem) — state it.
- Redaction: the whole `resolution` is redacted for credential-shaped strings (incl. configured_profiles,
  repository_slug, task labels/evidence); credential-shaped evidence paths are accepted and shown `<redacted>`;
  every echoed value goes through the credential check; `known ids` lists only valid IDs.
- Deviations to list (VALIDATION_CASES §18 and contract §15): K-03 — a credential in a task override value is
  redacted but produces no warning; T-10 "use five agents" uses the example (c)/X-07 cap text.
- Windows batch rule strips trailing dots/spaces from argv[0] before the extension test.
- Unknown permission-like command keys (e.g. `allowed_tools`) get the fix "configuration grants no permission".
- The F-4 symlink-loop test and P-10 file-symlink test skip where symlinks need privileges.

Keep every claim verifiable against the code. Do not claim CI results. Report: files changed, and any
difference from your draft beyond the corrections above.
