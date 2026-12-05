# D013 docs updater (APPLY) result (verbatim report)

---

D013 APPLY done. I applied my D009 draft with the D013 corrections and edited nothing outside the nine allowed files. I ran no tests and make no CI claims.

Files changed (all under C:/Users/mmiha/Programming/kordrun):
- README.md: status, bootstrap-refusal sentence, layout lines.
- AGENTS.md and CLAUDE.md: kept consistent. The loader exists, nothing consumes it, and the bootstrap still refuses an active `kordrun.config.json`.
- docs/CONFIG_LOADER.md (new).
- docs/WORKFLOW_CONFIG_CONTRACT.md:
  - status line, table row and section 1 and section 11 notes;
  - section 13 intro, item 1 and a progress note;
  - new section 15 "Implementation decisions", with example (i) text left unchanged as decided.
- docs/workflow-config/VALIDATION_CASES.md: banner, status line and an appended section 18 (coverage and deferrals).
- docs/WORKFLOW_PLATFORM_ROADMAP.md: line 4, step 3 note, step 5 progress note and reference line.
- docs/USER_WORKFLOWS.md and docs/EXTRACTION.md: one stale line each.

Corrections applied, checked against `config-loader.mjs`, `config-schema.mjs` and `agents/011-implementer-fix-result.md`:
- **Thrown errors:** the Windows drive-letter or UNC root rule, the absolute-PATH `.com`/`.exe` git lookup, the dropped `GIT_*` variables, and the note that git may still resolve its own helpers.
- **Paths:** unresolvable entries as `path.outside-repository` with the "cannot be resolved…" text, which replaces the old dangling-symlink limitation. An existing `tasks.root` or `scratch_dir` must be a directory. An unreadable project file still throws.
- **Redaction:** the whole `resolution` is redacted, credential-shaped evidence paths are accepted and shown as `<redacted>`, all echoes are checked, and `known ids` lists only valid IDs.
- **Deviations listed** in section 18 and contract section 15: K-03 and T-10.
- **Also covered:** the Windows batch rule stripping trailing dots and spaces from `argv[0]`, the permission-like command key fix text, and the two symlink tests skipping without privileges.

Differences from my draft beyond the corrections:
- **P-10 deviation text** now also covers unresolvable entries, not only links and junctions.
- **Section 18** says the sentence "None exist now" in section 17 is historical.
- **Roadmap progress note** says "committed tests intended for Linux and Windows CI" instead of claiming results.
- **Dropped limitation:** I removed "dangling symlink counts as missing" from the CONFIG_LOADER limitations, since it is now false.

Uncertainty:
- I did not re-read the test bodies. The section 18 mapping cites test-title prefixes and files only.
- K-03 and T-10 are documented as the coordinator stated, not independently re-verified.
