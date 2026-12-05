# Code review dispositions — repair round 1 (D008/D010)

Review: [agents/010-reviewer-resume-result.md](../agents/010-reviewer-resume-result.md) (no blockers; 3 major).
Coordinator dispositions. Repair round 1 of at most 2: original owners fix (implementer D011, test writer
D012, docs at the APPLY step); the same reviewer re-reviews the delta; affected checks rerun.

| Finding | Disposition | Owner / action |
|---|---|---|
| F-1 resolution leaks (configured_profiles, repository_slug, task labels) | Accept | Implementer: redact `configured_profiles`, `repository_slug`, and credential-shaped labels/evidence in `sources`/`applied_overrides`. Test writer: regression (credential model, slug, tasks.root) absent from `JSON.stringify(resolution)`. |
| F-2 unchecked echoes, `known ids` listing invalid keys | Accept | Implementer: one echo helper at every listed site; `known ids` only schema-valid IDs. Test writer: credential-shaped missing doc path and invalid command key absent from diagnostics. |
| F-3 config content can throw via check-ignore guard | Accept | Implementer: allow leading `-` (or `./` probe) so `-scratch` yields a diagnostic path. Test writer: regression. |
| F-4 raw fs errors escape walkPath | Accept | Implementer: map ELOOP/EACCES/other fs errors to a path diagnostic (never throw for content). Test where portable (ELOOP via junction/symlink loop if creatable; otherwise fake fs not available → document). |
| F-5 dangling link containment | Accept | Implementer: for link entries resolve the link target (readlink) before containment, or reject unresolvable links in `tasks.root`/`scratch_dir` with `path.outside-repository`/explicit code. Test writer: junction-based dangling case on Windows, symlink where allowed. |
| F-6 batch suffix bypass via trailing dot/space | Accept | Implementer: strip trailing `.`/spaces before extension test (load and resolveCommandArgv). Test writer: `run.bat.`, `npm.cmd ` regressions. |
| F-7 cascade suppression in projectOr | Accept | Implementer fix; test writer regression (`branch_prefixes: 5` + bug task on `fix/x` gives no spurious cross.bug-prefix). |
| F-8 inherited GIT_* environment | Accept | Implementer: remove GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY, GIT_CONFIG_PARAMETERS (and GIT_CONFIG_COUNT/KEY_*/VALUE_*) from the child env. Test writer: adapter env test via a recording spawn is not exposed → assert through a real repo with GIT_DIR pointing elsewhere. |
| F-9 Windows cwd executable search | Accept (mitigate) | Implementer: on Windows hosts (detected via path.sep as already done) resolve git to an absolute path by searching only absolute PATH entries with PATHEXT `.exe/.com`, never the root; unresolved → ERR_KORDRUN_GIT_UNAVAILABLE. Docs: record residual limits. |
| F-10 drive-less Windows root | Accept | Implementer: on Windows hosts require drive letter or UNC (`ERR_KORDRUN_ROOT_NOT_ABSOLUTE`). Test writer: `\repo` throws on Windows hosts. |
| F-11 tasks.root / scratch_dir existing as file | Accept | Implementer: if exists, must be a directory (`path.not-directory`). Test writer regression. |
| F-12 weak test assertions | Accept | Test writer: absolute marker in a temp dir for C-16; remove vacuous assertion; align test names with assertions (or add the whitespace-only case). |
| F-13 literal U+FEFF | Accept | Implementer (config-json.mjs) and test writer (tests) write `\uFEFF` escapes. |
| F-14 pathological performance | Accept (partial) | Implementer: Set-based uniqueItems for primitives. Per-branch git spawn kept (bounded by config size; documented). |
| F-15 K-03 warning, CONFIG_LOADER.md link, T-10 wording | Accept as documentation | Docs APPLY: list K-03 (override credential redacted, no warning) and T-10 wording as deviations; CONFIG_LOADER.md lands before commit. |
| F-16 G-01b fix text | Accept | Implementer: `commands.<id>.allowed_tools` (any unknown key under a command named like a permission field) — minimal: unknown key fix text under commands mentions "configuration grants no permission" for `allowed_tools`. Test writer: assert. |
